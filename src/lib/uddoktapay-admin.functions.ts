import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/lib/personal-supabase/auth-middleware";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { assertIsAdmin } from "@/lib/_admin-guard.server";

const INTEGRATION_NAME = "uddoktapay_payment";

const configSchema = z.object({
  base_url: z.string().trim().min(1).max(1000),
  checkout_endpoint: z.string().trim().min(1).max(1000),
  checkout_v2_endpoint: z.string().trim().min(1).max(1000),
  verify_endpoint: z.string().trim().min(1).max(1000),
  refund_endpoint: z.string().trim().max(1000).default(""),
  api_key: z.string().trim().max(3000).default(""),
  enabled: z.boolean().default(false),
});

function assertHttpsUrl(value: string, label: string, optional = false) {
  if (optional && !value) return;
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error(label + " সঠিক URL নয়"); }
  if (parsed.protocol !== "https:") throw new Error(label + " অবশ্যই HTTPS URL হতে হবে");
}

export const getUddoktaPaySettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertIsAdmin(context.userId);
    const { data, error } = await supabaseAdmin
      .from("integrations")
      .select("config,is_active")
      .eq("name", INTEGRATION_NAME)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const cfg = (data?.config ?? {}) as Record<string, unknown>;
    const key = String(cfg.api_key ?? "");
    return {
      configured: Boolean(key),
      maskedApiKey: key ? key.slice(0, 5) + "••••••••" + key.slice(-4) : "",
      enabled: data?.is_active ?? false,
      base_url: String(cfg.base_url ?? "https://sheikhseeds.paymently.io/api"),
      checkout_endpoint: String(cfg.checkout_endpoint ?? "https://sheikhseeds.paymently.io/api/checkout"),
      checkout_v2_endpoint: String(cfg.checkout_v2_endpoint ?? "https://sheikhseeds.paymently.io/api/checkout-v2"),
      verify_endpoint: String(cfg.verify_endpoint ?? "https://sheikhseeds.paymently.io/api/verify-payment"),
      refund_endpoint: String(cfg.refund_endpoint ?? "https://sheikhseeds.paymently.io/api/refund-payment"),
    };
  });

export const saveUddoktaPaySettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => configSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertIsAdmin(context.userId);
    assertHttpsUrl(data.base_url, "Base URL");
    assertHttpsUrl(data.checkout_endpoint, "Checkout Endpoint");
    assertHttpsUrl(data.checkout_v2_endpoint, "Checkout V2 Endpoint");
    assertHttpsUrl(data.verify_endpoint, "Verify Payment Endpoint");
    assertHttpsUrl(data.refund_endpoint, "Refund Payment Endpoint", true);

    const { data: oldRow, error: readError } = await supabaseAdmin
      .from("integrations")
      .select("config")
      .eq("name", INTEGRATION_NAME)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    const oldConfig = (oldRow?.config ?? {}) as Record<string, unknown>;
    const apiKey = data.api_key || String(oldConfig.api_key ?? "");
    if (!apiKey) throw new Error("UddoktaPay API Key দিন");

    const config = {
      base_url: data.base_url,
      checkout_endpoint: data.checkout_endpoint,
      checkout_v2_endpoint: data.checkout_v2_endpoint,
      verify_endpoint: data.verify_endpoint,
      refund_endpoint: data.refund_endpoint,
      api_key: apiKey,
    };
    const { error } = await supabaseAdmin.from("integrations").upsert({
      name: INTEGRATION_NAME,
      is_active: data.enabled,
      config,
      updated_at: new Date().toISOString(),
    }, { onConflict: "name" });
    if (error) throw new Error(error.message);
    return {
      ok: true,
      configured: true,
      enabled: data.enabled,
      maskedApiKey: apiKey.slice(0, 5) + "••••••••" + apiKey.slice(-4),
    };
  });
