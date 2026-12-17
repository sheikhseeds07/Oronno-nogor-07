import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { normalizeDeliveryRules, type DeliveryRule } from "@/lib/delivery-rules";
import { LIVE_SUPABASE_PUBLISHABLE_KEY, LIVE_SUPABASE_URL } from "@/integrations/supabase/public-env";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const ADDRESS_DEFAULT_MODEL = "gemini-3.8-flash";

// Keep resolver credentials and verified locations warm in each Worker isolate.
let addressConfigCache: { apiKey: string; model: string; expiresAt: number } | null = null;
const addressResultCache = new Map<string, { result: { district: string; thana: string; division: string; matchedLocality: string; confidence: "HIGH" }; expiresAt: number }>();
const addressInFlight = new Map<string, Promise<{ district: string; thana: string; division: string; matchedLocality: string; confidence: "HIGH" } | null>>();
const ADDRESS_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
function normalizeAddressKey(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("bn").replace(/[\\s,，.。-]+/g, " ").trim();
}
type Msg = { role: "user" | "model"; parts: any[] };
type MediaInput = { mediaType: string; data: string; name?: string };
type ProductResult = { id: string; name: string; price: number; sale_price: number | null; stock: number; slug: string; short_description: string | null; images: string[] | null };

const CONFIG_TTL_MS = 5 * 60_000;
let configCache: { apiKey: string; model: string; expiresAt: number } | null = null;
let messengerConfigCache: { apiKey: string; model: string; expiresAt: number } | null = null;

async function getMessengerGeminiConfig() {
  if (messengerConfigCache && messengerConfigCache.expiresAt > Date.now()) return messengerConfigCache;
  const { data, error } = await supabaseAdmin.from("integrations").select("config,is_active").eq("name", "gemini_address_resolver").maybeSingle();
  if (error) throw new Error(error.message);
  const settings = (data?.config ?? {}) as { api_key?: string; model?: string };
  const apiKey = String(settings.api_key ?? "");
  if (!data?.is_active || !apiKey) throw new Error("All APIs-এর Gemini AI সংযুক্ত বা চালু নেই।");
  messengerConfigCache = { apiKey, model: String(settings.model || DEFAULT_MODEL), expiresAt: Date.now() + CONFIG_TTL_MS };
  return messengerConfigCache;
}
let shopCache: {
  value: { name: string; phone: string; address: string; tagline: string; rules: DeliveryRule[] };
  expiresAt: number;
} | null = null;

async function getConfig() {
  if (configCache && configCache.expiresAt > Date.now()) return configCache;
  let model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  let apiKey = process.env.GEMINI_API_KEY || "";
  try {
    const { data } = await supabaseAdmin.from("site_ai_settings").select("model,api_key").limit(1).maybeSingle();
    if (data?.model) model = String(data.model);
    if (data?.api_key) apiKey = String(data.api_key);
  } catch {
    // Fall back to server env / Supabase Edge Function when settings are unavailable.
  }
  if (/^gemini-(1\.5|2\.0)/.test(model)) model = DEFAULT_MODEL;
  configCache = { apiKey, model, expiresAt: Date.now() + CONFIG_TTL_MS };
  return configCache;
}

function aiEndpoint() {
  // Website AI is configured in the canonical production Supabase project.
  // Do not use host-level SUPABASE_URL overrides here: stale Cloudflare env
  // values can point this chat at a paused/old project and surface 530 errors.
  return `${LIVE_SUPABASE_URL.replace(/\/$/, "")}/functions/v1/website-ai-chat`;
}

async function callGemini(body: Record<string, unknown>, config: { apiKey: string; model: string }) {
  const requestedModel = String(body.model || config.model || DEFAULT_MODEL);

  // Fast path: the Cloudflare server already runs in a trusted environment, so
  // call Gemini directly with the server-only key and skip an extra Edge Function hop.
  if (config.apiKey) {
    const { model: _model, ...payload } = body;
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(requestedModel)}:generateContent?key=${encodeURIComponent(config.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    const json: any = await response.json().catch(() => null);
    if (!response.ok) throw new Error(json?.error?.message || json?.error || `Gemini API ${response.status}`);
    return json;
  }

  // Fallback keeps existing deployments working if the key is intentionally held
  // only by the Supabase Edge Function.
  const key = LIVE_SUPABASE_PUBLISHABLE_KEY;
  const response = await fetch(aiEndpoint(), {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key },
    body: JSON.stringify(body),
  });
  const json: any = await response.json().catch(() => null);
  if (!response.ok) throw new Error(json?.error || `AI service ${response.status}`);
  return json;
}

async function shopContext() {
  if (shopCache && shopCache.expiresAt > Date.now()) return shopCache.value;
  const { data } = await supabaseAdmin.from("site_settings").select("settings").limit(1).maybeSingle();
  const s = (data?.settings as Record<string, unknown> | null) ?? {};
  const value = {
    name: String(s.site_name || "Sheikh Seeds"),
    phone: String(s.contact_phone || s.phone || "+8809644553383"),
    address: String(s.address || ""),
    tagline: String(s.tagline || "দেশী ও বিদেশী বীজের বিশ্বস্ত প্রতিষ্ঠান"),
    rules: normalizeDeliveryRules(s.delivery_rules) as DeliveryRule[],
  };
  shopCache = { value, expiresAt: Date.now() + CONFIG_TTL_MS };
  return value;
}

async function searchProducts(query: string) {
  const q = query.trim();
  const { data } = await supabaseAdmin.from("products").select("id,name,price,sale_price,stock,slug,short_description,images").eq("is_active", true).ilike("name", `%${q}%`).limit(10);
  if (data?.length) return data;
  const { data: fallback } = await supabaseAdmin.from("products").select("id,name,price,sale_price,stock,slug,short_description,images").eq("is_active", true).order("is_featured", { ascending: false }).limit(10);
  return fallback ?? [];
}

export async function generateGeminiWebReply(input: {
  incoming: string;
  history: { direction: string; text: string | null }[];
  attachments?: MediaInput[];
  api?: "website" | "messenger";
  systemPrompt?: string;
}) {
  const [config, shop] = await Promise.all([
    input.api === "messenger" ? getMessengerGeminiConfig() : getConfig(),
    shopContext(),
  ]);
  const { model } = config;
  const history = input.history.slice(-6).filter((m) => m.text);
  let messages: Msg[] = history.map((m) => ({ role: m.direction === "in" ? "user" : "model", parts: [{ text: m.text ?? "" }] }));
  const userParts: any[] = [];
  if (input.incoming) userParts.push({ text: input.incoming });
  for (const attachment of input.attachments ?? []) userParts.push({ inlineData: { mimeType: attachment.mediaType, data: attachment.data } });
  messages.push({ role: "user", parts: userParts });
  const combined = [...history.map((m) => m.text || ""), input.incoming].join(" ").toLowerCase();
  const system = `${input.api === "messenger"
    ? `আপনি ${shop.name}-এর Facebook Messenger সহকারী। সহজ, স্বাভাবিক বাংলায় ১-৩টি ছোট বাক্যে উত্তর দিন। পণ্যের দাম/স্টক অনুমান করবেন না; প্রয়োজনে search_products ব্যবহার করুন। Messenger-এ product card নেই, তাই পণ্যের নাম, দাম ও স্টক সরাসরি উত্তরে দিন। কোনো অর্ডার নেবেন, তৈরি করবেন বা সম্পন্ন হয়েছে বলবেন না। ব্যবসা: ${shop.tagline}; ফোন: ${shop.phone}; ঠিকানা: ${shop.address || "ফোনে যোগাযোগ করতে বলুন"}। Delivery rules: ${JSON.stringify(shop.rules)}.`
    : `আপনি ${shop.name}-এর ওয়েবসাইটের তথ্য সহকারী ও কৃষি সহকারী। উত্তর হবে সরাসরি, সহজ বাংলা, সাধারণত ১-৩টি ছোট বাক্য। অপ্রয়োজনীয় ভূমিকা/পুনরাবৃত্তি নয়। ছবি দেখে রোগ নিশ্চিত দাবি করবেন না; সম্ভাবনা ও নিরাপদ করণীয় বলবেন। ব্যবসা: ${shop.tagline}; ফোন: ${shop.phone}; ঠিকানা: ${shop.address || "ফোনে যোগাযোগ করতে বলুন"}। দাম/স্টক অনুমান নয়—প্রয়োজনে search_products ব্যবহার করুন। Delivery rules: ${JSON.stringify(shop.rules)}। COD ও ডেলিভারি সম্পর্কিত তথ্য জানাতে পারবেন।

কঠোর নিয়ম: এই chat-এর ভেতরে কোনো অর্ডার নেবেন না এবং অর্ডার তৈরি/কনফার্ম করবেন না। কাস্টমারের নাম, ফোন নম্বর বা পূর্ণ ঠিকানা নিয়ে checkout করবেন না। কাস্টমার অর্ডার করতে চাইলে সংশ্লিষ্ট পণ্যের product card দেখান এবং বলুন card-এ ক্লিক করে সাইট থেকেই অর্ডার করতে পারবেন। কাস্টমার কোনো নির্দিষ্ট পণ্য/বীজ/সার/কীটনাশক/টুল সম্পর্কে জানতে চাইলে আগে search_products দিয়ে পণ্য খুঁজে product card দেখান, তারপর সংক্ষেপে প্রয়োজনীয় তথ্য দিন। কোনো অর্ডার সম্পন্ন হয়েছে এমন দাবি করবেন না।`
  }${input.systemPrompt ? `\n\nঅতিরিক্ত নির্দেশনা:\n${input.systemPrompt}` : ""}`;

কঠোর নিয়ম: এই chat-এর ভেতরে কোনো অর্ডার নেবেন না এবং অর্ডার তৈরি/কনফার্ম করবেন না। কাস্টমারের নাম, ফোন নম্বর বা পূর্ণ ঠিকানা নিয়ে checkout করবেন না। কাস্টমার অর্ডার করতে চাইলে সংশ্লিষ্ট পণ্যের product card দেখান এবং বলুন card-এ ক্লিক করে সাইট থেকেই অর্ডার করতে পারবেন। কাস্টমার কোনো নির্দিষ্ট পণ্য/বীজ/সার/কীটনাশক/টুল সম্পর্কে জানতে চাইলে আগে search_products দিয়ে পণ্য খুঁজে product card দেখান, তারপর সংক্ষেপে প্রয়োজনীয় তথ্য দিন। কোনো অর্ডার সম্পন্ন হয়েছে এমন দাবি করবেন না।${input.systemPrompt ? `\\n\\nঅতিরিক্ত নির্দেশনা:\\n${input.systemPrompt}` : ""}`;
  // Only product search is exposed. Checkout stays on the normal website product page.
  const declarations: any[] = [{
    name: "search_products",
    description: "শপের active products খুঁজে product card-এর জন্য নাম, দাম, stock, slug, image ও সংক্ষিপ্ত তথ্য ফেরত দিন",
    parameters: {
      type: "OBJECT",
      properties: { query: { type: "STRING" } },
      required: ["query"]
    }
  }];
  const shownProducts = new Map<string, ProductResult>();
  for (let round = 0; round < 4; round++) {
    const json = await callGemini({
      model,
      systemInstruction: { parts: [{ text: system }] },
      contents: messages,
      ...(declarations.length ? { tools: [{ functionDeclarations: declarations }] } : {}),
      generationConfig: { maxOutputTokens: 320 },
    }, config);
    const parts: any[] = json?.candidates?.[0]?.content?.parts ?? [];
    const calls = parts.filter((p: any) => p.functionCall);
    if (!calls.length) return { text: String(parts.find((p: any) => p.text)?.text || "").trim(), products: [...shownProducts.values()].slice(0, 6), orderId: null, invoiceNo: null, needsHuman: false };
    messages.push({ role: "model", parts });
    for (const p of calls) {
      const name = p.functionCall.name;
      const args = p.functionCall.args ?? {};
      const raw = name === "search_products" ? await searchProducts(String(args.query || "")) : { error: "এই মুহূর্তে এই কাজটি অনুমোদিত নয়" };
      if (name === "search_products" && Array.isArray(raw)) for (const product of raw as ProductResult[]) shownProducts.set(product.id, product);
      // Gemini requires functionResponse.response to be an object, never a bare array.
      const result = Array.isArray(raw) ? { products: raw } : raw;
      const fr: any = { name, response: result };
      if (p.functionCall.id) fr.id = p.functionCall.id;
      messages.push({ role: "user", parts: [{ functionResponse: fr }] });
    }
  }
  throw new Error("AI response loop exceeded");
}


const BANGLADESH_DISTRICTS = new Set(["Bandarban","Barguna","Barishal","Bhola","Bogura","Brahmanbaria","Chandpur","Chattogram","Chuadanga","Cox's Bazar","Cumilla","Dhaka","Dinajpur","Faridpur","Feni","Gaibandha","Gazipur","Gopalganj","Habiganj","Jamalpur","Jashore","Jhalokati","Jhenaidah","Joypurhat","Khagrachhari","Khulna","Kishoreganj","Kurigram","Kushtia","Lakshmipur","Lalmonirhat","Madaripur","Magura","Manikganj","Meherpur","Moulvibazar","Munshiganj","Mymensingh","Naogaon","Narail","Narayanganj","Narsingdi","Natore","Netrokona","Nilphamari","Noakhali","Pabna","Panchagarh","Patuakhali","Pirojpur","Rajbari","Rajshahi","Rangamati","Rangpur","Satkhira","Shariatpur","Sherpur","Sirajganj","Sunamganj","Sylhet","Tangail","Thakurgaon"].map((name) => name.toLocaleLowerCase()));

/** Resolve Bangla/Banglish village and bazar addresses using the existing server-side Gemini key. */

async function getAddressGeminiConfig() {
  if (addressConfigCache && addressConfigCache.expiresAt > Date.now()) return addressConfigCache;
  const { data, error } = await supabaseAdmin.from("integrations").select("config,is_active").eq("name", "gemini_address_resolver").maybeSingle();
  if (error) throw new Error(error.message);
  const cfg = (data?.config ?? {}) as { api_key?: string; model?: string };
  const apiKey = String(cfg.api_key ?? "");
  if (!data?.is_active || !apiKey) throw new Error("All API → Gemini AI থেকে API Key সংযুক্ত ও সেভ করুন");
  addressConfigCache = { apiKey, model: ADDRESS_DEFAULT_MODEL, expiresAt: Date.now() + 5 * 60_000 };
  return addressConfigCache;
}

// Address resolution uses a short fallback chain so temporary model overload
// does not make the admin retry manually. Keep each attempt bounded by the UI's
// 12-second request timeout and retry only transient capacity/server failures.
async function callAddressGemini(contents: unknown[], config: { apiKey: string; model: string }) {
  const models = [...new Set([config.model, "gemini-3.5-flash", "gemini-3.5-flash-lite"])];
  let lastError = "Gemini API temporarily unavailable";
  for (const model of models) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(5_000),
          body: JSON.stringify({
            contents,
            generationConfig: { maxOutputTokens: 120, thinkingConfig: { thinkingLevel: "LOW" } },
          }),
        },
      );
      const json: any = await response.json().catch(() => null);
      if (response.ok) return json;
      lastError = json?.error?.message || `Gemini API ${response.status}`;
      if (![408, 429, 500, 502, 503, 504].includes(response.status)) break;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(lastError);
}

export async function testGeminiAddressConnection() {
  const config = await getAddressGeminiConfig();
  const response = await callGemini({
    model: config.model,
    contents: [{ role: "user", parts: [{ text: "Reply with exactly: GEMINI_ADDRESS_API_OK" }] }],
    generationConfig: { temperature: 0, maxOutputTokens: 20 },
  }, config);
  const answer = String((response?.candidates?.[0]?.content?.parts ?? []).find((p: any) => p.text)?.text || "").trim();
  if (!answer) throw new Error("Gemini API থেকে কোনো উত্তর আসেনি");
  return { ok: true, message: "Gemini API সংযোগ সফল — " + config.model + " (" + answer.slice(0, 60) + ")" };
}

/** Resolve Bangla/Banglish village and bazar addresses using the dedicated All API Gemini key. */
export async function resolveBangladeshAddressWithGemini(address: string) {
  const query = address.trim();
  if (!query) return null;
  const key = normalizeAddressKey(query);
  const cached = addressResultCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.result;
  const pending = addressInFlight.get(key);
  if (pending) return pending;

  const task = (async () => {
    const config = await getAddressGeminiConfig();
    const prompt = [
      "বাংলাদেশের নিচের ডেলিভারি ঠিকানা থেকে সঠিক জেলা ও উপজেলা/থানা শনাক্ত করুন। ঠিকানাটি বাংলা বা Banglish-এ গ্রাম, বাজার, ইউনিয়ন, পোস্ট অফিস বা ল্যান্ডমার্ক হতে পারে।",
      "স্থানীয় নামের সঙ্গে ইউনিয়ন, পাশের এলাকা ও প্রশাসনিক সীমানা মিলিয়ে দেখুন; একই নামের প্রথম ফল বেছে নেবেন না।",
      "district ও upazila ফিল্ডে canonical English নাম দিন; district_bn ও upazila_bn-এ অবশ্যই একই নামের শুদ্ধ বাংলা বানান দিন। matched_locality_bn-এ ঠিকানায় থাকা গ্রাম/বাজার/এলাকার নামের বাংলা রূপ দিন; নিশ্চিত না হলে খালি রাখুন।",
      "শুধু স্পষ্টভাবে মিলে গেলে HIGH দিন। JSON ছাড়া অন্য কিছু লিখবেন না।",
      "ঠিকানা: " + query,
    ].join("\n");
    const response = await callAddressGemini(
      [{ role: "user", parts: [{ text: prompt }] }],
      config,
    );
    const responseText = (response?.candidates?.[0]?.content?.parts ?? []).find((part: any) => typeof part.text === "string")?.text;
    if (!responseText) return null;
    let result: any;
    // Gemini may wrap valid JSON in Markdown fences or add a short preamble.
    // Extract the first JSON object instead of treating formatting as a failed lookup.
    const cleaned = responseText.replace(/\`\`\`(?:json)?/gi, "").trim();
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    try { result = JSON.parse(jsonMatch?.[0] ?? cleaned); } catch { return null; }
    const districtEnglish = String(result.district ?? result.district_name ?? result.zila ?? "").trim();
    const districtBangla = String(result.district_bn ?? result.district_bangla ?? "").trim();
    const thanaBangla = String(result.upazila_bn ?? result.thana_bn ?? result.thana_bangla ?? "").trim();
    const district = districtBangla;
    const thana = thanaBangla;
    const confidence = String(result.confidence ?? result.certainty ?? "").trim().toUpperCase();
    if (confidence !== "HIGH" || !thana || !BANGLADESH_DISTRICTS.has(districtEnglish.toLocaleLowerCase()) || thana.toLocaleLowerCase() === district.toLocaleLowerCase()) return null;
    const verified = { district, thana, districtEnglish, thanaEnglish: String(result.upazila ?? result.thana ?? result.upazila_name ?? result.police_station ?? "").trim(), matchedLocalityBangla: String(result.matched_locality_bn ?? "").trim(), matchedLocalityEnglish: String(result.matched_locality ?? "").trim(), division: String(result.division ?? "").trim(), confidence: "HIGH" as const };
    addressResultCache.set(key, { result: verified, expiresAt: Date.now() + ADDRESS_CACHE_TTL_MS });
    if (addressResultCache.size > 1000) {
      const oldestKey = addressResultCache.keys().next().value;
      if (oldestKey) addressResultCache.delete(oldestKey);
    }
    return verified;
  })();
  addressInFlight.set(key, task);
  try { return await task; } finally { addressInFlight.delete(key); }
}
