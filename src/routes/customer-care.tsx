import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/lib/personal-supabase/client";
import { ArrowDown, ArrowRight, Check, ChevronRight, ImagePlus, MessageCircle, ShieldCheck, Sparkles, Sprout, Truck, X } from "lucide-react";
import { SiteLayout } from "@/components/layout/SiteLayout";
import { SafeImage } from "@/components/SafeImage";
import { publicSiteSettingsQuery } from "@/lib/site-settings-query";
import { getLandingPageForRoute } from "@/lib/landing-page-cache.functions";

type FAQ = { q: string; a: string };
type CustomerCareSettings = { hero_image?: string; shop_url?: string; faqs?: FAQ[] };
type OfferPage = { hero_image?: string | null; products?: { images?: string[] | null } | null } | null;
type ComplaintDraft = { name: string; phone: string; orderId: string; address: string; category: string; details: string };

const defaults = { shop_url: "/landing/48-seed-combo-new" };
const issueTypes = ["বীজ থেকে চারা না হওয়া", "ভুল বা অসম্পূর্ণ পণ্য", "পণ্য ক্ষতিগ্রস্ত / নষ্ট", "অর্ডার বা ডেলিভারি সমস্যা", "পেমেন্ট / রিফান্ড", "অন্যান্য"];
const defaultFaqs: FAQ[] = [
  { q: "বীজ থেকে চারা না হলে কী করব?", a: "বীজের প্যাকেট, বপনের তারিখ ও বপনের পদ্ধতির তথ্য সংরক্ষণ করুন। সমস্যা হলে অর্ডার নম্বরসহ অভিযোগ জানান। প্রযোজ্য গ্যারান্টির শর্ত যাচাই করে সহায়তা করা হবে।" },
  { q: "বীজ বপনের সঠিক নিয়ম কোথায় পাব?", a: "প্রতিটি বীজের ধরন অনুযায়ী বপনের সময়, মাটি, পানি ও পরিচর্যার নিয়ম আলাদা হতে পারে। প্যাকেটের নির্দেশনা অনুসরণ করুন; প্রয়োজন হলে আমাদের কাছে পরামর্শ চান।" },
  { q: "অর্ডার বা ডেলিভারি সংক্রান্ত সমস্যা হলে কী তথ্য লাগবে?", a: "অর্ডারের সময় ব্যবহৃত মোবাইল নম্বর, অর্ডার আইডি এবং সমস্যার সংক্ষিপ্ত বিবরণ দিলে দ্রুত বিষয়টি যাচাই করা যাবে।" },
  { q: "ভুল বা ক্ষতিগ্রস্ত পণ্য পেলে কী করব?", a: "প্যাকেট ও পণ্যের ছবি, অর্ডার আইডি এবং প্রাপ্ত পণ্যের বিবরণসহ অভিযোগ জানান। পণ্যটি এবং প্যাকেজিং সম্ভব হলে সংরক্ষণ করুন।" },
  { q: "২৪+২৪ বীজের অফারটি কী?", a: "এই অফারে ২৪ প্রকার সবজির বীজের সঙ্গে আরও ২৪ প্রকার বীজ ফ্রি দেওয়া হচ্ছে—মোট ৪৮ প্রকার। বিস্তারিত ও বর্তমান মূল্য অফার পেজে দেখুন।" },
];

function validMediaUrl(value?: string) {
  if (!value) return "";
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.toString() : ""; } catch { return ""; }
}

export const Route = createFileRoute("/customer-care")({
  component: CustomerCareLanding,
  head: () => ({ meta: [{ title: "Customer Care — Sheikh Seeds" }, { name: "description", content: "Sheikh Seeds Customer Care — অভিযোগ জানান এবং বিশেষ বীজের অফার দেখুন।" }] }),
});

function CustomerCareLanding() {
  const { data: settingsData } = useQuery(publicSiteSettingsQuery);
  const { data: offerPage } = useQuery({
    queryKey: ["customer-care-24-plus-24-offer"],
    queryFn: () => getLandingPageForRoute({ data: { slug: "48-seed-combo-new" } }),
    staleTime: 5 * 60_000,
  });
  const [complaintOpen, setComplaintOpen] = useState(false);
  const [draft, setDraft] = useState<ComplaintDraft>({ name: "", phone: "", orderId: "", address: "", category: "", details: "" });
  const [attachments, setAttachments] = useState<{ file: File; previewUrl: string }[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const addAttachments = (files: FileList | null) => {
    if (!files?.length) return;
    const selectedFiles = Array.from(files);
    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "video/quicktime", "video/x-m4v"];
    if (selectedFiles.some((file) => !allowedTypes.includes(file.type))) {
      toast.error("JPG, PNG, WEBP, GIF, MP4, WEBM বা MOV ফাইল দিন।");
      return;
    }
    if (selectedFiles.some((file) => file.size > 25 * 1024 * 1024)) {
      toast.error("প্রতিটি ফাইল সর্বোচ্চ ২৫ MB হতে পারবে।");
      return;
    }
    const remaining = Math.max(0, 5 - attachments.length);
    if (selectedFiles.length > remaining) toast.error("সর্বোচ্চ ৫টি ফাইল যোগ করা যাবে।");
    const selected = selectedFiles.slice(0, remaining);
    const additions = selected.map((file) => ({ file, previewUrl: URL.createObjectURL(file) }));
    setAttachments((old) => [...old, ...additions]);
  };
  const removeAttachment = (index: number) => {
    setAttachments((old) => {
      const item = old[index];
      if (item) URL.revokeObjectURL(item.previewUrl);
      return old.filter((_, i) => i !== index);
    });
  };
  const closeComplaint = () => {
    attachments.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    setAttachments([]);
    setComplaintOpen(false);
  };
  const submitComplaint = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      let uploadedAttachments: { path: string; name: string; mime_type: string; size: number }[] = [];
      if (attachments.length) {
        const uploadForm = new FormData();
        attachments.forEach(({ file }) => uploadForm.append("files", file, file.name));
        const uploadResponse = await fetch("/api/customer-care/upload", { method: "POST", body: uploadForm });
        const uploadResult = await uploadResponse.json();
        if (!uploadResponse.ok) throw new Error(uploadResult?.error || "ছবি/ভিডিও আপলোড করা যায়নি।");
        uploadedAttachments = uploadResult.attachments ?? [];
      }
      const { data, error } = await supabase.functions.invoke("customer-care-submit", { body: { ...draft, attachments: uploadedAttachments } });
      if (error || !data?.success) {
        if (uploadedAttachments.length) await fetch("/api/customer-care/upload", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ paths: uploadedAttachments.map((item) => item.path) }) }).catch(() => undefined);
        throw error ?? new Error(data?.error || "অভিযোগ জমা করা যায়নি।");
      }
      toast.success("আপনার অভিযোগ জমা হয়েছে", { description: `Complaint ID: ${data.complaint_code}` });
      setDraft({ name: "", phone: "", orderId: "", address: "", category: "", details: "" });
      closeComplaint();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "অভিযোগ জমা করা যায়নি। আবার চেষ্টা করুন।");
    } finally {
      setSubmitting(false);
    }
  };
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const cfg = { ...defaults, ...((settingsData?.settings?.customer_care as CustomerCareSettings | undefined) ?? {}) };
  const page = offerPage as OfferPage | undefined;
  const offerImage = validMediaUrl(page?.hero_image || page?.products?.images?.[0] || cfg.hero_image);
  const faqs = Array.isArray(cfg.faqs) && cfg.faqs.length ? cfg.faqs : defaultFaqs;
  const update = (key: keyof ComplaintDraft, value: string) => setDraft((old) => ({ ...old, [key]: value }));

  return (
    <SiteLayout>
      <main className="customer-care-page min-h-screen overflow-hidden bg-[#f4f7f2] text-[#173b2b]">
        <style>{`
          @keyframes cc-rise { from { opacity:0; transform:translateY(22px) } to { opacity:1; transform:translateY(0) } }
          @keyframes cc-float { 0%,100% { transform:translateY(0) } 50% { transform:translateY(-7px) } }
          @keyframes cc-glow { 0%,100% { opacity:.35; transform:scale(.96) } 50% { opacity:.7; transform:scale(1.05) } }
          @keyframes cc-shimmer { 0% { transform:translateX(-130%) } 100% { transform:translateX(180%) } }
          @keyframes cc-pulse { 0%,100% { box-shadow:0 0 0 0 rgba(219,190,119,.24) } 50% { box-shadow:0 0 0 9px rgba(219,190,119,0) } }
          .cc-rise { animation:cc-rise .7s cubic-bezier(.2,.75,.25,1) both }
          .cc-delay-1 { animation-delay:.12s } .cc-delay-2 { animation-delay:.24s }
          .cc-float { animation:cc-float 5s ease-in-out infinite }
          .cc-glow { animation:cc-glow 5s ease-in-out infinite }
          .cc-shimmer { position:relative; overflow:hidden }
          .cc-shimmer:after { content:""; position:absolute; inset:-20% auto -20% -45%; width:35%; background:linear-gradient(90deg,transparent,rgba(255,255,255,.24),transparent); transform:skewX(-18deg); animation:cc-shimmer 5s ease-in-out infinite }
          .cc-pulse { animation:cc-pulse 2.8s ease-out infinite }
          @media (prefers-reduced-motion: reduce) { .cc-rise,.cc-float,.cc-glow,.cc-shimmer:after,.cc-pulse { animation:none !important } }
        `}</style>

        <div className="mx-auto w-full max-w-[620px] px-3 pb-10 pt-3 sm:px-6 sm:pt-7">
          <header className="cc-rise mb-4 flex items-center justify-between px-1">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-[#153e2c] text-[#e9cf91] shadow-lg shadow-emerald-950/10"><Sprout className="h-5 w-5" /></div>
              <div><p className="text-[13px] font-black tracking-[.12em] text-[#173b2b]">SHEIKH SEEDS</p><p className="mt-0.5 text-[9px] font-bold tracking-[.2em] text-[#789080]">CUSTOMER CARE</p></div>
            </div>
            <div className="flex items-center gap-1.5 rounded-full border border-emerald-100 bg-white/80 px-3 py-2 text-[10px] font-bold text-emerald-800 shadow-sm"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> আপনার পাশে আমরা আছি</div>
          </header>

          <section className="cc-rise cc-delay-1 relative isolate overflow-hidden rounded-[30px] bg-[#103725] shadow-[0_24px_65px_-30px_rgba(15,58,39,.7)] ring-1 ring-black/[.04] sm:rounded-[34px]">
            <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-[#d7bd7b]/20 blur-3xl cc-glow" />
            <div className="pointer-events-none absolute -bottom-20 -left-16 h-56 w-56 rounded-full bg-emerald-300/10 blur-3xl" />
            {offerImage ? (
              <div className="relative aspect-[1.08/1] w-full overflow-hidden sm:aspect-[1.45/1]">
                <SafeImage src={offerImage} alt="২৪ প্রকার বীজের সাথে আরও ২৪ প্রকার ফ্রি — ৪৮ প্রকার বীজের অফার" width={1200} height={1000} fetchPriority="high" className="h-full w-full object-cover object-center transition-transform duration-1000 hover:scale-[1.025]" />
                <div className="absolute inset-0 bg-gradient-to-t from-[#092719] via-[#092719]/55 to-[#092719]/5" />
                <div className="absolute inset-x-0 top-0 flex items-center justify-between p-4 sm:p-5">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-[#0b2d1e]/65 px-3 py-1.5 text-[9px] font-extrabold tracking-[.14em] text-white backdrop-blur-md sm:text-[10px]"><Sparkles className="h-3 w-3 text-[#f1d895]" /> EXCLUSIVE SEED OFFER</span>
                  <span className="rounded-full bg-[#f0d58f] px-3 py-1.5 text-[9px] font-black text-[#25442e] shadow-lg">LIMITED OFFER</span>
                </div>
                <div className="absolute inset-x-0 bottom-0 p-5 pb-5 text-white sm:p-7 sm:pb-7">
                  <p className="text-[10px] font-extrabold tracking-[.16em] text-[#f1d895] sm:text-xs">এক প্যাকেজে দ্বিগুণ আয়োজন</p>
                  <h1 className="mt-2 max-w-[480px] text-[clamp(27px,7.3vw,43px)] font-black leading-[1.14] tracking-[-.045em]">২৪ প্রকার বীজের সাথে <span className="text-[#f3d68f]">আরও ২৪ প্রকার ফ্রি!</span></h1>
                  <div className="mt-4 flex flex-col items-start gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-[11px] font-black text-[#19452e] shadow-xl"><Sprout className="h-4 w-4 text-emerald-700" /> একসাথে মোট ৪৮ প্রকার সবজির বীজ।</span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e7c779]/45 bg-[#e7c779]/15 px-3.5 py-2 text-[10px] font-extrabold text-[#f7e7bd]"><Truck className="h-3.5 w-3.5" /> সারাদেশে ডেলিভারি চার্জও ফ্রী</span>
                  </div>
                  <a href={cfg.shop_url} className="cc-shimmer mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#e7c779] px-5 text-[14px] font-black text-[#193b29] shadow-[0_10px_30px_-12px_rgba(0,0,0,.55)] transition duration-300 hover:-translate-y-0.5 hover:bg-[#f2d995] active:scale-[.98] sm:w-auto sm:min-w-[220px]">অফারটি দেখুন <ArrowRight className="h-4 w-4" /></a>
                </div>
              </div>
            ) : (
              <div className="relative p-6 pb-7 text-white sm:p-8"><span className="rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[10px] font-bold">SHEIKH SEEDS SPECIAL OFFER</span><h1 className="mt-6 text-3xl font-black leading-tight">২৪ প্রকার বীজের সাথে <span className="text-[#f3d68f]">আরও ২৪ প্রকার ফ্রি!</span></h1><p className="mt-3 text-sm font-semibold text-emerald-50">একসাথে মোট ৪৮ প্রকার সবজির বীজ।</p><p className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-bold text-[#f3d68f]"><Truck className="h-3.5 w-3.5" /> সারাদেশে ডেলিভারি চার্জও ফ্রী</p><a href={cfg.shop_url} className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#e7c779] px-5 text-sm font-black text-[#193b29]">অফারটি দেখুন <ArrowRight className="h-4 w-4" /></a></div>
            )}
            <div className="flex items-center justify-center gap-2 border-t border-white/10 bg-[#0b2d1e] px-3 py-3 text-[10px] font-semibold text-emerald-50/90"><ShieldCheck className="h-4 w-4 text-[#e7c779]" /> Sheikh Seeds-এর বিশেষ বীজ কম্বো অফার</div>
          </section>

          <div className="cc-rise cc-delay-2 mt-7 mb-3 flex items-center justify-between px-1">
            <div><p className="text-[9px] font-black tracking-[.2em] text-emerald-700">HOW CAN WE HELP?</p><h2 className="mt-1 text-[21px] font-black tracking-tight text-[#173b2b] sm:text-2xl">আপনার কী প্রয়োজন?</h2></div>
            <div className="cc-float flex h-10 w-10 items-center justify-center rounded-2xl bg-white text-emerald-800 shadow-sm ring-1 ring-emerald-100"><ArrowDown className="h-5 w-5" /></div>
          </div>

          <section className="cc-rise cc-delay-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button type="button" onClick={() => setComplaintOpen(true)} className="group relative isolate flex min-h-[154px] items-center gap-4 overflow-hidden rounded-[25px] bg-[#153f2d] p-5 text-left text-white shadow-[0_15px_38px_-23px_rgba(17,62,42,.75)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_20px_45px_-22px_rgba(17,62,42,.8)] active:scale-[.985] focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 sm:min-h-[180px] sm:flex-col sm:items-start sm:justify-between">
              <span className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full border border-white/10 bg-white/[.035] transition duration-500 group-hover:scale-125" />
              <span className="cc-pulse relative flex h-[58px] w-[58px] shrink-0 items-center justify-center rounded-[20px] bg-[#e7c779] text-[#183d2b] shadow-lg"><MessageCircle className="h-7 w-7" /></span>
              <span className="relative min-w-0 flex-1 sm:w-full"><span className="block text-[19px] font-black tracking-tight">সমস্যা বা অভিযোগ?</span><span className="mt-1 block text-[11px] leading-5 text-emerald-50/75">আপনার সমস্যাটি আমাদের জানান। আমরা গুরুত্বসহকারে দেখব।</span><span className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#f2d68e]">অভিযোগ জমা দিন <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" /></span></span>
              <ChevronRight className="relative h-5 w-5 shrink-0 text-white/50 sm:absolute sm:right-5 sm:top-5" />
            </button>

            <div className="relative flex min-h-[154px] flex-col justify-between gap-3 overflow-hidden rounded-[25px] border border-[#e7d9b7] bg-gradient-to-br from-[#fffdf7] to-[#f3e9d2] p-4 shadow-[0_12px_30px_-23px_rgba(119,88,33,.5)] sm:min-h-[180px] sm:p-5">
              <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-[#dfc98f]/25 blur-2xl" />
              <div className="relative flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#e8d8ad] text-[#765a22]"><Sprout className="h-5 w-5" /></span>
                <div className="min-w-0"><h3 className="text-[17px] font-black tracking-tight text-[#4a3b1e]">নতুন বীজ কিনুন</h3><p className="mt-1 text-[11px] leading-[1.65] text-[#776b50]">দেশি ও বিদেশি আমদানিকৃত বীজ সংগ্রহ করুন।</p></div>
              </div>
              <a href="/shop" className="relative inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#173f2d] px-4 text-[12px] font-extrabold text-white shadow-sm transition hover:bg-[#24583d] active:scale-[.98]">কিনুন <ArrowRight className="h-4 w-4" /></a>
            </div>
          </section>

          <section className="cc-rise mt-7 overflow-hidden rounded-[26px] border border-[#dfe9df] bg-white shadow-[0_14px_35px_-28px_rgba(20,60,40,.45)]">
            <div className="flex items-center gap-3 border-b border-[#edf1eb] px-4 py-4 sm:px-5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#edf5ed] text-[#24583d]"><ShieldCheck className="h-5 w-5" /></span>
              <div><p className="text-[9px] font-extrabold tracking-[.16em] text-emerald-700">OUR COMMITMENT</p><h2 className="mt-0.5 text-[17px] font-black text-[#173b2b]">বীজের গ্যারান্টি ও প্রয়োজনীয় তথ্য</h2></div>
            </div>
            <div className="p-4 sm:p-5">
              <div className="rounded-2xl border border-[#dce9dc] bg-gradient-to-r from-[#f2f8f1] to-[#fbfcf8] p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-emerald-800 shadow-sm"><ShieldCheck className="h-5 w-5" /></span>
                  <div className="min-w-0"><h3 className="text-[14px] font-black text-[#214631]">বীজ থেকে চারা না হলে?</h3><p className="mt-1 text-[11px] leading-5 text-[#65766a]">বপনের নিয়ম অনুসরণ করার পরও সমস্যা হলে অর্ডার আইডি ও প্রয়োজনীয় তথ্যসহ অভিযোগ জানান। প্রযোজ্য শর্ত অনুযায়ী সহায়তা ও টাকা ফেরতের বিষয়টি যাচাই করা হবে।</p><p className="mt-2 text-[9px] font-semibold text-[#8a987f]">পণ্যের নির্দিষ্ট গ্যারান্টি নীতিমালা প্রযোজ্য।</p></div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="flex items-start gap-2.5 rounded-xl bg-[#f8faf7] px-3.5 py-3"><Sprout className="mt-0.5 h-4 w-4 shrink-0 text-[#64836a]" /><div><p className="text-[11px] font-extrabold text-[#315740]">বপন ও পরিচর্যা</p><p className="mt-1 text-[10px] leading-5 text-slate-500">বীজের প্যাকেটের নির্দেশনা মেনে বপন, পানি ও পরিচর্যা করুন।</p></div></div>
                <div className="flex items-start gap-2.5 rounded-xl bg-[#f8faf7] px-3.5 py-3"><MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#64836a]" /><div><p className="text-[11px] font-extrabold text-[#315740]">অভিযোগ জানাতে</p><p className="mt-1 text-[10px] leading-5 text-slate-500">মোবাইল নম্বর, অর্ডার আইডি ও সমস্যার ছবি থাকলে যুক্ত করুন।</p></div></div>
              </div>
            </div>
          </section>

          <section className="cc-rise mt-5 rounded-[26px] border border-[#e1e9df] bg-white p-4 shadow-[0_14px_35px_-28px_rgba(20,60,40,.45)] sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3 border-b border-[#edf1eb] px-1 pb-4">
              <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#edf5ed] text-[#24583d]"><MessageCircle className="h-5 w-5" /></span><div><p className="text-[9px] font-extrabold tracking-[.16em] text-emerald-700">HELP CENTER</p><h2 className="mt-0.5 text-[17px] font-black tracking-tight text-[#173b2b]">সাধারণ জিজ্ঞাসা</h2><p className="mt-0.5 text-[10px] text-slate-500">আপনার প্রয়োজনীয় প্রশ্নের উত্তর</p></div></div>
              <span className="shrink-0 rounded-full border border-[#e2ebe1] bg-[#f7faf6] px-2.5 py-1.5 text-[9px] font-bold text-emerald-800">{faqs.length} টি</span>
            </div>
            <div className="space-y-2">
              {faqs.map((faq, i) => (
                <div key={i} className={`overflow-hidden rounded-xl border transition-all duration-200 ${openFaq === i ? "border-[#c8dac8] bg-[#f7faf6] shadow-[0_5px_18px_-14px_rgba(23,59,43,.35)]" : "border-[#edf0eb] bg-white hover:border-[#d9e5d8]"}`}>
                  <button type="button" aria-expanded={openFaq === i} onClick={() => setOpenFaq(openFaq === i ? null : i)} className="flex min-h-[54px] w-full items-center gap-3 px-4 py-3 text-left">
                    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[10px] font-black ${openFaq === i ? "bg-[#174c35] text-white" : "bg-[#eef4ed] text-[#52745b]"}`}>{String(i + 1).padStart(2, "0")}</span>
                    <span className="flex-1 text-[11px] font-extrabold leading-5 text-[#294534]">{faq.q}</span>
                    <ChevronRight className={`h-4 w-4 shrink-0 text-[#68806e] transition-transform duration-300 ${openFaq === i ? "rotate-90" : ""}`} />
                  </button>
                  {openFaq === i ? <div className="animate-in slide-in-from-top-1 border-t border-[#e6eee5] px-4 pb-4 pl-[3.75rem] pt-3 text-[10px] leading-6 text-slate-600">{faq.a}</div> : null}
                </div>
              ))}
            </div>
          </section>

          <footer className="cc-rise mt-7 flex items-center justify-center gap-2 pb-2 text-[10px] font-semibold tracking-wide text-[#8a9a8e]"><ShieldCheck className="h-3.5 w-3.5" /> SHEIKH SEEDS · CUSTOMER CARE</footer>
        </div>

        {complaintOpen ? (
          <div className="fixed inset-0 z-[400] flex items-center justify-center bg-[#071b12]/80 p-2 backdrop-blur-md sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !submitting) closeComplaint(); }}>
            <section role="dialog" aria-modal="true" aria-labelledby="customer-care-complaint-title" className="relative flex h-[min(92dvh,820px)] max-h-[calc(100dvh-12px)] w-full max-w-lg flex-col overflow-hidden rounded-[26px] bg-[#f8fbf8] shadow-[0_30px_100px_rgba(0,0,0,.4)] sm:rounded-[30px]">
              <div className="sticky top-0 z-30 shrink-0 bg-[#123d2a] px-4 pb-3.5 pt-4 pr-16 text-white sm:px-6 sm:pb-5 sm:pt-5 sm:pr-20">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e7c779] text-[#173b2b] sm:h-11 sm:w-11 sm:rounded-2xl"><MessageCircle className="h-5 w-5" /></span>
                <p className="mt-2 text-[9px] font-extrabold tracking-[.16em] text-[#e7c779]">SHEIKH SEEDS SUPPORT</p>
                <h2 id="customer-care-complaint-title" className="mt-0.5 text-lg font-black leading-tight sm:text-xl">আপনার অভিযোগ জানান</h2>
                <p className="mt-2 text-[10px] leading-5 text-emerald-50/85 sm:text-[11px]">নিচের তথ্যগুলো দিয়ে আপনার সমস্যাটি আমাদের জানান।</p>
                <button type="button" onClick={closeComplaint} disabled={submitting} aria-label="পপআপ বন্ধ করুন" title="বন্ধ করুন" className="absolute right-3 top-3 z-50 flex h-12 w-12 items-center justify-center rounded-full border-2 border-white/45 bg-white/20 text-white shadow-xl transition hover:bg-white/30 active:scale-95 focus:outline-none focus-visible:ring-4 focus-visible:ring-[#e7c779]/60 disabled:opacity-60 sm:right-5 sm:top-5"><X className="h-7 w-7" strokeWidth={2.8} /></button>
              </div>
              <form id="customer-care-complaint-form" className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain px-4 py-3.5 [scrollbar-width:thin] sm:space-y-3 sm:px-6 sm:py-5" onSubmit={submitComplaint}>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3">
                  <label className="block space-y-1"><span className="text-[11px] font-bold text-slate-700">আপনার পূর্ণ নাম *</span><input required autoComplete="name" value={draft.name} onChange={(e) => update("name", e.target.value)} placeholder="নাম লিখুন" className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm outline-none transition focus:border-emerald-600 focus:ring-4 focus:ring-emerald-100 sm:h-12 sm:rounded-2xl sm:px-4" /></label>
                  <label className="block space-y-1"><span className="text-[11px] font-bold text-slate-700">মোবাইল নম্বর *</span><input required type="tel" inputMode="tel" autoComplete="tel" value={draft.phone} onChange={(e) => update("phone", e.target.value)} placeholder="01XXXXXXXXX" className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm outline-none transition focus:border-emerald-600 focus:ring-4 focus:ring-emerald-100 sm:h-12 sm:rounded-2xl sm:px-4" /></label>
                  <label className="block space-y-1"><span className="text-[11px] font-bold text-slate-700">অর্ডার আইডি <span className="font-normal text-slate-400">(ঐচ্ছিক)</span></span><input value={draft.orderId} onChange={(e) => update("orderId", e.target.value)} placeholder="অর্ডার নম্বর" className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm outline-none transition focus:border-emerald-600 focus:ring-4 focus:ring-emerald-100 sm:h-12 sm:rounded-2xl sm:px-4" /></label>
                  <label className="block space-y-1"><span className="text-[11px] font-bold text-slate-700">অভিযোগের ধরন *</span><select required value={draft.category} onChange={(e) => update("category", e.target.value)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-700 outline-none focus:border-emerald-600 focus:ring-4 focus:ring-emerald-100 sm:h-12 sm:rounded-2xl sm:px-4"><option value="">সমস্যা নির্বাচন করুন</option>{issueTypes.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
                </div>
                <label className="block space-y-1"><span className="text-[11px] font-bold text-slate-700">সম্পূর্ণ ঠিকানা *</span><textarea required rows={2} autoComplete="street-address" value={draft.address} onChange={(e) => update("address", e.target.value)} placeholder="গ্রাম/এলাকা, উপজেলা, জেলা" className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-600 focus:ring-4 focus:ring-emerald-100 sm:rounded-2xl sm:px-4" /></label>
                <label className="block space-y-1"><span className="text-[11px] font-bold text-slate-700">সমস্যার বিস্তারিত *</span><textarea required rows={3} value={draft.details} onChange={(e) => update("details", e.target.value)} placeholder="আপনার সমস্যাটি বিস্তারিত লিখুন..." className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-600 focus:ring-4 focus:ring-emerald-100 sm:rounded-2xl sm:px-4" /></label>
                <div className="rounded-2xl border border-dashed border-emerald-300 bg-emerald-50/70 p-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-emerald-700"><ImagePlus className="h-5 w-5" /></span>
                    <div className="min-w-0 flex-1"><p className="text-[11px] font-bold text-slate-700">ছবি বা ভিডিও যুক্ত করুন <span className="font-normal text-slate-400">(ঐচ্ছিক)</span></p><p className="mt-0.5 text-[10px] text-slate-500">সর্বোচ্চ ৫টি ফাইল · প্রতিটি ২৫ MB পর্যন্ত</p></div>
                    <label className="shrink-0 cursor-pointer rounded-xl bg-white px-3 py-2.5 text-[10px] font-bold text-emerald-800 shadow-sm transition hover:bg-emerald-100">ফাইল বাছাই<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/x-m4v" multiple disabled={attachments.length >= 5 || submitting} className="sr-only" onChange={(e) => { addAttachments(e.target.files); e.currentTarget.value = ""; }} /></label>
                  </div>
                  {attachments.length > 0 ? (
                    <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                      {attachments.map((item, index) => (
                        <div key={item.previewUrl} className="relative min-w-0 overflow-hidden rounded-xl border border-emerald-100 bg-white">
                          {item.file.type.startsWith("video/") ? <video src={item.previewUrl} className="h-[72px] w-full bg-slate-900 object-cover" muted playsInline preload="metadata" /> : <img src={item.previewUrl} alt={item.file.name} className="h-[72px] w-full object-cover" />}
                          {item.file.type.startsWith("video/") ? <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1.5 py-0.5 text-[8px] font-bold text-white">ভিডিও</span> : null}
                          <button type="button" onClick={() => removeAttachment(index)} disabled={submitting} aria-label={item.file.name + " সরান"} className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full border border-white/60 bg-black/75 text-white shadow-lg"><X className="h-4 w-4" /></button>
                          <p className="truncate px-1.5 py-1 text-[8px] text-slate-500">{item.file.name}</p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <p className="mt-2 text-[9px] text-slate-500">{attachments.length}/৫টি ফাইল নির্বাচিত{attachments.length >= 5 ? " · সর্বোচ্চ সীমা পূর্ণ" : " · আরও " + (5 - attachments.length) + "টি যোগ করতে পারবেন"}</p>
                </div>
                <div className="flex items-start gap-2 rounded-xl bg-[#edf4ed] px-3 py-2.5 text-[10px] leading-5 text-[#54705d]"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" /> আপনার তথ্য শুধুমাত্র অভিযোগ সংক্রান্ত সহায়তার জন্য ব্যবহার করা হবে।</div>
              </form>
              <div className="z-20 shrink-0 border-t border-slate-100 bg-white px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6 sm:py-4"><button type="submit" form="customer-care-complaint-form" disabled={submitting} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#174c35] px-4 text-xs font-black text-white shadow-sm transition hover:bg-[#205a40] disabled:cursor-wait disabled:opacity-60 sm:min-h-12 sm:rounded-2xl sm:text-sm"><MessageCircle className="h-4 w-4" /> {submitting ? "জমা হচ্ছে…" : "অভিযোগ জমা দিন"}</button><p className="mt-1.5 text-center text-[9px] text-slate-400">সাবমিট করলে আপনার অভিযোগ Customer Care ইনবক্সে পৌঁছে যাবে।</p></div>
            </section>
          </div>
        ) : null}
                  <p className="mt-2 text-[9px] text-slate-500">{attachments.length}/৫টি ফাইল নির্বাচিত{attachments.length >= 5 ? " · সর্বোচ্চ সীমা পূর্ণ" : " · আরও " + (5 - attachments.length) + "টি যোগ করতে পারবেন"}</p>
                </div>
                <div className="flex items-start gap-2 rounded-xl bg-[#edf4ed] px-3 py-2.5 text-[10px] leading-5 text-[#54705d]"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" /> আপনার তথ্য শুধুমাত্র অভিযোগ সংক্রান্ত সহায়তার জন্য ব্যবহার করা হবে।</div>
              </form>
              <div className="shrink-0 border-t border-slate-100 bg-white px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6 sm:py-4"><button type="button" disabled className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#174c35] px-4 text-xs font-black text-white opacity-55 sm:min-h-12 sm:rounded-2xl sm:text-sm"><MessageCircle className="h-4 w-4" /> অভিযোগ জমা দেওয়ার ব্যবস্থা শিগগিরই চালু হবে</button><p className="mt-1.5 text-center text-[9px] text-slate-400">ফর্মের ডিজাইন প্রস্তুত · অভিযোগ সংরক্ষণের ব্যবস্থা এখনো যুক্ত হয়নি</p></div>
            </section>
          </div>
        ) : null}
      </main>
    </SiteLayout>
  );
}
