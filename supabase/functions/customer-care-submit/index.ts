import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createRateLimiter } from "../_shared/rate-limit.ts";

const allowSubmit = createRateLimiter();
const BUCKET = "customer-care-media";
const MAX_FILES = 5;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/x-m4v": "m4v",
};
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } }); }
function clean(value: unknown, max: number) { return typeof value === "string" ? value.trim().slice(0, max) : ""; }
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!allowSubmit(ip, 5, 60 * 60_000)) return json({ error: "এক ঘণ্টায় সর্বোচ্চ ৫টি অভিযোগ জমা দেওয়া যাবে। পরে আবার চেষ্টা করুন।" }, 429);
  const contentLength = Number(req.headers.get("content-length") ?? 0);
  if (contentLength > MAX_TOTAL_BYTES + 256 * 1024) return json({ error: "মোট ফাইলের আকার ৫০ MB-এর বেশি হতে পারবে না।" }, 413);
  let form: FormData;
  try { form = await req.formData(); } catch { return json({ error: "ফর্মের তথ্য পড়া যায়নি। আবার চেষ্টা করুন।" }, 400); }
  let payload: Record<string, unknown>;
  try { const raw = form.get("payload"); if (typeof raw !== "string") throw new Error("missing"); payload = JSON.parse(raw); } catch { return json({ error: "অভিযোগের তথ্য সঠিক নয়।" }, 400); }
  const customer_name = clean(payload.name, 120), phone = clean(payload.phone, 24), order_id = clean(payload.orderId, 80), address = clean(payload.address, 500), category = clean(payload.category, 120), details = clean(payload.details, 5000);
  if (customer_name.length < 2 || phone.length < 7 || address.length < 3 || category.length < 2 || details.length < 5) return json({ error: "সব প্রয়োজনীয় তথ্য সঠিকভাবে পূরণ করুন।" }, 400);
  const files = form.getAll("files").filter((item): item is File => item instanceof File && item.size > 0);
  if (files.length > MAX_FILES) return json({ error: "সর্বোচ্চ ৫টি ছবি বা ভিডিও যুক্ত করা যাবে।" }, 400);
  let totalBytes = 0;
  for (const file of files) { if (!MIME_EXT[file.type]) return json({ error: "সমর্থিত ছবি বা ভিডিও ফাইল নির্বাচন করুন।" }, 415); if (file.size > MAX_FILE_BYTES) return json({ error: "প্রতিটি ফাইল সর্বোচ্চ ২৫ MB হতে পারবে।" }, 413); totalBytes += file.size; }
  if (totalBytes > MAX_TOTAL_BYTES) return json({ error: "সব ফাইল মিলিয়ে সর্বোচ্চ ৫০ MB হতে পারবে।" }, 413);
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "সার্ভার কনফিগারেশন পাওয়া যায়নি।" }, 500);
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const folder = crypto.randomUUID(), uploadedPaths: string[] = [];
  const attachments: { path: string; name: string; mime_type: string; size: number }[] = [];
  try {
    for (let i = 0; i < files.length; i++) { const file = files[i], path = `${folder}/${i + 1}-${crypto.randomUUID()}.${MIME_EXT[file.type]}`; const { error } = await admin.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false }); if (error) throw error; uploadedPaths.push(path); attachments.push({ path, name: clean(file.name, 180), mime_type: file.type, size: file.size }); }
    const { data, error } = await admin.from("customer_care_complaints").insert({ customer_name, phone, order_id: order_id || null, address, category, details, attachments, status: "Processing" }).select("id,complaint_no,created_at").single();
    if (error) throw error;
    const datePart = String(data.created_at).slice(2, 10).replaceAll("-", "");
    return json({ success: true, complaint_code: `CC-${datePart}-${String(data.complaint_no).padStart(6, "0")}` });
  } catch (error) { if (uploadedPaths.length) await admin.storage.from(BUCKET).remove(uploadedPaths); return json({ error: error instanceof Error ? error.message : "অভিযোগ জমা করা যায়নি। আবার চেষ্টা করুন।" }, 500); }
});
