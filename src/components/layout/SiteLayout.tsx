import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { TopBar } from "./TopBar";
import { Header } from "./Header";
import { Footer } from "./Footer";
import { VisitTracker } from "./VisitTracker";
import { SeoFromSettings } from "./SeoFromSettings";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { readPublicSettingsCacheEntry } from "@/lib/public-settings-cache";
import { supabase } from "@/lib/personal-supabase/client";
import { taka } from "@/lib/format";
import { format } from "date-fns";
import { CheckCircle2, Clock3, Gift, MapPin, Package, Phone, Truck, X } from "lucide-react";
import { BrandLoader } from "./BrandLoader";
import { useCart } from "@/lib/cart-store";
import { captureMarketingSource } from "@/lib/fb-context";

const statusBn: Record<string, string> = { pending: "অপেক্ষমাণ", confirmed: "কনফার্মড", processing: "প্রস্তুত হচ্ছে", shipped: "ডেলিভারিতে", delivered: "ডেলিভারি সম্পন্ন", cancelled: "বাতিল", web_pending: "অপেক্ষমাণ", rts: "RTS", pending_return: "রিটার্ন প্রসেস", returned: "রিটার্ন সম্পন্ন", partial: "আংশিক ডেলিভারি", hold: "হোল্ড" };
const steps = ["pending", "confirmed", "processing", "shipped", "delivered"];

type Props = { children: React.ReactNode };

export function SiteLayout({ children }: Props) {
  const queryClient = useQueryClient();
  // Capture paid/referral attribution immediately on the first shared site layout mount, before SPA navigation can lose the original URL/referrer.
  useEffect(() => { captureMarketingSource(); }, []);
  useEffect(() => {
    const syncPublicSettings = () => {
      const cached = readPublicSettingsCacheEntry<Record<string, unknown>>();
      if (cached?.value) queryClient.setQueryData(["site-settings-public"], { settings: cached.value });
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "sheikh_seeds_public_site_settings_v2" || event.key === null) syncPublicSettings();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("admin-settings-saved", syncPublicSettings);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("admin-settings-saved", syncPublicSettings);
    };
  }, [queryClient]);

  // Resolve the route from TanStack Router so SSR and the browser agree on the
  // first render. Reading window.location here made clean-shell pages briefly
  // render the legacy site header/footer during a hard refresh.
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isProfile = pathname === "/profile";
  const isCart = pathname === "/cart";
  const isCheckout = pathname === "/checkout";
  const isOdcLanding = pathname === "/landing/odc";
  const isKaralaLanding = pathname === "/landing/karala";
  const isCustomerCare = pathname === "/customer-care";
  const isCleanShell = isProfile || isOdcLanding || isKaralaLanding || isCustomerCare;
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const cartSubtotal = useCart((s) => s.subtotal());
  const [offerPopup, setOfferPopup] = useState<"intro" | "500" | "1000" | null>(null);
  const lastOffer = useRef(0);
  const landingPage = pathname === "/landing" || pathname.startsWith("/landing/");
  const isSeedOfferPage = pathname === "/" || pathname === "/shop" || pathname.startsWith("/category/");
  useEffect(() => {
    if (!isSeedOfferPage || landingPage || isProfile || isCheckout || isCart) return;
    if (cartSubtotal < 500 && !sessionStorage.getItem("oronno-seed-offer-intro")) {
      const timer = window.setTimeout(() => { if (cartSubtotal < 500) setOfferPopup("intro"); sessionStorage.setItem("oronno-seed-offer-intro", "1"); }, 2600);
      return () => window.clearTimeout(timer);
    }
  }, [isSeedOfferPage, landingPage, isProfile, isCheckout, isCart, cartSubtotal]);
  useEffect(() => {
    if (!isSeedOfferPage || landingPage || isProfile || isCheckout || isCart) return;
    const level = cartSubtotal >= 1000 ? 1000 : cartSubtotal >= 500 ? 500 : 0;
    if (level > lastOffer.current) { lastOffer.current = level; setOfferPopup(level === 1000 ? "1000" : "500"); }
    if (level === 0) lastOffer.current = 0;
  }, [cartSubtotal, isSeedOfferPage, landingPage, isProfile, isCheckout, isCart]);

  useEffect(() => {
    if (!offerPopup) return;
    const autoCloseAfter = offerPopup === "intro" ? 15000 : 10000;
    const timer = window.setTimeout(() => setOfferPopup(null), autoCloseAfter);
    return () => window.clearTimeout(timer);
  }, [offerPopup]);

  useEffect(() => {
    if (!isProfile) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const link = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!link) return;
      const match = link.getAttribute("href")?.match(/^\/order\/([^/?#]+)/);
      if (!match) return;
      event.preventDefault();
      event.stopPropagation();
      setSelectedOrderId(match[1]);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [isProfile]);

  // The mobile checkout CTA sits outside the checkout <form>. It previously used
  // document.querySelector("form"), which can select the Header search form first
  // and navigate away instead of submitting the checkout form. Handle that CTA
  // at capture phase and explicitly submit the checkout form only.
  useEffect(() => {
    if (!isCheckout) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const button = target?.closest(".co-submit") as HTMLButtonElement | null;
      if (!button || button.disabled) return;
      const checkoutForm = document.querySelector(".co-checkout-shell form") as HTMLFormElement | null;
      if (!checkoutForm) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      checkoutForm.requestSubmit();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [isCheckout]);

  const detailQ = useQuery({
    queryKey: ["profile-order-detail", selectedOrderId],
    enabled: isProfile && !!selectedOrderId,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("get_my_customer_order_detail", { p_order_id: selectedOrderId });
      if (error) throw error;
      return data ?? null;
    },
  });
  const order = detailQ.data as any;
  const currentStep = order ? steps.indexOf(order.status) : -1;
  const cancelled = order?.status === "cancelled";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {!isCleanShell && <TopBar />}
      {!isCleanShell && <Header />}
      <main className={`relative z-0 flex-1 pb-24 ${isOdcLanding ? "odc-landing-main" : ""}`}>{children}</main>
      {isOdcLanding && <style>{`.odc-landing-main > :first-child { margin-top: 0 !important; }.odc-landing-main > :first-child > :first-child { margin-top: 0 !important; padding-top: 0 !important; }.odc-landing-main section:first-child { margin-top: 0 !important; }.odc-landing-main section:first-child > :first-child { margin-top: 0 !important; padding-top: 0 !important; }`}</style>}
      {!isCleanShell && <Footer />}
      <VisitTracker />
      {offerPopup && <div className="fixed inset-0 z-[250] flex items-center justify-center bg-[#071b12]/80 p-3 backdrop-blur-[6px]" onMouseDown={(e) => { if (e.target === e.currentTarget) setOfferPopup(null); }}>
        <section lang="bn" role="dialog" aria-modal="true" aria-label="আপনার জন্য বিশেষ অফার" className="relative flex min-h-[min(560px,calc(100svh-24px))] max-h-[calc(100svh-24px)] w-full max-w-[440px] flex-col overflow-y-auto rounded-[28px] border-2 border-[#e4d52b] bg-[#fffef0] p-4 text-center shadow-[0_28px_100px_rgba(0,0,0,.48)] sm:rounded-[32px] sm:p-6" style={{ fontFamily: "'Hind Siliguri', 'Noto Sans Bengali', sans-serif" }}>
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_90%_5%,rgba(255,229,0,.48),transparent_34%),radial-gradient(circle_at_0%_100%,rgba(29,105,62,.12),transparent_38%)]" />
          <div className="pointer-events-none absolute inset-[7px] rounded-[21px] border border-[#eee6a0] sm:inset-[9px] sm:rounded-[24px]" />
          <div className="pointer-events-none absolute -right-12 -top-14 h-36 w-36 rounded-full bg-[#ffeb3b]/40 blur-2xl" />
          <button type="button" onClick={() => setOfferPopup(null)} aria-label="পপআপ বন্ধ করুন" className="absolute right-4 top-4 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-[#d7e1d1] bg-white text-[#234b32] shadow-sm transition hover:bg-[#edf5df]"><X className="h-[18px] w-[18px]" /></button>
          <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center">
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#17472d] text-[#e6f47b] shadow-[0_7px_18px_rgba(23,71,45,.22)] sm:mb-3 sm:h-[54px] sm:w-[54px]"><Gift className="h-6 w-6 sm:h-7 sm:w-7" strokeWidth={1.8} /></div>
            <p className="text-[10px] font-extrabold tracking-[.16em] text-[#52745a] sm:text-[11px]">শেখ সিডস-এর বিশেষ আয়োজন</p>
            <h2 className="mt-1 text-[25px] font-extrabold leading-[1.18] tracking-tight text-[#153d28] sm:mt-2 sm:text-[30px]">আপনার কেনাকাটায়</h2>
            <div className="mt-1 inline-flex -rotate-1 items-center rounded-lg bg-[#ffeb00] px-3 py-1 text-[25px] font-extrabold leading-tight text-[#173d27] shadow-[0_4px_14px_rgba(218,190,0,.22)] sm:text-[30px]">বিশেষ উপহার!</div>
            {offerPopup === "intro" ? <div className="mt-3 grid w-full gap-2.5 text-left sm:mt-4 sm:gap-3">
              <div className="rounded-2xl border border-[#e7e3bd] bg-white px-3.5 py-3 shadow-[0_4px_14px_rgba(27,65,39,.06)] sm:px-4 sm:py-3.5">
                <div className="flex items-center justify-between gap-2"><div className="min-w-0"><p className="text-[16px] font-extrabold leading-tight text-[#173d27] sm:text-[18px]">৫০০ টাকার অর্ডার করলে</p><p className="mt-1 text-[13px] font-semibold leading-snug text-[#42644b] sm:text-[14px]"><span className="rounded bg-[#ffeb00] px-1 font-extrabold text-[#193e29]">ডেলিভারি ফ্রি</span> + ১ প্যাকেট বীজ ফ্রি</p></div><span className="shrink-0 rounded-lg bg-[#fff7b0] px-2 py-1 text-[12px] font-extrabold text-[#365018]">০১</span></div>
              </div>
              <div className="rounded-2xl border-2 border-[#e7d500] bg-[#fff9bd] px-3.5 py-3 shadow-[0_5px_16px_rgba(71,99,27,.10)] sm:px-4 sm:py-3.5">
                <div className="flex items-center justify-between gap-2"><div className="min-w-0"><p className="text-[16px] font-extrabold leading-tight text-[#173d27] sm:text-[18px]">১,০০০ টাকার অর্ডার করলে</p><p className="mt-1 text-[13px] font-bold leading-snug text-[#36583b] sm:text-[14px]"><span className="rounded bg-[#ffeb00] px-1 font-extrabold text-[#173d27]">ডেলিভারি ফ্রি</span> + ২ প্যাকেট বীজ ফ্রি</p></div><span className="shrink-0 rounded-lg bg-[#ffeb00] px-2 py-1 text-[12px] font-extrabold text-[#23432c]">০২</span></div>
              </div>
            </div> : <div className="mt-4 w-full rounded-2xl border-2 border-[#e7d500] bg-white px-4 py-4 shadow-[0_5px_18px_rgba(28,70,39,.07)] sm:mt-5 sm:px-5 sm:py-5">
              <p className="text-[15px] font-semibold leading-relaxed text-[#49614c] sm:text-[17px]">আপনি <span className="rounded bg-[#eaf477] px-1.5 font-extrabold text-[#173d27]">{offerPopup === "1000" ? "১,০০০" : "৫০০"}</span> টাকার অর্ডার কার্টে যোগ করেছেন। এখন বীজ ক্যাটাগরি থেকে <span className="rounded bg-[#eaf477] px-1.5 font-extrabold text-[#173d27]">{offerPopup === "1000" ? "২ প্যাকেট" : "১ প্যাকেট"}</span> বীজ ফ্রিতে নিতে পারবেন!</p>
            </div>}
          </div>
          <button type="button" onClick={() => setOfferPopup(null)} className="relative z-10 mt-3 w-full rounded-xl bg-[#17472d] px-5 py-3.5 text-[16px] font-extrabold text-white shadow-[0_7px_18px_rgba(23,71,45,.22)] transition hover:bg-[#103820] sm:mt-4 sm:py-4 sm:text-[17px]">ঠিক আছে</button>
        </section>
      </div>}

      <SeoFromSettings />

      {isProfile && selectedOrderId && <div className="fixed inset-0 z-[200] flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm animate-in fade-in duration-200 sm:items-center sm:p-4" onMouseDown={e => { if (e.target === e.currentTarget) setSelectedOrderId(null); }}>
        <div className="relative max-h-[92vh] w-full max-w-2xl overflow-hidden rounded-t-[28px] border border-white/20 bg-background shadow-[0_30px_100px_rgba(0,0,0,.35)] animate-in slide-in-from-bottom-8 duration-300 sm:rounded-[28px] sm:slide-in-from-bottom-3">
          <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-br from-brand/20 via-brand-light/20 to-transparent pointer-events-none" />
          <div className="relative flex items-center justify-between border-b px-4 py-3.5 sm:px-6"><div><div className="flex items-center gap-2 text-sm font-black"><span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand text-white shadow-lg shadow-brand/20"><Package className="h-4 w-4" /></span>অর্ডারের বিস্তারিত</div><p className="mt-0.5 text-[10px] text-muted-foreground">আপনার অর্ডারের সম্পূর্ণ তথ্য</p></div><button onClick={() => setSelectedOrderId(null)} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-full border bg-background/80 transition hover:rotate-90 hover:border-brand hover:text-brand"><X className="h-4 w-4" /></button></div>
          {detailQ.isLoading ? <div className="flex min-h-[320px] items-center justify-center"><BrandLoader /></div> : detailQ.isError || !order ? <div className="p-10 text-center"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-500"><X className="h-5 w-5" /></div><p className="mt-3 text-sm font-black">অর্ডারের তথ্য লোড করা যায়নি</p><p className="mt-1 text-xs text-muted-foreground">অর্ডারটি আর পাওয়া যাচ্ছে না অথবা আপনার অ্যাক্সেস নেই।</p><button onClick={() => detailQ.refetch()} className="mt-4 rounded-xl bg-brand px-4 py-2.5 text-xs font-black text-white">আবার চেষ্টা করুন</button></div> : <div className="max-h-[calc(92vh-72px)] overflow-y-auto p-4 sm:p-6">
            <div className="rounded-2xl border bg-gradient-to-br from-brand-light/55 via-background to-background p-4 shadow-sm"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-muted-foreground">ORDER ID</p><h3 className="mt-1 text-xl font-black tracking-tight">#{String(order.invoice_no || order.id).slice(-8).toUpperCase()}</h3><p className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground"><Clock3 className="h-3 w-3" />{format(new Date(order.created_at), "dd MMM yyyy, hh:mm a")}</p></div><span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-black ${cancelled ? "bg-red-100 text-red-700" : "bg-brand text-white shadow-md shadow-brand/20"}`}><CheckCircle2 className="h-3.5 w-3.5" />{statusBn[order.status] || order.status}</span></div></div>
            <div className="mt-4 rounded-2xl border bg-background p-4"><div className="flex items-center justify-between"><div><p className="text-[11px] font-black">অর্ডার স্ট্যাটাস</p><p className="mt-0.5 text-[10px] text-muted-foreground">আপনার অর্ডার এখন কোথায় আছে</p></div><Truck className="h-5 w-5 text-brand" /></div>{cancelled ? <div className="mt-4 rounded-xl bg-red-50 p-3 text-xs font-bold text-red-700">এই অর্ডারটি বাতিল করা হয়েছে।</div> : <><div className="mt-5 flex items-start">{steps.map((step, i) => { const done = currentStep >= i; return <div key={step} className="relative flex flex-1 flex-col items-center text-center"><div className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 bg-background transition-all duration-500 ${done ? "border-brand bg-brand text-white shadow-lg shadow-brand/20 scale-105" : "border-muted text-muted-foreground"}`}>{done ? <CheckCircle2 className="h-4 w-4" /> : <span className="text-[9px] font-black">{i + 1}</span>}</div>{i < steps.length - 1 && <div className={`absolute left-1/2 top-4 h-0.5 w-full transition-all duration-700 ${currentStep > i ? "bg-brand" : "bg-muted"}`} />}</div>; })}</div><div className="mt-1 grid grid-cols-5 text-center text-[8px] font-bold text-muted-foreground"><span>অর্ডার</span><span>কনফার্ম</span><span>প্রস্তুত</span><span>ডেলিভারি</span><span>সম্পন্ন</span></div></>}</div>
            <div className="mt-4"><div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-black">অর্ডার করা পণ্য</h3><span className="rounded-full bg-muted px-2 py-1 text-[9px] font-black">{order.order_items?.length || 0} টি</span></div><div className="overflow-hidden rounded-2xl border">{order.order_items?.length ? order.order_items.map((item: any) => <div key={item.id} className="flex items-center justify-between gap-3 border-b p-3 last:border-b-0"><div className="min-w-0"><p className="truncate text-xs font-black">{item.product_name}</p><p className="mt-0.5 text-[10px] text-muted-foreground">{taka(Number(item.price || 0))} × {item.quantity}</p></div><strong className="shrink-0 text-xs text-brand-dark">{taka(Number(item.subtotal || 0))}</strong></div>) : <div className="p-4 text-center text-xs text-muted-foreground">পণ্যের তথ্য পাওয়া যায়নি।</div>}</div></div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2"><div className="rounded-2xl border p-3"><p className="text-[10px] font-black text-muted-foreground">ডেলিভারি তথ্য</p><div className="mt-2 space-y-1.5 text-xs"><div className="font-black">{order.customer_name}</div><div className="flex items-start gap-1.5 text-muted-foreground"><Phone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />{order.customer_phone}</div><div className="flex items-start gap-1.5 text-muted-foreground"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" /><span>{[order.customer_address, order.thana, order.district].filter(Boolean).join(", ") || "ঠিকানা দেওয়া নেই"}</span></div></div></div><div className="rounded-2xl border p-3"><p className="text-[10px] font-black text-muted-foreground">অর্ডার মোট</p><div className="mt-2 space-y-1.5 text-xs"><div className="flex justify-between"><span className="text-muted-foreground">সাবটোটাল</span><span>{taka(Number(order.subtotal || 0))}</span></div><div className="flex justify-between"><span className="text-muted-foreground">ডেলিভারি চার্জ</span><span>{taka(Number(order.delivery_fee || 0))}</span></div><div className="my-1 border-t" /><div className="flex justify-between text-sm font-black"><span>সর্বমোট</span><span className="text-brand-dark">{taka(Number(order.total || 0))}</span></div></div></div></div>
            {(order.courier_display_name || order.courier_consignment) && <div className="mt-4 rounded-2xl bg-brand-light/45 p-3"><div className="flex items-center gap-2"><Truck className="h-4 w-4 text-brand" /><div><p className="text-xs font-black">কুরিয়ার তথ্য</p><p className="text-[10px] text-muted-foreground">{order.courier_display_name || "কুরিয়ার"}{order.courier_consignment ? ` • ${order.courier_consignment}` : ""}</p></div></div></div>}
          </div>}
        </div>
      </div>}
    </div>
  );
}
