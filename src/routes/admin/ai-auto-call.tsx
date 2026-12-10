import { createFileRoute } from "@tanstack/react-router";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { useState } from "react";
import {
  Activity, Bot, Clock3, KeyRound, PhoneCall, ShieldCheck, Webhook,
  ShoppingBag, Settings2, Save, Eye, EyeOff, RefreshCw, Search,
  CircleCheck, CircleAlert, Phone, FileText, LockKeyhole, Info,
} from "lucide-react";

export const Route = createFileRoute("/admin/ai-auto-call")({
  component: AiAutoCallPage,
});

type Tab = "setup" | "orders";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-sm font-bold text-slate-800">{label}</span>
      {children}
      {hint && <span className="block text-xs leading-5 text-slate-500">{hint}</span>}
    </label>
  );
}

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-800 outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 placeholder:text-slate-400";
const sectionClass = "rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";

function AiAutoCallPage() {
  const [tab, setTab] = useState<Tab>("setup");
  const [showToken, setShowToken] = useState(false);
  const [autoCall, setAutoCall] = useState(false);
  const [delay, setDelay] = useState("1");
  const [attempts, setAttempts] = useState("3");
  const [retryOne, setRetryOne] = useState("15");
  const [retryTwo, setRetryTwo] = useState("30");
  const [script, setScript] = useState("আসসালামু আলাইকুম। আমি শেখ সিডস থেকে বলছি। আপনি কি আপনার অর্ডারটি কনফার্ম করতে চাচ্ছেন? অর্ডারের পণ্য ও ঠিকানা কি ঠিক আছে?");
  const [search, setSearch] = useState("");

  return (
    <AdminLayout>
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-emerald-50/70 to-teal-50 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-700 text-white shadow-lg shadow-emerald-900/15"><PhoneCall className="h-6 w-6" /></div>
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-[.16em] text-emerald-800">Sheikh Seeds</p>
                <h1 className="text-xl font-black text-slate-950 sm:text-2xl">AI Auto Call System</h1>
                <p className="mt-1 text-sm text-slate-600">Crisal AI দিয়ে অর্ডার কনফার্মেশন কল পরিচালনা</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-extrabold text-amber-800"><span className="h-2 w-2 rounded-full bg-amber-500" /> System OFF · Not Connected</span>
          </div>
          <div className="grid gap-3 border-t border-white/80 p-4 sm:grid-cols-3 sm:p-5">
            <div className="flex items-start gap-2.5 rounded-xl bg-white/80 p-3"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" /><div><p className="text-sm font-bold text-slate-800">নিরাপদ API</p><p className="mt-1 text-xs leading-5 text-slate-500">Token সার্ভারে গোপনভাবে সংরক্ষিত হবে।</p></div></div>
            <div className="flex items-start gap-2.5 rounded-xl bg-white/80 p-3"><Webhook className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" /><div><p className="text-sm font-bold text-slate-800">Webhook যাচাই</p><p className="mt-1 text-xs leading-5 text-slate-500">কলের ফলাফল যাচাই করে অর্ডার আপডেট হবে।</p></div></div>
            <div className="flex items-start gap-2.5 rounded-xl bg-white/80 p-3"><LockKeyhole className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" /><div><p className="text-sm font-bold text-slate-800">Order Protection</p><p className="mt-1 text-xs leading-5 text-slate-500">কনফার্ম ছাড়া অর্ডার Pending-এ যাবে না।</p></div></div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
          <button type="button" onClick={() => setTab("setup")} className={`flex items-center justify-center gap-2 rounded-xl px-3 py-3 text-sm font-extrabold transition ${tab === "setup" ? "bg-emerald-700 text-white shadow-md" : "text-slate-600 hover:bg-slate-50"}`}><Settings2 className="h-4 w-4" /> সেটআপ</button>
          <button type="button" onClick={() => setTab("orders")} className={`flex items-center justify-center gap-2 rounded-xl px-3 py-3 text-sm font-extrabold transition ${tab === "orders" ? "bg-emerald-700 text-white shadow-md" : "text-slate-600 hover:bg-slate-50"}`}><ShoppingBag className="h-4 w-4" /> অর্ডার</button>
        </div>

        {tab === "setup" ? (
          <div className="space-y-4">
            <section className={sectionClass}>
              <div className="mb-4 flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><KeyRound className="h-5 w-5" /></div><div><h2 className="font-extrabold text-slate-900">১. API Configuration</h2><p className="text-xs text-slate-500">Crisal AI অ্যাকাউন্টের API তথ্য</p></div></div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="API Endpoint" hint="Crisal-এর নির্ধারিত Order Confirmation API।"><input className={inputClass} readOnly value="https://console.crisalai.com/client/api/order-confirmation" /></Field>
                <Field label="API Token" hint="Crisal Dashboard থেকে পাওয়া Bearer Token। এটি কখনো কাউকে শেয়ার করবেন না।"><div className="relative"><input className={inputClass + " pr-12"} type={showToken ? "text" : "password"} placeholder="Crisal API Token এখানে যুক্ত হবে" autoComplete="new-password" /><button type="button" onClick={() => setShowToken(v => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Toggle token visibility">{showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div></Field>
                <Field label="Webhook Callback URL" hint="আমাদের সার্ভার তৈরি ও ডিপ্লয় করার পর এখানে নির্দিষ্ট URL দেখাবে।"><input className={inputClass} readOnly placeholder="Webhook endpoint এখনো তৈরি হয়নি" /></Field>
                <Field label="Webhook Secret" hint="Webhook request যাচাই করার গোপন key; Crisal signature support নিশ্চিত করে সেট করা হবে।"><input className={inputClass} type="password" placeholder="Webhook secret এখনো সেট হয়নি" autoComplete="new-password" /></Field>
              </div>
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900"><Info className="mt-0.5 h-4 w-4 shrink-0" /><p><strong>এখনো সংযোগ করা হয়নি।</strong> এই স্ক্রিনটি সেটআপ ফিল্ডের প্রিভিউ। নিরাপদ Server-side Secret ও Webhook তৈরি না হওয়া পর্যন্ত Token এখানে লিখে Save করবেন না।</p></div>
              <div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled className="inline-flex cursor-not-allowed items-center gap-2 rounded-xl bg-slate-200 px-4 py-2.5 text-sm font-bold text-slate-500"><Save className="h-4 w-4" /> নিরাপদে সংরক্ষণ · শিগগিরই</button><button type="button" disabled className="inline-flex cursor-not-allowed items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-400"><Activity className="h-4 w-4" /> Test Connection · শিগগিরই</button></div>
            </section>

            <section className={sectionClass}>
              <div className="mb-4 flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-700"><Clock3 className="h-5 w-5" /></div><div><h2 className="font-extrabold text-slate-900">২. Call Settings</h2><p className="text-xs text-slate-500">অটো কল ও পুনরায় কলের নিয়ম</p></div></div>
              <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3"><div><p className="text-sm font-extrabold text-slate-800">Automatic Calling</p><p className="mt-0.5 text-xs text-slate-500">নতুন অর্ডার এলে স্বয়ংক্রিয় কলের ব্যবস্থা</p></div><button type="button" role="switch" aria-checked={autoCall} onClick={() => setAutoCall(v => !v)} className={`relative h-7 w-12 rounded-full transition ${autoCall ? "bg-emerald-600" : "bg-slate-300"}`}><span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${autoCall ? "left-6" : "left-1"}`} /></button></div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="অর্ডারের কতক্ষণ পর প্রথম কল?"><select className={inputClass} value={delay} onChange={e => setDelay(e.target.value)}><option value="1">১ মিনিট</option><option value="3">৩ মিনিট</option><option value="5">৫ মিনিট</option><option value="10">১০ মিনিট</option><option value="15">১৫ মিনিট</option></select></Field>
                <Field label="সর্বোচ্চ কলের চেষ্টা"><select className={inputClass} value={attempts} onChange={e => setAttempts(e.target.value)}><option value="1">১ বার</option><option value="2">২ বার</option><option value="3">৩ বার</option><option value="4">৪ বার</option></select></Field>
                <Field label="১ম Retry-এর বিরতি"><select className={inputClass} value={retryOne} onChange={e => setRetryOne(e.target.value)}><option value="5">৫ মিনিট</option><option value="10">১০ মিনিট</option><option value="15">১৫ মিনিট</option><option value="20">২০ মিনিট</option><option value="30">৩০ মিনিট</option></select></Field>
                <Field label="২য় Retry-এর বিরতি"><select className={inputClass} value={retryTwo} onChange={e => setRetryTwo(e.target.value)}><option value="10">১০ মিনিট</option><option value="15">১৫ মিনিট</option><option value="20">২০ মিনিট</option><option value="30">৩০ মিনিট</option><option value="60">৬০ মিনিট</option></select></Field>
              </div>
              <p className="mt-3 text-xs text-slate-500">সময়গুলো প্রাথমিক প্রস্তাব; সংরক্ষণ/কার্যকর করা এখনো চালু হয়নি। Crisal-এর quiet hours (বাংলাদেশ সময় রাত ১১টা–সকাল ৯টা) সম্মান করা হবে।</p>
            </section>

            <section className={sectionClass}>
              <div className="mb-4 flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><Bot className="h-5 w-5" /></div><div><h2 className="font-extrabold text-slate-900">৩. AI Call Script</h2><p className="text-xs text-slate-500">কাস্টমারের সঙ্গে AI কীভাবে কথা বলবে</p></div></div>
              <Field label="প্রাথমিক কথোপকথনের স্ক্রিপ্ট" hint="চূড়ান্ত স্ক্রিপ্টে পণ্যের নাম, অর্ডারের পরিমাণ, ঠিকানা এবং কাস্টমারের সম্মতি যাচাইয়ের ধাপ যুক্ত করা হবে।"><textarea className={inputClass + " min-h-32 resize-y leading-6"} value={script} onChange={e => setScript(e.target.value)} /></Field>
              <div className="mt-3 grid gap-2 sm:grid-cols-2"><div className="rounded-xl bg-emerald-50 p-3 text-xs leading-5 text-emerald-900"><CircleCheck className="mb-1 h-4 w-4" /> কাস্টমার স্পষ্টভাবে সম্মতি দিলে তবেই Confirmed।</div><div className="rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900"><CircleAlert className="mb-1 h-4 w-4" /> বাতিল চাইলে অটো Cancel নয়—Manual Review।</div></div>
            </section>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["কলের অপেক্ষায়", "Queued", "text-blue-700 bg-blue-50"],
                ["কল চলছে", "Calling", "text-violet-700 bg-violet-50"],
                ["AI Confirmed", "Confirmed", "text-emerald-700 bg-emerald-50"],
                ["মানব যাচাই", "Review", "text-amber-700 bg-amber-50"],
              ].map(([label, value, tone]) => <div key={value} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><p className="text-xs font-semibold text-slate-500">{label}</p><p className={`mt-2 inline-flex rounded-lg px-2.5 py-1 text-sm font-extrabold ${tone}`}>০</p></div>)}
            </div>
            <section className={sectionClass}>
              <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-extrabold text-slate-900">AI Call Orders</h2><p className="mt-1 text-xs text-slate-500">AI কলের জন্য নির্বাচিত অর্ডার ও কলের ফলাফল</p></div><button type="button" disabled className="inline-flex cursor-not-allowed items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-400"><RefreshCw className="h-4 w-4" /> Refresh</button></div>
              <div className="mt-4 flex flex-wrap gap-2"><div className="relative min-w-[180px] flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input className={inputClass + " pl-9"} value={search} onChange={e => setSearch(e.target.value)} placeholder="অর্ডার ID / ফোন নম্বর খুঁজুন" /></div><select className={inputClass + " sm:w-52"}><option>সব স্ট্যাটাস</option><option>কলের অপেক্ষায়</option><option>কল চলছে</option><option>AI Confirmed</option><option>কোনো ফলাফল নেই</option><option>বাতিলের অনুরোধ · Review</option></select></div>
              <div className="mt-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-12 text-center"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-slate-400 shadow-sm"><Phone className="h-6 w-6" /></div><h3 className="mt-3 font-bold text-slate-800">এখনো কোনো AI Call Order নেই</h3><p className="mx-auto mt-1 max-w-md text-xs leading-5 text-slate-500">Crisal API ও Webhook সংযোগের পর এখানে অর্ডার, কাস্টমারের ফোন, কলের সময়, ফলাফল, Retry এবং Transcript দেখা যাবে।</p></div>
            </section>
            <section className={sectionClass}>
              <h3 className="font-extrabold text-slate-900">অর্ডার প্রসেসিংয়ের নিয়ম</h3>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <div className="flex gap-2 rounded-xl bg-emerald-50 p-3 text-xs leading-5 text-emerald-950"><CircleCheck className="mt-0.5 h-4 w-4 shrink-0" /><span><strong>order_confirmed:</strong> অর্ডার Order List-এর Pending-এ যাবে এবং AI Confirmed ট্যাগ পাবে।</span></div>
                <div className="flex gap-2 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-950"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /><span><strong>order_rejected / Cancel request:</strong> web_pending-এ থাকবে; কর্মীর যাচাই প্রয়োজন।</span></div>
                <div className="flex gap-2 rounded-xl bg-slate-100 p-3 text-xs leading-5 text-slate-800"><Clock3 className="mt-0.5 h-4 w-4 shrink-0" /><span><strong>no_result / Busy / Failed:</strong> প্রযোজ্য Retry হবে; নিশ্চিত না হলে web_pending-এই থাকবে।</span></div>
                <div className="flex gap-2 rounded-xl bg-blue-50 p-3 text-xs leading-5 text-blue-950"><FileText className="mt-0.5 h-4 w-4 shrink-0" /><span><strong>Call History:</strong> সময়, Duration, Credits, Call disposition ও Transcript লগ হবে।</span></div>
              </div>
            </section>
          </div>
        )}
        <div className="flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs leading-5 text-blue-900"><Info className="mt-0.5 h-4 w-4 shrink-0" /><p><strong>গুরুত্বপূর্ণ:</strong> এটি এখন UI ও সেটআপ ফিল্ডের প্রথম ধাপ। API সংযোগ, নিরাপদ Token সংরক্ষণ, Webhook এবং বাস্তব অর্ডার ডেটা যুক্ত হয়নি। তাই অটো কল বন্ধ এবং বর্তমান অর্ডার/কুরিয়ার workflow অপরিবর্তিত।</p></div>
      </div>
    </AdminLayout>
  );
}
