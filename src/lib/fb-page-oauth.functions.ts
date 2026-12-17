import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "crypto";
import { z } from "zod";
import { requireSupabaseAuth } from "@/lib/personal-supabase/auth-middleware";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { assertIsSuperAdmin } from "@/lib/_admin-guard.server";
const GRAPH = "https://graph.facebook.com/v27.0";
const TARGET_META_APP_ID = "2285540558972707";

export const saveMetaMessageAiAppSecret = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ appSecret: z.string().trim().min(20).max(256) }).parse(input))
  .handler(async ({ data, context }) => {
    const { config } = await adminConfig(context.userId);
    const appAccessToken = `${TARGET_META_APP_ID}|${data.appSecret.trim()}`;
    const verifyUrl = new URL(`https://graph.facebook.com/v27.0/${TARGET_META_APP_ID}`);
    verifyUrl.searchParams.set("fields", "id,name");
    verifyUrl.searchParams.set("access_token", appAccessToken);
    const response = await fetch(verifyUrl);
    const result = await response.json() as { id?: string; name?: string; error?: { message?: string } };
    if (!response.ok || result.id !== TARGET_META_APP_ID) {
      throw new Error(result.error?.message || "এই App Secret Sheikh Seeds Message AI অ্যাপের নয় বা সঠিক নয়।");
    }
    await saveConfig({
      ...config,
      app_id: TARGET_META_APP_ID,
      app_secret: data.appSecret.trim(),
      app_name: result.name || "Sheikh Seeds Message AI",
      app_credentials_checked_at: new Date().toISOString(),
    });
    return { saved: true, appId: TARGET_META_APP_ID, appName: result.name || "Sheikh Seeds Message AI" };
  });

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

export const connectFacebookPageWithToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ pageAccessToken: z.string().trim().min(30).max(4096) }).parse(input))
  .handler(async ({ data, context }) => {
    const { config, appId, appSecret } = await adminConfig(context.userId);
    const suppliedToken = data.pageAccessToken.trim();

    const debugUrl = new URL(`${GRAPH}/debug_token`);
    debugUrl.searchParams.set("input_token", suppliedToken);
    debugUrl.searchParams.set("access_token", `${appId}|${appSecret}`);
    const debugResponse = await fetch(debugUrl);
    const debug = await debugResponse.json() as { data?: { is_valid?: boolean; type?: string; app_id?: string; scopes?: string[]; granular_scopes?: Array<{ scope: string }> }; error?: { message?: string } };
    if (!debugResponse.ok || !debug.data?.is_valid) {
      throw new Error(debug.error?.message || "Token অবৈধ, মেয়াদোত্তীর্ণ, অথবা এই Meta App-এর সঙ্গে মেলে না।");
    }
    if (debug.data.app_id && debug.data.app_id !== appId) {
      throw new Error("Token অন্য Meta App দিয়ে তৈরি। Sheikh Seeds Message AI অ্যাপের Token দিন।");
    }

    const granted = new Set([...(debug.data.scopes ?? []), ...(debug.data.granular_scopes ?? []).map((item) => item.scope)]);
    const required = ["pages_messaging", "pages_manage_metadata", "pages_read_engagement", "pages_manage_engagement", "pages_read_user_content"];
    const permissions = Object.fromEntries(required.map((permission) => [permission, granted.has(permission)]));

    // Accept either a Page token or a User token. For User tokens, resolve the
    // actual managed Page and its Page token instead of saving the user's profile.
    const profileUrl = new URL(`${GRAPH}/me`);
    profileUrl.searchParams.set("fields", "id,name,picture");
    profileUrl.searchParams.set("access_token", suppliedToken);
    const profileResponse = await fetch(profileUrl);
    const profile = await profileResponse.json() as { id?: string; name?: string; picture?: { data?: { url?: string } }; error?: { message?: string } };
    if (!profileResponse.ok || !profile.id) {
      throw new Error(profile.error?.message || "এই Token দিয়ে Facebook account শনাক্ত করা যায়নি।");
    }

    let page: { id: string; name: string; access_token: string; picture?: { data?: { url?: string } } } | undefined;
    let pageToken = suppliedToken;
    let pageProfile = profile;
    const pagesResponse = await fetch(new URL(`${GRAPH}/me/accounts?fields=id,name,picture,access_token&limit=100&access_token=${encodeURIComponent(suppliedToken)}`));
    const pagesJson = await pagesResponse.json() as { data?: Array<{ id: string; name: string; access_token?: string; picture?: { data?: { url?: string } } }>; error?: { message?: string } };
    if (pagesResponse.ok && pagesJson.data?.length) {
      const available = pagesJson.data.filter((item) => item.id && item.name && item.access_token);
      if (available.length !== 1) {
        throw new Error(available.length
          ? "এই User Token-এ একাধিক Page পাওয়া গেছে। সঠিক Page বেছে নিতে নিচের Facebook Connect অপশন ব্যবহার করুন।"
          : "এই অ্যাকাউন্টে প্রয়োজনীয় Page Access Token পাওয়া যায়নি।");
      }
      page = available[0];
      pageToken = page.access_token!;
      pageProfile = { id: page.id, name: page.name, picture: page.picture };
    } else {
      // A genuine Page token resolves /me directly to the Page itself.
      if (pagesJson.error && debug.data.type?.toUpperCase() === "USER") {
        throw new Error(pagesJson.error.message || "User Token-এ pages_show_list permission নেই।");
      }
      page = { id: profile.id, name: profile.name || "", access_token: suppliedToken, picture: profile.picture };
    }

    if (!page?.id || !page.name) throw new Error("Facebook Page-এর নাম ও পরিচিতি পাওয়া যায়নি।");
    const subscribeUrl = new URL(`${GRAPH}/${encodeURIComponent(page.id)}/subscribed_apps`);
    subscribeUrl.searchParams.set("subscribed_fields", "messages,messaging_postbacks,messaging_optins,message_deliveries,message_reads,feed");
    subscribeUrl.searchParams.set("access_token", pageToken);
    const subscribeResponse = await fetch(subscribeUrl, { method: "POST" });
    const subscribeJson = await subscribeResponse.json() as { success?: boolean; error?: { message?: string } };
    const webhookSubscribed = subscribeResponse.ok && subscribeJson.success !== false;
    const verifyToken = String(config.verify_token || randomBytes(24).toString("hex"));
    const next: FbConfig = {
      ...config,
      app_id: appId,
      app_secret: appSecret,
      page_id: page.id,
      page_name: page.name,
      page_picture: page.picture?.data?.url ?? "",
      page_access_token: pageToken,
      user_access_token: debug.data.type?.toUpperCase() === "USER" ? suppliedToken : "",
      page_connected: true,
      page_connection_method: "manual",
      verify_token: verifyToken,
      webhook_subscribed: webhookSubscribed,
      token_permissions: permissions,
      token_checked_at: new Date().toISOString(),
      pending_user_access_token: "",
      pending_oauth_at: "",
      oauth_state: "",
      oauth_state_created_at: "",
    };
    await saveConfig(next);
    return {
      connected: true,
      page: { id: page.id, name: page.name, picture: page.picture?.data?.url ?? null },
      permissions,
      webhookSubscribed,
      webhookError: webhookSubscribed ? null : subscribeJson.error?.message || "Webhook subscription failed; check pages_manage_metadata permission.",
    };
  });

export const diagnoseAndRepairFacebookWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { config, appId, appSecret } = await adminConfig(context.userId);
    const pageId = String(config.page_id || "");
    const pageToken = String(config.page_access_token || "");
    const verifyToken = String(config.verify_token || "");
    if (!pageId || !pageToken || !verifyToken) throw new Error("Facebook Page token বা Verify Token server config-এ নেই।");

    const appAccessToken = `${appId}|${appSecret}`;
    const callbackUrl = "https://oronnonogor.com/api/public/fb-webhook";
    const required = ["messages", "messaging_postbacks"];
    const readPage = async () => {
      const url = new URL(`${GRAPH}/${encodeURIComponent(pageId)}/subscribed_apps`);
      url.searchParams.set("access_token", pageToken);
      const response = await fetch(url);
      const json = await response.json() as { data?: Array<{ id?: string; name?: string; subscribed_fields?: string[] }>; error?: { message?: string; code?: number } };
      if (!response.ok) throw new Error(`Page subscription read failed [${response.status}]: ${json.error?.message || "Meta API error"}`);
      const app = (json.data ?? []).find((item) => item.id === appId);
      return { subscribed: Boolean(app), fields: app?.subscribed_fields ?? [] };
    };
    const readApp = async () => {
      const url = new URL(`${GRAPH}/${encodeURIComponent(appId)}/subscriptions`);
      url.searchParams.set("access_token", appAccessToken);
      const response = await fetch(url);
      const json = await response.json() as { data?: Array<{ object?: string; callback_url?: string; active?: boolean; fields?: Array<{ name?: string } | string> }>; error?: { message?: string; code?: number } };
      if (!response.ok) throw new Error(`App subscription read failed [${response.status}]: ${json.error?.message || "Meta API error"}`);
      const page = (json.data ?? []).find((item) => item.object === "page");
      const fields = (page?.fields ?? []).map((field) => typeof field === "string" ? field : String(field.name || ""));
      return { active: Boolean(page?.active), callbackUrl: page?.callback_url ?? "", fields };
    };
    const hasRequired = (fields: string[]) => required.every((field) => fields.includes(field));

    let pageStatus = await readPage();
    let appStatus = await readApp();
    const repaired: string[] = [];

    if (!appStatus.active || appStatus.callbackUrl !== callbackUrl || !hasRequired(appStatus.fields)) {
      const body = new URLSearchParams({
        object: "page",
        callback_url: callbackUrl,
        fields: required.join(","),
        verify_token: verifyToken,
        include_values: "true",
        access_token: appAccessToken,
      });
      const response = await fetch(`${GRAPH}/${encodeURIComponent(appId)}/subscriptions`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });
      const json = await response.json() as { success?: boolean; error?: { message?: string } };
      if (!response.ok || json.success === false) throw new Error(`App webhook repair failed [${response.status}]: ${json.error?.message || "Meta rejected subscription; verify token/callback"}`);
      repaired.push("app");
    }

    if (!pageStatus.subscribed || !hasRequired(pageStatus.fields)) {
      const url = new URL(`${GRAPH}/${encodeURIComponent(pageId)}/subscribed_apps`);
      url.searchParams.set("access_token", pageToken);
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ subscribed_fields: required.join(",") }),
      });
      const json = await response.json() as { success?: boolean; error?: { message?: string } };
      if (!response.ok || json.success === false) throw new Error(`Page webhook repair failed [${response.status}]: ${json.error?.message || "Meta rejected Page subscription"}`);
      repaired.push("page");
    }

    pageStatus = await readPage();
    appStatus = await readApp();
    return {
      ok: appStatus.active && appStatus.callbackUrl === callbackUrl && hasRequired(appStatus.fields) && pageStatus.subscribed && hasRequired(pageStatus.fields),
      repaired,
      app: { active: appStatus.active, callbackMatches: appStatus.callbackUrl === callbackUrl, fields: appStatus.fields },
      page: { subscribed: pageStatus.subscribed, fields: pageStatus.fields },
    };
  });

export const getFacebookPageConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { config } = await adminConfig(context.userId);
    return {
      connected: Boolean(config.page_connected && config.page_id && config.page_access_token),
      page: config.page_id ? { id: String(config.page_id), name: String(config.page_name || ""), picture: String(config.page_picture || "") } : null,
      permissions: (config.token_permissions && typeof config.token_permissions === "object" ? config.token_permissions : {}) as Record<string, boolean>,
      webhookSubscribed: Boolean(config.webhook_subscribed),
    };
  });
