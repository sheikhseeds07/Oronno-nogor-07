import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://oronnonogor.com",
  "https://www.oronnonogor.com",
  "https://sheikhseeds.com",
  "https://www.sheikhseeds.com",
]);
const allowedHosts = new Set(["oronnonogor.com","www.oronnonogor.com","sheikhseeds.com","www.sheikhseeds.com"]);
const allowedEvents = new Set(["PageView","ViewContent","Search","AddToCart","InitiateCheckout","Lead","Contact","Purchase"]);
const rate = new Map<string,{start:number;count:number}>();

function cors(req: Request) {
  const origin = req.headers.get("origin") || "";
  const headers: Record<string,string> = {
    "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods":"GET, POST, OPTIONS",
    "Vary":"Origin",
  };
  if (allowedOrigins.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
function reply(req: Request, body: unknown, status=200) {
  return new Response(JSON.stringify(body), {status,headers:{...cors(req),"Content-Type":"application/json","Cache-Control":"no-store"}});
}
function sha256(value:string) {
  return crypto.subtle.digest("SHA-256",new TextEncoder().encode(value.trim().toLowerCase()))
    .then(buf=>Array.from(new Uint8Array(buf)).map(x=>x.toString(16).padStart(2,"0")).join(""));
}
function normalizePhone(value:string) {
  const digits=value.replace(/\D/g,"");
  return digits.startsWith("880") ? "+"+digits : digits.startsWith("0") ? "+880"+digits.slice(1) : "+"+digits;
}

type TikTokIntegration = { config: Record<string, unknown>; enabled: boolean };
let integrationCache: { expiresAt: number; value: TikTokIntegration } | null = null;
let integrationRead: Promise<{ value: TikTokIntegration | null; error: unknown | null }> | null = null;

// Reuse the small server-side pixel configuration between warm Edge invocations.
// Settings changes become visible within at most five minutes; failed reads are never cached.
async function getTikTokIntegration(db: any) {
  const now = Date.now();
  if (integrationCache && integrationCache.expiresAt > now) {
    return { value: integrationCache.value, error: null };
  }
  if (!integrationRead) {
    integrationRead = db.from("integrations").select("config,is_active").eq("name","tiktok_pixel").maybeSingle()
      .then(({ data, error }: { data: any; error: unknown | null }) => {
        if (error) return { value: null, error };
        const value: TikTokIntegration = {
          config: (data?.config ?? {}) as Record<string, unknown>,
          enabled: data?.is_active === true,
        };
        integrationCache = { value, expiresAt: Date.now() + 300_000 };
        return { value, error: null };
      })
      .finally(() => { integrationRead = null; });
  }
  return integrationRead;
}

Deno.serve(async (req: Request) => {
  if (req.method==="OPTIONS") return new Response("ok",{headers:cors(req)});
  const url=Deno.env.get("SUPABASE_URL");
  const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!key) return reply(req,{ok:false,error:"server_database_key_missing"},503);
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {value:integration,error:dbError}=await getTikTokIntegration(db);
  if(dbError) return reply(req,{ok:false,error:"integration_read_failed"},503);
  const config=integration?.config ?? {};
  const enabled=integration?.enabled === true;
  const pixelId=typeof config.pixel_id==="string" ? config.pixel_id.trim() : "";
  const accessToken=typeof config.access_token==="string" ? config.access_token.trim() : "";
  const testEventCode=typeof config.test_event_code==="string" ? config.test_event_code.trim() : "";
  const ready=enabled&&!!pixelId&&!!accessToken;

  if(req.method==="GET") {
    if(new URL(req.url).searchParams.get("status")==="1") return reply(req,{
      enabled,pixel_id_present:!!pixelId,access_token_present:!!accessToken,
      test_event_code_present:!!testEventCode,server_events_ready:ready,
    });
    return reply(req,{pixel_id:enabled&&pixelId?pixelId:null,enabled:enabled&&!!pixelId});
  }
  if(req.method!=="POST") return reply(req,{ok:false,error:"method_not_allowed"},405);
  if(!ready) return reply(req,{ok:false,message:"TikTok server configuration is incomplete"},503);

  const origin=req.headers.get("origin")||"";
  if(origin&&!allowedOrigins.has(origin)) return reply(req,{ok:false,error:"origin_not_allowed"},403);
  let input:Record<string,unknown>;
  try { input=await req.json(); } catch { return reply(req,{ok:false,error:"invalid_json"},400); }
  // Requests reach this function through the site's Cloudflare Worker, so the
  // transport IP can be shared by every visitor. Scope limits by the trusted
  // server-forwarded visitor IP plus the browser/order external ID instead.
  const visitorIp=typeof input.clientIp==="string"&&input.clientIp.trim()
    ? input.clientIp.trim()
    : (req.headers.get("cf-connecting-ip")||req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()||"unknown");
  const externalId=typeof input.externalId==="string"&&input.externalId.trim()?input.externalId.trim():"";
  const rateKey=externalId?visitorIp+":"+externalId:visitorIp;
  const now=Date.now(),bucket=rate.get(rateKey);
  if(bucket&&now-bucket.start<60000&&bucket.count>=120) return reply(req,{ok:false,error:"rate_limited"},429);
  if(!bucket||now-bucket.start>=60000) rate.set(rateKey,{start:now,count:1}); else bucket.count++;
  if(rate.size>3000) for(const [k,v] of rate) if(now-v.start>60000) rate.delete(k);
  const event=typeof input.event==="string"?input.event:"";
  const eventId=typeof input.event_id==="string"?input.event_id:"";
  if(!allowedEvents.has(event)||eventId.length<8||eventId.length>200) return reply(req,{ok:false,error:"invalid_event"},400);
  const sourceUrl=typeof input.event_source_url==="string"?input.event_source_url:null;
  if(sourceUrl) {
    try { if(!allowedHosts.has(new URL(sourceUrl).hostname.toLowerCase())) return reply(req,{ok:false,error:"invalid_source"},400); }
    catch { return reply(req,{ok:false,error:"invalid_source"},400); }
  }
  const properties=(input.properties&&typeof input.properties==="object"&&!Array.isArray(input.properties)?input.properties:{}) as Record<string,unknown>;
  if(event==="Purchase") {
    const orderId=typeof properties.order_id==="string"?properties.order_id:eventId;
    const {data:order,error}=await db.from("orders")
      .select("id,total,source,marketing_source,originated_from_import,originated_from_incomplete")
      .eq("id",orderId).maybeSingle();
    if(error||!order) return reply(req,{ok:false,error:"purchase_order_not_found"},404);
    if(order.source!=="web"||order.marketing_source!=="tiktok_ads"||order.originated_from_import===true||order.originated_from_incomplete===true) {
      return reply(req,{ok:false,error:"purchase_order_not_attributed_to_tiktok_ads"},403);
    }
    const value=Number(properties.value);
    if(!Number.isFinite(value)||Math.abs(value-Number(order.total))>0.01) return reply(req,{ok:false,error:"purchase_value_mismatch"},400);
  }

  const current=Math.floor(Date.now()/1000);
  const supplied=Number(input.event_time);
  const eventTime=Number.isInteger(supplied)&&supplied<=current+60&&supplied>current-7*86400?supplied:current;
  const user:Record<string,unknown>={};
  const copyString=(key:string,max:number)=>{const v=input[key];if(typeof v==="string"&&v.length)user[key]=v.slice(0,max);};
  copyString("ttclid",1000);copyString("ttp",500);
  const clientIp=typeof input.clientIp==="string"?input.clientIp:(req.headers.get("cf-connecting-ip")||"");
  const userAgent=typeof input.userAgent==="string"?input.userAgent:(req.headers.get("user-agent")||"");
  if(clientIp) user.ip=clientIp;
  if(userAgent) user.user_agent=userAgent;
  if(typeof input.email==="string"&&input.email) user.email=await sha256(input.email);
  if(typeof input.phone==="string"&&input.phone) user.phone=await sha256(normalizePhone(input.phone));
  if(typeof input.externalId==="string"&&input.externalId) user.external_id=await sha256(input.externalId);
  const eventName=event==="Purchase"?"CompletePayment":event==="Lead"?"SubmitForm":event;
  const payload={
    event_source:"web",event_source_id:pixelId,
    data:[{event:eventName,event_id:eventId,event_time:eventTime,...(sourceUrl?{page:{url:sourceUrl}}:{}),user,...(Object.keys(properties).length?{properties}:{})}],
    ...(testEventCode?{test_event_code:testEventCode}:{})
  };
  try {
    const response=await fetch("https://business-api.tiktok.com/open_api/v1.3/event/track/",{
      method:"POST",headers:{"Content-Type":"application/json","Access-Token":accessToken},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)
    });
    const raw=await response.text();
    let result:{code?:number;message?:string;request_id?:string}={};
    try { result=JSON.parse(raw) as typeof result; } catch { /* non-JSON response from upstream or gateway */ }
    if(response.ok&&Number(result.code)===0) return reply(req,{ok:true,request_id:result.request_id??null});
    const rawPreview=raw.replace(/[ --]/g," ").replace(/\s+/g," ").trim().slice(0,700);
    const upstreamMessage=typeof result.message==="string"&&result.message.trim()?result.message.trim():(rawPreview||"No response body returned");
    const responseMeta={
      http_status:response.status,
      api_code:result.code??null,
      message:upstreamMessage.slice(0,700),
      request_id:result.request_id??null,
      response_content_type:response.headers.get("content-type"),
      response_server:response.headers.get("server"),
      response_via:response.headers.get("via"),
      response_location:response.headers.get("location"),
      response_cf_ray:response.headers.get("cf-ray"),
    };
    console.error("[tiktok-events] upstream_rejected",JSON.stringify(responseMeta));
    return reply(req,{
      ok:false,
      message:`TikTok API error ${result.code??response.status}: ${upstreamMessage}`,
      code:result.code??null,
      request_id:result.request_id??null,
      upstream: {
        content_type:responseMeta.response_content_type,
        server:responseMeta.response_server,
        via:responseMeta.response_via,
        location:responseMeta.response_location,
        cf_ray:responseMeta.response_cf_ray,
      },
    },502);
  } catch (error) {
    const message=error instanceof Error?error.message:"Unknown network error";
    console.error("[tiktok-events] upstream_request_failed",message.slice(0,300));
    return reply(req,{ok:false,message:`TikTok Events API request failed: ${message.slice(0,200)}`},502);
  }
});
