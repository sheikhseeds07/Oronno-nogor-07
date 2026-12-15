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
    if (!(await isAdmin(context.userId))) throw new Error("Unauthorized");
    return await resolveBangladeshAddressWithGemini(data.address);
  });
