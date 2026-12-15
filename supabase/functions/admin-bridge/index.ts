import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "private, no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
  },
});
const permissionKeys = ["dashboard","orders","order_import","products","offers","categories","customers","banners","coupons","landing_pages","employees","order_division","all_api","settings","dash_visitors","dash_web_orders","dash_incomplete","dash_confirmed_sales","dash_stock_alerts","dash_ads","dash_top_selling","dash_employee_perf","dash_stock_control","dash_hourly","customer_care"] as const;
const validUuid = (s: string) => s.length === 36 && s[8] === "-" && s[13] === "-" && s[18] === "-" && s[23] === "-";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Server configuration missing" }, 500);

  const header = (req.headers.get("authorization") || "").trim();
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : header;
  if (!token) return json({ error: "Unauthorized" }, 401);
  let callerId = "";
  try {
    const part = token.split(".")[1];
    if (!part) throw new Error("Missing JWT payload");
    const normalized = part.replaceAll("-", "+").replaceAll("_", "/");
    const claims = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    const rawIssuer = String(claims.iss ?? "");
    const issuer = rawIssuer.endsWith("/") ? rawIssuer.slice(0, -1) : rawIssuer;
    const baseUrl = url.endsWith("/") ? url.slice(0, -1) : url;
    if (typeof claims.sub !== "string" || !claims.sub ||
        issuer !== baseUrl + "/auth/v1" ||
        claims.role !== "authenticated" ||
        !Number.isFinite(Number(claims.exp)) || Number(claims.exp) <= Math.floor(Date.now() / 1000)) {
      throw new Error("Invalid session");
    }
    callerId = claims.sub;
  } catch {
    return json({ error: "Unauthorized: invalid or expired session" }, 401);
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: verifiedAuth, error: tokenVerifyError } = await admin.auth.getUser(token);
  if (tokenVerifyError || !verifiedAuth.user || verifiedAuth.user.id !== callerId) {
    return json({ error: "Unauthorized: invalid session" }, 401);
  }
  callerId = verifiedAuth.user.id;
  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "Invalid request body" }, 400);
    body = parsed as Record<string, unknown>;
  } catch { return json({ error: "Invalid JSON" }, 400); }

  const action = String(body.action ?? "");
  const [{ data: roleRows, error: roleLookupError }, { data: permissionRow, error: permissionLookupError }] = await Promise.all([
    admin.from("user_roles").select("role").eq("user_id", callerId),
    admin.from("employee_permissions").select("employees,orders").eq("user_id", callerId).maybeSingle(),
  ]);
  if (roleLookupError || permissionLookupError) return json({ error: roleLookupError?.message || permissionLookupError?.message || "Authorization lookup failed" }, 500);
  const roles = (roleRows ?? []).map((r) => r.role);
  const isSuperAdmin = roles.includes("super_admin");
  const canManageEmployees = isSuperAdmin || permissionRow?.employees === true;
  if (action === "resolve_address") {
    const address = String(body.address ?? "").trim();
    if (address.length < 2 || address.length > 600) return json({ error: "ঠিকানাটি সঠিক নয়" }, 400);
    const isAdmin = roles.some((r) => r === "super_admin" || r === "admin");
    if (!isAdmin) {
      const { data: employee, error: employeeError } = await admin.from("employees")
        .select("user_id").eq("user_id", callerId).eq("is_active", true).maybeSingle();
      if (employeeError) return json({ error: employeeError.message }, 500);
      if (!employee || permissionRow?.orders !== true) return json({ error: "Orders permission required" }, 403);
    }
    const { data: integration, error: configError } = await admin.from("integrations")
      .select("config,is_active").eq("name", "gemini_address_resolver").maybeSingle();
    if (configError) return json({ error: "Gemini সেটিংস পড়া যায়নি: " + configError.message }, 500);
    const config = (integration?.config ?? {}) as { api_key?: string; model?: string };
    const apiKey = String(config.api_key ?? "").trim();
    if (!integration?.is_active || !apiKey) return json({ error: "All API → Gemini AI থেকে API Key সংযুক্ত ও সেভ করুন" }, 400);
    // Accept both plain model IDs and values copied with the "models/" prefix.
        const model = String(config.model || "gemini-2.5-flash").trim().replace(/^models\//, "");
    const prompt = [
      "বাংলাদেশের নিচের ডেলিভারি ঠিকানা থেকে জেলা ও উপজেলা/থানা শনাক্ত করুন।",
      "district_bn ও upazila_bn অবশ্যই শুদ্ধ বাংলা নাম হবে। matched_locality_bn-এ শুধু ঠিকানার সবচেয়ে নির্দিষ্ট গ্রাম/বাজার/এলাকার নাম দিন; না জানলে খালি রাখুন।",
      "একই শব্দ বা প্রশাসনিক নাম locality-তে পুনরাবৃত্তি করবেন না। নিশ্চিত না হলে confidence LOW দিন।",
      "শুধু JSON দিন: {district, district_bn, upazila, upazila_bn, matched_locality, matched_locality_bn, confidence}.",
      "ঠিকানা: " + address,
    ].join("\n");
    let response: Response;
    try {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 160, temperature: 0 } }),
      });
    } catch (error) { return json({ error: error instanceof Error ? error.message : "Gemini সংযোগ ব্যর্থ" }, 502); }
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const providerMessage = String(payload?.error?.message || "");
      const providerStatus = String(payload?.error?.status || "");
      const providerCode = Number(payload?.error?.code || response.status);
      let message = providerMessage || `Gemini API request failed (${response.status})`;
      if (/API_KEY_INVALID|invalid api key|api key not valid/i.test(providerMessage)) {
        message = "Gemini API Key Google-এর কাছে গ্রহণযোগ্য নয়। All API থেকে সঠিক API Key আবার Save করুন।";
      } else if (/model.*(not found|unsupported)|unknown model/i.test(providerMessage)) {
        message = "Gemini model পাওয়া যায়নি: " + model + "। All API থেকে gemini-2.5-flash নির্বাচন করে Save করুন।";
      } else if (response.status === 429) {
        message = "Gemini API quota শেষ বা rate limit হয়েছে। Google AI Studio-তে quota পরীক্ষা করুন।";
      } else if (response.status >= 500) {
        message = "Google Gemini সাময়িকভাবে unavailable। কিছুক্ষণ পরে আবার চেষ্টা করুন।";
      }
      // Return a normal function response so supabase.functions.invoke exposes
      // the actionable provider message instead of the generic non-2xx error.
      return json({ ok: false, error: message, providerCode, providerStatus }, 200);
    }
    const raw = (payload?.candidates?.[0]?.content?.parts ?? []).find((p: any) => typeof p.text === "string")?.text;
    if (!raw) return json({ ok: true, result: null });
    const cleaned = String(raw).replace(/```(?:json)?/gi, "").trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    let parsed: any;
    try { parsed = JSON.parse(match?.[0] ?? cleaned); } catch { return json({ ok: true, result: null }); }
    const district = String(parsed.district_bn ?? parsed.district_bangla ?? "").trim();
    const thana = String(parsed.upazila_bn ?? parsed.thana_bn ?? "").trim();
    const districtEnglish = String(parsed.district ?? parsed.district_name ?? "").trim();
    const thanaEnglish = String(parsed.upazila ?? parsed.thana ?? parsed.upazila_name ?? "").trim();
    const confidence = String(parsed.confidence ?? "").trim().toUpperCase();
    if (confidence !== "HIGH" || !district || !thana) return json({ ok: true, result: null });
    return json({ ok: true, result: { district, thana, districtEnglish, thanaEnglish,
      matchedLocalityBangla: String(parsed.matched_locality_bn ?? "").trim(),
      matchedLocalityEnglish: String(parsed.matched_locality ?? "").trim(), confidence: "HIGH" } });
  } else if (action === "employee_create" || action === "employee_update_role") {
    if (!isSuperAdmin) return json({ error: "শুধু CEO এই কাজটি করতে পারবেন" }, 403);
  } else if (action === "employee_reset_password") {
    if (!canManageEmployees) return json({ error: "Employees permission required" }, 403);
  } else return json({ error: "Unsupported admin action" }, 400);

  if (action === "employee_create") {
    const name = String(body.name ?? "").trim();
    const phone = String(body.phone ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const position = String(body.position ?? "").trim();
    const role = String(body.role ?? "employee");
    if (!name || name.length > 100 || phone.length > 32 || !email.includes("@") || !email.includes(".") || email.length > 255 ||
        password.length < 6 || password.length > 128 || !["super_admin","admin","employee"].includes(role)) {
      return json({ error: "Invalid employee details" }, 400);
    }
    const supplied = body.permissions && typeof body.permissions === "object" && !Array.isArray(body.permissions) ? body.permissions as Record<string, unknown> : {};
    const permissions: Record<string, boolean> = {};
    for (const key of permissionKeys) permissions[key] = supplied[key] === true;

    const { data: created, error: createError } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name, phone } });
    if (createError || !created.user) return json({ error: createError?.message || "Could not create login" }, 409);
    const userId = created.user.id;
    const { error: employeeError } = await admin.from("employees").insert({ name, phone: phone || null, email, position: position || null, user_id: userId, is_active: true });
    if (employeeError) {
      await admin.auth.admin.deleteUser(userId);
      return json({ error: "Employee profile could not be saved: " + employeeError.message }, 500);
    }
    const [{ error: roleError }, { error: permissionsError }] = await Promise.all([
      admin.from("user_roles").insert({ user_id: userId, role }),
      admin.from("employee_permissions").upsert({ user_id: userId, ...permissions, updated_at: new Date().toISOString() }, { onConflict: "user_id" }),
    ]);
    if (roleError || permissionsError) {
      await Promise.all([
        admin.from("employees").delete().eq("user_id", userId),
        admin.from("user_roles").delete().eq("user_id", userId),
        admin.from("employee_permissions").delete().eq("user_id", userId),
      ]);
      await admin.auth.admin.deleteUser(userId);
      return json({ error: "Employee access setup failed: " + (roleError?.message || permissionsError?.message) }, 500);
    }
    return json({ ok: true, user_id: userId });
  }

  const userId = String(body.user_id ?? "").trim();
  if (!validUuid(userId)) return json({ error: "Invalid user ID" }, 400);
  if (action === "employee_reset_password") {
    const password = String(body.password ?? "");
    if (password.length < 6 || password.length > 128) return json({ error: "Password must be 6–128 characters" }, 400);
    const { error } = await admin.auth.admin.updateUserById(userId, { password });
    if (error) return json({ error: error.message }, 409);
    return json({ ok: true });
  }

  const role = String(body.role ?? "");
  if (!["super_admin","admin","employee"].includes(role)) return json({ error: "Invalid role" }, 400);
  const { data: target, error: targetError } = await admin.auth.admin.getUserById(userId);
  if (targetError || !target.user) return json({ error: targetError?.message || "User not found" }, 404);
  const { error: updateError } = await admin.from("user_roles").upsert({ user_id: userId, role }, { onConflict: "user_id,role" });
  if (updateError) return json({ error: updateError.message }, 500);
  const { error: staleRoleError } = await admin.from("user_roles").delete()
    .eq("user_id", userId).in("role", ["super_admin", "admin", "employee"]).neq("role", role);
  if (staleRoleError) return json({ error: staleRoleError.message }, 500);
  return json({ ok: true });
});
