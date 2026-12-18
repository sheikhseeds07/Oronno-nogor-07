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
.spice-page{font-family:"Hind Siliguri",sans-serif;background:radial-gradient(ellipse at 8% 8%,rgba(194,112,52,.18),transparent 28%),radial-gradient(ellipse at 92% 24%,rgba(104,48,24,.13),transparent 30%),radial-gradient(ellipse at 48% 82%,rgba(220,169,95,.18),transparent 38%),linear-gradient(145deg,#fbf2e2 0%,#f2e2c9 48%,#fff8ed 100%);color:#382417}
.spice-page:before{content:"";position:absolute;inset:0;pointer-events:none;opacity:.18;background-image:radial-gradient(ellipse at 18% 22%,rgba(132,67,34,.55) 0 1px,transparent 2px),radial-gradient(ellipse at 78% 62%,rgba(184,118,54,.5) 0 1px,transparent 2px),radial-gradient(ellipse at 52% 88%,rgba(104,53,27,.38) 0 1px,transparent 2px);background-size:37px 43px,53px 47px,61px 59px;animation:spiceDustDrift 28s linear infinite}
.spice-page .spice-hero,.spice-page .spice-section{background:rgba(255,252,245,.91);border:1px solid rgba(126,72,36,.16);box-shadow:0 18px 55px -38px rgba(73,39,19,.48);backdrop-filter:blur(7px);transition:transform .35s ease,box-shadow .35s ease,border-color .35s ease}
.spice-page .spice-section:hover{transform:translateY(-2px);box-shadow:0 22px 48px -34px rgba(73,39,19,.52);border-color:rgba(164,91,43,.28)}
.spice-page .spice-image-frame{background:radial-gradient(ellipse at 50% 35%,#fff9ed 0%,#f2dfc0 68%,#e6c99d 100%);border:1px solid rgba(126,72,36,.2);box-shadow:0 18px 42px -30px rgba(85,44,20,.55)}
.spice-page .lp-floating-cta--offer{background:rgba(255,248,237,.96)!important;border-top:1px solid rgba(126,72,36,.2)!important;box-shadow:0 -12px 32px -22px rgba(91,43,20,.45);backdrop-filter:blur(18px)}
.spice-page .lp-floating-cta--confirm{background:transparent!important;border:0!important;box-shadow:none!important;backdrop-filter:none!important}
.spice-page .lp-floating-offer-button{background:linear-gradient(120deg,#71351f 0%,#9f4828 52%,#bd7738 100%)!important;box-shadow:0 10px 25px -12px rgba(112,49,27,.72),inset 0 1px 0 rgba(255,255,255,.22)}
.spice-page .lp-confirm-cta{background:linear-gradient(120deg,#71351f 0%,#9f4828 52%,#bd7738 100%)!important;border:1px solid rgba(255,224,180,.5);box-shadow:0 14px 34px -14px rgba(112,49,27,.72),inset 0 1px 0 rgba(255,255,255,.2)}
.spice-page .lp-confirm-cta:hover{box-shadow:0 20px 40px -14px rgba(112,49,27,.78)}
.spice-page .spice-image-frame img{animation:spiceImageSettle .9s cubic-bezier(.2,.75,.25,1) both}
.spice-page .spice-section{animation:spiceRise .65s cubic-bezier(.2,.75,.25,1) both}
.spice-page .spice-section:nth-of-type(2){animation-delay:.08s}
.spice-page .spice-section:nth-of-type(3){animation-delay:.16s}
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
@keyframes spiceRise{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:translateY(0)}}
@keyframes spiceImageSettle{from{opacity:.65;transform:scale(1.012)}to{opacity:1;transform:scale(1)}}
@keyframes spiceDustDrift{from{background-position:0 0,0 0,0 0}to{background-position:37px 43px,-53px 47px,61px -59px}}

@media(max-width:640px){.spice-page .spice-hero{border-radius:24px}.spice-page main{padding-left:12px;padding-right:12px}.spice-page .spice-ingredient{font-size:13px;padding:9px 10px}.spice-page .lp-confirm-cta{min-height:50px;padding:12px 14px;font-size:15px}}
@media(prefers-reduced-motion:reduce){.spice-page:before,.spice-page .spice-image-frame img,.spice-page .spice-section{animation:none!important;transition:none!important}}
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

    <main className={variant === "spice" ? "relative z-10 max-w-4xl mx-auto px-3 py-3 sm:px-5 sm:py-5 space-y-3 sm:space-y-4" : "max-w-5xl mx-auto px-4 py-5 sm:py-8 space-y-6"}>
      <section className="spice-center rounded-2xl border border-[#ead9c3] bg-[#fffaf2] px-4 py-4 sm:py-5 shadow-sm">
        <div className="spice-kicker text-xs font-black tracking-wide">SPICE AROMA · বিশেষ অফার</div>
        <h1 className="mt-1 text-2xl font-black leading-snug text-[#542b1a] sm:text-3xl">২০ টি প্রিমিয়াম শাহী গোটা মশলা</h1>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <span className="text-2xl font-black text-[#8b3d20] sm:text-3xl">মাত্র ৯৯০ টাকা</span>
          <span className="rounded-full bg-[#e8d2ad] px-3 py-1 text-sm font-extrabold text-[#62371f]">ডেলিভারি ফ্রি</span>
        </div>
        <p className="mt-1 text-xs font-semibold text-[#876448]">সারা বাংলাদেশে ক্যাশ অন ডেলিভারি</p>
        <p className="mx-auto mt-3 max-w-3xl text-sm font-bold leading-6 text-[#382417] sm:text-base">
          সাথে থাকছে অভিজ্ঞ বাবুর্চিদের মতো করে রান্নার জন্য <strong>১৩ ধরনের মসলা তৈরির পূর্ণাঙ্গ ইউজার ম্যানুয়েল</strong>—শাহী গরম মসলা, মেজবানী মসলা, কালাভুনা, মাছের মসলা, সবজির মসলা, কোরমা, রোস্ট, রেজালা, চটপটি, হালিম, বিরিয়ানি, কাচ্চি ও ফ্রাইড চিকেন।
        </p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={goOrder} className="rounded-xl bg-[#873a1e] px-5 py-2.5 text-sm font-black text-white shadow-sm">এখনই অর্ডার করুন</button>
          <button type="button" onClick={goOrder} className="rounded-xl border border-[#873a1e] bg-white px-5 py-2.5 text-sm font-black text-[#873a1e]">অফারটি নিতে চাই</button>
        </div>
      </section>
      <section className="overflow-hidden rounded-2xl border border-[#ead9c3] bg-[#f1e4d0] shadow-sm">
        {heroImage !== "/placeholder.svg" ? <SafeImage src={toImg(heroImage, { w: 1400, q: 90 })} alt={page.title} className="block h-auto max-h-none w-full object-contain"/> : <div className="grid aspect-[4/3] place-items-center text-5xl">🌶️ 🫚</div>}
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
      <section className="spice-section rounded-2xl px-4 py-4 text-center">
        <p className="text-base font-black leading-7 text-[#382417] sm:text-lg">প্রতিটি মশলার কম্বিনেশন দেশের সেরা অভিজ্ঞ বাবুর্চি ও শেফদের তত্ত্বাবধানে প্রস্তুত করা হয়েছে।</p>
        <button type="button" onClick={goOrder} className="mt-3 rounded-xl bg-[#873a1e] px-6 py-2.5 text-sm font-black text-white shadow-sm">আপনার প্যাকেজটি অর্ডার করুন</button>
      </section>
      {C.gallery_images.length > 0 && <section className="grid sm:grid-cols-2 gap-3">{C.gallery_images.map((src, i) => <SafeImage key={src + i} src={toImg(src, { w: 900, q: 82 })} alt={`${page.title} ${i + 1}`} className="h-auto w-full rounded-2xl object-contain border"/>)}</section>}

      <section className="spice-section rounded-2xl px-4 py-4 sm:px-5">
        <h2 className="mb-3 text-center text-lg font-black text-[#542b1a]">পণ্যের বৈশিষ্ট্য</h2>
        <div className="grid grid-cols-2 gap-2 text-sm font-bold text-[#563a27]">
          <div className="rounded-xl bg-[#fffaf1] px-3 py-2.5">✓ ২০ ধরনের বাছাই করা গোটা মসলা</div>
          <div className="rounded-xl bg-[#fffaf1] px-3 py-2.5">✓ মোট ওজন ৫৩০ গ্রাম</div>
          <div className="rounded-xl bg-[#fffaf1] px-3 py-2.5">✓ ১৩ ধরনের মসলা তৈরির ম্যানুয়েল</div>
          <div className="rounded-xl bg-[#fffaf1] px-3 py-2.5">✓ সারা দেশে ডেলিভারি ফ্রি</div>
          <div className="rounded-xl bg-[#fffaf1] px-3 py-2.5">✓ ক্যাশ অন ডেলিভারি</div>
          <div className="rounded-xl bg-[#fffaf1] px-3 py-2.5">✓ অভিজ্ঞ শেফদের তত্ত্বাবধানে প্রস্তুত</div>
        </div>
        <div className="mt-3 text-center"><button type="button" onClick={goOrder} className="rounded-xl bg-[#873a1e] px-6 py-2.5 text-sm font-black text-white shadow-sm">এখনই অর্ডার কনফার্ম করুন</button></div>
      </section>

      {variant !== "spice" && (<section className="space-y-3"><div className="text-center"><div className="text-xs font-black uppercase tracking-widest" style={{ color: theme }}>{C.reviews_kicker || "কাস্টমার ফিডব্যাক"}</div><h2 className="text-2xl font-black">{C.reviews_title || "ক্রেতারা যা বলছেন"}</h2></div><div className="grid md:grid-cols-3 gap-3">{reviews.map((r, i) => <article key={i} className="bg-white border rounded-2xl p-4"><div className="flex gap-1 text-amber-400">{Array.from({ length: Math.max(1, Math.min(5, Number(r.rating) || 5)) }).map((_, j) => <Star key={j} className="w-4 h-4 fill-current"/>)}</div><p className="text-sm leading-relaxed mt-3 text-slate-600">“{r.text}”</p><div className="font-bold text-sm mt-3">{r.name}</div></article>)}</div></section>)}

      <section id="lp-order" className="scroll-mt-24 space-y-3">{variant !== "spice" && <LpOrderNote />}<LpCheckoutCard formId="lp-order-form-pro" onSubmit={submit} values={{ name: form.name, phone: form.phone, address: form.address }} onChange={(k, v) => setForm({ ...form, [k]: v })} packages={packages} selectedPkg={0} onSelectPkg={() => undefined} themeColor={theme} subtotal={subtotal} deliveryFee={shipping} total={total} submitting={submitting} submitText={C.submit_text || page.cta_text || "অর্ডার কনফার্ম করুন"} hideSubmit /></section>
    </main>
    {variant === "spice" ? <div className="relative z-10 mx-auto max-w-5xl px-4 pb-24 pt-3 text-center text-xs text-[#89684d]">© {new Date().getFullYear()} {brand} · শাহী গোটা মসলা · সারা দেশে ফ্রি ডেলিভারি</div> : <div className="pb-24"><Footer /></div>}
    <LpFloatingCta formInView={formInView} formId="lp-order-form-pro" submitting={submitting} total={total} subtotal={subtotal} regular={regularPrice} productName={packages[0]?.name || brand} ctaText={page.cta_text || "এখনই অর্ডার করুন"} themeColor={theme} onScrollToOrder={goOrder} />
  </div>;
}
