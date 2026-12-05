import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowRight, BadgeCheck, CheckCircle2, ChevronDown, Clock3, Headset, ImagePlus, Leaf, MessageCircle, Phone, ShieldCheck, Sprout, Truck, X } from "lucide-react";
import { SiteLayout } from "@/components/layout/SiteLayout";
import { SafeImage } from "@/components/SafeImage";
import { publicSiteSettingsQuery } from "@/lib/site-settings-query";
import { getLandingPageForRoute } from "@/lib/landing-page-cache.functions";

type FAQ = { q: string; a: string };
type CustomerCareSettings = {
  title?: string; subtitle?: string; hero_image?: string; video_url?: string; audio_url?: string;
  shop_url?: string; complaint_url?: string; phone?: string; whatsapp?: string; hours?: string; faqs?: FAQ[];
};
type OfferPage = { hero_image?: string | null; products?: { images?: string[] | null } | null } | null;
type ComplaintDraft = { name: string; phone: string; orderId: string; address: string; category: string; details: string };
const defaults = {
  title: "আপনার পাশে, প্রতিটি অর্ডারে",
  subtitle: "বীজ, অর্ডার বা ডেলিভারি সংক্রান্ত যেকোনো প্রয়োজনে Sheikh Seeds Customer Care আপনার পাশে আছে।",
  shop_url: "/landing/48-seed-combo-new", complaint_url: "/contact",
  phone: "+8809644553383", whatsapp: "8809644553383", hours: "প্রতিদিন সকাল ৯টা – রাত ১০টা",
};
const defaultFaqs: FAQ[] = [
  { q: "অভিযোগ করার সময় কী কী তথ্য লাগবে?", a: "আপনার নাম, মোবাইল নম্বর, পূর্ণ ঠিকানা, অর্ডার নম্বর (থাকলে) এবং সমস্যার বিস্তারিত লিখুন।" },
  { q: "বীজ থেকে চারা না হলে কী করব?", a: "বীজের প্যাকেট, বপনের তারিখ ও সমস্যার ছবি সংরক্ষণ করুন। এরপর Customer Care-এ জানান।" },
  { q: "অভিযোগের আপডেট কীভাবে পাব?", a: "অভিযোগ জমা দেওয়ার পর আমাদের টিম আপনার দেওয়া মোবাইল নম্বরে যোগাযোগ করবে।" },
];
const issueTypes = ["বীজ থেকে চারা না হওয়া", "ভুল বা অসম্পূর্ণ পণ্য", "পণ্য ক্ষতিগ্রস্ত / নষ্ট", "অর্ডার বা ডেলিভারি সমস্যা", "পেমেন্ট / রিফান্ড", "অন্যান্য"];
function validMediaUrl(value?: string) {
  if (!value) return "";
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.toString() : ""; } catch { return ""; }
}
export const Route = createFileRoute("/customer-care")({
  component: CustomerCareLanding,
  head: () => ({ meta: [{ title: "Customer Care — Sheikh Seeds" }, { name: "description", content: "Sheikh Seeds Customer Care — অর্ডার, বীজ ও বাগান সংক্রান্ত সহায়তা।" }] }),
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
  const [attachmentName, setAttachmentName] = useState("");
  const cfg = { ...defaults, ...((settingsData?.settings?.customer_care as CustomerCareSettings | undefined) ?? {}) };
  const page = offerPage as OfferPage | undefined;
  const offerImage = validMediaUrl(page?.hero_image || page?.products?.images?.[0] || cfg.hero_image);
  const video = validMediaUrl(cfg.video_url);
  const audio = validMediaUrl(cfg.audio_url);
  const faqs = Array.isArray(cfg.faqs) && cfg.faqs.length ? cfg.faqs : defaultFaqs;
  const shopUrl = cfg.shop_url || defaults.shop_url;
  const phone = cfg.phone || defaults.phone;
  const whatsapp = (cfg.whatsapp || defaults.whatsapp).replace(/[^0-9]/g, "");
  const update = (key: keyof ComplaintDraft, value: string) => setDraft((old) => ({ ...old, [key]: value }));
  return (
    <SiteLayout>
      <main className="min-h-screen overflow-hidden bg-[#f5f8f5] text-slate-800">
        <div className="mx-auto w-full max-w-3xl px-3 pb-12 pt-3 sm:px-6 sm:pt-7">
          <section className="relative isolate overflow-hidden rounded-[26px] border border-emerald-100 bg-[#123d2a] shadow-[0_18px_55px_-28px_rgba(18,61,42,.55)] sm:rounded-[32px]">
            {offerImage ? <div className="relative aspect-[1.13/1] w-full overflow-hidden sm:aspect-[16/9]"><SafeImage src={offerImage} alt="২৪ প্রকার সবজির বীজের সাথে আরও ২৪ প্রকার বীজ ফ্রি অফার" width={1200} height={900} fetchPriority="high" className="h-full w-full object-cover object-center" /><div className="absolute inset-0 bg-gradient-to-t from-[#09291d]/95 via-[#09291d]/25 to-black/5" /><div className="absolute left-3 top-3 rounded-full border border-white/30 bg-[#123d2a]/85 px-3 py-1.5 text-[10px] font-extrabold tracking-wide text-white shadow-lg backdrop-blur sm:left-5 sm:top-5 sm:text-xs"><span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[#e6c477]" /> SHEIKH SEEDS SPECIAL OFFER</div><div className="absolute inset-x-0 bottom-0 p-4 text-white sm:p-7"><p className="text-[11px] font-bold tracking-wide text-[#f2d78f] sm:text-sm">একসাথে ৪৮ প্রকার উচ্চফলনশীল সবজির বীজ</p><h1 className="mt-1 max-w-xl text-[25px] font-black leading-[1.22] tracking-tight sm:text-4xl">২৪ প্রকার বীজের সাথে <span className="text-[#f4d78d]">আরও ২৪ প্রকার সম্পূর্ণ ফ্রি!</span></h1><div className="mt-3 inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-xs font-black text-[#17452f] shadow-lg sm:text-sm"><Sprout className="h-4 w-4" /> মোট ৪৮ প্রকার বীজ</div></div></div> : <div className="relative overflow-hidden px-5 pb-6 pt-6 text-white sm:px-8 sm:py-10"><div className="absolute -right-16 -top-20 h-64 w-64 rounded-full bg-emerald-400/15 blur-3xl" /><div className="relative inline-flex rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[10px] font-bold tracking-wide">SHEIKH SEEDS SPECIAL OFFER</div><h1 className="relative mt-5 text-3xl font-black leading-tight sm:text-4xl">২৪ প্রকার বীজের সাথে <span className="text-[#f4d78d]">আরও ২৪ প্রকার সম্পূর্ণ ফ্রি!</span></h1><p className="relative mt-3 text-sm text-emerald-50">একসাথে মোট ৪৮ প্রকার উচ্চফলনশীল সবজির বীজ।</p><div className="relative mt-5 inline-flex rounded-full bg-white px-4 py-2 text-sm font-black text-[#17452f]">২৪ + ২৪ = ৪৮ প্রকার</div></div>}
            <div className="flex items-center justify-between gap-3 border-t border-white/10 bg-[#0e3022] px-4 py-3 text-[11px] text-emerald-50 sm:px-6 sm:text-xs"><span className="flex min-w-0 items-center gap-1.5"><ShieldCheck className="h-4 w-4 shrink-0 text-[#e6c477]" /> বিশ্বস্ত বীজ ও Customer Care সহায়তা</span><a href={shopUrl} className="inline-flex shrink-0 items-center gap-1 font-extrabold text-[#f2d78f]">অফার দেখুন <ArrowRight className="h-3.5 w-3.5" /></a></div>
          </section>

          <section className="mt-4 grid grid-cols-2 gap-3 sm:mt-5 sm:gap-4">
            <button type="button" onClick={() => setComplaintOpen(true)} className="group relative flex min-h-[142px] flex-col items-start justify-between overflow-hidden rounded-[22px] border border-emerald-200 bg-white p-4 text-left shadow-[0_10px_30px_-22px_rgba(16,80,50,.5)] transition duration-200 hover:-translate-y-0.5 hover:border-emerald-400 hover:shadow-lg focus:outline-none focus:ring-4 focus:ring-emerald-100 sm:min-h-[166px] sm:rounded-[26px] sm:p-5"><span className="absolute -right-7 -top-8 h-24 w-24 rounded-full bg-emerald-50 transition group-hover:scale-125" /><span className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e8f3eb] text-[#17633d]"><MessageCircle className="h-5 w-5" /></span><span className="relative block"><span className="block text-[15px] font-black text-[#153d2a] sm:text-lg">অভিযোগ করুন</span><span className="mt-1 block text-[10px] leading-4 text-slate-500 sm:text-xs">সমস্যার কথা আমাদের জানান</span><span className="mt-2 inline-flex items-center gap-1 text-[11px] font-extrabold text-emerald-700">ফর্ম খুলুন <ArrowRight className="h-3 w-3" /></span></span></button>
            <a href={shopUrl} className="group relative flex min-h-[142px] flex-col items-start justify-between overflow-hidden rounded-[22px] border border-[#e8d8ac] bg-gradient-to-br from-[#fffdf6] to-[#f8f0dc] p-4 text-left shadow-[0_10px_30px_-22px_rgba(126,91,28,.45)] transition duration-200 hover:-translate-y-0.5 hover:shadow-lg sm:min-h-[166px] sm:rounded-[26px] sm:p-5"><span className="absolute -right-7 -top-8 h-24 w-24 rounded-full bg-[#f2e6c8]/70 transition group-hover:scale-125" /><span className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-[#f2e6c8] text-[#8b6725]"><Sprout className="h-5 w-5" /></span><span className="relative block"><span className="block text-[15px] font-black text-[#624719] sm:text-lg">নতুন বীজ কিনুন</span><span className="mt-1 block text-[10px] leading-4 text-[#88764e] sm:text-xs">২৪+২৪ অফারসহ বীজ দেখুন</span><span className="mt-2 inline-flex items-center gap-1 text-[11px] font-extrabold text-[#8b6725]">অফার দেখুন <ArrowRight className="h-3 w-3" /></span></span></a>
          </section>

          <section className="mt-7 rounded-[24px] border border-emerald-100 bg-white p-4 shadow-sm sm:mt-9 sm:rounded-[28px] sm:p-6">
            <div className="flex items-start gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><Headset className="h-5 w-5" /></span><div><p className="text-xs font-extrabold uppercase tracking-[.14em] text-emerald-700">Sheikh Seeds Care</p><h2 className="mt-1 text-lg font-black text-[#153d2a] sm:text-xl">{cfg.title}</h2><p className="mt-1.5 text-xs leading-6 text-slate-500 sm:text-sm">{cfg.subtitle}</p></div></div>
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3"><div className="flex items-center gap-2 rounded-xl bg-[#f4f8f4] p-3 text-xs font-semibold text-slate-700"><BadgeCheck className="h-4 w-4 shrink-0 text-emerald-700" /> প্রতিটি অভিযোগ গুরুত্বসহকারে দেখা</div><div className="flex items-center gap-2 rounded-xl bg-[#f4f8f4] p-3 text-xs font-semibold text-slate-700"><ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" /> অর্ডার ও পণ্য সহায়তা</div><div className="flex items-center gap-2 rounded-xl bg-[#f4f8f4] p-3 text-xs font-semibold text-slate-700"><Clock3 className="h-4 w-4 shrink-0 text-emerald-700" /> {cfg.hours}</div></div>
          </section>

          {(video || audio) ? <section className="mt-4 grid gap-3 sm:grid-cols-2">{video ? <div className="rounded-2xl border bg-white p-4 shadow-sm"><h2 className="mb-3 text-sm font-bold">Customer Care ভিডিও</h2><video controls preload="metadata" className="w-full rounded-xl" src={video}>ভিডিও চালানো যাচ্ছে না।</video></div> : null}{audio ? <div className="rounded-2xl border bg-white p-4 shadow-sm"><h2 className="mb-3 text-sm font-bold">আমাদের বার্তা শুনুন</h2><audio controls preload="metadata" className="w-full" src={audio}>অডিও চালানো যাচ্ছে না।</audio></div> : null}</section> : null}

          <section className="mt-7 rounded-[24px] border border-slate-200/80 bg-white p-4 sm:mt-9 sm:p-6"><h2 className="text-base font-black text-[#153d2a] sm:text-lg">কী কী বিষয়ে সহায়তা পাবেন?</h2><div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">{issueTypes.map((item) => <div key={item} className="flex items-center gap-2 rounded-xl bg-[#f7faf7] px-3 py-3 text-xs font-semibold text-slate-700"><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />{item}</div>)}</div></section>

          <section className="mt-7 rounded-[24px] bg-[#123d2a] p-5 text-white sm:p-6"><div className="flex items-start gap-3"><Phone className="mt-1 h-5 w-5 shrink-0 text-[#e6c477]" /><div className="min-w-0 flex-1"><h2 className="font-black">সরাসরি যোগাযোগ করুন</h2><p className="mt-1 text-xs leading-5 text-emerald-50/80">জরুরি সহায়তার জন্য আমাদের সঙ্গে কথা বলুন।</p><div className="mt-4 grid grid-cols-2 gap-2"><a href={`tel:${phone.replace(/[^+0-9]/g, "")}`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-3 text-xs font-black text-[#153d2a]"><Phone className="h-4 w-4" /> কল করুন</a><a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#d7bd7b] px-3 text-xs font-black text-[#153d2a]"><MessageCircle className="h-4 w-4" /> WhatsApp</a></div></div></div></section>

          <section className="mt-7 rounded-[24px] border border-slate-200 bg-white p-4 sm:p-6"><h2 className="text-base font-black text-[#153d2a]">সাধারণ জিজ্ঞাসা</h2><div className="mt-3 space-y-2">{faqs.map((faq, i) => <details key={i} className="group rounded-xl border border-slate-100 bg-[#fafcf9] p-3"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-bold text-slate-800 [&::-webkit-details-marker]:hidden">{faq.q}<ChevronDown className="h-4 w-4 shrink-0 text-emerald-700 transition group-open:rotate-180" /></summary><p className="mt-2 text-xs leading-6 text-slate-600">{faq.a}</p></details>)}</div></section>
        </div>

        {complaintOpen ? <div className="fixed inset-0 z-[400] flex items-end justify-center bg-slate-950/65 p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setComplaintOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="customer-care-complaint-title" className="relative flex max-h-[94dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-[26px] border border-white/70 bg-[#fbfdfb] shadow-[0_28px_100px_rgba(0,0,0,.35)] sm:max-h-[90vh] sm:rounded-[28px]">
            <div className="shrink-0 bg-[#123d2a] px-4 pb-4 pt-4 text-white sm:px-6 sm:pb-5"><div className="flex items-start justify-between gap-3"><div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/12 text-[#f0d58c]"><MessageCircle className="h-5 w-5" /></span><div><p className="text-[10px] font-bold uppercase tracking-[.15em] text-emerald-100">Customer Support</p><h2 id="customer-care-complaint-title" className="mt-0.5 text-lg font-black">আপনার অভিযোগ জানান</h2></div></div><button type="button" onClick={() => setComplaintOpen(false)} aria-label="বন্ধ করুন" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white transition hover:bg-white/20"><X className="h-4 w-4" /></button></div><p className="mt-3 text-xs leading-5 text-emerald-50/85">সঠিকভাবে তথ্য দিলে আমরা আপনার সমস্যাটি বুঝতে ও সহায়তা করতে পারব।</p></div>
            <form className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5" onSubmit={(event) => event.preventDefault()}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">আপনার পূর্ণ নাম <b className="text-red-500">*</b></span><input required autoComplete="name" value={draft.name} onChange={(e) => update("name", e.target.value)} placeholder="নাম লিখুন" className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-50" /></label>
                <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">মোবাইল নম্বর <b className="text-red-500">*</b></span><input required type="tel" inputMode="tel" autoComplete="tel" value={draft.phone} onChange={(e) => update("phone", e.target.value)} placeholder="01XXXXXXXXX" className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-50" /></label>
                <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">অর্ডার আইডি <span className="font-normal text-slate-400">(থাকলে)</span></span><input value={draft.orderId} onChange={(e) => update("orderId", e.target.value)} placeholder="অর্ডার নম্বর লিখুন" className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-50" /></label>
                <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">অভিযোগের ধরন <b className="text-red-500">*</b></span><select required value={draft.category} onChange={(e) => update("category", e.target.value)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-50"><option value="">সমস্যা নির্বাচন করুন</option>{issueTypes.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
              </div>
              <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">সম্পূর্ণ ঠিকানা <b className="text-red-500">*</b></span><textarea required rows={2} autoComplete="street-address" value={draft.address} onChange={(e) => update("address", e.target.value)} placeholder="গ্রাম/এলাকা, উপজেলা, জেলা" className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-50" /></label>
              <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">সমস্যার বিস্তারিত <b className="text-red-500">*</b></span><textarea required rows={4} value={draft.details} onChange={(e) => update("details", e.target.value)} placeholder="কী সমস্যা হয়েছে বিস্তারিত লিখুন..." className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-50" /></label>
              <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-emerald-200 bg-emerald-50/60 p-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-emerald-700"><ImagePlus className="h-5 w-5" /></span><span className="min-w-0 flex-1"><span className="block text-xs font-bold text-slate-700">সমস্যার ছবি যুক্ত করুন <span className="font-normal text-slate-400">(ঐচ্ছিক)</span></span><span className="mt-0.5 block truncate text-[10px] text-slate-500">{attachmentName || "ছবি নির্বাচন করুন"}</span></span><input type="file" accept="image/*" className="sr-only" onChange={(e) => setAttachmentName(e.target.files?.[0]?.name || "")} /><span className="rounded-lg bg-white px-3 py-2 text-[10px] font-bold text-emerald-800">ছবি বাছুন</span></label>
              <div className="rounded-xl border border-amber-100 bg-amber-50 px-3 py-2.5 text-[10px] leading-5 text-amber-800">আপনার দেওয়া তথ্য শুধুমাত্র অভিযোগ সংক্রান্ত সহায়তার জন্য ব্যবহার করা হবে।</div>
            </form>
            <div className="shrink-0 border-t border-slate-100 bg-white px-4 py-3.5 sm:px-6"><button type="button" disabled className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#174c35] px-4 text-sm font-black text-white opacity-60 shadow-sm disabled:cursor-not-allowed"><MessageCircle className="h-4 w-4" /> অভিযোগ জমা দেওয়ার ব্যবস্থা পরবর্তী ধাপে চালু হবে</button><p className="mt-2 text-center text-[10px] text-slate-400">ফর্মের ডিজাইন প্রস্তুত; অভিযোগ সংরক্ষণ ও Complaint ID পরবর্তী ধাপে যুক্ত হবে।</p></div>
          </section>
        </div> : null}
      </main>
    </SiteLayout>
  );
}
