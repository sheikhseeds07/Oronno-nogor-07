import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "crypto";
import { z } from "zod";
import { requireSupabaseAuth } from "@/lib/personal-supabase/auth-middleware";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { assertIsSuperAdmin } from "@/lib/_admin-guard.server";
async function ensureMetaAppDomains(appId: string, appSecret: string) {
  const appToken = `${appId}|${appSecret}`;
  const endpoint = new URL(`${GRAPH}/${encodeURIComponent(appId)}`);
  endpoint.searchParams.set("fields", "app_domains");
  endpoint.searchParams.set("access_token", appToken);
  const read = await fetch(endpoint);
  const readJson = await read.json() as { app_domains?: string[]; error?: { message?: string } };
  if (!read.ok) throw new Error(readJson.error?.message || "Meta App Domains যাচাই করা যায়নি। Meta App Dashboard-এ sheikhseeds.com ও oronnonogor.com যোগ করুন।");
  const required = ["sheikhseeds.com", "oronnonogor.com"];
  const domains = Array.from(new Set([...(readJson.app_domains ?? []), ...required]));
  if (required.every((domain) => (readJson.app_domains ?? []).includes(domain))) return;
  const body = new URLSearchParams({ app_domains: JSON.stringify(domains), access_token: appToken });
  const update = await fetch(`${GRAPH}/${encodeURIComponent(appId)}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const updateJson = await update.json() as { success?: boolean; error?: { message?: string } };
  if (!update.ok || updateJson.success === false) throw new Error(updateJson.error?.message || "Meta App Domains স্বয়ংক্রিয়ভাবে যোগ করা যায়নি। Meta App Dashboard-এ sheikhseeds.com ও oronnonogor.com যোগ করুন।");
}
async function fetchManagedPages(userToken: string) {
  const pages: Array<{ id: string; name: string; access_token: string; picture?: { data?: { url?: string } } }> = [];
  let next: string | null = `${GRAPH}/me/accounts?fields=id,name,access_token,picture&limit=100&access_token=${encodeURIComponent(userToken)}`;
  let count = 0;
  while (next && count < 20) {
    const response = await fetch(next);
    const json = await response.json() as { data?: typeof pages; paging?: { next?: string }; error?: { message?: string } };
    if (!response.ok) throw new Error(json.error?.message || "Facebook Page list could not be loaded.");
    pages.push(...(json.data ?? []));
    const candidate = json.paging?.next ?? null;
    next = candidate && new URL(candidate).origin === "https://graph.facebook.com" ? candidate : null;
    count++;
  }
  return pages;
}



const GRAPH = "https://graph.facebook.com/v27.0";
const ROW = "facebook_page";
const SCOPES = [
  "pages_show_list",
  "pages_manage_metadata",
  "pages_read_engagement",
  "pages_manage_engagement",
  "pages_read_user_content",
  "pages_messaging",
].join(",");

type FbConfig = Record<string, unknown> & {
  app_id?: string;
  app_secret?: string;
  oauth_redirect_uri?: string;
  oauth_state?: string;
  oauth_state_created_at?: string;
  pending_user_access_token?: string;
};

async function adminConfig(userId: string) {
  await assertIsSuperAdmin(userId);
  const { data, error } = await supabaseAdmin.from("integrations").select("config,is_active").eq("name", ROW).maybeSingle();
  if (error) throw new Error(error.message);
  const config = (data?.config ?? {}) as FbConfig;
  // Never mix an environment App ID with a database App Secret (or vice versa).
  // Meta signs app access tokens with this exact credential pair.
  const envAppId = String(process.env["FB_APP_ID"] || "");
  const envAppSecret = String(process.env["FB_APP_SECRET"] || "");
  const useEnvironmentPair = Boolean(envAppId && envAppSecret);
  const appId = useEnvironmentPair ? envAppId : String(config.app_id || "");
  const appSecret = useEnvironmentPair ? envAppSecret : String(config.app_secret || "");
  if (!appId || !appSecret) throw new Error("Meta App configuration is missing on the server.");
  const redirectUri = String(config.oauth_redirect_uri || "https://oronnonogor.com/admin/fb-callback");
  return { config, appId, appSecret, redirectUri, active: data?.is_active ?? true };
}

async function saveConfig(config: FbConfig) {
  const { error } = await supabaseAdmin.from("integrations").upsert(
    { name: ROW, is_active: true, config, updated_at: new Date().toISOString() },
    { onConflict: "name" },
  );
  if (error) throw new Error(error.message);
}

export const startFacebookPageOAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { config, appId, appSecret, redirectUri } = await adminConfig(context.userId);
    await ensureMetaAppDomains(appId, appSecret);
    const state = randomBytes(32).toString("hex");
    await saveConfig({ ...config, oauth_state: state, oauth_state_created_at: new Date().toISOString() });
    const url = new URL("https://www.facebook.com/v27.0/dialog/oauth");
    url.searchParams.set("client_id", appId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPES);
    url.searchParams.set("auth_type", "rerequest");
    return { url: url.toString() };
  });

export const exchangeFacebookPageOAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ code: z.string().min(1).max(4096), state: z.string().min(20).max(256) }).parse(input))
  .handler(async ({ data, context }) => {
    const { config, appId, appSecret, redirectUri } = await adminConfig(context.userId);
    const savedState = String(config.oauth_state || "");
    const createdAt = Date.parse(String(config.oauth_state_created_at || ""));
    if (!savedState || savedState !== data.state || !Number.isFinite(createdAt) || Date.now() - createdAt > 10 * 60_000) {
      throw new Error("Facebook authorization expired. Connect again.");
    }
    const tokenUrl = new URL(`${GRAPH}/oauth/access_token`);
    tokenUrl.searchParams.set("client_id", appId);
    tokenUrl.searchParams.set("client_secret", appSecret);
    tokenUrl.searchParams.set("redirect_uri", redirectUri);
    tokenUrl.searchParams.set("code", data.code);
    const tokenResponse = await fetch(tokenUrl);
    const tokenJson = await tokenResponse.json() as { access_token?: string; error?: { message?: string } };
    if (!tokenResponse.ok || !tokenJson.access_token) throw new Error(tokenJson.error?.message || "Facebook authorization code exchange failed.");
    const extendUrl = new URL(`${GRAPH}/oauth/access_token`);
    extendUrl.searchParams.set("grant_type", "fb_exchange_token");
    extendUrl.searchParams.set("client_id", appId);
    extendUrl.searchParams.set("client_secret", appSecret);
    extendUrl.searchParams.set("fb_exchange_token", tokenJson.access_token);
    const extendedResponse = await fetch(extendUrl);
    const extendedJson = await extendedResponse.json() as { access_token?: string };
    const userToken = extendedResponse.ok && extendedJson.access_token ? extendedJson.access_token : tokenJson.access_token;
    const allPages = await fetchManagedPages(userToken);
    const pages = allPages.filter((p) => p.id && p.name && p.access_token).map((p) => ({ id: p.id, name: p.name, picture: p.picture?.data?.url ?? null }));
    if (!pages.length) throw new Error("এই Facebook অ্যাকাউন্টে কোনো পরিচালনাযোগ্য Page পাওয়া যায়নি।");
    await saveConfig({ ...config, oauth_state: "", oauth_state_created_at: "", pending_user_access_token: userToken, pending_oauth_at: new Date().toISOString() });
    return { pages };
  });

export const completeFacebookPageOAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ pageId: z.string().min(1).max(100) }).parse(input))
  .handler(async ({ data, context }) => {
    const { config, appId, appSecret } = await adminConfig(context.userId);
    const pendingToken = String(config.pending_user_access_token || "");
    const pendingAt = Date.parse(String(config.pending_oauth_at || ""));
    if (!pendingToken || !Number.isFinite(pendingAt) || Date.now() - pendingAt > 10 * 60_000) throw new Error("Page selection expired. Connect Facebook again.");
    const allPages = await fetchManagedPages(pendingToken);
    const page = allPages.find((p) => p.id === data.pageId);
    if (!page?.access_token) throw new Error("Selected Page is not available to this Facebook account.");
    const subscribeUrl = new URL(`${GRAPH}/${encodeURIComponent(page.id)}/subscribed_apps`);
    subscribeUrl.searchParams.set("subscribed_fields", "messages,messaging_postbacks,messaging_optins,message_deliveries,message_reads,feed");
    subscribeUrl.searchParams.set("access_token", page.access_token);
    const subscribeResponse = await fetch(subscribeUrl, { method: "POST" });
    const subscribeJson = await subscribeResponse.json() as { success?: boolean; error?: { message?: string } };
    if (!subscribeResponse.ok || subscribeJson.success === false) throw new Error(subscribeJson.error?.message || "Page webhook subscription failed. Check Meta app permissions.");
    const verifyToken = String(config.verify_token || randomBytes(24).toString("hex"));
    const next: FbConfig = {
      ...config,
      app_id: appId,
      app_secret: appSecret,
      page_id: page.id,
      page_name: page.name,
      page_picture: page.picture?.data?.url ?? "",
      page_access_token: page.access_token,
      user_access_token: pendingToken,
      page_connected: true,
      page_connection_method: "oauth",
      verify_token: verifyToken,
      webhook_subscribed: true,
      pending_user_access_token: "",
      pending_oauth_at: "",
      oauth_state: "",
      oauth_state_created_at: "",
    };
    await saveConfig(next);
    return { connected: true, page: { id: page.id, name: page.name, picture: page.picture?.data?.url ?? null } };
  });

export const getFacebookPageConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { config } = await adminConfig(context.userId);
    return {
      connected: Boolean(config.page_connected && config.page_id && config.page_access_token),
      page: config.page_id ? { id: String(config.page_id), name: String(config.page_name || ""), picture: String(config.page_picture || "") } : null,
    };
  });
