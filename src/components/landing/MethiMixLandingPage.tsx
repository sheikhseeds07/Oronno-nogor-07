import { getLandingPageForRoute } from "@/lib/landing-page-cache.functions";
import { SafeImage } from "@/components/SafeImage";
import { FacebookPixel } from "@/components/layout/FacebookPixel";
import { placeLandingOrder, createLandingCheckoutIntent } from "@/lib/place-order.functions";
import { getFbContext } from "@/lib/fb-context";
import { notifyOrderError } from "@/lib/order-block";
import { taka } from "@/lib/format";
import { toImg } from "@/lib/img";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight, ChevronDown, CircleHelp, PackageCheck,
  ShieldCheck, ShoppingBag, Sprout, Truck,
} from "lucide-react";
import { trackInitiateCheckout, trackPurchase } from "@/lib/fbq";
import { toast } from "sonner";

type Product = { id: string; name: string; price: number; sale_price: number | null; images: string[] | null };
type Addon = { product_id?: string; name: string; price: number; image?: string; old_price?: number; delivery_fee?: number | null };
type Package = { id: string; name: string; price: number; oldPrice: number | null; image: string; deliveryFee: number };

const DEFAULT_FAQS = [
  { q: "মেথি মিক্স কী এবং এর কাজ কী?", a: "মেথি মিক্স বিভিন্ন ভেষজ ও মসলাজাতীয় উপাদানের সমন্বয়ে তৈরি একটি খাদ্যপণ্য। এটি কোনো নির্দিষ্ট রোগ সারায় বা গ্যাস্ট্রিকের চিকিৎসা করে—এমন প্রমাণিত দাবি করা যায় না। পেটের অস্বস্তি বা হজমের সমস্যা নিয়মিত হলে চিকিৎসকের পরামর্শ নিন।" },
  { q: "এতে কী কী উপাদান রয়েছে?", a: "উপাদানের সম্পূর্ণ ও নির্ভুল তালিকা জানতে পণ্যের ফাইলের লেবেল দেখুন।" },
  { q: "এটি কি ওষুধ? জেনে রাখুন", a: "এটি খাদ্য সম্পূরক, ওষুধ নয়। গর্ভবতী, স্তন্যদানকারী মা, শিশু বা নিয়মিত ওষুধ সেবনকারী হলে খাওয়ার আগে চিকিৎসকের পরামর্শ নিন।" },
];

export function MethiMixLandingPage({ slug }: { slug: string }) {
  const navigate = useNavigate();
  const runPlaceOrder = useServerFn(placeLandingOrder);
  const runCreateLandingIntent = useServerFn(createLandingCheckoutIntent);
  const [quantity, setQuantity] = useState(1);
  const [form, setForm] = useState({ name: "", phone: "", address: "" });
  const [paymentMethod, setPaymentMethod] = useState<"cod" | "uddoktapay">("cod");
  const [submitting, setSubmitting] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [isCheckoutVisible, setIsCheckoutVisible] = useState(false);
  const { data: page, isLoading } = useQuery({
    queryKey: ["landing-methi-mix", slug],
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    queryFn: () => getLandingPageForRoute({ data: { slug } }),
  });
  useEffect(() => {
    if (isLoading || !page) return;
    const target = document.getElementById("methi-checkout-form");
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) => {
      setIsCheckoutVisible(entry.isIntersecting);
    }, { threshold: 0, rootMargin: "0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [isLoading, page]);
  const product = (page?.products ?? null) as Product | null;
  const addons = (Array.isArray(page?.addons) ? page.addons : []) as Addon[];
  const heroImage = page?.hero_image || product?.images?.[0] || "";
  const packages = useMemo<Package[]>(() => {
    if (product) return [{ id: product.id, name: product.name, price: Number(page?.sale_price) || 599, oldPrice: null, image: heroImage, deliveryFee: 0 }];
    return addons.slice(0, 1).map((addon, index) => ({
      id: addon.product_id || "addon-" + index, name: addon.name, price: Number(page?.sale_price) || Number(addon.price),
      oldPrice: null, image: addon.image || heroImage, deliveryFee: 0,
    }));
  }, [product, addons, heroImage, page?.sale_price]);
  const chosen = packages[0];
  const subtotal = (chosen?.price || Number(page?.sale_price) || 599) * quantity;
  const shipping = Number(page?.main_delivery_fee) || 0;
  const total = subtotal + shipping;
  const scrollOrder = () => document.getElementById("methi-order")?.scrollIntoView({ behavior: "smooth", block: "start" });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim() || !form.phone.trim() || !form.address.trim()) return toast.error("নাম, ফোন নম্বর ও ঠিকানা পূরণ করুন");
    if (!chosen || !chosen.id || chosen.price <= 0) return toast.error("পণ্যের প্যাকেজ Admin থেকে যুক্ত করতে হবে");
    setSubmitting(true);
    try {
      const items = [{ id: chosen.id, name: `${page.title || "মেথি মিক্স"} — ${page.hero_subtitle || "১ ফাইল + ১ ফাইল ফ্রি"}`, price: chosen.price, quantity }];
      trackInitiateCheckout(items, total);
      if (paymentMethod === "uddoktapay") {
        const intent = await runCreateLandingIntent({ data: { checkout_session_id: crypto.randomUUID(), customer_name: form.name.trim(), customer_phone: form.phone.replace(/[\\s-]/g, ""), customer_address: form.address.trim(), delivery_fee: shipping, seed_items: items, source_url: window.location.href, ...getFbContext() } });
        const response = await fetch("/api/public/uddoktapay/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intent_id: intent.id, include_nutrimix: false }) });
        const result = await response.json().catch(() => ({})) as { ok?: boolean; checkout_url?: string; message?: string };
        if (!response.ok || !result.ok || !result.checkout_url) throw new Error(result.message || "পেমেন্ট লিংক তৈরি করা যায়নি");
        window.location.assign(result.checkout_url);
        return;
      }
      const order = await runPlaceOrder({ data: {
        landing_slug: slug, customer_name: form.name.trim(),
        customer_phone: form.phone.replace(/[\\s-]/g, ""),
        customer_address: form.address.trim(), delivery_fee: shipping, items,
        source_url: typeof window !== "undefined" ? window.location.href : null,
        ...getFbContext(),
      } });
      trackPurchase(items, total, order.id, order.marketing_source);
      toast.success("আপনার অর্ডার সফলভাবে গ্রহণ করা হয়েছে!");
      navigate({ to: "/order/$id", params: { id: order.id } });
    } catch (error) {
      notifyOrderError(error);
      setSubmitting(false);
    }
  };

  if (isLoading) return <div className="min-h-screen bg-[#fbfdf9] animate-pulse" />;
  if (!page) return <div className="min-h-screen grid place-items-center bg-[#fbfdf9] p-6 text-center"><div><h1 className="text-xl font-black">মেথি মিক্স পেজটি পাওয়া যায়নি</h1><p className="mt-2 text-sm text-slate-600">Admin থেকে পেজটি Publish করুন।</p></div></div>;

  return <div className="methi-mix-page min-h-screen overflow-hidden bg-[#fbfdf9] pb-20 text-[#24432d]">
    <FacebookPixel eager />
    <style>{`@import url('https://fonts.googleapis.com/css2?family=Anek+Bangla:wght@400;500;600;700;800&family=Hind+Siliguri:wght@400;500;600;700&display=block');
      .methi-mix-page{font-family:'Hind Siliguri','Anek Bangla',sans-serif}.methi-mix-page .methi-hero-title{font-family:'Anek Bangla','Hind Siliguri',sans-serif;font-weight:800;letter-spacing:normal;word-spacing:.12em}
      .methi-mix-page button,.methi-mix-page input,.methi-mix-page textarea{font:inherit}
      .methi-mix-page .methi-card{border:1px solid #dce9d8;background:#fff;border-radius:18px}
      @media(prefers-reduced-motion:no-preference){.methi-mix-page .methi-card{transition:transform .2s ease,box-shadow .2s ease}.methi-mix-page .methi-card:hover{transform:translateY(-2px);box-shadow:0 10px 26px #24432d12}}
    `}</style>
    <main className="mx-auto max-w-4xl px-4">
      <section className="py-5 sm:py-8">
        <h1 className="methi-hero-title mb-4 text-center text-[27px] font-extrabold leading-[1.35] tracking-normal text-[#24432d] sm:text-4xl" style={{ wordSpacing: "0.12em", letterSpacing: "normal" }}>
          <span className="block">{page.hero_title || "মেথি মিক্স"}</span>
          <span className="mx-auto mt-2 block w-fit max-w-full rounded-lg bg-[#edf5e9] px-4 py-2 text-[20px] font-extrabold leading-[1.5] tracking-normal text-[#477b4d] sm:text-2xl">{page.hero_subtitle?.trim() || "১ ফাইল কিনলেই ১ ফাইল ফ্রি!"}</span>
          <span className="mx-auto mt-2.5 block max-w-[540px] rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-[15px] font-bold leading-[1.6] tracking-normal text-red-700 sm:text-lg">{page.guarantee_text || "মাত্র ৭ দিনে স্বস্তি না পেলে ১০০% টাকা ফেরত গ্যারান্টি!"}</span>
        </h1>
        <div className="relative mx-auto max-w-[440px] overflow-hidden rounded-[26px] border border-[#c9ddc3] bg-[#f3f8ef] p-2 shadow-[0_14px_40px_#24432d14]">
          {heroImage ? <SafeImage src={toImg(heroImage,{w:880,q:88})} alt={page.title || "মেথি মিক্স পাউডার"} className="aspect-square w-full rounded-[20px] object-cover"/> :
            <div className="grid aspect-square place-items-center rounded-[20px] bg-gradient-to-br from-[#e7f1e1] to-[#fecdd3] text-[#477b4d]"><div className="text-center"><Sprout size={58} className="mx-auto mb-2"/><div className="text-lg font-bold">মেথি মিক্স</div></div></div>}
        </div>
        <div className="mx-auto mt-3 max-w-[440px] rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 shadow-sm">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-red-100 text-red-700"><ShieldCheck size={16}/></span>
            <h2 className="text-[14px] font-extrabold text-red-800">{page.warning_title || "আপনি জানেন কি?"}</h2>
          </div>
          <p className="mt-1.5 text-[12px] font-medium leading-5 text-red-900">{page.description || "দীর্ঘদিন ধরে পেটের অস্বস্তি, বদহজম বা অস্বাভাবিক উপসর্গ থাকলে অবহেলা না করে চিকিৎসকের পরামর্শ নিন।"}</p>
        </div>
      </section>

      <section aria-labelledby="methi-benefits-title" className="mx-auto -mt-1 mb-7 max-w-2xl overflow-hidden rounded-[24px] border border-[#dce9d8] bg-[linear-gradient(145deg,#f7fbf3_0%,#edf5e9_52%,#f8faf3_100%)] shadow-[0_14px_38px_#24452a12]">
        <div className="relative overflow-hidden px-4 pb-3 pt-5 sm:px-6 sm:pt-6">
          <div className="pointer-events-none absolute -right-7 -top-8 h-28 w-28 rounded-full bg-[#dcebd3]/70 blur-2xl" />
          <div className="relative flex items-center justify-center gap-2 text-[#52764d]">
            <Sprout size={19} strokeWidth={2.2} />
            <span className="text-[11px] font-bold tracking-[.16em]">HERBAL CARE</span>
            <Sprout size={19} strokeWidth={2.2} className="scale-x-[-1]" />
          </div>
          <h2 id="methi-benefits-title" className="methi-hero-title mt-1 whitespace-nowrap text-center text-[clamp(15px,4.6vw,26px)] font-extrabold leading-tight tracking-tight text-[#24452a]">{page.benefits_title || "মেথি মিক্স পাউডারের উপকারিতা"}</h2>
          <p className="mt-1 text-center text-xs text-[#6b8066]">{page.benefits_subtitle || "প্রতিদিনের খাবারের সঙ্গে ভেষজ উপাদানের সমন্বয়"}</p>
        </div>
        <div className="mx-3 mb-3 overflow-hidden rounded-[17px] border border-[#dce9d8] bg-white/90 sm:mx-5 sm:mb-5">
          {(Array.isArray(page.features) && page.features.length ? page.features : [
            { title: "গ্যাস্ট্রিক সমস্যা দূর হবে।" },
            { title: "ঘন ঘন টক ঢেকুর বন্ধ হবে।" },
            { title: "খাওয়াই রুচি বাড়বে।" },
            { title: "বুকে জ্বালাপোড়া বন্ধ হবে।" },
            { title: "বদহজম উঠবে না।" },
          ]).map((benefit, index) => (
            <div key={benefit.title || index} className={"flex items-center gap-3 px-3.5 py-3 sm:px-5 sm:py-3.5 " + (index !== (page.features?.length || 5) - 1 ? "border-b border-[#edf2e9]" : "")}>
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#edf5e9] text-[#52764d]">
                <Sprout size={16} strokeWidth={2.1} />
              </span>
              <span className="text-[16px] font-bold leading-6 text-[#344b35] sm:text-[17px]">{benefit.title || benefit.text}</span>
              <span className="ml-auto text-[#91aa87]"><ShieldCheck size={17} /></span>
            </div>
          ))}
        </div>
        <div className="mx-3 mb-4 mt-4 sm:mx-5">
          <button type="button" onClick={scrollOrder} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#477b4d] px-5 py-3.5 text-sm font-extrabold text-white shadow-[0_8px_20px_#24432d24] transition hover:bg-[#386a40] active:scale-[.99]">
            <ShoppingBag size={18} strokeWidth={2.4} />
            এখনই অর্ডার করুন
          </button>
        </div>
      </section>

      <section className="border-t border-[#dce9d8] py-7">
        <h2 className="flex items-center gap-2 text-xl font-bold"><CircleHelp size={20} className="text-[#477b4d]"/> {page.faq_heading || "সাধারণ প্রশ্ন"}</h2>
        <div className="mt-3 space-y-2">{(Array.isArray(page.faq) && page.faq.length ? page.faq : DEFAULT_FAQS).map((faq,i)=><div key={faq.q} className="methi-card overflow-hidden"><button onClick={()=>setOpenFaq(openFaq===i?null:i)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold"><span>{faq.q}</span><ChevronDown size={17} className={"shrink-0 transition "+(openFaq===i?"rotate-180":"")}/></button>{openFaq===i&&<p className="px-4 pb-3 text-xs leading-6 text-[#647a62]">{faq.a}</p>}</div>)}</div>
      </section>

      <section id="methi-order" className="scroll-mt-4 border-t border-[#dce9d8] py-7">
        <div className="mx-auto max-w-xl overflow-hidden rounded-[22px] border border-[#c9ddc3] bg-white shadow-sm">
          <div className="bg-[#24432d] px-5 py-4 text-white"><div className="flex items-center gap-2 text-xs font-semibold text-[#e7f1e1]"><ShoppingBag size={15}/> {page.order_kicker || "অর্ডার ফর্ম"}</div><h2 className="mt-1 text-2xl font-bold">{page.order_heading || "অর্ডার কনফার্ম করুন"}</h2><p className="mt-1 text-xs text-[#e7f1e1]">{page.order_subtitle || "১ ফাইল + ১ ফাইল ফ্রি — ৳৫৯৯"}</p></div>
          <form id="methi-checkout-form" onSubmit={submit} className="space-y-3 p-4 sm:p-5">
            <div className="flex items-center gap-2.5 rounded-xl border border-[#dce9d8] bg-[#f3f8ef] p-2">
              <div className="h-[62px] w-[62px] shrink-0 overflow-hidden rounded-lg border border-[#dce9d8] bg-white">
                {chosen?.image ? <SafeImage src={toImg(chosen.image,{w:160,q:80})} alt={page.product_card_title || "মেথি মিক্স পাউডার"} className="h-full w-full object-cover"/> : <div className="grid h-full w-full place-items-center text-[#477b4d]"><Sprout size={25}/></div>}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-bold leading-5 text-[#24432d]">{page.product_card_title || chosen?.name || page.title || "মেথি মিক্স পাউডার"}</div>
                <div className="text-[11px] font-extrabold leading-4 text-red-600">ডেলিভারি চার্জ ফ্রি</div>
                <div className="text-[11px] leading-4 text-[#647a62]">{page.product_card_price || `২ ফাইলের প্যাকেজ • ৳${chosen?.price || 599}`}</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" aria-label="পরিমাণ কমান" onClick={()=>setQuantity(q=>Math.max(1,q-1))} className="grid h-7 w-7 place-items-center rounded-full bg-white text-sm font-bold">−</button>
                <span className="min-w-3 text-center text-sm font-bold">{quantity}</span>
                <button type="button" aria-label="পরিমাণ বাড়ান" onClick={()=>setQuantity(q=>Math.min(10,q+1))} className="grid h-7 w-7 place-items-center rounded-full bg-white text-sm font-bold">+</button>
              </div>
            </div>
            <input required value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder={page.name_placeholder || "আপনার নাম *"} className="w-full rounded-xl border border-[#c9ddc3] px-4 py-3 text-sm outline-none focus:border-[#477b4d]"/>
            <input required value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})} placeholder={page.phone_placeholder || "মোবাইল নম্বর *"} inputMode="tel" className="w-full rounded-xl border border-[#c9ddc3] px-4 py-3 text-sm outline-none focus:border-[#477b4d]"/>
            <textarea required value={form.address} onChange={e=>setForm({...form,address:e.target.value})} placeholder={page.address_placeholder || "সম্পূর্ণ ঠিকানা *"} rows={2} className="w-full resize-y rounded-xl border border-[#c9ddc3] px-4 py-3 text-sm outline-none focus:border-[#477b4d]"/>
            <div className="rounded-xl border border-[#c9ddc3] bg-white p-3 text-sm">
              <div className="mb-2 text-xs font-extrabold text-[#24432d]">পেমেন্ট মাধ্যম</div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setPaymentMethod("cod")} aria-pressed={paymentMethod === "cod"} className={`rounded-lg border px-2 py-2 text-xs font-bold ${paymentMethod === "cod" ? "border-[#477b4d] bg-[#f3f8ef] text-[#24432d]" : "border-slate-200 text-slate-600"}`}>ক্যাশ অন ডেলিভারি</button>
                <button type="button" onClick={() => setPaymentMethod("uddoktapay")} aria-pressed={paymentMethod === "uddoktapay"} className={`rounded-lg border px-2 py-2 text-xs font-bold ${paymentMethod === "uddoktapay" ? "border-[#477b4d] bg-[#f3f8ef] text-[#24432d]" : "border-slate-200 text-slate-600"}`}>bKash / Nagad</button>
              </div>
            </div>
            <div className="rounded-xl bg-[#f3f8ef] p-3 text-sm"><div className="flex justify-between"><span>{page.subtotal_label || "পণ্যের মূল্য"}</span><b>{taka(subtotal)}</b></div><div className="mt-1 flex justify-between"><span>{page.delivery_label || "ডেলিভারি চার্জ"}</span><b className="text-emerald-700">{shipping === 0 ? "ফ্রি" : taka(shipping)}</b></div><div className="mt-2 flex justify-between border-t border-[#c9ddc3] pt-2 font-bold"><span>{page.total_label || "সর্বমোট"}</span><span className="text-[#477b4d]">{taka(total)}</span></div></div>
            <button type="submit" disabled={submitting||!chosen||chosen.price<=0} className="w-full rounded-xl bg-[#477b4d] px-5 py-3.5 text-sm font-bold text-white shadow-sm disabled:opacity-50">{submitting?"অর্ডার প্রসেস হচ্ছে...":(page.cta_text || "অর্ডার কনফার্ম করুন")} <ArrowRight className="ml-1 inline" size={16}/></button>
          </form>
        </div>
      </section>
    </main>

    <footer className="border-t border-[#dce9d8] bg-white px-4 py-5 text-center text-[11px] text-[#647a62]"><div className="font-bold text-[#24432d]">{page.footer_title || "মেথি মিক্স পাউডার"}</div><p className="mt-1">{page.footer_disclaimer || "এটি খাদ্যপণ্য; চিকিৎসা বা ওষুধের বিকল্প নয়।"}</p></footer>
    {!isCheckoutVisible && <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#c9ddc3] bg-white/95 px-3 py-2.5 shadow-[0_-8px_30px_#24432d18] backdrop-blur md:hidden"><div className="mx-auto flex max-w-lg items-center gap-3"><div className="min-w-0 flex-1"><div className="text-[10px] font-extrabold text-red-600">{page.floating_label || "বিশেষ অফার • সারা দেশে ফ্রি ডেলিভারি"}</div><div className="text-sm font-bold leading-5 text-[#24432d]">{page.floating_offer || "১ ফাইল কিনলেই ১ ফাইল ফ্রি!"}</div></div><button onClick={scrollOrder} className="shrink-0 rounded-xl bg-[#24432d] px-4 py-3 text-sm font-bold text-white shadow-md">{page.floating_cta || "এখনই অর্ডার"} <ArrowRight className="ml-1 inline" size={14}/></button></div></div>}
  </div>;
}
