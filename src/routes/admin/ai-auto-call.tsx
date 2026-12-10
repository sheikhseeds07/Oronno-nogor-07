import { createFileRoute } from "@tanstack/react-router";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { useState } from "react";
import { PhoneCall, Settings2, ShoppingBag, KeyRound, Eye, EyeOff, Info, Clock3, Bot, Search, Webhook, Activity, CheckCircle2, PhoneMissed, PhoneOff, Ban } from "lucide-react";

export const Route = createFileRoute("/admin/ai-auto-call")({ component: AiAutoCallPage });

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-800 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/10 placeholder:text-slate-400";

function AiAutoCallPage() {
  const [tab, setTab] = useState<"setup" | "orders">("setup");
  const [showToken, setShowToken] = useState(false);
  const [token, setToken] = useState("");
  const [autoCall, setAutoCall] = useState(false);
  const [delay, setDelay] = useState("1");
  const [attempts, setAttempts] = useState("3");
  const [retry, setRetry] = useState("15");
  const [script, setScript] = useState("আসসালামু আলাইকুম। আমি শেখ সিডস থেকে বলছি। আপনি কি আপনার অর্ডারটি কনফার্ম করছেন?");
  const [search, setSearch] = useState("");

  const outcomes = [
    { label: "AI কনফার্ম করেছে", icon: CheckCircle2, color: "text-emerald-700 bg-emerald-50" },
    { label: "AI ক্যানসেল অনুরোধ পেয়েছে", icon: Ban, color: "text-rose-700 bg-rose-50" },
    { label: "কাস্টমার কল রিসিভ করেনি", icon: PhoneMissed, color: "text-amber-700 bg-amber-50" },
    { label: "কাস্টমার কল কেটে দিয়েছেন", icon: PhoneOff, color: "text-amber-700 bg-amber-50" },
    { label: "কল ব্যর্থ হয়েছে", icon: Activity, color: "text-slate-700 bg-slate-100" },
  ];

  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-3"><div className="rounded-xl bg-emerald-700 p-3 text-white"><PhoneCall className="h-5 w-5" /></div><div><h1 className="text-lg font-extrabold text-slate-900">AI Auto Call System</h1><p className="text-xs text-slate-500">Crisal AI · Order Confirmation</p></div></div>
          <span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800">সংযোগ বন্ধ</span>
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
              <label className="block"><span className="mb-1.5 block text-sm font-bold text-slate-700">API Token</span><div className="relative"><input className={inputClass + " pr-12"} type={showToken ? "text" : "password"} autoComplete="new-password" value={token} onChange={e => setToken(e.target.value)} placeholder="Crisal Dashboard-এর Bearer Token" /><button type="button" onClick={() => setShowToken(v => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500">{showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div></label>
              <div className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600"><Info className="mr-1 inline h-4 w-4" /> নিরাপদ Secret Storage যুক্ত না হওয়া পর্যন্ত Token সংরক্ষণ বা ব্যবহার হবে না।</div>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-3 flex items-center gap-2"><Webhook className="h-5 w-5 text-emerald-700" /><h2 className="font-extrabold text-slate-900">Webhook · কলের ফলাফল</h2></div>
            <div className="space-y-3">
              <div><span className="mb-1.5 block text-xs font-bold text-slate-600">Webhook URL</span><div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-3 text-sm text-slate-500">সার্ভার এন্ডপয়েন্ট তৈরি হলে এখানে দেখাবে</div></div>
              <div><span className="mb-1.5 block text-xs font-bold text-slate-600">ইভেন্ট</span><div className="rounded-xl bg-slate-50 px-3.5 py-3 font-mono text-xs text-slate-700">order_confirmation.completed</div></div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800"><Info className="mr-1 inline h-4 w-4" /> Crisal-এর Webhook Signature / Secret Header যাচাই করে তারপর URL সক্রিয় করা হবে। এখনো কোনো Webhook চালু হয়নি।</div>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center gap-2"><Clock3 className="h-5 w-5 text-emerald-700" /><h2 className="font-extrabold text-slate-900">Call Settings</h2></div>
            <div className="mb-4 flex items-center justify-between rounded-xl bg-slate-50 p-3"><span className="text-sm font-semibold text-slate-700">অটো কল চালু</span><button type="button" role="switch" aria-checked={autoCall} onClick={() => setAutoCall(v => !v)} className={`relative h-6 w-11 rounded-full ${autoCall ? "bg-emerald-600" : "bg-slate-300"}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${autoCall ? "left-5.5" : "left-0.5"}`} /></button></div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">প্রথম কলের সময়</span><select className={inputClass} value={delay} onChange={e => setDelay(e.target.value)}><option value="1">১ মিনিট পর</option><option value="3">৩ মিনিট পর</option><option value="5">৫ মিনিট পর</option><option value="10">১০ মিনিট পর</option></select></label>
              <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">সর্বোচ্চ চেষ্টা</span><select className={inputClass} value={attempts} onChange={e => setAttempts(e.target.value)}><option value="1">১ বার</option><option value="2">২ বার</option><option value="3">৩ বার</option></select></label>
              <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">Retry বিরতি</span><select className={inputClass} value={retry} onChange={e => setRetry(e.target.value)}><option value="10">১০ মিনিট</option><option value="15">১৫ মিনিট</option><option value="30">৩০ মিনিট</option></select></label>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-3 flex items-center gap-2"><Bot className="h-5 w-5 text-emerald-700" /><h2 className="font-extrabold text-slate-900">AI Script</h2></div>
            <textarea className={inputClass + " min-h-24 leading-6"} value={script} onChange={e => setScript(e.target.value)} />
          </section>
        </div> : <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-extrabold text-slate-900">AI Call Orders</h2><p className="mt-1 text-xs text-slate-500">অর্ডার আইডির নিচে কলের ফলাফল দেখাবে</p></div><div className="relative w-full sm:w-64"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input className={inputClass + " pl-9"} value={search} onChange={e => setSearch(e.target.value)} placeholder="Order ID / ফোন নম্বর" /></div></div>
          <div className="mt-4 rounded-xl border border-slate-200 p-3">
            <div className="mb-2 text-xs font-bold text-slate-500">অর্ডার আইডির নিচে ফলাফল এভাবে দেখাবে</div>
            <div className="mb-3 border-b border-slate-100 pb-3"><div className="text-sm font-extrabold text-slate-800">#ORDER-ID</div><div className="mt-1 text-xs text-slate-400">ক্রিয়েটেড তারিখ ও সময়</div><div className="mt-1 text-xs font-semibold text-emerald-700">AI কনফার্ম করেছে</div></div>
            <div className="grid gap-2 sm:grid-cols-2">
              {outcomes.map(({ label, icon: Icon, color }) => <div key={label} className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold ${color}`}><Icon className="h-4 w-4 shrink-0" />{label}</div>)}
            </div>
          </div>
          <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">এটি শুধু ডিজাইন প্রিভিউ। Webhook সংযোগের পর প্রকৃত অর্ডারের ফলাফল এখানে আসবে। মূল অর্ডার Status অপরিবর্তিত থাকবে।</div>
        </section>}
      </div>
    </AdminLayout>
  );
}
