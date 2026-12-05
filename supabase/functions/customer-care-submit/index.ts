import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createRateLimiter } from "./_shared/rate-limit.ts";
const allowSubmit = createRateLimiter();
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } }); }
function clean(value: unknown, max: number) { return typeof value === "string" ? value.trim().slice(0, max) : ""; }
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!allowSubmit(ip, 5, 60 * 60_000)) return json({ error: "এক ঘণ্টায় সর্বোচ্চ ৫টি অভিযোগ জমা দেওয়া যাবে। পরে আবার চেষ্টা করুন।" }, 429);
  let payload: Record<string, unknown>;
  try { payload = await req.json(); } catch { return json({ error: "অভিযোগের তথ্য সঠিক নয়।" }, 400); }
  const customer_name = clean(payload.name, 120), phone = clean(payload.phone, 24), order_id = clean(payload.orderId, 80), address = clean(payload.address, 500), category = clean(payload.category, 120), details = clean(payload.details, 5000);
  if (customer_name.length < 2 || phone.length < 7 || address.length < 3 || category.length < 2 || details.length < 5) return json({ error: "সব প্রয়োজনীয় তথ্য সঠিকভাবে পূরণ করুন।" }, 400);
  const allowedMime = new Set(["image/jpeg","image/png","image/webp","image/gif","video/mp4","video/webm","video/quicktime","video/x-m4v"]);
  const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
  if (attachments.length > 5) return json({ error: "সর্বোচ্চ ৫টি মিডিয়া যুক্ত করা যাবে।" }, 400);
  let totalBytes = 0;
  for (const value of attachments) {
    if (!value || typeof value !== "object") return json({ error: "মিডিয়ার তথ্য সঠিক নয়।" }, 400);
    const media = value as Record<string, unknown>, path = clean(media.path, 900), mime = clean(media.mime_type, 80), size = Number(media.size);
    if (!path.startsWith("customer-care-media/") || path.includes("..") || !allowedMime.has(mime) || !Number.isFinite(size) || size <= 0 || size > 25 * 1024 * 1024) return json({ error: "মিডিয়ার তথ্য যাচাই করা যায়নি।" }, 400);
    totalBytes += size;
  }
  if (totalBytes > 50 * 1024 * 1024) return json({ error: "সব ফাইল মিলিয়ে সর্বোচ্চ ৫০ MB হতে পারবে।" }, 413);
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "সার্ভার কনফিগারেশন পাওয়া যায়নি।" }, 500);
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await admin.from("customer_care_complaints").insert({
    customer_name, phone, order_id: order_id || null, address, category, details,
    attachments: attachments.map((value) => { const media = value as Record<string, unknown>; return { path: clean(media.path,900), name: clean(media.name,180), mime_type: clean(media.mime_type,80), size: Number(media.size) }; }),
    status: "Processing",
  }).select("id,complaint_no,created_at").single();
  if (error) return json({ error: "অভিযোগ সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।" }, 500);
  const datePart = String(data.created_at).slice(2,10).replaceAll("-","");
  return json({ success: true, complaint_code: `CC-${datePart}-${String(data.complaint_no).padStart(6,"0")}` });
});