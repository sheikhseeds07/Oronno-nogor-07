import { createFileRoute } from "@tanstack/react-router";
import { allowRequest } from "@/lib/rate-limit";
import { getCloudflareR2Bucket } from "@/lib/cloudflare-r2.server";
import { safeMediaKey } from "@/lib/r2-media";
type R2BucketLike = { put: (key: string, value: ArrayBuffer | Uint8Array | ReadableStream, options?: { httpMetadata?: { contentType?: string; cacheControl?: string } }) => Promise<unknown>; delete?: (keys: string | string[]) => Promise<unknown> };
const MAX_FILE = 25 * 1024 * 1024, MAX_TOTAL = 50 * 1024 * 1024;
const EXT: Record<string,string> = { "image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif","video/mp4":"mp4","video/webm":"webm","video/quicktime":"mov","video/x-m4v":"m4v" };
function json(body: unknown,status=200){return new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"private, no-store"}});}
export const Route = createFileRoute("/api/customer-care/upload")({ server:{ handlers:{
  POST: async ({request}) => {
    const ip=request.headers.get("cf-connecting-ip")??request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()??"unknown";
    if(!allowRequest(`customer-care-upload:${ip}`,5,60*60_000))return json({error:"এক ঘণ্টায় সর্বোচ্চ ৫টি আপলোড অনুরোধ করা যাবে।"},429);
    const form=await request.formData().catch(()=>null); if(!form)return json({error:"ফাইল পড়া যায়নি।"},400);
    const files=form.getAll("files").filter((v):v is File=>v instanceof File&&v.size>0);
    if(!files.length||files.length>5)return json({error:"১ থেকে ৫টি ছবি বা ভিডিও নির্বাচন করুন।"},400);
    let total=0; for(const file of files){if(!EXT[file.type])return json({error:"সমর্থিত ছবি বা ভিডিও ফাইল নির্বাচন করুন।"},415);if(file.size>MAX_FILE)return json({error:"প্রতিটি ফাইল সর্বোচ্চ ২৫ MB হতে পারবে।"},413);total+=file.size;}
    if(total>MAX_TOTAL)return json({error:"সব ফাইল মিলিয়ে সর্বোচ্চ ৫০ MB হতে পারবে।"},413);
    const bucket=getCloudflareR2Bucket<R2BucketLike>(); if(!bucket)return json({error:"মিডিয়া সার্ভার এখন পাওয়া যাচ্ছে না।"},503);
    const folder=crypto.randomUUID(), uploaded:string[]=[], attachments:{path:string;name:string;mime_type:string;size:number}[]=[];
    try{
      for(let i=0;i<files.length;i++){const file=files[i],key=safeMediaKey(`customer-care-media/${folder}/${i+1}-${crypto.randomUUID()}.${EXT[file.type]}`);if(!key)throw new Error("Invalid path");await bucket.put(key,await file.arrayBuffer(),{httpMetadata:{contentType:file.type,cacheControl:"private, no-store"}});uploaded.push(key);attachments.push({path:key,name:file.name.slice(0,180),mime_type:file.type,size:file.size});}
      return json({success:true,attachments});
    }catch{if(uploaded.length&&bucket.delete)await bucket.delete(uploaded).catch(()=>undefined);return json({error:"ছবি/ভিডিও আপলোড করা যায়নি। আবার চেষ্টা করুন।"},503);}
  },
  DELETE: async ({request}) => {const bucket=getCloudflareR2Bucket<R2BucketLike>();if(!bucket?.delete)return json({success:false},503);const body=await request.json().catch(()=>null) as {paths?:unknown[]}|null;const paths=Array.isArray(body?.paths)?body.paths.filter((p):p is string=>typeof p==="string"&&p.startsWith("customer-care-media/")&&!p.includes("..")):[];if(paths.length>5)return json({error:"Too many paths"},400);if(paths.length)await bucket.delete(paths);return json({success:true});}
}}});