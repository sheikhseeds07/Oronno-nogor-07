import { getLandingPageForRoute } from "@/lib/landing-page-cache.functions";
import { SafeImage } from "@/components/SafeImage";
import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ShieldCheck, Truck, Star, Sparkles } from "lucide-react";
import { publicSiteSettingsQuery } from "@/lib/site-settings-query";
import { placeLandingOrder, createLandingCheckoutIntent } from "@/lib/place-order.functions";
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
.spice-page{font-family:"Hind Siliguri",sans-serif;background:linear-gradient(145deg,#f7f1e8 0%,#efe5d7 52%,#faf7f0 100%);color:#30251f;scroll-behavior:auto;overflow:visible;overscroll-behavior-y:auto;touch-action:pan-y;-webkit-overflow-scrolling:touch}
.spice-page main{touch-action:pan-y;overflow:visible}
.spice-page .spice-hero,.spice-page .spice-section{background:#fffdf9;border:1px solid #e8ded1;box-shadow:0 8px 24px -18px rgba(53,37,27,.28);transition:border-color .2s ease,box-shadow .2s ease}
.spice-page .spice-section:hover{border-color:#d8c5ae;box-shadow:0 10px 26px -20px rgba(53,37,27,.34)}
.spice-page .spice-image-frame{background:#f3ece2;border:1px solid #e3d7c8;box-shadow:0 8px 22px -18px rgba(53,37,27,.3)}
.spice-page .lp-floating-cta--offer{background:rgba(255,253,249,.98)!important;border-top:1px solid #e5d9cb!important;box-shadow:0 -6px 20px -16px rgba(53,37,27,.3)}
.spice-page .lp-floating-cta--confirm{background:transparent!important;border:0!important;box-shadow:none!important;backdrop-filter:none!important}
.spice-page .lp-floating-offer-button,.spice-page .lp-confirm-cta{background:linear-gradient(115deg,#69351f 0%,#87452a 58%,#a45d35 100%)!important;color:#fff!important;border:1px solid rgba(255,255,255,.22);box-shadow:0 7px 18px -10px rgba(85,43,25,.55)}
.spice-page .lp-confirm-cta{min-height:52px;letter-spacing:0}
.spice-page .lp-confirm-cta:hover{box-shadow:0 10px 22px -12px rgba(85,43,25,.62)}
.spice-page .spice-image-frame img{animation:spiceImageSettle .45s ease-out both}
.spice-page .spice-section{animation:none}
.spice-page .spice-kicker{color:#87502f;letter-spacing:.06em}
.spice-page .spice-price{color:#783b25}
.spice-page .spice-pill{background:#f0e6d9;color:#65402c;border:1px solid #e2d4c4}
.spice-page .spice-feature{background:#faf6ef;border:1px solid #e8ded1}
.spice-page .spice-motif{color:rgba(105,65,43,.12);user-select:none;pointer-events:none}
.spice-page h1,.spice-page h2,.spice-page h3{font-family:"Noto Serif Bengali","Hind Siliguri",serif;color:#38271e}
.spice-page .spice-fade{animation:spiceFade .45s ease-out both}
.spice-page .spice-reveal{animation:none}
.spice-page #lp-order-form-pro{border:1px solid #e5d9cb;border-radius:22px;box-shadow:0 10px 28px -22px rgba(53,37,27,.35)}
.spice-page .spice-center{max-width:780px;margin-left:auto;margin-right:auto;text-align:center}
.spice-page .spice-ingredient{background:#faf7f1;border:1px solid #e9dfd2;border-radius:12px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px;color:#403128}
.spice-page .spice-ingredient span:last-child{color:#895334}
.spice-page .spice-recipe{background:#faf7f1;border:1px solid #e8ded1;border-radius:14px;padding:14px;text-align:center}
.spice-page .spice-section p{color:#49372c}
.spice-page .spice-section button{transition:filter .18s ease,box-shadow .18s ease}
.spice-page .spice-section button:hover{filter:brightness(1.06);box-shadow:0 6px 16px -10px rgba(85,43,25,.5)}
@keyframes spiceFade{from{opacity:0;transform:translateY(7px)}to{opacity:1;transform:translateY(0)}}
@keyframes spiceImageSettle{from{opacity:.8}to{opacity:1}}
@media(max-width:640px){.spice-page .spice-hero{border-radius:20px}.spice-page main{padding-left:12px;padding-right:12px}.spice-page .spice-ingredient{font-size:13px;padding:9px 10px}.spice-page .lp-confirm-cta{min-height:50px;padding:12px 14px;font-size:15px}}
@media(prefers-reduced-motion:reduce){.spice-page,.spice-page *{scroll-behavior:auto!important;animation:none!important;transition:none!important}}
`;

export function ShahiGotaMoshlaLandingPage({ slug }: Props) {
  const variant: string = ["spice"][0] || "spice";
  const navigate = useNavigate();
  const runPlaceOrder = useServerFn(placeLandingOrder); const runCreateLandingIntent = useServerFn(createLandingCheckoutIntent);

  const qty = 1;
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", address: "", note: "" }); const [paymentMethod,setPaymentMethod]=useState<"cod"|"uddoktapay">("cod");
  const [formInView, setFormInView] = useState(false);
  const goOrder = () => document.getElementById("lp-order")?.scrollIntoView({ behavior: "smooth" });
  useEffect(() => { const html = document.documentElement; const body = document.body; const previous = { htmlOverflowY: html.style.overflowY, bodyOverflowY: body.style.overflowY, htmlTouchAction: html.style.touchAction, bodyTouchAction: body.style.touchAction, htmlHeight: html.style.height, bodyHeight: body.style.height }; html.style.overflowY = "auto"; body.style.overflowY = "auto"; html.style.touchAction = "pan-y"; body.style.touchAction = "pan-y"; html.style.height = "auto"; body.style.height = "auto"; return () => { html.style.overflowY = previous.htmlOverflowY; body.style.overflowY = previous.bodyOverflowY; html.style.touchAction = previous.htmlTouchAction; body.style.touchAction = previous.bodyTouchAction; html.style.height = previous.htmlHeight; body.style.height = previous.bodyHeight; }; }, []);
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
      if(paymentMethod==="uddoktapay"){
        const intent=await runCreateLandingIntent({data:{checkout_session_id:crypto.randomUUID(),customer_name:form.name,customer_phone:form.phone.replace(/[\\s-]/g,""),customer_address:form.address,delivery_fee:shipping,seed_items:items,notes:form.note||null,...getFbContext(),source_url:window.location.href}});
        const response=await fetch("/api/public/uddoktapay/create",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({intent_id:intent.id,include_nutrimix:false})});
        const result=await response.json().catch(()=>({})) as {ok?:boolean;checkout_url?:string;message?:string};
        if(!response.ok||!result.ok||!result.checkout_url)throw new Error(result.message||"পেমেন্ট লিংক তৈরি করা যায়নি");
        window.location.assign(result.checkout_url);return;
      }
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

  return <div className={variant === "spice" ? "spice-page relative min-h-screen text-[#352319]" : variant === "premium" ? "min-h-screen bg-[#f5f7f2] text-slate-800" : "min-h-screen bg-slate-50 text-slate-800"} style={{ ["--lp-theme" as string]: theme }}>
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

      <section className="spice-section rounded-2xl px-3 py-3 sm:px-4 sm:py-4">
        <h2 className="mb-2 text-center text-base font-black text-[#542b1a] sm:text-lg">এই প্যাকেজ দিয়ে যা যা মসলা তৈরি করতে পারবেন</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[15px] leading-[1.8] text-[#49372c] sm:text-base">
          <div className="rounded-lg bg-[#fffaf1] px-3 py-2"><strong className="text-[#783b22]">অল-ইন-ওয়ান শাহী গরম মসলা:</strong> গরু, খাসি ও মুরগিসহ যেকোনো মাংসের রান্নায় ব্যবহার করতে পারবেন।</div>
          <div className="rounded-lg bg-[#fffaf1] px-3 py-2"><strong className="text-[#783b22]">বিরিয়ানি, কাচ্চি, রোস্ট, কোরমা ও রেজালা:</strong> প্রতিটি আইটেমের জন্য থাকছে আলাদা মসলা তৈরির নিয়ম ও বিস্তারিত রান্নার রেসিপি।</div>
          <div className="rounded-lg bg-[#fffaf1] px-3 py-2"><strong className="text-[#783b22]">চটপটি, হালিম ও ফ্রাইড চিকেন:</strong> প্রতিটির জন্য আলাদা স্পেশাল মসলা তৈরি এবং রান্নার পূর্ণাঙ্গ রেসিপি পাবেন।</div>
          <div className="rounded-lg bg-[#fffaf1] px-3 py-2"><strong className="text-[#783b22]">মেজবানী ও কালাভুনা:</strong> বাবুর্চির সরাসরি গাইডলাইনে মসলা প্রস্তুত থেকে রান্নার সম্পূর্ণ পদ্ধতি জানতে পারবেন।</div>
          <div className="rounded-lg bg-[#fffaf1] px-3 py-2"><strong className="text-[#783b22]">মাছ ও সবজি:</strong> মাছ ও সবজির জন্য আলাদা মসলা তৈরির পদ্ধতি এবং অভিজ্ঞ শেফদের পরামর্শ থাকছে।</div>
          <div className="rounded-lg bg-[#fffaf1] px-3 py-2"><strong className="text-[#783b22]">রান্নার গুরুত্বপূর্ণ টিপস:</strong> প্রতিটি রেসিপি সহজ ও সুস্বাদু করতে প্রয়োজনীয় কৌশল, পরামর্শ ও বিশেষ টিপস পাবেন।</div>
        </div>
        <div className="mt-2 rounded-lg border border-[#e8d8c5] bg-[#f8efe3] px-3 py-2 text-[15px] leading-[1.8] text-[#65402c]"><strong>পণ্য দেখে নেওয়ার সুযোগ:</strong> ডেলিভারির সময় প্রতিটি আইটেম ভালোভাবে যাচাই করে নিন। পছন্দ না হলে শুধু ডেলিভারি খরচ দিয়ে পণ্য রিটার্ন করতে পারবেন।</div>
        <div className="mt-3 text-center"><button type="button" onClick={goOrder} className="rounded-xl bg-[#873a1e] px-6 py-3 text-base font-bold text-white shadow-sm">এখনই অর্ডার কনফার্ম করুন</button></div>
      </section>

      {variant !== "spice" && (<section className="space-y-3"><div className="text-center"><div className="text-xs font-black uppercase tracking-widest" style={{ color: theme }}>{C.reviews_kicker || "কাস্টমার ফিডব্যাক"}</div><h2 className="text-2xl font-black">{C.reviews_title || "ক্রেতারা যা বলছেন"}</h2></div><div className="grid md:grid-cols-3 gap-3">{reviews.map((r, i) => <article key={i} className="bg-white border rounded-2xl p-4"><div className="flex gap-1 text-amber-400">{Array.from({ length: Math.max(1, Math.min(5, Number(r.rating) || 5)) }).map((_, j) => <Star key={j} className="w-4 h-4 fill-current"/>)}</div><p className="text-sm leading-relaxed mt-3 text-slate-600">“{r.text}”</p><div className="font-bold text-sm mt-3">{r.name}</div></article>)}</div></section>)}

      <section id="lp-order" className="scroll-mt-24 space-y-3">{variant !== "spice" && <LpOrderNote />}<LpCheckoutCard formId="lp-order-form-pro" onSubmit={submit} values={{ name: form.name, phone: form.phone, address: form.address }} onChange={(k, v) => setForm({ ...form, [k]: v })} packages={packages} selectedPkg={0} onSelectPkg={() => undefined} themeColor={theme} subtotal={subtotal} deliveryFee={shipping} total={total} submitting={submitting} paymentMethod={paymentMethod} onPaymentMethodChange={setPaymentMethod} submitText={C.submit_text || page.cta_text || "অর্ডার কনফার্ম করুন"} hideSubmit /></section>
    </main>
    {variant === "spice" ? <div className="relative z-10 mx-auto max-w-5xl px-4 pb-24 pt-3 text-center text-xs text-[#89684d]">© {new Date().getFullYear()} {brand} · শাহী গোটা মসলা · সারা দেশে ফ্রি ডেলিভারি</div> : <div className="pb-24"><Footer /></div>}
    <LpFloatingCta formInView={formInView} formId="lp-order-form-pro" submitting={submitting} total={total} subtotal={subtotal} regular={regularPrice} productName={packages[0]?.name || brand} ctaText={page.cta_text || "এখনই অর্ডার করুন"} themeColor={theme} onScrollToOrder={goOrder} />
  </div>;
}
