import { SafeImage } from "@/components/SafeImage";
import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useState, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { SiteLayout } from "@/components/layout/SiteLayout";
import { hydrateCartStore, useCart } from "@/lib/cart-store";
import { taka } from "@/lib/format";
import { supabase } from "@/lib/personal-supabase/client";
import { toImg } from "@/lib/img";
import { placeOrder, createHomeCheckoutIntent, finalizeHomeCheckoutIntent } from "@/lib/place-order.functions";
import { clearCheckoutSessionId, useCheckoutAutofill } from "@/lib/useCheckoutAutofill";
import { toast } from "sonner";
import { trackInitiateCheckout, trackPurchase } from "@/lib/fbq";
import { getFbContext } from "@/lib/fb-context";
import { BLOCKED_ORDER_MESSAGE, isBlockedOrderError } from "@/lib/order-block";
import { normalizeBdPhone, toAsciiDigits } from "@/lib/bd-phone";
import { publicSiteSettingsQuery } from "@/lib/site-settings-query";
import { Minus, Plus, Trash2, ShieldCheck, Truck, ShoppingBag, X, CheckCircle2 } from "lucide-react";

export const Route = createFileRoute("/checkout")({ component: Checkout, head: () => ({ meta: [{ title: "চেকআউট — Sheikh Seeds" }, { name: "robots", content: "noindex, nofollow" }] }) });
const PHONE_RE = /^01[3-9][0-9]{8}$/;
const PHONE_ERROR = "সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নাম্বার দিন (01XXXXXXXXX)";
const PHONE_MAX_ERROR = "সর্বোচ্চ ১১ ডিজিটের নাম্বার দেওয়া যাবে";
type DeliverySettings = { shop_fixed_delivery_fee?: number; delivery_rules?: Array<{ id: string; min_order: number; fee: number }>; minimum_home_order?: number; minimum_home_order_enabled?: boolean; home_nutrimix_popup_enabled?: boolean; home_nutrimix_product_name?: string; home_nutrimix_product_price?: number; home_nutrimix_product_old_price?: number; home_nutrimix_product_image?: string; home_nutrimix_popup_heading?: string; home_nutrimix_popup_description?: string; home_nutrimix_accept_text?: string; home_nutrimix_decline_text?: string };
function parseRepeatWait(message: string): number | null { const match = message.match(/(\d+)\s*মিনিট\s*অপেক্ষা/i); if (!match) return null; const minutes = Number(match[1]); return Number.isFinite(minutes) && minutes > 0 ? minutes * 60 : null; }
function formatCountdown(seconds: number) { const h = Math.floor(seconds / 3600); const m = Math.floor((seconds % 3600) / 60); const s = seconds % 60; return `${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`; }

function Checkout() {
  const [cartReady, setCartReady] = useState(() => useCart.persist.hasHydrated());
  useEffect(() => {
    let active = true;
    void hydrateCartStore().then(() => { if (active) setCartReady(true); });
    return () => { active = false; };
  }, []);
  const items = useCart((s) => s.items); const setQty = useCart((s) => s.setQty); const remove = useCart((s) => s.remove); const subtotal = useCart((s) => s.subtotal()); const clear = useCart((s) => s.clear); const navigate = useNavigate(); const runPlaceOrder = useServerFn(placeOrder); const runCreateHomeIntent = useServerFn(createHomeCheckoutIntent); const runFinalizeHomeIntent = useServerFn(finalizeHomeCheckoutIntent);
  const { data: settingsRow, isFetching: settingsLoading } = useQuery(publicSiteSettingsQuery); const settings = ((settingsRow?.settings as DeliverySettings) ?? {}) as DeliverySettings; const configuredMinimumHomeOrder = Number(settings.minimum_home_order ?? 200); const minimumHomeOrder = settings.minimum_home_order_enabled !== false && Number.isFinite(configuredMinimumHomeOrder) ? Math.max(0, Math.floor(configuredMinimumHomeOrder)) : 0; const paidSubtotal = items.filter((item) => !item.is_freebie).reduce((sum, item) => sum + item.price * item.quantity, 0); const freeSeedCount = items.filter((item) => item.is_freebie).reduce((sum, item) => sum + item.quantity, 0); const amountBelowMinimum = Math.max(0, minimumHomeOrder - paidSubtotal); const delivery = Math.max(0, Math.floor(Number(settings.shop_fixed_delivery_fee ?? 150))); const total = subtotal + delivery;
  const [submitting, setSubmitting] = useState(false); const [nutrimixPopupOpen, setNutrimixPopupOpen] = useState(false); const [noteOpen, setNoteOpen] = useState(false); const [altPhoneOpen, setAltPhoneOpen] = useState(false); const [form, setForm] = useState({ name: "", phone: "", altPhone: "", address: "", note: "", zone: "all" }); const [paymentMethod, setPaymentMethod] = useState<"cod" | "uddoktapay">("cod"); const [phoneErr, setPhoneErr] = useState(""); const [blockedOpen, setBlockedOpen] = useState(false); const [repeatOrderMessage, setRepeatOrderMessage] = useState(""); const [repeatOrderSeconds, setRepeatOrderSeconds] = useState(0);
  const placedSuccessfully = useRef(false); const submitLockRef = useRef(false); const homeIntentIdRef = useRef<string | null>(null); const phoneValid = PHONE_RE.test(normalizeBdPhone(form.phone)); const firedICRef = useRef(false);
  useEffect(() => { if (repeatOrderSeconds <= 0) return; const timer = window.setInterval(() => setRepeatOrderSeconds((seconds) => Math.max(0, seconds - 1)), 1000); return () => window.clearInterval(timer); }, [repeatOrderSeconds > 0]);
  useEffect(() => { if (repeatOrderSeconds === 0) setRepeatOrderMessage(""); }, [repeatOrderSeconds]);
  useEffect(() => { if (firedICRef.current || items.length === 0) return; firedICRef.current = true; trackInitiateCheckout(items.map((i) => ({ id: i.id, name: i.name, price: i.price, quantity: i.quantity, is_freebie: i.is_freebie })), total); }, [items.length]);
  const { checkoutSessionId } = useCheckoutAutofill({ form, setForm: (updater) => setForm((f) => updater(f) as typeof f), items: items.map((i) => ({ id: i.id, name: i.name, price: i.price, quantity: i.quantity, is_freebie: i.is_freebie })), subtotal, total, deliveryFee: delivery, zone: "সারাদেশে হোম ডেলিভারি" });
  useEffect(() => { if (!phoneValid || items.length === 0 || typeof window === "undefined") return; const saveAbandonedCheckout = () => { if (placedSuccessfully.current || homeIntentIdRef.current || !PHONE_RE.test(normalizeBdPhone(form.phone)) || items.length === 0) return; const payload = { phone: normalizeBdPhone(form.phone), customer_name: form.name.trim(), customer_address: form.address.trim(), delivery_zone: "সারাদেশে হোম ডেলিভারি", delivery_fee: delivery, subtotal, total, note: form.note.trim(), items: items.map((i) => ({ id: i.id, name: i.name, price: i.price, quantity: i.quantity, is_freebie: i.is_freebie })), ...getFbContext() }; try { navigator.sendBeacon("/api/public/incomplete", new Blob([JSON.stringify(payload)], { type: "application/json" })); } catch { fetch("/api/public/incomplete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), keepalive: true }).catch(() => {}); } }; window.addEventListener("pagehide", saveAbandonedCheckout); return () => window.removeEventListener("pagehide", saveAbandonedCheckout); }, [phoneValid, form.phone, form.name, form.address, form.note, delivery, subtotal, total, items]);
  const startHomeUddoktaPay = async (intentId: string, includeNutrimix: boolean) => {
    const response = await fetch("/api/public/uddoktapay/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intent_id: intentId, include_nutrimix: includeNutrimix }) });
    const result = await response.json().catch(() => ({})) as { ok?: boolean; checkout_url?: string; message?: string };
    if (!response.ok || !result.ok || !result.checkout_url) throw new Error(result.message || "পেমেন্ট লিংক তৈরি করা যায়নি");
    window.location.assign(result.checkout_url);
  };
  const completeHomeIntent = async (includeNutrimix: boolean) => {
    if (!homeIntentIdRef.current || submitLockRef.current || placedSuccessfully.current) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setNutrimixPopupOpen(false);
    if (paymentMethod === "uddoktapay") {
      try {
        await startHomeUddoktaPay(homeIntentIdRef.current, includeNutrimix);
        return;
      } catch (err) {
        submitLockRef.current = false;
        setSubmitting(false);
        toast.error("পেমেন্ট শুরু করতে সমস্যা: " + (err instanceof Error ? err.message : "অজানা"));
        return;
      }
    }
    const orderItems = [...items.map((i) => ({ id: i.id, name: i.name, price: i.price, quantity: i.quantity, is_freebie: i.is_freebie })), ...(includeNutrimix ? [{ id: "home-nutrimix-popup", name: String(settings.home_nutrimix_product_name || 'NUTRIMIX - "অনুখাদ্য" 200 GM'), price: Math.max(1, Number(settings.home_nutrimix_product_price) || 200), quantity: 1 }] : [])];
    const orderTotal = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0) + delivery;
    try {
      const result = await runFinalizeHomeIntent({ data: { intent_id: homeIntentIdRef.current, include_nutrimix: includeNutrimix, emit_purchase: true, ...getFbContext() } });
      placedSuccessfully.current = true;
      if (typeof window !== "undefined") trackPurchase(orderItems, orderTotal, result.id, result.marketing_source);
      clearCheckoutSessionId(checkoutSessionId);
      clear();
      toast.success("অর্ডার সফল হয়েছে!");
      navigate({ to: "/order/$id", params: { id: result.id } });
    } catch (err) {
      submitLockRef.current = false;
      setSubmitting(false);
      if (isBlockedOrderError(err)) { setBlockedOpen(true); return; }
      toast.error("অর্ডার করতে সমস্যা: " + (err instanceof Error ? err.message : "অজানা"));
    }
  };
  useEffect(() => {
    if (!nutrimixPopupOpen || !homeIntentIdRef.current) return;
    let hiddenTimer: number | undefined;
    const fallback = window.setTimeout(() => { void completeHomeIntent(false); }, 120000);
    const onPageHide = () => { void completeHomeIntent(false); };
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && hiddenTimer === undefined) hiddenTimer = window.setTimeout(() => { void completeHomeIntent(false); }, 3000);
      else if (document.visibilityState === "visible" && hiddenTimer !== undefined) { window.clearTimeout(hiddenTimer); hiddenTimer = undefined; }
    };
    const onPopState = () => { void completeHomeIntent(false); };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("popstate", onPopState);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(fallback);
      if (hiddenTimer !== undefined) window.clearTimeout(hiddenTimer);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("popstate", onPopState);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [nutrimixPopupOpen]);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (items.length === 0) return toast.error("কার্ট খালি");
    if (!form.name.trim()) return toast.error("নাম দিন");
    if (!phoneValid) { const msg = toAsciiDigits(form.phone).replace(/[^\\d]/g, "").length > 11 ? PHONE_MAX_ERROR : PHONE_ERROR; setPhoneErr(msg); return toast.error(msg); }
    if (form.altPhone.trim() && !PHONE_RE.test(form.altPhone)) return toast.error(PHONE_ERROR);
    if (!form.address.trim()) return toast.error("ঠিকানা দিন");
    if (settingsLoading) return toast.error("সেটিংস লোড হচ্ছে, একটু পর আবার চেষ্টা করুন");
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setSubmitting(true);
    try {
      if (settings.home_nutrimix_popup_enabled === true) {
        const intent = await runCreateHomeIntent({ data: {
          checkout_session_id: checkoutSessionId || crypto.randomUUID(),
          customer_name: form.name.trim(), customer_phone: normalizeBdPhone(form.phone),
          alternative_phone: form.altPhone.trim() ? normalizeBdPhone(form.altPhone) : null,
          customer_address: form.address.trim(), delivery_fee: delivery,
          seed_items: items.map((i) => ({ id: i.id, name: i.name, price: i.price, quantity: i.quantity, is_freebie: i.is_freebie })),
          notes: form.note?.trim() || null, source_url: window.location.href, ...getFbContext(),
        } });
        homeIntentIdRef.current = intent.id;
        setNutrimixPopupOpen(true);
        submitLockRef.current = false;
        setSubmitting(false);
        return;
      }
      if (paymentMethod === "uddoktapay") {
        const intent = await runCreateHomeIntent({ data: {
          checkout_session_id: checkoutSessionId || crypto.randomUUID(),
          customer_name: form.name.trim(), customer_phone: normalizeBdPhone(form.phone),
          alternative_phone: form.altPhone.trim() ? normalizeBdPhone(form.altPhone) : null,
          customer_address: form.address.trim(), delivery_fee: delivery,
          seed_items: items.map((i) => ({ id: i.id, name: i.name, price: i.price, quantity: i.quantity, is_freebie: i.is_freebie })),
          notes: form.note?.trim() || null, source_url: window.location.href, skip_nutrimix: true, ...getFbContext(),
        } });
        homeIntentIdRef.current = intent.id;
        await startHomeUddoktaPay(intent.id, false);
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      const result = await runPlaceOrder({ data: { customer_name: form.name.trim(), customer_phone: normalizeBdPhone(form.phone), alternative_phone: form.altPhone.trim() ? normalizeBdPhone(form.altPhone) : null, customer_address: form.address.trim(), district: null, thana: null, notes: form.note?.trim() || null, delivery_fee: delivery, created_by: session?.user?.id ?? null, checkout_session_id: checkoutSessionId || null, is_store_checkout: true, items: items.map((i) => ({ id: i.id, name: i.name, price: i.price, quantity: i.quantity, is_freebie: i.is_freebie })), ...getFbContext() } });
      placedSuccessfully.current = true;
      trackPurchase(items, total, result.id, result.marketing_source);
      clearCheckoutSessionId(checkoutSessionId);
      clear();
      toast.success("অর্ডার সফল হয়েছে!");
      navigate({ to: "/order/$id", params: { id: result.id } });
    } catch (err) {
      submitLockRef.current = false;
      setSubmitting(false);
      if (isBlockedOrderError(err)) { setBlockedOpen(true); return; }
      const message = err instanceof Error ? err.message : "অজানা";
      const waitSeconds = parseRepeatWait(message);
      if (waitSeconds !== null) { setRepeatOrderMessage(message); setRepeatOrderSeconds(waitSeconds); return; }
      toast.error("অর্ডার করতে সমস্যা: " + message);
    }
  };
  if (!cartReady) return <SiteLayout><div className="container mx-auto flex min-h-[55vh] items-center justify-center px-3 py-16"><div className="flex flex-col items-center gap-3 text-center"><span className="h-9 w-9 animate-spin rounded-full border-4 border-brand/20 border-t-brand" aria-hidden="true" /><p className="text-sm font-semibold text-muted-foreground">আপনার কার্ট লোড হচ্ছে…</p></div></div></SiteLayout>;
  if (items.length === 0) return <SiteLayout><div className="container mx-auto px-3 py-16 text-center"><div className="mx-auto max-w-md rounded-[28px] border border-brand/10 bg-white p-8 shadow-xl"><div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-brand-light text-brand"><ShoppingBag className="h-7 w-7" /></div><p className="mb-5 font-bold text-muted-foreground">কার্ট খালি</p><Link to="/shop" className="inline-flex rounded-full bg-brand px-7 py-3 font-bold text-white shadow-lg">শপিং করুন</Link></div></div></SiteLayout>;
  if (settingsLoading) return <SiteLayout><div className="container mx-auto flex min-h-[55vh] items-center justify-center px-3 py-16"><div className="flex flex-col items-center gap-3 text-center"><span className="h-9 w-9 animate-spin rounded-full border-4 border-brand/20 border-t-brand" aria-hidden="true" /><p className="text-sm font-semibold text-muted-foreground">অর্ডার লিমিট যাচাই হচ্ছে…</p></div></div></SiteLayout>;
  if (!(freeSeedCount === 1 && paidSubtotal === 0) && minimumHomeOrder > 0 && paidSubtotal < minimumHomeOrder) return <SiteLayout><div className="fixed inset-0 z-[100] flex items-center justify-center px-3 sm:px-4" role="dialog" aria-modal="true" aria-labelledby="minimum-order-title"><div className="absolute inset-0 bg-slate-950/60 backdrop-blur-[3px]" /><div className="relative w-full max-w-[350px] overflow-hidden rounded-[22px] border border-white/80 bg-white shadow-[0_24px_70px_-20px_rgba(15,23,42,.55)]"><style>{`@keyframes homeMinPop{0%{opacity:0;transform:translateY(12px)scale(.96)}100%{opacity:1;transform:none}}@keyframes homeMinGlow{0%,100%{transform:scale(.92);opacity:.45}50%{transform:scale(1.08);opacity:.8}}@media(prefers-reduced-motion:reduce){.home-min-motion{animation:none!important}}`}</style><div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand via-emerald-400 to-amber-400" /><div className="relative px-4 pb-4 pt-5 text-center sm:px-5 sm:pb-5"><div className="pointer-events-none absolute left-1/2 top-[-42px] h-28 w-28 -translate-x-1/2 rounded-full bg-brand/15 blur-2xl home-min-motion" style={{ animation: "homeMinGlow 2.8s ease-in-out infinite" }} /><div className="relative mx-auto mb-2.5 grid h-11 w-11 place-items-center rounded-[14px] bg-gradient-to-br from-brand to-brand-dark text-white shadow-[0_9px_22px_-10px_rgba(20,83,45,.75)] ring-4 ring-brand/10"><ShoppingBag className="h-5 w-5" /><span className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-amber-400 text-[8px] font-black text-amber-950 shadow">৳</span></div><div className="mb-1 inline-flex items-center gap-1 rounded-full border border-brand/10 bg-brand-light/60 px-2 py-0.5 text-[8px] font-extrabold text-brand-dark"><ShieldCheck className="h-2.5 w-2.5" /> ন্যূনতম অর্ডার</div><h3 id="minimum-order-title" className="whitespace-nowrap text-[16px] font-black tracking-tight text-slate-900 sm:text-[17px]">ন্যূনতম {taka(minimumHomeOrder)} টাকার পণ্য কিনতে হবে</h3><p className="mx-auto mt-1 max-w-[315px] text-[10px] leading-4 text-slate-500">আমরা আপনাদের জন্য পাইকারি দামে পণ্য দিচ্ছি, তাই অর্ডারের জন্য ন্যূনতম {taka(minimumHomeOrder)} টাকার পণ্য নিতে হবে।</p><div className="mt-3 grid grid-cols-2 gap-2"><div className="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2 text-left"><div className="text-[8px] font-bold text-slate-400">আপনার বর্তমান মোট</div><div className="mt-0.5 text-base font-black text-brand-dark">{taka(subtotal)}</div></div><div className="rounded-xl border border-amber-100 bg-amber-50/70 px-2.5 py-2 text-left"><div className="text-[8px] font-bold text-amber-700/70">আরও কিনতে হবে</div><div className="mt-0.5 text-base font-black text-amber-700">{taka(amountBelowMinimum)}</div></div></div><div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-gradient-to-r from-brand to-emerald-400 transition-[width] duration-500" style={{ width: `${Math.min(100, (paidSubtotal / minimumHomeOrder) * 100)}%` }} /></div><div className="mt-1 flex justify-between text-[8px] font-bold text-slate-400"><span>বর্তমান {taka(paidSubtotal)}</span><span>ন্যূনতম {taka(minimumHomeOrder)}</span></div><Link to="/shop" className="group mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-brand to-brand-dark text-xs font-extrabold text-white shadow-[0_9px_22px_-11px_rgba(20,83,45,.8)] transition hover:-translate-y-0.5 active:scale-[.98]">আরও কিছু কিনতে চাই <span aria-hidden="true">→</span></Link><button type="button" onClick={() => void navigate({ to: "/" })} className="mt-1 h-7 px-3 text-[10px] font-bold text-slate-400 transition hover:text-slate-700">পরে করবো</button></div></div></div></SiteLayout>;
  return <SiteLayout><style>{`@keyframes coRise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}@keyframes coSheen{0%{transform:translateX(-140%)}55%,100%{transform:translateX(260%)}}@keyframes coPulse{0%,100%{box-shadow:0 12px 30px -16px rgba(20,80,45,.5)}50%{box-shadow:0 18px 42px -15px rgba(20,80,45,.75)}}.co-rise{animation:coRise .5s cubic-bezier(.22,1,.36,1) both}.co-field{transition:border-color .2s,box-shadow .2s,background-color .2s}.co-field:focus{box-shadow:0 10px 25px -18px rgba(20,80,45,.8)}.co-btn{position:relative;overflow:hidden;transition:transform .18s,box-shadow .25s}.co-btn:hover{transform:translateY(-1px)}.co-btn:active{transform:scale(.985)}.co-btn:after{content:"";position:absolute;top:0;bottom:0;left:0;width:35%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.42),transparent);animation:coSheen 3.2s ease-in-out infinite}.co-submit{animation:coPulse 3s ease-in-out infinite}.co-product{padding:10px 12px!important}.co-product-image{height:54px!important;width:54px!important;border-radius:15px!important}.co-product-name{font-size:11px!important;line-height:1.45!important}.co-product-price{margin-top:2px!important;font-size:11px!important}.co-qty{margin-top:6px!important}.co-qty button{height:30px!important;width:30px!important}.co-qty span{min-width:30px!important;font-size:12px!important}.co-remove{height:28px!important;width:28px!important}.co-total-box{padding:12px 14px!important;gap:8px!important}.co-summary{border-radius:22px!important}.co-summary-header{padding:9px 12px!important}.co-summary-header h2{font-size:14px!important}.co-summary-icon{height:18px!important;width:18px!important}.co-checkout-shell{padding-bottom:20px!important}.co-checkout-main{padding-top:4px!important}@media(max-width:1023px){.co-checkout-shell{padding-bottom:88px!important}.co-product{padding:9px 10px!important}.co-product-image{height:50px!important;width:50px!important}.co-total-box{padding:11px 12px!important}}@media(prefers-reduced-motion:reduce){.co-rise,.co-btn:after,.co-submit{animation:none}}`}</style>
    <div className="co-checkout-shell container mx-auto max-w-6xl px-3 py-4 sm:py-6 lg:pb-6">
      <div className="co-rise co-checkout-main mx-auto mb-4 max-w-3xl text-center"><div className="mb-2 inline-flex items-center gap-2 rounded-full border border-brand/15 bg-brand-light/70 px-3 py-1 text-[10px] font-black uppercase tracking-[.14em] text-brand-dark"><ShieldCheck className="h-3.5 w-3.5" /> Secure Checkout</div><h1 className="text-2xl font-black tracking-tight sm:text-3xl">অর্ডার সম্পন্ন করুন</h1><p className="mt-1 text-xs text-muted-foreground sm:text-sm">আপনার তথ্য দিন এবং ক্যাশ অন ডেলিভারিতে অর্ডার কনফার্ম করুন</p></div>
      <form onSubmit={submit} className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-5">
        <div className="co-rise overflow-hidden rounded-[26px] border border-brand/10 bg-white shadow-[0_18px_55px_-42px_rgba(20,80,45,.5)]"><div className="border-b bg-gradient-to-r from-brand-light/55 to-white px-4 py-3 sm:px-5"><div className="flex items-center gap-3"><span className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-brand to-brand-dark text-xs font-black text-white">১</span><div><h2 className="text-sm font-black sm:text-base">আপনার তথ্য</h2><p className="text-[10px] text-muted-foreground">সঠিক তথ্য দিলে দ্রুত ডেলিভারি নিশ্চিত করা যাবে</p></div></div></div><div className="space-y-3 p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2"><label><span className="mb-1 block text-[11px] font-bold">আপনার নাম <b className="text-red-500">*</b></span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="co-field h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-semibold outline-none focus:border-brand focus:bg-white" placeholder="আপনার পুরো নাম" required /></label><label><span className="mb-1 block text-[11px] font-bold">মোবাইল নাম্বার <b className="text-red-500">*</b></span><input value={form.phone} maxLength={11} onChange={(e) => { const value = toAsciiDigits(e.target.value).replace(/\D/g, "").slice(0, 11); setForm({ ...form, phone: value }); setPhoneErr(""); }} inputMode="numeric" className={`co-field h-11 w-full rounded-xl border bg-slate-50/70 px-3.5 text-sm font-semibold outline-none focus:bg-white ${phoneErr ? "border-red-400" : "border-slate-200 focus:border-brand"}`} placeholder="01XXXXXXXXX" required />{phoneErr && <span className="mt-1 block text-[11px] font-semibold text-red-500">{phoneErr}</span>}</label></div>
          <label className="block"><span className="mb-1 block text-[11px] font-bold">সম্পূর্ণ ঠিকানা <b className="text-red-500">*</b></span><textarea value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} rows={2} className="co-field w-full resize-none rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-brand focus:bg-white" placeholder="গ্রাম/এলাকা, থানা, জেলা" required /></label>
          <div className="mt-1 space-y-1.5">
             <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 transition hover:border-brand/25">
               <button type="button" aria-pressed={noteOpen} onClick={() => setNoteOpen((open) => !open)} className="flex w-full items-center gap-2.5 text-left text-xs font-semibold text-slate-700 transition hover:text-brand">
                 <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border transition-all ${noteOpen ? "border-brand bg-brand text-white shadow-sm" : "border-slate-400 bg-white"}`}>{noteOpen && <CheckCircle2 className="h-3 w-3" />}</span><span>নোট যোগ করুন <span className="ml-1 text-[10px] font-medium text-slate-400">(ঐচ্ছিক)</span></span>
               </button>
               {noteOpen && <textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} rows={2} className="co-field mt-2 w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium outline-none focus:border-brand focus:bg-white" placeholder="ডেলিভারি সংক্রান্ত কোনো নির্দেশনা থাকলে লিখুন" />}
             </div>
             <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 transition hover:border-brand/25">
               <button type="button" aria-pressed={altPhoneOpen} onClick={() => setAltPhoneOpen((open) => !open)} className="flex w-full items-center gap-2.5 text-left text-xs font-semibold text-slate-700 transition hover:text-brand">
                 <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border transition-all ${altPhoneOpen ? "border-brand bg-brand text-white shadow-sm" : "border-slate-400 bg-white"}`}>{altPhoneOpen && <CheckCircle2 className="h-3 w-3" />}</span><span>বিকল্প নাম্বার যোগ করুন <span className="ml-1 text-[10px] font-medium text-slate-400">(ঐচ্ছিক)</span></span>
               </button>
               {altPhoneOpen && <input value={form.altPhone} maxLength={11} onChange={(e) => setForm({ ...form, altPhone: toAsciiDigits(e.target.value).replace(/\D/g, "").slice(0, 11) })} inputMode="tel" className="co-field mt-2 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold outline-none focus:border-brand" placeholder="বিকল্প মোবাইল নাম্বার" />}
             </div>
           </div>
        </div></div>
        <div className="co-rise space-y-3 lg:sticky lg:top-5" style={{animationDelay:"80ms"}}>
          <div className="co-summary overflow-hidden rounded-[22px] border border-brand/10 bg-white shadow-[0_18px_50px_-40px_rgba(20,80,45,.55)]"><div className="co-summary-header border-b bg-gradient-to-r from-brand-light/55 to-white px-4 py-3"><div className="flex items-center justify-between"><div className="min-w-0"><h2 className="text-sm font-black">আপনার অর্ডার</h2><p className="mt-0.5 text-[10px] font-semibold text-muted-foreground">{items.length}টি পণ্য</p></div><ShoppingBag className="co-summary-icon h-5 w-5 text-brand" /></div></div><div className="divide-y divide-slate-100">{items.map((item) => <div key={item.id} className="co-product"><div className="flex gap-2.5"><div className="co-product-image h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-slate-100 bg-slate-50"><SafeImage src={toImg(item.image)} alt={item.name} className="h-full w-full object-cover" /></div><div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-1"><p className="co-product-name line-clamp-2 text-xs font-black leading-5">{item.name}</p><button type="button" onClick={() => remove(item.id)} className="co-remove grid h-8 w-8 shrink-0 place-items-center rounded-xl text-slate-400 transition hover:bg-red-50 hover:text-red-500" aria-label="পণ্য মুছুন"><Trash2 className="h-3.5 w-3.5" /></button></div><p className="co-product-price mt-1 text-xs font-bold text-brand">{item.is_freebie ? "ফ্রি" : taka(item.price)}</p><div className="co-qty mt-2 flex items-center justify-between"><div className="flex items-center overflow-hidden rounded-lg border border-brand/15 bg-white shadow-sm"><button type="button" onClick={() => setQty(item.id, item.quantity - 1)} disabled={item.quantity <= 1} className="grid h-9 w-9 place-items-center text-brand transition hover:bg-brand-light active:scale-90 disabled:opacity-35" aria-label="পরিমাণ কমান"><Minus className="h-3.5 w-3.5" /></button><span className="min-w-9 text-center text-xs font-black text-brand-dark">{item.quantity}</span><button type="button" onClick={() => setQty(item.id, Math.min(item.stock || 999, item.quantity + 1))} disabled={Boolean(item.is_freebie) || item.quantity >= (item.stock || 999)} className="grid h-9 w-9 place-items-center text-brand transition hover:bg-brand-light active:scale-90 disabled:opacity-35" aria-label="পরিমাণ বাড়ান"><Plus className="h-3.5 w-3.5" /></button></div><span className="text-xs font-black">{item.is_freebie ? "ফ্রি" : taka(item.price * item.quantity)}</span></div></div></div></div>)}</div><div className="grid gap-2 border-t border-slate-100 p-3">
            <div className="text-xs font-black text-slate-800">পেমেন্ট মাধ্যম</div>
            <button type="button" onClick={() => setPaymentMethod("cod")} aria-pressed={paymentMethod === "cod"} className={`flex items-center gap-3 rounded-xl border p-3 text-left ${paymentMethod === "cod" ? "border-brand bg-brand-light/40" : "border-slate-200 bg-white"}`}>
              <span className="text-brand"><ShoppingBag className="h-5 w-5"/></span><span className="flex-1"><b className="block text-xs">ক্যাশ অন ডেলিভারি</b><small className="text-[10px] text-muted-foreground">পণ্য হাতে পেয়ে টাকা দিন</small></span>{paymentMethod === "cod" && <CheckCircle2 className="h-4 w-4 text-brand"/>}
            </button>
            <button type="button" onClick={() => setPaymentMethod("uddoktapay")} aria-pressed={paymentMethod === "uddoktapay"} className={`flex items-center gap-3 rounded-xl border p-3 text-left ${paymentMethod === "uddoktapay" ? "border-brand bg-brand-light/40" : "border-slate-200 bg-white"}`}>
              <span className="text-brand font-black">৳</span><span className="flex-1"><b className="block text-xs">bKash / Nagad / অনলাইন পেমেন্ট</b><small className="text-[10px] text-muted-foreground">নিরাপদ পেমেন্ট গেটওয়ে</small></span>{paymentMethod === "uddoktapay" && <CheckCircle2 className="h-4 w-4 text-brand"/>}
            </button>
          </div>
          <div className="co-total-box space-y-2 border-t bg-slate-50/65 p-4"><div className="flex justify-between text-[11px]"><span className="text-muted-foreground">পণ্যের মূল্য</span><span className="font-bold">{taka(subtotal)}</span></div><div className="flex justify-between text-[11px]"><span className="text-muted-foreground">ডেলিভারি চার্জ</span><span className="font-bold">{delivery === 0 ? "ফ্রি" : taka(delivery)}</span></div><div className="flex items-end justify-between border-t border-slate-200 pt-2"><span className="text-xs font-black">সর্বমোট</span><span className="text-xl font-black tracking-tight text-brand-dark">{taka(total)}</span></div></div></div>
          <button type="submit" disabled={submitting} className="co-btn co-submit hidden h-13 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand to-brand-dark px-4 text-sm font-black text-white shadow-xl shadow-brand/20 disabled:opacity-60 lg:flex">{submitting ? "অর্ডার প্রসেস হচ্ছে…" : <><CheckCircle2 className="h-4.5 w-4.5" /> অর্ডার কনফার্ম করুন — {taka(total)}</>}</button>
        </div>
      </form>
    </div>
    <div className="fixed inset-x-3 bottom-3 z-50 lg:hidden"><button type="button" onClick={() => document.querySelector("form")?.requestSubmit()} disabled={submitting} className="co-btn co-submit flex h-13 w-full items-center justify-between rounded-xl bg-gradient-to-r from-brand to-brand-dark px-4 text-white shadow-2xl"><span className="flex items-center gap-2 text-sm font-black"><CheckCircle2 className="h-4.5 w-4.5" />{submitting ? "অর্ডার প্রসেস হচ্ছে…" : "অর্ডার কনফার্ম করুন"}</span><span className="rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-black">{taka(total)}</span></button></div>
    {nutrimixPopupOpen && settings.home_nutrimix_popup_enabled === true && <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/80 px-2.5 py-2 backdrop-blur-[3px]" role="dialog" aria-modal="true" aria-label="বিশেষ অফার" onMouseDown={(e)=>{if(e.target===e.currentTarget)void completeHomeIntent(false)}}><div className="relative w-full max-w-[340px] overflow-hidden rounded-[21px] border border-white/80 bg-white shadow-[0_28px_90px_-28px_rgba(0,0,0,.72)]" style={{fontFamily:"Hind Siliguri, Noto Sans Bengali, sans-serif"}}><button type="button" onClick={()=>void completeHomeIntent(false)} aria-label="বন্ধ করুন" className="absolute right-2.5 top-2.5 z-30 grid h-8 w-8 place-items-center rounded-full bg-white/95 text-slate-500 shadow-md ring-1 ring-slate-200 active:scale-95"><X className="h-4 w-4"/></button><div className="relative overflow-hidden bg-gradient-to-br from-emerald-950 via-emerald-800 to-emerald-700 px-3.5 pb-3 pt-3 text-white"><div className="pointer-events-none absolute -right-10 -top-14 h-32 w-32 rounded-full bg-emerald-400/20 blur-2xl"/><div className="pointer-events-none absolute -left-10 bottom-[-70px] h-36 w-36 rounded-full bg-amber-300/10 blur-2xl"/><div className="relative pr-7"><h3 id="home-nutrimix-heading" className="whitespace-normal text-[19px] font-black leading-[1.18] tracking-tight" style={{fontFamily:"Noto Serif Bengali, Hind Siliguri, serif"}}>{String(settings.home_nutrimix_popup_heading || 'বীজের সাথে “অনুখাদ্য” নিন 🌱')}</h3><p className="mt-1 text-[11.5px] font-semibold leading-[1.5] text-emerald-50">{String(settings.home_nutrimix_popup_description || 'আপনার অর্ডারের সাথে মাত্র ৳২০০ যোগ করেই গাছের নিয়মিত পরিচর্যার জন্য 🎁“অনুখাদ্য” /NUTRIMIX - নিয়ে নিন। যা গাছে ব্যবহার করলে সব সমস্যা সমাধান হয়ে যাবে')}</p></div></div><div className="p-2.5"><div className="relative rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50 to-white p-2 shadow-sm"><div className="flex items-center gap-2"><div className="relative shrink-0"><div className="grid h-[66px] w-[66px] place-items-center overflow-hidden rounded-[14px] bg-white ring-2 ring-white shadow-[0_8px_18px_-10px_rgba(6,78,59,.55)]"><SafeImage src={toImg(String(settings.home_nutrimix_product_image || "/media?asset=site-assets%2Flanding-1790850378884-72373.webp"),{w:180,q:90})} alt={String(settings.home_nutrimix_product_name || "NUTRIMIX")} className="h-full w-full object-cover"/></div></div><div className="min-w-0 flex-1"><b className="block text-[14.5px] font-black leading-[1.25] text-slate-900">{String(settings.home_nutrimix_product_name || 'NUTRIMIX - "অনুখাদ্য"')}</b><div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5"><span className="text-[20px] font-black leading-none text-emerald-700">{taka(Math.max(1,Number(settings.home_nutrimix_product_price)||200))}</span>{Number(settings.home_nutrimix_product_old_price)>Math.max(1,Number(settings.home_nutrimix_product_price)||200)&&<del className="text-[10px] font-bold text-slate-400">{taka(Number(settings.home_nutrimix_product_old_price))}</del>}{Number(settings.home_nutrimix_product_old_price)>Math.max(1,Number(settings.home_nutrimix_product_price)||200)&&<span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[8px] font-black text-amber-800">সাশ্রয় {taka(Number(settings.home_nutrimix_product_old_price)-Math.max(1,Number(settings.home_nutrimix_product_price)||200))}</span>}</div></div></div><div className="mt-1.5 grid grid-cols-3 gap-1 text-center text-[8.5px] font-bold text-emerald-800"><div className="rounded-lg bg-white px-1 py-1 ring-1 ring-emerald-100">🌿 গাছ পুষ্টি পাবে</div><div className="rounded-lg bg-white px-1 py-1.5 ring-1 ring-emerald-100">💚 গ্রোথ বৃদ্ধি হবে</div><div className="rounded-lg bg-white px-1 py-1.5 ring-1 ring-emerald-100">📦 একই অর্ডারে</div></div></div><div className="mt-1 rounded-xl bg-amber-50 px-2.5 py-2 text-center text-[9.5px] font-semibold leading-[1.45] text-amber-950 ring-1 ring-amber-100">এটা ব্যবহার করলে গাছে দ্বিগুণ ফলন হবে। রোগ প্রতিরোধ ক্ষমতা বৃদ্ধি পাবে, গাছের পাতা সবুজ হবে এবং গাছের গ্রোথ বাড়বে ইনশাআল্লাহ</div><button type="button" disabled={submitting} onClick={()=>void completeHomeIntent(true)} className="mt-1.5 flex min-h-[42px] w-full items-center justify-center gap-1 overflow-hidden whitespace-nowrap rounded-[13px] bg-gradient-to-r from-emerald-700 to-emerald-900 px-3 py-2 text-[13px] font-extrabold text-white shadow-lg ring-1 ring-emerald-400/30 disabled:opacity-60" style={{fontFamily:"Noto Serif Bengali, Hind Siliguri, Noto Sans Bengali, serif",fontWeight:800,letterSpacing:"-.02em"}}>{String(settings.home_nutrimix_accept_text || "🎁 বীজের সাথে অনুখাদ্যও নিন")} — মোট {taka(subtotal + Math.max(1,Number(settings.home_nutrimix_product_price)||200) + delivery)} <span className="ml-0.5 text-amber-200">→</span></button><button type="button" disabled={submitting} onClick={()=>void completeHomeIntent(false)} className="mt-1.5 flex min-h-[42px] w-full items-center justify-center gap-1 rounded-[13px] border border-red-200 bg-red-50 px-3 py-2 text-[13px] font-black text-red-600 ring-1 ring-red-100 disabled:opacity-60">{String(settings.home_nutrimix_decline_text || "না, আমি শুধু বীজই নিবো")}</button><p className="mt-0.5 text-center text-[8px] font-semibold text-slate-400">নিশ্চিন্তে অর্ডার করুন, আমরা কল দিয়ে কনফার্ম করবো</p></div></div></div>}
    {blockedOpen && <div className="fixed inset-0 z-[100] grid place-items-center bg-black/55 p-4 backdrop-blur-sm" onMouseDown={(e) => {if(e.target===e.currentTarget)setBlockedOpen(false)}}><div className="w-full max-w-md rounded-[28px] bg-white p-6 shadow-2xl"><div className="flex justify-between"><div className="grid h-12 w-12 place-items-center rounded-2xl bg-red-50 text-red-500"><ShieldCheck className="h-6 w-6" /></div><button type="button" onClick={() => setBlockedOpen(false)} className="grid h-9 w-9 place-items-center rounded-full text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button></div><h3 className="mt-4 text-lg font-black">অর্ডারটি নেওয়া যাচ্ছে না</h3><p className="mt-2 whitespace-pre-line text-sm leading-6 text-muted-foreground">{BLOCKED_ORDER_MESSAGE}</p><button type="button" onClick={() => setBlockedOpen(false)} className="mt-5 h-11 w-full rounded-xl bg-brand font-black text-white">ঠিক আছে</button></div></div>}
    {repeatOrderSeconds > 0 && <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm"><div className="w-full max-w-md rounded-[30px] bg-white p-6 text-center shadow-2xl"><div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-brand-light text-2xl">⏳</div><h3 className="mt-4 text-xl font-black">একটু অপেক্ষা করুন</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">{repeatOrderMessage}</p><div className="my-5 rounded-2xl bg-slate-50 py-4"><div className="text-3xl font-black tracking-[.12em] text-brand-dark">{formatCountdown(repeatOrderSeconds)}</div></div><p className="text-[11px] font-semibold text-muted-foreground">সময় শেষ হলে আবার অর্ডার করতে পারবেন।</p></div></div>}
  </SiteLayout>;
}

