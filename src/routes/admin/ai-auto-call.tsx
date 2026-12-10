import { createFileRoute } from "@tanstack/react-router";
import { toImg } from "@/lib/img";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { useEffect, useState } from "react";
import { PhoneCall, Settings2, ShoppingBag, KeyRound, Eye, EyeOff, Info, Clock3, Search, Webhook, Activity, CheckCircle2, PhoneMissed, PhoneOff, Ban, Copy, RefreshCw, Loader2, Save, ShieldCheck, MapPin, Package } from "lucide-react";
import { supabase } from "@/lib/personal-supabase/client";
import { toast } from "sonner";

export const Route = createFileRoute("/admin/ai-auto-call")({ component: AiAutoCallPage });

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-800 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/10 placeholder:text-slate-400";

function AiOrderProductImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return null;
  return <img src={toImg(src)} alt={alt} loading="lazy" onError={() => setFailed(true)} className="h-12 w-12 shrink-0 rounded-lg border border-slate-100 object-cover" />;
}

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
  const [token, setToken] = useState("");
  const [hasToken, setHasToken] = useState(false);
  const [autoCall, setAutoCall] = useState(false);
  const [delay, setDelay] = useState("1");
  const [attempts, setAttempts] = useState("1");
  const [retry, setRetry] = useState("15");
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
    setDelay(String(data.first_call_delay_minutes ?? 1));
    setAttempts(String(data.max_attempts ?? 1));
    setRetry(String(data.retry_interval_minutes ?? 1));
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
        setDelay(String(data.first_call_delay_minutes ?? 1));
        setAttempts(String(data.max_attempts ?? 1));
        setRetry(String(data.retry_interval_minutes ?? 1));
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
      toast.error(error?.message || "ওয়েব পেন্ডিং অর্ডার লোড করা যায়নি");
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
      toast.success(data.queued_count + "টি অর্ডার কলের কিউতে যোগ হয়েছে");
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
        },
      });
      if (error || !data?.ok) throw error || new Error(data?.error || "সেটিংস সংরক্ষণ করা যায়নি");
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

  const copyWebhook = async () => {
    if (!webhookUrl) return;
    try { await navigator.clipboard.writeText(webhookUrl); toast.success("Webhook URL কপি হয়েছে"); }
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
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center gap-2"><KeyRound className="h-5 w-5 text-emerald-700" /><h2 className="font-extrabold text-slate-900">API Configuration</h2></div>
            <div className="space-y-4">
              <label className="block"><span className="mb-1.5 block text-sm font-bold text-slate-700">API Endpoint</span><input className={inputClass + " font-mono text-xs"} readOnly value="https://console.crisalai.com/client/api/order-confirmation" /></label>
              <label className="block"><span className="mb-1.5 block text-sm font-bold text-slate-700">API Token</span><div className="relative"><input className={inputClass + " pr-12"} type={showToken ? "text" : "password"} autoComplete="new-password" value={token} onChange={e => setToken(e.target.value)} placeholder={hasToken ? "Token সংরক্ষিত আছে · পরিবর্তন করতে নতুন Token দিন" : "Crisal Dashboard-এর Bearer Token"} /><button type="button" onClick={() => setShowToken(v => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500">{showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div></label>
              <div className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600"><ShieldCheck className="mr-1 inline h-4 w-4 text-emerald-700" /> Token শুধু সার্ভারে সংরক্ষিত হয়; ব্রাউজারে ফেরত পাঠানো হয় না। {hasToken ? "একটি Token সংরক্ষিত আছে।" : "এখনো Token সংরক্ষণ করা হয়নি।"}</div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800"><Info className="mr-1 inline h-4 w-4" /> Crisal-এর দেওয়া API ডকুমেন্টে ক্রেডিট/ব্যালেন্স দেখার কোনো endpoint নেই। তাই এখানে ব্যালেন্স সংখ্যা দেখানো যাচ্ছে না; রিচার্জের আগে Crisal Dashboard-এর Balance দেখুন। API থেকে 402 এলে সেটি insufficient balance হিসেবে ধরা হবে।</div>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-3 flex items-center gap-2"><Webhook className="h-5 w-5 text-emerald-700" /><h2 className="font-extrabold text-slate-900">Webhook · কলের ফলাফল</h2></div>
            <div className="space-y-3">
              <div><span className="mb-1.5 block text-xs font-bold text-slate-600">Webhook URL</span><div className="flex gap-2"><input className={inputClass + " min-w-0 font-mono text-[11px]"} readOnly value={loadingConfig ? "লোড হচ্ছে..." : webhookUrl || "Webhook URL পাওয়া যায়নি · CEO অ্যাক্সেস যাচাই করুন"} /><button type="button" disabled={!webhookUrl} onClick={copyWebhook} className="shrink-0 rounded-xl border border-slate-200 px-3 text-slate-600 disabled:opacity-40" aria-label="Copy webhook URL"><Copy className="h-4 w-4" /></button></div></div>
              <div><span className="mb-1.5 block text-xs font-bold text-slate-600">ইভেন্ট</span><div className="rounded-xl bg-slate-50 px-3.5 py-3 font-mono text-xs text-slate-700">order_confirmation.completed</div></div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800"><Info className="mr-1 inline h-4 w-4" /> URL-এ গোপন টোকেন আছে। শুধু Crisal Dashboard-এর Webhook URL ঘরে দিন। Crisal-এর signature support নিশ্চিত করা বাকি।</div>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center gap-2"><Clock3 className="h-5 w-5 text-emerald-700" /><h2 className="font-extrabold text-slate-900">Call Settings</h2></div>
            <div className="mb-4 flex items-center justify-between rounded-xl bg-slate-50 p-3"><span className="text-sm font-semibold text-slate-700">অটো কল চালু</span><button type="button" role="switch" aria-checked={autoCall} onClick={() => setAutoCall(v => !v)} className={`relative h-6 w-11 rounded-full ${autoCall ? "bg-emerald-600" : "bg-slate-300"}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${autoCall ? "left-5" : "left-0.5"}`} /></button></div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">প্রথম কলের সময়</span><select className={inputClass} value={delay} onChange={e => setDelay(e.target.value)}><option value="1">১ মিনিট পর</option><option value="3">৩ মিনিট পর</option><option value="5">৫ মিনিট পর</option><option value="10">১০ মিনিট পর</option></select></label>
              <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">সর্বোচ্চ চেষ্টা</span><select className={inputClass} value={attempts} onChange={e => setAttempts(e.target.value)}><option value="1">১ বার</option><option value="2">২ বার</option><option value="3">৩ বার</option><option value="4">৪ বার</option><option value="5">৫ বার</option></select></label>
              <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">Retry বিরতি</span><select className={inputClass} value={retry} onChange={e => setRetry(e.target.value)}><option value="1">১ মিনিট</option><option value="5">৫ মিনিট</option><option value="10">১০ মিনিট</option><option value="15">১৫ মিনিট</option><option value="30">৩০ মিনিট</option><option value="60">৬০ মিনিট</option></select></label>
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-500">শুধু নতুন Website · Web Pending অর্ডার এই queue-তে যাবে। অর্ডার ট্যাবে থাকা ওয়েব পেন্ডিং অর্ডার বেছে ম্যানুয়াল কিউতে দিতে পারবেন। Incomplete ও Message অর্ডার বাদ থাকবে।</p>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-2 flex items-center gap-2"><Info className="h-5 w-5 text-emerald-700" /><h2 className="font-extrabold text-slate-900">AI Script</h2></div>
            <p className="text-sm leading-6 text-slate-600">আপনার দেওয়া Crisal API request format-এ Script পাঠানোর কোনো field নেই। তাই সাইট থেকে Script পরিবর্তন করলে Crisal-এ কার্যকর হবে না। AI কথোপকথনের Script Crisal Dashboard-এ সেট করুন।</p>
          </section>

          <button type="button" onClick={() => void saveConfig()} disabled={saving || loadingConfig} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3.5 text-sm font-extrabold text-white shadow-sm disabled:opacity-60">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {saving ? "সংরক্ষণ হচ্ছে..." : "সেটিংস সংরক্ষণ করুন"}</button>
        </div> : <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-extrabold text-slate-900">ওয়েব পেন্ডিং অর্ডার</h2><p className="mt-1 text-xs text-slate-500">শুধু Website · Web Pending · Incomplete ও Message অর্ডার বাদ</p></div><button type="button" onClick={() => void loadOrders()} disabled={loadingEvents} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold text-slate-600 disabled:opacity-50">{loadingEvents ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} রিফ্রেশ</button></div>
          <form className="mt-4 flex gap-2" onSubmit={e => { e.preventDefault(); void loadOrders(search); }}><div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input className={inputClass + " pl-9"} value={search} onChange={e => setSearch(e.target.value)} placeholder="Order ID দিয়ে খুঁজুন" /></div><button className="rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white" type="submit">খুঁজুন</button></form>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700"><input type="checkbox" checked={orders.length > 0 && selectedOrders.length === orders.length} onChange={e => setSelectedOrders(e.target.checked ? orders.map(o => o.id) : [])} /> সব সিলেক্ট ({orders.length})</label>
            <button type="button" onClick={() => void queueSelected()} disabled={!selectedOrders.length || queueing} className="rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-40">{queueing ? "কিউতে যাচ্ছে..." : `সিলেক্টেড ${selectedOrders.length}টি কল কিউতে দিন`}</button>
          </div>
          <div className="mt-3 space-y-2">
            {loadingEvents ? <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-emerald-700" /></div> : orders.length ? orders.map(order => {
              const result = getQueueLabel(order);
              const Icon = result.icon;
              const address = [order.customer_address, order.thana, order.district]
                .map(part => typeof part === "string" ? part.trim() : "")
                .filter(Boolean)
                .join(", ");
              return <article key={order.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-shadow hover:shadow-md">
                <div className="flex flex-wrap items-start justify-between gap-3 p-3.5 sm:p-4">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-emerald-700" checked={selectedOrders.includes(order.id)} disabled={["pending","sending","queued","completed","failed","skipped"].includes(order.queue_status || "")} onChange={e => setSelectedOrders(old => e.target.checked ? [...old, order.id] : old.filter(id => id !== order.id))} aria-label="অর্ডার সিলেক্ট করুন" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="text-sm font-extrabold text-slate-900">{order.customer_name || "নাম নেই"}</h3>
                        <span className="text-xs font-semibold text-slate-600">{order.customer_phone || "নম্বর নেই"}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-600">#{order.invoice_no || order.id.slice(0,8).toUpperCase()}</span>
                        <span>·</span>
                        <span>{new Date(order.created_at).toLocaleString("bn-BD", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 pl-7 sm:pl-0">
                    <span className={`inline-flex max-w-[220px] items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold leading-4 ${result.color}`}><Icon className="h-3 w-3 shrink-0" />{result.label}</span>
                    <span className="whitespace-nowrap text-sm font-extrabold text-slate-900">৳{Number(order.total || 0).toLocaleString("en-US")}</span>
                  </div>
                </div>

                <div className="border-t border-slate-100 bg-slate-50/60 px-3.5 py-3 sm:px-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600"><Package className="h-3.5 w-3.5 text-emerald-700" /> অর্ডারের প্রোডাক্ট</div>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500 ring-1 ring-slate-200">{order.items?.length || 0}টি</span>
                  </div>
                  {order.items?.length ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {order.items.map((item, index) => <div key={`${order.id}-item-${index}`} className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200/80 bg-white p-2">
                      {item.image_url ? <AiOrderProductImage src={item.image_url} alt={item.product_name || "প্রোডাক্ট"} /> : null}
                      <div className="min-w-0 flex-1">
                        <div className="break-words text-xs font-bold leading-5 text-slate-800">{item.product_name || "নাম পাওয়া যায়নি"}</div>
                        <div className="mt-0.5 text-[11px] font-medium text-slate-500">পরিমাণ: {Number(item.quantity) || 1}টি</div>
                      </div>
                    </div>)}
                  </div> : <div className="rounded-lg border border-dashed border-slate-200 bg-white px-3 py-3 text-xs text-slate-500">এই অর্ডারের প্রোডাক্টের তথ্য পাওয়া যায়নি।</div>}
                </div>

                <div className="flex items-start gap-2.5 border-t border-slate-100 px-3.5 py-3 sm:px-4">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">ডেলিভারি ঠিকানা</div>
                    <div className="mt-0.5 whitespace-normal break-words text-xs leading-5 text-slate-700">{address || "ঠিকানা দেওয়া নেই"}</div>
                  </div>
                </div>
                {order.error_reason && <div className="border-t border-rose-100 bg-rose-50 px-4 py-2 text-[11px] text-rose-700">Crisal-এর উত্তর: {order.error_reason}</div>}
              </article>;
            }) : <div className="rounded-xl border border-dashed border-slate-300 py-10 text-center text-sm text-slate-500">এখন কোনো ওয়েব পেন্ডিং অর্ডার নেই।</div>}
          </div>
        </section>}
      </div>
    </AdminLayout>
  );
}
