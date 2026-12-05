import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BadgeCheck, Headset, MessageCircle, Phone, ShieldCheck, Sprout, Truck } from "lucide-react";
import { SiteLayout } from "@/components/layout/SiteLayout";
import { SafeImage } from "@/components/SafeImage";
import { publicSiteSettingsQuery } from "@/lib/site-settings-query";

type FAQ = { q: string; a: string };
type CustomerCareSettings = {
  title?: string; subtitle?: string; hero_image?: string; video_url?: string; audio_url?: string;
  shop_url?: string; complaint_url?: string; phone?: string; whatsapp?: string; hours?: string; faqs?: FAQ[];
};
const defaults: Required<Pick<CustomerCareSettings, "title" | "subtitle" | "shop_url" | "complaint_url" | "phone" | "whatsapp" | "hours">> = {
  title: "আপনার বাগান ও কেনাকাটার যেকোনো প্রয়োজনে আমরা আছি আপনার পাশে",
  subtitle: "Sheikh Seeds-এর প্রতিটি অর্ডার ও বাগান করার অভিজ্ঞতায় প্রয়োজনীয় সহযোগিতা পেতে Customer Care-এর সঙ্গে থাকুন।",
  shop_url: "/landing/48-seed-combo-new", complaint_url: "/contact", phone: "+8809644553383", whatsapp: "8809644553383", hours: "প্রতিদিন সকাল ৯টা – রাত ১০টা",
};
const defaultFaqs: FAQ[] = [
  { q: "অভিযোগ বা সমস্যার কথা কীভাবে জানাব?", a: "অর্ডার নম্বর ও মোবাইল নম্বর সঙ্গে রেখে আমাদের যোগাযোগ পেজ থেকে Customer Care-এর সঙ্গে যোগাযোগ করুন।" },
  { q: "বীজ থেকে চারা না হলে কী করব?", a: "বীজের প্যাকেট, বপনের তারিখ ও সমস্যার ছবি সংরক্ষণ করুন। এরপর আমাদের সঙ্গে যোগাযোগ করুন।" },
  { q: "অর্ডার সংক্রান্ত সহায়তা কীভাবে পাব?", a: "অর্ডারের সময় ব্যবহৃত মোবাইল নম্বর ও অর্ডার নম্বর দিয়ে আমাদের সঙ্গে যোগাযোগ করুন।" },
];
function validMediaUrl(value?: string) {
  if (!value) return "";
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.toString() : ""; } catch { return ""; }
}
export const Route = createFileRoute("/customer-care")({
  component: CustomerCareLanding,
  head: () => ({ meta: [{ title: "Customer Care — Sheikh Seeds" }, { name: "description", content: "Sheikh Seeds Customer Care — অর্ডার, বীজ ও বাগান সংক্রান্ত সহায়তা এবং যোগাযোগ।" }] }),
});
function CustomerCareLanding() {
  const { data } = useQuery(publicSiteSettingsQuery);
  const cfg = { ...defaults, ...((data?.settings?.customer_care as CustomerCareSettings | undefined) ?? {}) };
  const image = validMediaUrl(cfg.hero_image);
  const video = validMediaUrl(cfg.video_url);
  const audio = validMediaUrl(cfg.audio_url);
  const faqs = Array.isArray(cfg.faqs) && cfg.faqs.length ? cfg.faqs : defaultFaqs;
  const shopUrl = cfg.shop_url || defaults.shop_url;
  const complaintUrl = cfg.complaint_url || defaults.complaint_url;
  const phone = cfg.phone || defaults.phone;
  const whatsapp = (cfg.whatsapp || defaults.whatsapp).replace(/[^0-9]/g, "");
  return (
    <SiteLayout>
      <main className="min-h-screen bg-[#f7faf7] text-slate-800">
        <section className="relative isolate overflow-hidden bg-[#123d2a]">
          {image ? <div className="absolute inset-0 -z-10 opacity-25"><SafeImage src={image} alt="" width={1600} height={700} className="h-full w-full object-cover" /></div> : null}
          <div className="absolute inset-0 -z-10 bg-gradient-to-br from-[#123d2a] via-[#174c35] to-[#0d2c20]" />
          <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-[1.15fr_.85fr]">
            <div className="text-white">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-emerald-50"><Headset className="h-4 w-4" /> Sheikh Seeds Customer Care</div>
              <h1 className="mt-5 max-w-3xl text-3xl font-black leading-tight tracking-tight sm:text-4xl lg:text-5xl">{cfg.title}</h1>
              <p className="mt-4 max-w-2xl text-sm leading-7 text-emerald-50/90 sm:text-base">{cfg.subtitle}</p>
              <div className="mt-7 flex flex-col gap-3 sm:flex-row">
                <a href={shopUrl} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#d4b46a] px-5 py-3.5 text-sm font-extrabold text-[#173b2b] shadow-lg transition hover:-translate-y-0.5"><Sprout className="h-5 w-5" /> নতুন বীজ কিনুন <ArrowRight className="h-4 w-4" /></a>
                <a href={complaintUrl} className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/35 bg-white/10 px-5 py-3.5 text-sm font-bold text-white transition hover:bg-white/15"><MessageCircle className="h-5 w-5" /> আগের সমস্যার সমাধান / অভিযোগ</a>
              </div>
            </div>
            <div className="rounded-3xl border border-white/15 bg-white/10 p-5 text-white shadow-2xl backdrop-blur-sm sm:p-6">
              <div className="flex items-center gap-3"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15"><ShieldCheck className="h-6 w-6" /></div><div><h2 className="font-bold">আপনার পাশে Customer Care</h2><p className="mt-1 text-xs text-emerald-50/80">অর্ডার ও বাগান সংক্রান্ত সহায়তা</p></div></div>
              <div className="mt-5 space-y-3 text-sm text-emerald-50/95"><p className="flex items-center gap-2"><BadgeCheck className="h-4 w-4 shrink-0" /> প্রতিটি সমস্যাকে গুরুত্ব দিয়ে দেখা</p><p className="flex items-center gap-2"><BadgeCheck className="h-4 w-4 shrink-0" /> প্রয়োজনীয় তথ্য নিয়ে দ্রুত সহায়তা</p><p className="flex items-center gap-2"><BadgeCheck className="h-4 w-4 shrink-0" /> অর্ডার ও পণ্য সংক্রান্ত পরামর্শ</p></div>
              <div className="mt-5 rounded-2xl bg-black/15 p-3 text-xs text-emerald-50/90">সাপোর্ট সময়: {cfg.hours}</div>
            </div>
          </div>
        </section>
        {(video || audio) ? <section className="mx-auto grid max-w-6xl gap-4 px-4 py-8 sm:px-6 md:grid-cols-2">{video ? <div className="rounded-2xl border bg-white p-4 shadow-sm"><h2 className="mb-3 font-bold">Customer Care ভিডিও</h2><video controls preload="metadata" className="w-full rounded-xl" src={video}>আপনার ব্রাউজার ভিডিও চালাতে পারছে না।</video></div> : null}{audio ? <div className="rounded-2xl border bg-white p-4 shadow-sm"><h2 className="mb-3 font-bold">আমাদের বার্তা শুনুন</h2><audio controls preload="metadata" className="w-full" src={audio}>আপনার ব্রাউজার অডিও চালাতে পারছে না।</audio></div> : null}</section> : null}
        <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <div className="text-center"><p className="text-xs font-bold uppercase tracking-[.2em] text-emerald-700">How can we help?</p><h2 className="mt-2 text-2xl font-black text-[#173b2b] sm:text-3xl">কী ধরনের সমস্যায় আমাদের জানাবেন?</h2><p className="mx-auto mt-2 max-w-2xl text-sm leading-6 text-slate-500">আপনার সমস্যাটি পরিষ্কারভাবে জানালে দ্রুত সঠিক সহায়তা দিতে সুবিধা হবে।</p></div>
          <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[["বীজ থেকে চারা না হওয়া","বপনের নিয়ম, সময় বা অঙ্কুরোদগম সংক্রান্ত সমস্যা।"],["ভুল বা অসম্পূর্ণ পণ্য","অর্ডারের পণ্যের সঙ্গে পাওয়া পণ্যের অমিল।"],["ক্ষতিগ্রস্ত পণ্য","প্যাকেট বা পণ্য নষ্ট/ক্ষতিগ্রস্ত অবস্থায় পাওয়া।"],["অর্ডার ও ডেলিভারি","অর্ডার, কুরিয়ার বা ডেলিভারির আপডেট।"],["পেমেন্ট ও রিফান্ড","মূল্য পরিশোধ বা টাকা ফেরত সংক্রান্ত প্রশ্ন।"],["অন্যান্য সমস্যা","উপরের তালিকার বাইরে যেকোনো সহযোগিতা।"]].map(([title, desc]) => <div key={title} className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm"><div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><MessageCircle className="h-5 w-5" /></div><h3 className="font-bold text-slate-900">{title}</h3><p className="mt-1 text-sm leading-6 text-slate-500">{desc}</p></div>)}
          </div>
        </section>
        <section className="bg-white py-10"><div className="mx-auto max-w-4xl px-4 sm:px-6"><h2 className="text-center text-2xl font-black text-[#173b2b]">সাধারণ জিজ্ঞাসা</h2><div className="mt-6 space-y-3">{faqs.map((faq, i) => <details key={i} className="rounded-xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer font-bold text-slate-800">{faq.q}</summary><p className="mt-3 text-sm leading-7 text-slate-600">{faq.a}</p></details>)}</div></div></section>
        <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6"><div className="rounded-3xl bg-[#eaf2eb] p-6 sm:p-8"><div className="grid items-center gap-6 md:grid-cols-[1fr_auto]"><div><h2 className="text-xl font-black text-[#173b2b] sm:text-2xl">আমাদের সঙ্গে সরাসরি কথা বলুন</h2><p className="mt-2 text-sm text-slate-600">অর্ডার নম্বর ও অর্ডারের মোবাইল নম্বর কাছে রাখুন।</p><p className="mt-3 text-sm font-semibold text-emerald-800">সাপোর্ট সময়: {cfg.hours}</p></div><div className="flex flex-col gap-2 sm:flex-row"><a href={`tel:${phone.replace(/[^+0-9]/g, "")}`} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#174c35] px-5 py-3 text-sm font-bold text-white"><Phone className="h-4 w-4" /> কল করুন</a><a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-emerald-800"><MessageCircle className="h-4 w-4" /> WhatsApp</a></div></div></div></section>
        <section className="border-t border-emerald-100 bg-[#123d2a] py-8 text-center text-white"><Truck className="mx-auto h-6 w-6 text-[#d4b46a]" /><p className="mt-2 text-sm font-semibold">Sheikh Seeds — আপনার বাগানের নির্ভরযোগ্য সঙ্গী</p><a href={shopUrl} className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#d4b46a] px-5 py-2.5 text-sm font-bold text-[#173b2b]">নতুন বীজ কিনুন <ArrowRight className="h-4 w-4" /></a></section>
      </main>
    </SiteLayout>
  );
}
