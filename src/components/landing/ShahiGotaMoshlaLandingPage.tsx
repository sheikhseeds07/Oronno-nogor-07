import { getLandingPageForRoute } from "@/lib/landing-page-cache.functions";
import { SafeImage } from "@/components/SafeImage";
import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ShieldCheck, Truck, Star, Sparkles } from "lucide-react";
import { publicSiteSettingsQuery } from "@/lib/site-settings-query";
import { placeLandingOrder } from "@/lib/place-order.functions";
import { useCheckoutAutofill } from "@/lib/useCheckoutAutofill";
import { taka } from "@/lib/format";
import { toast } from "sonner";
import { notifyOrderError } from "@/lib/order-block";
import { trackInitiateCheckout, trackPurchase } from "@/lib/fbq";
import { getFbContext } from "@/lib/fb-context";
import { FacebookPixel } from "@/components/layout/FacebookPixel";
import { Footer } from "@/components/layout/Footer";
import { mergeContent, DEFAULT_FEATURES, DEFAULT_WHY, DEFAULT_REVIEWS, Feature, WhyItem, Review } from "@/lib/landing-content";
import { toImg, imgFallback } from "@/lib/img";
import brandLogoFile from "@/assets/logo.jpg";
import { LP_SHARED_STYLE, LpFloatingCta, LpCheckoutCard } from "@/components/landing/lp-shared";


type Product = { id: string; name: string; price: number; sale_price: number | null; images: string[] | null };
type Addon = { product_id?: string; name: string; price: number; image?: string; old_price?: number; badge?: string; delivery_fee?: number | null };
type Props = { slug: string };

const icons = ["🌱", "✅", "🪴", "🚚", "🛡️", "⭐"];

const SPICE_LANDING_STYLE = `
@import url('https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&family=Noto+Serif+Bengali:wght@500;600;700;800&display=swap');
.spice-page{font-family:"Hind Siliguri",sans-serif;background:radial-gradient(ellipse at 12% 12%,rgba(178,105,48,.10),transparent 30%),radial-gradient(ellipse at 90% 34%,rgba(104,53,27,.08),transparent 28%),linear-gradient(180deg,#fbf5e9,#f6eddd 48%,#fbf6ec);color:#382417}
.spice-page:before{content:"";position:absolute;inset:0;pointer-events:none;opacity:.16;background-image:radial-gradient(circle at 20% 30%,#a76b3d 1px,transparent 2px),radial-gradient(circle at 80% 60%,#a76b3d 1px,transparent 2px);background-size:42px 42px}
.spice-page .spice-hero,.spice-page .spice-section{background:rgba(255,252,245,.94);border:1px solid rgba(126,72,36,.15);box-shadow:0 18px 55px -38px rgba(73,39,19,.42)}
.spice-page .spice-image-frame{background:linear-gradient(145deg,#f8e8cb,#fff9ee);border:1px solid rgba(126,72,36,.17)}
.spice-page .spice-kicker{color:#a3542d;letter-spacing:.08em}
.spice-page .spice-price{color:#8b3d20}
.spice-page .spice-pill{background:#f2e2c8;color:#783b22;border:1px solid rgba(126,72,36,.12)}
.spice-page .spice-feature{background:#fffaf1;border:1px solid rgba(155,91,47,.14)}
.spice-page .spice-motif{color:rgba(125,62,31,.16);user-select:none;pointer-events:none}
.spice-page h1,.spice-page h2,.spice-page h3{font-family:"Noto Serif Bengali","Hind Siliguri",serif}
.spice-page .spice-fade{animation:spiceFade .8s ease both}

.spice-page .spice-reveal{animation:none}
.spice-page #lp-order-form-pro{border:1px solid rgba(122,46,23,.16);border-radius:24px;box-shadow:0 20px 50px -34px rgba(91,43,20,.48)}
.spice-page .spice-center{max-width:780px;margin-left:auto;margin-right:auto;text-align:center}
.spice-page .spice-ingredient{background:#fffaf2;border:1px solid #ead9c3;border-radius:14px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px}
.spice-page .spice-recipe{background:rgba(255,250,241,.94);border:1px solid #ead9c3;border-radius:16px;padding:14px;text-align:center}
@keyframes spiceFade{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:translateY(0)}}

@media(max-width:640px){.spice-page .spice-hero{border-radius:24px}.spice-page main{padding-left:12px;padding-right:12px}.spice-page .spice-ingredient{font-size:13px;padding:9px 10px}}
`;

export function ShahiGotaMoshlaLandingPage({ slug }: Props) {
  const variant: string = ["spice"][0] || "spice";
  const navigate = useNavigate();
  const runPlaceOrder = useServerFn(placeLandingOrder);

  const qty = 1;
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", address: "", note: "" });
  const [formInView, setFormInView] = useState(false);
  const goOrder = () => document.getElementById("lp-order")?.scrollIntoView({ behavior: "smooth" });
  useEffect(() => { const el = document.getElementById("lp-order"); if (!el || typeof IntersectionObserver === "undefined") return; const obs = new IntersectionObserver(([e]) => setFormInView(Boolean(e?.isIntersecting)), { threshold: 0.12, rootMargin: "0px 0px -10% 0px" }); obs.observe(el); return () => obs.disconnect(); });
  const { data: page, isLoading } = useQuery({
    queryKey: ["landing-professional", slug],
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    queryFn: () => getLandingPageForRoute({ data: { slug } }),
  });
  const { data: settingsRow } = useQuery(publicSiteSettingsQuery);
  const settings = (settingsRow?.settings as { site_name?: string; tagline?: string; logo_url?: string }) ?? {};
  const C = mergeContent(page?.planting_steps);
  const product = (page?.products ?? null) as Product | null;

  const features = ((Array.isArray(page?.features) && page.features.length ? page.features : DEFAULT_FEATURES) as Feature[]);
  const why = ((Array.isArray(page?.why_choose_us) && page.why_choose_us.length ? page.why_choose_us : DEFAULT_WHY) as WhyItem[]);
  const reviews = ((Array.isArray(page?.reviews) && page.reviews.length ? page.reviews : DEFAULT_REVIEWS) as Review[]);
  const heroImage = page?.hero_image || product?.images?.[0] || "/placeholder.svg";
  const basePrice = Number(page?.sale_price ?? product?.sale_price ?? page?.regular_price ?? product?.price ?? 0);
  const regularPrice = Number(page?.regular_price ?? product?.price ?? 0) || null;
  const delivery = Number(page?.main_delivery_fee ?? 70);
  const packages = product ? [{ name: product.name, price: basePrice, old: regularPrice, image: heroImage, product_id: product.id, delivery_fee: delivery }] : [];
  const selectedPackage = packages[0];
  const subtotal = selectedPackage ? selectedPackage.price * qty : 0;
  const shipping = selectedPackage ? selectedPackage.delivery_fee : delivery;
  const total = subtotal + shipping;
  const theme = page?.theme_color || (variant === "spice" ? "#873a1e" : variant === "premium" ? "#166534" : "#0f766e");
  const discount = regularPrice && basePrice < regularPrice ? Math.round(((regularPrice - basePrice) / regularPrice) * 100) : 0;

  useCheckoutAutofill({ form, setForm: updater => setForm(f => updater(f) as typeof f), items: selectedPackage ? [{ id: selectedPackage.product_id || product.id, name: selectedPackage.name, price: selectedPackage.price, quantity: qty }] : [], subtotal, total, deliveryFee: shipping });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name || !form.phone || !form.address) return toast.error("নাম, ফোন ও ঠিকানা পূরণ করুন");
    if (!selectedPackage) return toast.error("এই পণ্যের তথ্য পাওয়া যায়নি");
    setSubmitting(true);
    try {
      const items = [{ id: selectedPackage.product_id, name: selectedPackage.name, price: selectedPackage.price, quantity: qty }];
      trackInitiateCheckout(items, total);
      const order = await runPlaceOrder({ data: { landing_slug: slug, customer_name: form.name, customer_phone: form.phone.replace(/[\s-]/g, ""), customer_address: form.address, delivery_fee: shipping, items, notes: form.note || null, ...getFbContext() } });
      trackPurchase(items, total, order.id, order.marketing_source);
      toast.success("অর্ডার সফল হয়েছে!");
      navigate({ to: "/order/$id", params: { id: order.id } });
    } catch (err) { notifyOrderError(err); setSubmitting(false); }
  };

  if (isLoading) return <div className="min-h-screen grid place-items-center"><div className="animate-pulse font-bold">লোড হচ্ছে...</div></div>;
  if (!page) return <div className="min-h-screen grid place-items-center">পেজ পাওয়া যায়নি</div>;
  const brand = settings.site_name || "Sheikh Seeds";
  const logo = settings.logo_url || brandLogoFile;
  const faqItems = Array.isArray((page as { faq?: unknown }).faq) ? (page as { faq: { q: string; a: string }[] }).faq : [];
  const Cta = ({ children = C.red_cta_text }: { children?: React.ReactNode }) => <button type="button" onClick={() => document.getElementById("lp-order")?.scrollIntoView({ behavior: "smooth" })} className="w-full rounded-2xl py-4 px-6 text-white font-black text-[17px] shadow-lg transition hover:-translate-y-0.5 active:scale-[.99]" style={{ background: theme }}>{children}</button>;

  return <div className={variant === "spice" ? "spice-page relative min-h-screen overflow-hidden text-[#352319]" : variant === "premium" ? "min-h-screen bg-[#f5f7f2] text-slate-800" : "min-h-screen bg-slate-50 text-slate-800"} style={{ ["--lp-theme" as string]: theme }}>
    <FacebookPixel eager /><style>{LP_SHARED_STYLE}</style>{variant === "spice" && <style>{SPICE_LANDING_STYLE}</style>}

    {C.show_popup && <div className="hidden" aria-hidden="true" />}
        {page.top_bar_text && (page.planting_steps as { top_bar_enabled?: boolean } | null)?.top_bar_enabled !== false && <div className="text-white text-center text-sm sm:text-base font-extrabold leading-5 py-2 px-3 whitespace-nowrap overflow-hidden text-ellipsis" style={{ background: theme, fontFamily: '"Noto Serif Bengali", "Hind Siliguri", serif' }}>{page.top_bar_text}</div>}

    <main className={variant === "spice" ? "relative z-10 max-w-4xl mx-auto px-3 py-5 sm:px-5 sm:py-8 space-y-5 sm:space-y-7" : "max-w-5xl mx-auto px-4 py-5 sm:py-8 space-y-6"}>
      <section className="relative isolate overflow-hidden rounded-[28px] bg-[#2d160f] shadow-[0_18px_50px_-24px_rgba(57,27,13,.45)]">
        <div className="absolute inset-0">
          {heroImage !== "/placeholder.svg" ? <SafeImage src={toImg(heroImage, { w: 1200, q: 88 })} alt={page.title} className="h-full w-full object-cover"/> : <div className="h-full w-full bg-[radial-gradient(circle_at_50%_35%,#9a5930,#32180f_75%)]"/>}
          <div className="absolute inset-0 bg-gradient-to-t from-[#1d0e09]/95 via-[#2a150d]/55 to-[#241108]/25"/>
        </div>
        <div className="relative z-10 mx-auto flex min-h-[430px] max-w-3xl flex-col items-center justify-end px-5 pb-8 pt-10 text-center text-white sm:min-h-[520px] sm:px-10 sm:pb-12">
          <span className="rounded-full border border-white/30 bg-black/25 px-4 py-2 text-xs font-extrabold tracking-wide backdrop-blur-sm">✦ {C.offer_badge_text || "শাহী মসলার বিশেষ আয়োজন"} ✦</span>
          <h1 className="mt-5 max-w-2xl text-3xl font-black leading-tight drop-shadow sm:text-5xl">{page.hero_title || page.title}</h1>
          {page.hero_subtitle && <p className="mt-3 max-w-xl text-base font-semibold leading-relaxed text-orange-100 sm:text-lg">{page.hero_subtitle}</p>}
          <div className="mt-5 flex items-center justify-center gap-3">
            <span className="text-4xl font-black text-white sm:text-5xl">{taka(basePrice)}</span>
            {regularPrice && regularPrice > basePrice && <span className="text-lg text-white/65 line-through">{taka(regularPrice)}</span>}
          </div>
          <div className="mt-2 rounded-full bg-[#f6d7a2] px-4 py-1.5 text-sm font-black text-[#552713]">সারা দেশে সম্পূর্ণ ফ্রি ডেলিভারি</div>
          <p className="mt-3 text-sm text-white/85">২০ ধরনের বাছাই করা গোটা মসলা · মোট ৫৩০ গ্রাম</p>
          <div className="mt-5 w-full max-w-xs"><Cta>৯৯০ টাকায় অর্ডার করুন</Cta></div>
        </div>
      </section>

      <section className="spice-center px-2 py-2">
        <div className="spice-kicker text-xs font-black">২০টি প্রিমিয়াম আইটেম · মোট ৫৩০ গ্রাম</div>
        <h2 className="text-2xl sm:text-3xl font-black mt-2">নিজের মসলা নিজেই তৈরি করুন</h2>
        <p className="text-sm sm:text-base text-[#74543d] mt-2 leading-7">প্রতিটি উপাদান পরিষ্কার-পরিচ্ছন্ন ও প্রিমিয়াম কোয়ালিটির। প্যাকেজে থাকছে ২০ ধরনের বাছাই করা গোটা মসলা।</p>
      </section>
      <section className="spice-section rounded-2xl p-4 sm:p-5">
        <div className="text-center mb-4"><div className="spice-kicker text-xs font-black">PACKAGE CONTENTS</div><h2 className="text-xl sm:text-2xl font-black mt-1">প্যাকেজে যা যা থাকছে</h2></div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {[
            ["ধনিয়া","৪০ গ্রাম"],["রাঁধুনি","৩০ গ্রাম"],["মিষ্টি জিরা (মৌরি)","৪০ গ্রাম"],["জিরা","৪০ গ্রাম"],["শাহী জিরা","২০ গ্রাম"],["এলাচ","২০ গ্রাম"],["লবঙ্গ","২০ গ্রাম"],["দারুচিনি","২৫ গ্রাম"],["জয়ফল","৫টি"],["জয়ত্রী","২০ গ্রাম"],["সরিষা","৩০ গ্রাম"],["কাবাব চিনি","২০ গ্রাম"],["পিপুল","২০ গ্রাম"],["স্টার ফুল","২০ গ্রাম"],["সাদা গোল মরিচ","২০ গ্রাম"],["কালো গোল মরিচ","২০ গ্রাম"],["মেথি","৩০ গ্রাম"],["পাঁচ ফোড়ন","৪০ গ্রাম"],["আজওয়ান","৩০ গ্রাম"],["গোলাপের পাপড়ি","১০ গ্রাম"]
          ].map(([name,amount])=><div key={name} className="spice-ingredient"><span className="font-bold">{name}</span><span className="text-[#98502d] font-extrabold whitespace-nowrap">{amount}</span></div>)}
        </div>
        <div className="text-center mt-4 rounded-2xl bg-[#f2e2c8] text-[#783b22] py-3 font-black">মোট ওজন: ৫৩০ গ্রাম</div>
      </section>
      <section className="spice-center py-1">
        <div className="text-4xl mb-2">🍲 🌶️ 🫚</div>
        <h2 className="text-2xl sm:text-3xl font-black">এক প্যাকেজে ১৩ ধরনের মসলা তৈরির গাইড</h2>
        <p className="mt-2 text-sm sm:text-base leading-7 text-[#74543d]">বাবুর্চিদের রান্নার রেসিপি ও প্রস্তুত প্রণালীসহ ইউজার ম্যানুয়েল পাবেন, যাতে ঘরেই নিজের পছন্দমতো মসলা তৈরি করতে পারেন।</p>
      </section>
      <section className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {["শাহী গরম মসলা","বিরিয়ানি মসলা","কাচ্চি বিরিয়ানি মসলা","রোস্ট মসলা","কোরমা মসলা","রেজালা মসলা","চটপটি মসলা","হালিম মসলা","ফ্রাইড চিকেন মসলা","মেজবানী মসলা","কালাভুনা মসলা","মাছের মসলা","সবজি রান্নার মসলা"].map((x,i)=><div key={x} className="spice-recipe"><div className="text-2xl mb-1">{["🍛","🍚","🥘","🍗","🥣","🍲","🥔","🍜","🍗","🍖","🥩","🐟","🥬"][i]}</div><div className="font-bold text-sm">{x}</div></div>)}
      </section>

      {variant === "spice" && page.description && <section className="spice-section rounded-3xl p-4 sm:p-6"><div className="spice-kicker text-[11px] font-black uppercase">পণ্যের পরিচিতি</div><h2 className="mt-1 text-xl sm:text-2xl font-black">শাহী গোটা মসলা সম্পর্কে</h2><p className="mt-2 text-sm sm:text-base leading-7 text-[#684632] whitespace-pre-line">{page.description}</p></section>}
      {C.gallery_images.length > 0 && <section className="grid sm:grid-cols-2 gap-3">{C.gallery_images.map((src, i) => <SafeImage key={src + i} src={toImg(src, { w: 900, q: 82 })} alt={`${page.title} ${i + 1}`} className="w-full rounded-2xl object-cover border"/>)}</section>}

      <section className="spice-section rounded-2xl p-4 sm:p-5 spice-center">
        <div className="spice-kicker text-xs font-black">QUALITY & TRUST</div>
        <h2 className="text-2xl font-black mt-1">প্রিমিয়াম মান, নিশ্চিন্ত কেনাকাটা</h2>
        <div className="grid sm:grid-cols-2 gap-3 mt-5 text-left">
          <div className="spice-feature rounded-2xl p-4"><div className="text-2xl">🧼</div><div className="font-black mt-2">পরিষ্কার ও বাছাই করা মসলা</div><p className="text-sm text-[#74543d] mt-1">প্রতিটি আইটেম পরিচ্ছন্ন ও প্রিমিয়াম কোয়ালিটির।</p></div>
          <div className="spice-feature rounded-2xl p-4"><div className="text-2xl">👨‍🍳</div><div className="font-black mt-2">অভিজ্ঞ বাবুর্চি ও শেফদের গাইড</div><p className="text-sm text-[#74543d] mt-1">মসলা প্রস্তুত ও রান্নার রেসিপির নির্দেশনা।</p></div>
          <div className="spice-feature rounded-2xl p-4"><div className="text-2xl">🔍</div><div className="font-black mt-2">পণ্য যাচাইয়ের সুযোগ</div><p className="text-sm text-[#74543d] mt-1">প্রতিটি আইটেম দেখে নিতে পারবেন; পছন্দ না হলে ডেলিভারি খরচ দিয়ে রিটার্নের সুযোগ।</p></div>
          <div className="spice-feature rounded-2xl p-4"><div className="text-2xl">🚚</div><div className="font-black mt-2">সারা দেশে ফ্রি ডেলিভারি</div><p className="text-sm text-[#74543d] mt-1">ক্যাশ অন ডেলিভারিতে পণ্য হাতে পেয়ে মূল্য পরিশোধ করুন।</p></div>
        </div>
      </section>



      {variant !== "spice" && (<section className="space-y-3"><div className="text-center"><div className="text-xs font-black uppercase tracking-widest" style={{ color: theme }}>{C.reviews_kicker || "কাস্টমার ফিডব্যাক"}</div><h2 className="text-2xl font-black">{C.reviews_title || "ক্রেতারা যা বলছেন"}</h2></div><div className="grid md:grid-cols-3 gap-3">{reviews.map((r, i) => <article key={i} className="bg-white border rounded-2xl p-4"><div className="flex gap-1 text-amber-400">{Array.from({ length: Math.max(1, Math.min(5, Number(r.rating) || 5)) }).map((_, j) => <Star key={j} className="w-4 h-4 fill-current"/>)}</div><p className="text-sm leading-relaxed mt-3 text-slate-600">“{r.text}”</p><div className="font-bold text-sm mt-3">{r.name}</div></article>)}</div></section>)}

      {variant === "spice" && faqItems.length > 0 && <section className="spice-section rounded-3xl p-4 sm:p-6"><div className="spice-kicker text-[11px] font-black uppercase">সাধারণ জিজ্ঞাসা</div><h2 className="mt-1 text-xl sm:text-2xl font-black">{page.faq_heading || "আপনার কিছু প্রশ্নের উত্তর"}</h2><div className="mt-3 divide-y divide-[#ead9c3]">{faqItems.map((item,i)=><details key={`${item.q}-${i}`} className="py-3"><summary className="cursor-pointer font-bold text-sm sm:text-base">{item.q}</summary><p className="pt-2 text-sm leading-6 text-[#74543d] whitespace-pre-line">{item.a}</p></details>)}</div></section>}
      <section id="lp-order" className="scroll-mt-24 space-y-3">{variant !== "spice" && <LpOrderNote />}<LpCheckoutCard formId="lp-order-form-pro" onSubmit={submit} values={{ name: form.name, phone: form.phone, address: form.address }} onChange={(k, v) => setForm({ ...form, [k]: v })} packages={packages} selectedPkg={0} onSelectPkg={() => undefined} themeColor={theme} subtotal={subtotal} deliveryFee={shipping} total={total} submitting={submitting} submitText={C.submit_text || page.cta_text || "অর্ডার কনফার্ম করুন"} hideSubmit /></section>
    </main>
    {variant === "spice" ? <div className="relative z-10 mx-auto max-w-5xl px-4 pb-24 pt-3 text-center text-xs text-[#89684d]">© {new Date().getFullYear()} {brand} · শাহী গোটা মসলা · সারা দেশে ফ্রি ডেলিভারি</div> : <div className="pb-24"><Footer /></div>}
    <LpFloatingCta formInView={formInView} formId="lp-order-form-pro" submitting={submitting} total={total} subtotal={subtotal} regular={regularPrice} productName={packages[0]?.name || brand} ctaText={page.cta_text || "এখনই অর্ডার করুন"} themeColor={theme} onScrollToOrder={goOrder} />
  </div>;
}
