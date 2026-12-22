import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://oronnonogor.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const allowedEvents = new Set(["PageView","ViewContent","Search","AddToCart","InitiateCheckout","Lead","Contact","AddToWishlist","CompleteRegistration","Purchase"]);
const allowedHosts = new Set(["oronnonogor.com","www.oronnonogor.com","sheikhseeds.com","www.sheikhseeds.com"]);
const rate = new Map<string, { start: number; count: number }>();

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type":"application/json", "Cache-Control":"no-store" } });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const statusRequest = req.method === "GET" && new URL(req.url).searchParams.get("action") === "status";
  if (req.method !== "POST" && !statusRequest) return response({ ok:false },405);

  const url=Deno.env.get("SUPABASE_URL"), key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!key) return response({ok:false,error:"server_not_configured"},503);
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});

  // Public-safe readiness only. The access token remains inside Supabase and is never returned.
  // This replaces the intentionally non-public SECURITY DEFINER status RPC for storefront SSR.
  if (statusRequest) {
    const {data:row,error}=await db.from("integrations").select("config,is_active").eq("name","facebook_capi").maybeSingle();
    if (error) return response({ok:false,error:"status_unavailable"},503);
    const config=(row?.config ?? {}) as Record<string,unknown>;
    const pixelId=typeof config.pixel_id==="string" ? config.pixel_id.trim() : typeof config.pixelId==="string" ? config.pixelId.trim() : "";
    const accessToken=[config.access_token,config.accessToken,config.conversion_api_access_token,config.conversions_api_access_token,config.capi_access_token]
      .find((value)=>typeof value==="string"&&value.trim()) as string | undefined;
    const testCode=typeof config.test_event_code==="string" ? config.test_event_code.trim() : typeof config.testEventCode==="string" ? config.testEventCode.trim() : "";
    const enabled=row?.is_active===true;
    return new Response(JSON.stringify({
      enabled,pixel_id:pixelId||null,access_token_present:!!accessToken,
      test_event_code_present:!!testCode,server_events_ready:enabled&&!!pixelId&&!!accessToken,
    }),{status:200,headers:{...corsHeaders,"Content-Type":"application/json","Cache-Control":"public, max-age=900"}});
  }

  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const now = Date.now(), bucket = rate.get(ip);
  if (bucket && now - bucket.start < 60_000 && bucket.count >= 40) return response({ ok:false,error:"rate_limited" },429);
  if (!bucket || now - bucket.start >= 60_000) rate.set(ip,{start:now,count:1}); else bucket.count++;

  let body:any;
  try { body=await req.json(); } catch { return response({ok:false,error:"invalid_json"},400); }
  const event=body?.data?.[0];
  if (!Array.isArray(body?.data)||body.data.length!==1||!event||!allowedEvents.has(event.event_name)
    ||typeof event.event_id!=="string"||event.event_id.length<8||event.event_id.length>200||event.action_source!=="website") {
    return response({ok:false,error:"invalid_event"},400);
  }
  if (event.event_source_url) {
    try {
      const sourceUrl=new URL(event.event_source_url);
      if(!allowedHosts.has(sourceUrl.hostname.toLowerCase())||sourceUrl.searchParams.get("admin_preview")==="1") return response({ok:false,error:"invalid_source"},400);
    } catch { return response({ok:false,error:"invalid_source"},400); }
  }

  if(event.event_name==="Purchase") {
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(event.event_id)) return response({ok:false,error:"invalid_order_id"},400);
    const {data:order,error}=await db.from("orders")
      .select("id,total,source,marketing_source,originated_from_import,originated_from_incomplete")
      .eq("id",event.event_id).maybeSingle();
    if(error||!order) return response({ok:false,error:"order_not_found"},404);
    // Every real web order sends a server Purchase (no marketing-source gate,
    // matching the browser Purchase); imports/incomplete-origin orders never do.
    if(order.source!=="web"||order.originated_from_import===true||order.originated_from_incomplete===true) {
      return response({ok:false,error:"order_not_eligible_for_purchase"},403);
    }
    const value=Number(event.custom_data?.value);
    if(!Number.isFinite(value)||Math.abs(value-Number(order.total))>0.01) return response({ok:false,error:"order_value_mismatch"},400);
  }

  // A test marker is accepted only for AddToCart. The actual test_event_code is
  // loaded server-side from the saved integration and never exposed to browsers.
  // Normal production events and all Purchase events remain untouched.
  let dispatchBody: Record<string, unknown> = { data: body.data };
  if (body?.test_mode === true) {
    if (event.event_name !== "AddToCart") return response({ok:false,error:"test_mode_addtocart_only"},400);
    const {data:integration,error:integrationError}=await db.from("integrations")
      .select("config,is_active").eq("name","facebook_capi").maybeSingle();
    const config=(integration?.config ?? {}) as Record<string,unknown>;
    const testCode=typeof config.test_event_code==="string" ? config.test_event_code.trim()
      : typeof config.testEventCode==="string" ? config.testEventCode.trim() : "";
    if (integrationError || integration?.is_active !== true || !testCode) {
      return response({ok:false,error:"test_event_code_not_configured"},409);
    }
    dispatchBody = { ...dispatchBody, test_event_code: testCode };
  }

  // Purchase is durably queued so the customer never waits for Meta's
  // upstream Graph API response. The existing scheduled outbox worker sends
  // it shortly after checkout; event_id remains the order UUID for deduplication.
  if(event.event_name==="Purchase") {
    const {data:queued,error:queueError}=await db.rpc("queue_meta_capi_purchase",{p_event_id:event.event_id,p_body:dispatchBody});
    if(!queueError&&queued===true) return response({ok:true,queued:true});
    return response({ok:false,error:"purchase_queue_failed"},503);
  }

  const {data,error}=await db.rpc("dispatch_meta_capi_event",{p_body:dispatchBody});
  if(!error&&data===true) return response({ok:true});
  return response({ok:false,error:"dispatch_failed"},503);
});
