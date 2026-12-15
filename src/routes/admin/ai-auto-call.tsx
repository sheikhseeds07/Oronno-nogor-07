import { createFileRoute } from "@tanstack/react-router";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { useEffect, useState } from "react";
import { PhoneCall, Settings2, ShoppingBag, KeyRound, Eye, EyeOff, Clock3, Search, Webhook, Activity, CheckCircle2, PhoneMissed, PhoneOff, Ban, Copy, RefreshCw, Loader2, Save } from "lucide-react";
import { supabase } from "@/lib/personal-supabase/client";
import { toast } from "sonner";

export const Route = createFileRoute("/admin/ai-auto-call")({ component: AiAutoCallPage });

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-800 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/10 placeholder:text-slate-400";

type AiOrder = {
  id: string; invoice_no: string | null; customer_name: string | null; customer_phone: string | null;
  total: number; created_at: string; customer_address?: string | null; thana?: string | null; district?: string | null;
  items?: Array<{ product_name: string; quantity: number; image_url?: string | null }>;
  queue_status: string | null; call_label: string | null; error_reason: string | null;
};

function getQueueLabel(order: AiOrder) {
  const q = (order.queue_status || "").toLowerCase();
  const label = (order.call_label || "").toLowerCase();
  const err = (order.error_reason || "").toLowerCase();
  if (q === "failed" && (err.includes("http 402") || err.includes("insufficient balance") || err.includes("low balance"))) return { label: "ব্যালেন্স শেষ · কল যায়নি", color: "text-rose-700 bg-rose-50", icon: Ban };
  if (q === "failed" && (err.includes("http 422") || err.includes("invalid") || err.includes("no valid products"))) return { label: "অর্ডারের তথ্য গ্রহণ করেনি · কল যায়নি (HTTP 422)", color: "text-rose-700 bg-rose-50", icon: Ban };
  if (q === "failed" && (err.includes("http 401") || err.includes("unauthorized") || err.includes("invalid token"))) return { label: "API Token সমস্যা · কল যায়নি", color: "text-rose-700 bg-rose-50", icon: Ban };
  if (["partial_order_confirmed", "order_confirmed_with_changes", "order_modified_confirmed", "modified_order_confirmed", "order_updated_confirmed"].includes(label)) return { label: "পণ্য পরিবর্তনসহ কনফার্ম", color: "text-teal-700 bg-teal-50", icon: CheckCircle2 };
  if (label === "order_confirmed") return { label: "AI কনফার্ম করেছে", color: "text-emerald-700 bg-emerald-50", icon: CheckCircle2 };
  if (label === "order_rejected") return { label: "AI ক্যানসেল অনুরোধ পেয়েছে · মানব যাচাই প্রয়োজন", color: "text-rose-700 bg-rose-50", icon: Ban };
  if (label === "needs_attention" || label === "agent_ended") return { label: "কথোপকথন যাচাই প্রয়োজন", color: "text-amber-700 bg-amber-50", icon: Activity };
  if (label.includes("no_answer") || label.includes("unanswered") || label.includes("busy")) return { label: "কাস্টমার কল রিসিভ করেনি", color: "text-amber-700 bg-amber-50", icon: PhoneMissed };
  if (label.includes("hangup") || label.includes("hang_up") || label.includes("customer_hang")) return { label: "কাস্টমার কল সম্পূর্ণ হওয়ার আগে কেটে দিয়েছেন", color: "text-amber-700 bg-amber-50", icon: PhoneOff };
  if (q === "skipped" && (err.includes("কুরিয়ার") || err.includes("courier"))) return { label: "কুরিয়ার শর্ত পূরণ হয়নি · AI কল হয়নি", color: "text-amber-700 bg-amber-50", icon: Ban };
  if (q === "sending") return { label: "কল হচ্ছে", color: "text-blue-700 bg-blue-50", icon: PhoneCall };
  if (q === "pending" || q === "retry") return { label: "কলের অপেক্ষায়", color: "text-blue-700 bg-blue-50", icon: Activity };
  if (q === "queued" || label === "queued") return { label: "কলের অনুরোধ পাঠানো হয়েছে", color: "text-blue-700 bg-blue-50", icon: Activity };
  if (q === "failed" || label === "failed") return { label: "কল ব্যর্থ হয়েছে", color: "text-slate-700 bg-slate-100", icon: Activity };
  if (label === "no_result") return { label: "কল হয়েছে · নিশ্চিত ফলাফল পাওয়া যায়নি", color: "text-amber-700 bg-amber-50", icon: PhoneMissed };
  return { label: "এখনো কল দেওয়া হয়নি", color: "text-slate-600 bg-slate-100", icon: Activity };
}

function AiAutoCallPage() {
  const [tab, setTab] = useState<"setup" | "orders">(() => {
    if (typeof window === "undefined") return "setup";
    return window.sessionStorage.getItem("ai-auto-call-tab") === "orders" ? "orders" : "setup";
  });
  useEffect(() => {
    if (typeof window !== "undefined") window.sessionStorage.setItem("ai-auto-call-tab", tab);
  }, [tab]);

  const [showToken, setShowToken] = useState(false);
  const [revealedToken, setRevealedToken] = useState("");
  const [token, setToken] = useState("");
  const [hasToken, setHasToken] = useState(false);
  const [autoCall, setAutoCall] = useState(false);
  const [balancePaused, setBalancePaused] = useState(false);
  const [delay, setDelay] = useState("0");
  const [attempts, setAttempts] = useState("1");
  const [retry, setRetry] = useState("15");
  const [courierMinRatio, setCourierMinRatio] = useState("80");
  const [courierMinParcels, setCourierMinParcels] = useState("3");
  const [search, setSearch] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [orders, setOrders] = useState<AiOrder[]>([]);
  const [selectedOrders, setSelectedOrders] = useState<string[]>([]);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [queueing, setQueueing] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadConfig = async () => {
    const { data, error } = await supabase.functions.invoke("crisal-ai-webhook", { body: { action: "get_config" } });
    if (error || !data?.ok) throw error || new Error(data?.error || "সেটিংস লোড করা যায়নি");
    setWebhookUrl(data.webhook_url || "");
    setHasToken(Boolean(data.has_api_token));
    setAutoCall(Boolean(data.auto_call_enabled));
    setBalancePaused(Boolean(data.calls_paused));
    setDelay(String(data.first_call_delay_minutes ?? 0));
    setAttempts(String(data.max_attempts ?? 1));
    setRetry(String(data.retry_interval_minutes ?? 15));
    setCourierMinRatio(String(data.courier_min_delivery_ratio ?? 80));
    setCourierMinParcels(String(data.courier_min_parcel_count ?? 3));
  };

  useEffect(() => {
    let alive = true;
    supabase.functions.invoke("crisal-ai-webhook", { body: { action: "get_config" } })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error || !data?.ok) throw error || new Error(data?.error || "সেটিংস লোড করা যায়নি");
        setWebhookUrl(data.webhook_url || "");
        setHasToken(Boolean(data.has_api_token));
        setAutoCall(Boolean(data.auto_call_enabled));
        setBalancePaused(Boolean(data.calls_paused));
        setDelay(String(data.first_call_delay_minutes ?? 0));
        setAttempts(String(data.max_attempts ?? 1));
        setRetry(String(data.retry_interval_minutes ?? 15));
        setCourierMinRatio(String(data.courier_min_delivery_ratio ?? 80));
        setCourierMinParcels(String(data.courier_min_parcel_count ?? 3));
      })
      .catch((error) => { if (alive) toast.error(error?.message || "সেটিংস লোড করা যায়নি"); })
      .finally(() => { if (alive) setLoadingConfig(false); });
    return () => { alive = false; };
  }, []);

  const loadOrders = async (term = search) => {
    setLoadingEvents(true);
    try {
      const { data, error } = await supabase.functions.invoke("crisal-ai-webhook", { body: { action: "list_orders", search: term } });
      if (error || !data?.ok) throw error || new Error(data?.error || "অর্ডার লোড করা যায়নি");
      setOrders(Array.isArray(data.orders) ? data.orders : []);
      setSelectedOrders([]);
    } catch (error: any) {
      toast.error(error?.message || "সব অর্ডার লোড করা যায়নি");
    } finally {
      setLoadingEvents(false);
    }
  };

  const queueSelected = async () => {
    if (!selectedOrders.length) return;
    setQueueing(true);
    try {
      const { data, error } = await supabase.functions.invoke("crisal-ai-webhook", {
        body: { action: "queue_selected", order_ids: selectedOrders },
      });
      if (error || !data?.ok) throw error || new Error(data?.error || "অর্ডার কিউতে দেওয়া যায়নি");
      toast.success(data.queued_count + "টি অর্ডারে ম্যানুয়াল কল কিউ করা হয়েছে");
      await loadOrders(search);
    } catch (error: any) {
      toast.error(error?.message || "অর্ডার কিউতে দেওয়া যায়নি");
    } finally {
      setQueueing(false);
    }
  };

  useEffect(() => {
    if (tab === "orders") void loadOrders("");
  }, [tab]);

  const saveConfig = async () => {
    setSaving(true);
    try {
      const { data, error } = await supabase.functions.invoke("crisal-ai-webhook", {
        body: {
          action: "save_config",
          api_token: token.trim(),
          auto_call_enabled: autoCall,
          first_call_delay_minutes: Number(delay),
          max_attempts: Number(attempts),
          retry_interval_minutes: Number(retry),
          courier_min_delivery_ratio: Number(courierMinRatio),
          courier_min_parcel_count: Number(courierMinParcels),
        },
      });
      if (error || !data?.ok) throw error || new Error(data?.error || "সেটিংস সংরক্ষণ করা যায়নি");
      if (token.trim()) setRevealedToken(token.trim());
      setToken("");
      setHasToken(Boolean(data.has_api_token));
      await loadConfig();
      toast.success("সেটিংস নিরাপদে সংরক্ষণ হয়েছে");
    } catch (error: any) {
      toast.error(error?.message || "সেটিংস সংরক্ষণ করা যায়নি");
    } finally {
      setSaving(false);
    }
  };

  const resumeCalls = async () => {
    if (!window.confirm("Crisal ব্যালেন্স রিচার্জ ও যাচাই করেছেন? Pause খুললে নতুন কল আবার চালু হতে পারে। পুরোনো Skipped অর্ডার স্বয়ংক্রিয়ভাবে কিউতে ফিরবে না।")) return;
    setSaving(true);
    try {
      const { data, error } = await supabase.functions.invoke("crisal-ai-webhook", { body: { action: "resume_calls" } });
      if (error || !data?.ok) throw error || new Error(data?.error || "Auto Call Pause খোলা যায়নি");
      setBalancePaused(false);
      toast.success("Pause খোলা হয়েছে। পুরোনো Skipped অর্ডার স্বয়ংক্রিয়ভাবে কিউতে ফেরেনি।");
    } catch (error: any) {
      toast.error(error?.message || "Auto Call Pause খোলা যায়নি");
    } finally {
      setSaving(false);
    }
  };

  const copyWebhook = async () => {
    if (!webhookUrl) return;
    try { await navigator.clipboard.writeText(webhookUrl); toast.success("Webhook URL কপি হয়েছে"); }
    catch { toast.error("কপি করা যায়নি"); }
  };

  const toggleTokenVisibility = async () => {
    if (showToken) { setShowToken(false); return; }
    if (!token && hasToken && !revealedToken) {
      try {
        const { data, error } = await supabase.functions.invoke("crisal-ai-webhook", { body: { action: "reveal_api_token" } });
        if (error || !data?.ok || !data.api_token) throw error || new Error(data?.error || "Token দেখানো যাচ্ছে না");
        setRevealedToken(data.api_token);
      } catch (error: any) {
        toast.error(error?.message || "Token দেখানো যাচ্ছে না");
        return;
      }
    }
    setShowToken(true);
  };

  const copyApiToken = async () => {
    const value = token.trim() || revealedToken;
    if (!value && hasToken) {
      try {
        const { data, error } = await supabase.functions.invoke("crisal-ai-webhook", { body: { action: "reveal_api_token" } });
        if (error || !data?.ok || !data.api_token) throw error || new Error(data?.error || "Token কপি করা যাচ্ছে না");
        await navigator.clipboard.writeText(data.api_token);
        setRevealedToken(data.api_token);
        toast.success("API Token কপি হয়েছে");
      } catch (error: any) { toast.error(error?.message || "Token কপি করা যায়নি"); }
      return;
    }
    if (!value) return;
    try { await navigator.clipboard.writeText(value); toast.success("API Token কপি হয়েছে"); }
    catch { toast.error("কপি করা যায়নি"); }
  };

  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-3"><div className="rounded-xl bg-emerald-700 p-3 text-white"><PhoneCall className="h-5 w-5" /></div><div><h1 className="text-lg font-extrabold text-slate-900">AI Auto Call System</h1><p className="text-xs text-slate-500">Crisal AI · Order Confirmation</p></div></div>
          <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${autoCall && hasToken ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>{autoCall && hasToken ? "অটো কল চালু" : hasToken ? "টোকেন সংরক্ষিত · অটো কল বন্ধ" : "API Token প্রয়োজন"}</span>
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-1.5">
          <button type="button" onClick={() => setTab("setup")} className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-bold ${tab === "setup" ? "bg-emerald-700 text-white" : "text-slate-600"}`}><Settings2 className="h-4 w-4" /> সেটআপ</button>
          <button type="button" onClick={() => setTab("orders")} className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-bold ${tab === "orders" ? "bg-emerald-700 text-white" : "text-slate-600"}`}><ShoppingBag className="h-4 w-4" /> অর্ডার</button>
        </div>

        {tab === "setup" ? <div className="space-y-4">
          {balancePaused ? <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><p className="text-sm font-extrabold text-amber-900">Crisal ব্যালেন্স-সেফটি Pause চালু</p><p className="mt-1 text-xs leading-5 text-amber-800">ব্যালেন্স শেষ হওয়ায় অটো ও ম্যানুয়াল কল বন্ধ। অপেক্ষমাণ অর্ডার Skipped করা হয়েছে; ব্যালেন্স ফিরলেও নিজে থেকে কল যাবে না।</p></div>
              <button type="button" onClick={() => void resumeCalls()} disabled={saving || loadingConfig} className="rounded-xl bg-amber-800 px-3 py-2.5 text-xs font-extrabold text-white disabled:opacity-50">ব্যালেন্স যাচাই করে Pause খুলুন</button>
            </div>
          </section> : null}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center gap-2"><KeyRound className="h-5 w-5 text-emerald-700" /><h2 className="font-extrabold text-slate-900">API Configuration</h2></div>
            <div className="space-y-4">
              <label className="block"><span className="mb-1.5 block text-sm font-bold text-slate-700">API Endpoint</span><input className={inputClass + " font-mono text-xs"} readOnly value="https://console.crisalai.com/client/api/order-confirmation" /></label>
              <label className="block"><span className="mb-1.5 block text-sm font-bold text-slate-700">API Token</span><div className="flex gap-2"><div className="relative min-w-0 flex-1"><input className={inputClass + " pr-10 font-mono"} type={showToken ? "text" : "password"} autoComplete="new-password" value={token || (showToken ? revealedToken : "")} onChange={e => setToken(e.target.value)} placeholder={hasToken ? "***" : "Crisal Dashboard-এর Bearer Token"} /><button type="button" onClick={() => void toggleTokenVisibility()} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500" aria-label={showToken ? "Hide API token" : "Show API token"}>{showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div><button type="button" disabled={!hasToken && !token} onClick={() => void copyApiToken()} className="shrink-0 rounded-xl border border-slate-200 px-3 text-slate-600 disabled:opacity-40" aria-label="Copy API token"><Copy className="h-4 w-4" /></button></div></label>

            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-3 flex items-center gap-2"><Webhook className="h-5 w-5 text-emerald-700" /><h2 className="font-extrabold text-slate-900">Webhook · কলের ফলাফল</h2></div>
            <div className="space-y-3">
              <div><span className="mb-1.5 block text-xs font-bold text-slate-600">Webhook URL</span><div className="flex gap-2"><input className={inputClass + " min-w-0 font-mono text-[11px]"} readOnly value={loadingConfig ? "লোড হচ্ছে..." : webhookUrl || "Webhook URL পাওয়া যায়নি · CEO অ্যাক্সেস যাচাই করুন"} /><button type="button" disabled={!webhookUrl} onClick={copyWebhook} className="shrink-0 rounded-xl border border-slate-200 px-3 text-slate-600 disabled:opacity-40" aria-label="Copy webhook URL"><Copy className="h-4 w-4" /></button></div></div>
              <div><span className="mb-1.5 block text-xs font-bold text-slate-600">ইভেন্ট</span><div className="rounded-xl bg-slate-50 px-3.5 py-3 font-mono text-xs text-slate-700">order_confirmation.completed</div></div>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center gap-2"><Clock3 className="h-5 w-5 text-emerald-700" /><h2 className="font-extrabold text-slate-900">Call Settings</h2></div>
            <div className="mb-4 flex items-center justify-between rounded-xl bg-slate-50 p-3"><span className="text-sm font-semibold text-slate-700">অটো কল চালু</span><button type="button" role="switch" aria-checked={autoCall} onClick={() => setAutoCall(v => !v)} className={`relative h-6 w-11 rounded-full ${autoCall ? "bg-emerald-600" : "bg-slate-300"}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${autoCall ? "left-5" : "left-0.5"}`} /></button></div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">প্রথম কলের সময় (মিনিট)</span><input className={inputClass} type="number" inputMode="numeric" min="0" step="1" value={delay} onChange={e => setDelay(e.target.value)} placeholder="০ = অর্ডার আসার সঙ্গে সঙ্গে" /></label>
              <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">সর্বোচ্চ চেষ্টা (বার)</span><input className={inputClass} type="number" inputMode="numeric" min="1" step="1" value={attempts} onChange={e => setAttempts(e.target.value)} placeholder="কতবার কল করবে" /></label>
              <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">Retry বিরতি (মিনিট)</span><input className={inputClass} type="number" inputMode="numeric" min="1" step="1" value={retry} onChange={e => setRetry(e.target.value)} placeholder="কত মিনিট পর আবার কল করবে" /></label>
            </div>
            <div className="mt-4 rounded-xl border border-emerald-100 bg-emerald-50/60 p-3.5">
              <div className="mb-3 flex items-center gap-2"><Activity className="h-4 w-4 text-emerald-700" /><h3 className="text-sm font-extrabold text-slate-800">কুরিয়ার রেশিও যাচাই · AI কলের আগে</h3></div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">ন্যূনতম ডেলিভারি রেশিও (%)</span><input className={inputClass} type="number" inputMode="numeric" min="0" max="100" step="1" value={courierMinRatio} onChange={e => setCourierMinRatio(e.target.value)} placeholder="০–১০০%" /></label>
                <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">ন্যূনতম পূর্বের পার্সেল (টি)</span><input className={inputClass} type="number" inputMode="numeric" min="0" step="1" value={courierMinParcels} onChange={e => setCourierMinParcels(e.target.value)} placeholder="যেমন ০, ৩, ১০" /></label>
              </div>
              <p className="mt-2 text-xs leading-5 text-slate-600">দুই শর্তই পূরণ হলে Crisal AI কল যাবে। কম রেশিও, নির্ধারিত ন্যূনতম সংখ্যার কম পার্সেল বা কোনো ইতিহাস না থাকলে AI কল হবে না; অর্ডার যাচাইয়ের জন্য আলাদা থাকবে। কুরিয়ার API সাময়িক ব্যর্থ হলে কল না দিয়ে পরে আবার যাচাই হবে।</p>
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-500">অটো কলের ক্ষেত্রে কুরিয়ার রেশিও ও ন্যূনতম পার্সেলের নিয়ম কার্যকর থাকবে। অর্ডার ট্যাব থেকে ম্যানুয়ালি কল দিলে এই নিয়মগুলো প্রযোজ্য হবে না।</p>
          </section>

          <button type="button" onClick={() => void saveConfig()} disabled={saving || loadingConfig} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3.5 text-sm font-extrabold text-white shadow-sm disabled:opacity-60">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {saving ? "সংরক্ষণ হচ্ছে..." : "সেটিংস সংরক্ষণ করুন"}</button>
        </div> : <section className="overflow-hidden rounded-2xl border border-emerald-100 bg-white shadow-sm">
          <div className="relative overflow-hidden bg-gradient-to-r from-emerald-950 via-emerald-800 to-teal-700 px-4 py-4 text-white sm:px-5">
            <div className="pointer-events-none absolute -right-8 -top-12 h-36 w-36 rounded-full border-[18px] border-white/5" />
            <div className="relative flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className="rounded-xl border border-white/15 bg-white/10 p-2.5 shadow-inner"><ShoppingBag className="h-5 w-5 text-emerald-100" /></div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-extrabold tracking-wide sm:text-lg">ওয়েব পেন্ডিং অর্ডার</h2>
                    <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-50">{orders.length} টি অর্ডার</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-emerald-100/80">সব অর্ডার · আগের কলের স্ট্যাটাস নির্বিশেষে ম্যানুয়াল কল</p>
                </div>
              </div>
              <button type="button" onClick={() => void loadOrders()} disabled={loadingEvents} className="flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-white/20 disabled:opacity-50">{loadingEvents ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} রিফ্রেশ</button>
            </div>
          </div>
          <div className="space-y-3 p-3 sm:p-4">
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void loadOrders(search); }}>
              <div className="relative min-w-0 flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-700/60" />
                <input className={inputClass + " border-slate-200 bg-slate-50/70 pl-9 focus:border-emerald-600 focus:bg-white"} value={search} onChange={e => setSearch(e.target.value)} placeholder="Order ID দিয়ে খুঁজুন" />
              </div>
              <button className="rounded-xl bg-emerald-800 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-900" type="submit">খুঁজুন</button>
            </form>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-100 bg-emerald-50/70 px-3 py-2.5">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700"><input type="checkbox" className="h-4 w-4 accent-emerald-700" checked={orders.length > 0 && selectedOrders.length === orders.length} onChange={e => setSelectedOrders(e.target.checked ? orders.map(o => o.id) : [])} /> সব সিলেক্ট <span className="text-slate-500">({orders.length})</span></label>
              <button type="button" onClick={() => void queueSelected()} disabled={!selectedOrders.length || queueing} className="rounded-lg bg-emerald-800 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-900 disabled:opacity-40">{queueing ? "কিউতে যাচ্ছে..." : `সিলেক্টেড ${selectedOrders.length}টিতে ম্যানুয়াল কল দিন`}</button>
            </div>
            <div className="space-y-2.5">
              {loadingEvents ? <div className="flex justify-center rounded-xl border border-slate-200 py-8"><Loader2 className="h-5 w-5 animate-spin text-emerald-700" /></div> : orders.length ? orders.map(order => {
                const address = [order.customer_address, order.thana, order.district]
                  .map(part => typeof part === "string" ? part.trim() : "")
                  .filter(Boolean)
                  .join(", ");
                const status = getQueueLabel(order);
                const StatusIcon = status.icon;
                const disabled = ["pending", "sending", "queued", "retry"].includes(order.queue_status || "");
                const productSummary = order.items?.length
                  ? order.items.map(item => `${item.product_name || "নাম নেই"} ×${Number(item.quantity) || 1}`).join(" · ")
                  : "প্রোডাক্ট নেই";
                return <article key={order.id} className="group rounded-xl border border-slate-200 bg-white p-3 shadow-[0_2px_10px_rgba(15,23,42,0.04)] transition duration-200 hover:border-emerald-200 hover:shadow-[0_5px_18px_rgba(16,120,80,0.09)] sm:p-3.5">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-emerald-700" checked={selectedOrders.includes(order.id)} disabled={disabled} onChange={e => setSelectedOrders(old => e.target.checked ? [...old, order.id] : old.filter(id => id !== order.id))} aria-label="অর্ডার সিলেক্ট করুন" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[11px] font-extrabold tracking-wide text-emerald-800">#{order.invoice_no || order.id.slice(0, 8).toUpperCase()}</span>
                        <span className={`inline-flex h-10 w-[148px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-2 text-center font-bold leading-[1.15] ${status.color}`}><StatusIcon className="h-3 w-3 shrink-0" /><span className={`min-w-0 line-clamp-2 ${status.label.length > 32 ? "text-[8px]" : status.label.length > 20 ? "text-[9px]" : status.label.length > 13 ? "text-[10px]" : "text-[11px]"}`}>{status.label}</span></span>
                        <span className="ml-auto text-sm font-extrabold tabular-nums text-slate-900">৳{Number(order.total || 0).toLocaleString("en-US")}</span>
                      </div>
                      <div className="mt-1.5 truncate text-sm font-extrabold text-slate-900">{order.customer_name || "নাম নেই"}</div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1.5 font-semibold"><PhoneCall className="h-3.5 w-3.5 text-emerald-700" />{order.customer_phone || "ফোন নেই"}</span>
                        <span className="inline-flex min-w-0 items-center gap-1.5"><span className="text-emerald-700">⌖</span><span className="truncate" title={address || "ঠিকানা নেই"}>{address || "ঠিকানা নেই"}</span></span>
                      </div>
                      <div className="mt-2 flex min-w-0 items-start gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-xs text-slate-700">
                        <ShoppingBag className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                        <span className="min-w-0 break-words font-medium">{productSummary}</span>
                      </div>
                    </div>
                  </div>
                </article>;
              }) : <div className="rounded-xl border border-dashed border-emerald-200 bg-emerald-50/30 py-8 text-center text-sm text-slate-500">এখন কোনো অর্ডার নেই।</div>}
            </div>
          </div>
        </section>}
      </div>
    </AdminLayout>
  );
}
