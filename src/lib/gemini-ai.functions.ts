import { createServerFn } from "@tanstack/react-start";
import { assertIsAdmin } from "@/lib/_admin-guard.server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/lib/personal-supabase/auth-middleware";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { resolveBangladeshAddressWithGemini } from "@/lib/gemini-ai.server";

async function isAdmin(userId: string) {
  try { await assertIsAdmin(userId); return true; } catch { return false; }
}

export const getGeminiSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!(await isAdmin(context.userId))) throw new Error("Unauthorized");
    const { data, error } = await supabaseAdmin.from("site_ai_settings").select("provider,model,api_key,updated_at").limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    return { provider: data?.provider ?? "gemini", model: data?.model ?? "gemini-flash-latest", configured: Boolean(data?.api_key), maskedKey: data?.api_key ? `${data.api_key.slice(0, 6)}••••••••${data.api_key.slice(-4)}` : "" };
  });

export const saveGeminiSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ api_key: z.string().trim().max(500), model: z.string().trim().min(1).max(100).default("gemini-flash-latest") }).parse(input))
  .handler(async ({ data, context }) => {
    if (!(await isAdmin(context.userId))) throw new Error("Unauthorized");
    const { data: row } = await supabaseAdmin.from("site_ai_settings").select("id,api_key").limit(1).maybeSingle();
    const apiKey = data.api_key || row?.api_key || "";
    const payload = { provider: "gemini", api_key: apiKey, model: data.model, updated_at: new Date().toISOString() };
    const result = row?.id
      ? await supabaseAdmin.from("site_ai_settings").update(payload).eq("id", row.id)
      : await supabaseAdmin.from("site_ai_settings").insert(payload);
    if (result.error) throw new Error(result.error.message);
    return { ok: true, configured: Boolean(apiKey) };
  });

export const testGeminiSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!(await isAdmin(context.userId))) throw new Error("Unauthorized");
    const { generateGeminiWebReply } = await import("@/lib/gemini-ai.server");
    const result = await generateGeminiWebReply({ incoming: "হ্যালো, তোমরা কী কী বীজ বিক্রি করো?", history: [] });
    if (!result.text) throw new Error("Gemini থেকে উত্তর আসেনি");
    return { ok: true, sample: result.text.slice(0, 300) };
  });

export const resolveOrderAddress = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ address: z.string().trim().min(2).max(600) }).parse(input))
  .handler(async ({ data, context }) => {
    // Address formatting is an order-detail utility, so allow active staff
    // members as well as admins. Keep API-key/settings management admin-only.
    const admin = await isAdmin(context.userId);
    if (!admin) {
      const { data: employee, error } = await supabaseAdmin
        .from("employees")
        .select("user_id")
        .eq("user_id", context.userId)
        .eq("is_active", true)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!employee) throw new Error("Unauthorized");
    }
    const { data: bridgeData, error } = await context.supabase.functions.invoke("admin-bridge", {
      body: { action: "resolve_address", address: data.address },
    });
    if (error) throw new Error(error.message || "Gemini ঠিকানা সেবা পাওয়া যায়নি");
    if (!bridgeData?.ok) throw new Error(bridgeData?.error || "ঠিকানা শনাক্ত করা যায়নি");
    return bridgeData.result ?? null;
  });

 
const GEMINI_ADDRESS_INTEGRATION = "gemini_address_resolver";
const addressGeminiSchema = z.object({
  api_key: z.string().trim().max(500),
  model: z.string().trim().min(1).max(100).default("gemini-3.8-flash"),
});
export const getGeminiAddressApiSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!(await isAdmin(context.userId))) throw new Error("Unauthorized");
    const { data, error } = await supabaseAdmin.from("integrations").select("config,is_active").eq("name", GEMINI_ADDRESS_INTEGRATION).maybeSingle();
    if (error) throw new Error(error.message);
    const cfg = (data?.config ?? {}) as { api_key?: string; model?: string };
    const key = String(cfg.api_key ?? "");
    const savedModel = String(cfg.model || "gemini-3.8-flash");
    const model = savedModel === "gemini-3.8-flash" ? savedModel : "gemini-3.8-flash";
    return { configured: Boolean(key), maskedKey: key ? `${key.slice(0, 6)}••••••••${key.slice(-4)}` : "", model, enabled: data?.is_active ?? false };
  });
export const saveGeminiAddressApiSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => addressGeminiSchema.parse(input))
  .handler(async ({ data, context }) => {
    if (!(await isAdmin(context.userId))) throw new Error("Unauthorized");
    const { data: oldRow, error: readError } = await supabaseAdmin.from("integrations").select("config").eq("name", GEMINI_ADDRESS_INTEGRATION).maybeSingle();
    if (readError) throw new Error(readError.message);
    const oldCfg = (oldRow?.config ?? {}) as { api_key?: string };
    const apiKey = data.api_key || String(oldCfg.api_key || "");
    if (!apiKey) throw new Error("Gemini API Key দিন");
    const config = { api_key: apiKey, model: data.model };
    const { error } = await supabaseAdmin.from("integrations").upsert({ name: GEMINI_ADDRESS_INTEGRATION, is_active: true, config, updated_at: new Date().toISOString() }, { onConflict: "name" });
    if (error) throw new Error(error.message);
    return { configured: true, maskedKey: `${apiKey.slice(0, 6)}••••••••${apiKey.slice(-4)}`, model: data.model };
  });
export const testGeminiAddressApi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!(await isAdmin(context.userId))) throw new Error("Unauthorized");
    const { testGeminiAddressConnection } = await import("@/lib/gemini-ai.server");
    return await testGeminiAddressConnection();
  });
