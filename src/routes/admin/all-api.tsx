import { INTEGRATIONS_COLUMNS, SITE_SETTINGS_COLUMNS } from "@/lib/read-columns";
import { createFileRoute } from "@tanstack/react-router";
import { BrandLoader } from "@/components/layout/BrandLoader";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/personal-supabase/client";
import { publishPublicSettingsCache } from "@/lib/admin-public-cache";
import { toast } from "sonner";
import { Save, CheckCircle2, XCircle, Plug, Loader2, Layers, Truck, Wallet, RefreshCw, MessageSquare, Send, Facebook, ArrowLeft, ChevronRight, ShieldCheck, Smartphone, Radio, Sparkles } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { fetchCourierHistory } from "@/lib/courier-history.functions";
import { testCourierConnection, fetchSteadfastBalance } from "@/lib/courier-test.functions";
import { sendPhoneOtp, testSmsProvider } from "@/lib/phone-otp.functions";
import { MetaAdAccountCard } from "@/components/admin/MetaAdAccountCard";
import { getFacebookCapiConfig } from "@/lib/meta-capi-admin.functions";
import { getGeminiAddressApiSettings, saveGeminiAddressApiSettings, testGeminiAddressApi } from "@/lib/gemini-ai.functions";
import { getAdvancePaymentStats } from "@/lib/uddoktapay-admin.functions";

export const Route = createFileRoute("/admin/all-api")({ component: AllApi });

const SETTINGS_ID = "00000000-0000-0000-0000-000000000001";
type FbConfig = { pixel_id: string; test_event_code: string; access_token: string; enabled: boolean };
type TikTokConfig = { pixel_id: string; test_event_code: string; access_token: string; enabled: boolean };
const emptyTikTok: TikTokConfig = { pixel_id: "", test_event_code: "", access_token: "", enabled: false };
const emptyFb: FbConfig = { pixel_id: "", test_event_code: "", access_token: "", enabled: false };
type HoorinCfg = { endpoint: string; api_key: string };
const emptyHoorin: HoorinCfg = { endpoint: "https://dash.hoorin.com/api/courier/api", api_key: "" };
type SteadfastCfg = { api_key: string; secret_key: string; base_url: string; display_name: string };
const emptySteadfast: SteadfastCfg = { api_key: "", secret_key: "", base_url: "https://portal.packzy.com/api/v1", display_name: "" };
type SmsCfg = { url_template: string; api_key: string };
const emptySms: SmsCfg = { url_template: "https://dash.hoorin.com/api/sms/send?apiKey={api_key}&phone={phone}&message={message}", api_key: "" };
const SF_ROW_NAME: Record<1 | 2, string> = { 1: "all_api_steadfast", 2: "all_api_steadfast_2" };

type ApiKey = "steadfast1" | "steadfast2" | "hoorin" | "sms" | "facebook" | "tiktok" | "metaAdAccount" | "metaAdAccount2" | "geminiAddress" | "uddoktapay";
const API_ITEMS: Array<{ id: ApiKey; title: string; subtitle: string; icon: typeof Truck; tone: string }> = [
  { id: "steadfast1", title: "Steadfast Courier 1", subtitle: "কুরিয়ার API ও ব্যালেন্স", icon: Truck, tone: "from-emerald-500/15 to-teal-500/5" },
  { id: "steadfast2", title: "Steadfast Courier 2", subtitle: "দ্বিতীয় কুরিয়ার অ্যাকাউন্ট", icon: Truck, tone: "from-blue-500/15 to-cyan-500/5" },
  { id: "hoorin", title: "Hoorin Courier History", subtitle: "Steadfast • Pathao • RedX • Paperfly", icon: Radio, tone: "from-violet-500/15 to-indigo-500/5" },
  { id: "sms", title: "SMS Provider", subtitle: "Hoorin SMS ও Login OTP", icon: MessageSquare, tone: "from-amber-500/15 to-orange-500/5" },
  { id: "facebook", title: "Facebook Pixel & CAPI", subtitle: "Pixel ও Conversion API", icon: Facebook, tone: "from-sky-500/15 to-blue-500/5" },
  { id: "tiktok", title: "TikTok Pixel & Events API", subtitle: "Browser Pixel ও Server-Side Events API", icon: Radio, tone: "from-slate-500/15 to-fuchsia-500/5" },
  { id: "metaAdAccount", title: "Meta Ad Account", subtitle: "Meta Ads account connect ও management", icon: Facebook, tone: "from-blue-500/15 to-indigo-500/5" },
  { id: "metaAdAccount2", title: "Meta Ad Account 2", subtitle: "দ্বিতীয় Meta Ads account connect ও management", icon: Facebook, tone: "from-indigo-500/15 to-violet-500/5" },
  { id: "geminiAddress", title: "Gemini AI", subtitle: "অর্ডারের ঠিকানা থেকে জেলা ও থানা শনাক্ত", icon: Sparkles, tone: "from-emerald-500/15 to-lime-500/5" },
  { id: "uddoktapay", title: "UddoktaPay Advance Payment", subtitle: "বিকাশ/নগদ অগ্রিম পেমেন্ট ও statistics", icon: Wallet, tone: "from-pink-500/15 to-orange-500/5" },
];

function StatusPill({ active }: { active: boolean }) {
  return active ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700"><CheckCircle2 className="h-3 w-3" /> চালু</span> : <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-500"><XCircle className="h-3 w-3" /> বন্ধ</span>;
}

function SteadfastCard({ account }: { account: 1 | 2 }) {
  const rowName = SF_ROW_NAME[account];
  const [cfg, setCfg] = useState<SteadfastCfg>(emptySteadfast);
  const [active, setActive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [testOk, setTestOk] = useState<boolean | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [balLoading, setBalLoading] = useState(false);
  const testFn = useServerFn(testCourierConnection);
  const balanceFn = useServerFn(fetchSteadfastBalance);
  useEffect(() => { (async () => { let { data: row } = await supabase.from("integrations").select(INTEGRATIONS_COLUMNS).eq("name", rowName).maybeSingle(); if (!row && account === 1) row = (await supabase.from("integrations").select(INTEGRATIONS_COLUMNS).eq("name", "courier_steadfast").maybeSingle()).data; if (row) { setActive(row.is_active); setCfg({ ...emptySteadfast, ...((row.config as Partial<SteadfastCfg>) || {}) }); } setLoading(false); })(); }, [rowName, account]);
  const trimmed = { api_key: cfg.api_key.trim(), secret_key: cfg.secret_key.trim(), base_url: cfg.base_url.trim(), display_name: cfg.display_name.trim() };
  const save = async () => { setSaving(true); const { error } = await supabase.from("integrations").upsert({ name: rowName, is_active: active, config: trimmed, updated_at: new Date().toISOString() }, { onConflict: "name" }); setSaving(false); if (error) toast.error(error.message); else toast.success(`Steadfast ${account} সেভ হয়েছে`); };
  const test = async () => { setTesting(true); setTestMsg(null); setTestOk(null); try { const r = await testFn({ data: { courier: "steadfast", config: trimmed } }); setTestOk(r.success); setTestMsg(r.message); if (r.success) toast.success(r.message); else toast.error(r.message); } catch (e) { const m = e instanceof Error ? e.message : "Test failed"; setTestOk(false); setTestMsg(m); toast.error(m); } finally { setTesting(false); } };
  const checkBalance = async () => { setBalLoading(true); try { await save(); const r = await balanceFn({ data: { account } }); if (r.ok) { setBalance(r.balance); toast.success(`ব্যালেন্স: ৳${r.balance ?? "?"}`); } else { setBalance(null); toast.error(r.message); } } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { setBalLoading(false); } };
  if (loading) return <div className="rounded-2xl border bg-white p-6 shadow-sm"><BrandLoader /></div>;
  return <div className="animate-in fade-in slide-in-from-right-3 duration-300 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-3"><div className="rounded-xl bg-emerald-50 p-2.5"><Truck className="h-5 w-5 text-emerald-600" /></div><div><h2 className="text-lg font-bold text-slate-900">Steadfast Courier {account}</h2><p className="text-xs text-slate-500">API credentials ও connection control</p></div><StatusPill active={active} /></div><label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} className="h-4 w-4 accent-emerald-600" /> চালু রাখুন</label></div>
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Courier Name"><input value={cfg.display_name} onChange={e => setCfg({ ...cfg, display_name: e.target.value })} placeholder={`যেমন: Courier ${account}`} className={inputClass} /></Field><Field label="API Key"><input value={cfg.api_key} onChange={e => setCfg({ ...cfg, api_key: e.target.value })} placeholder="ci3w6..." className={inputClass} /></Field><Field label="Secret Key"><input type="password" value={cfg.secret_key} onChange={e => setCfg({ ...cfg, secret_key: e.target.value })} placeholder="j8rcp..." className={inputClass} /></Field><Field label="Base URL" full><input value={cfg.base_url} onChange={e => setCfg({ ...cfg, base_url: e.target.value })} className={inputClass + " font-mono"} /></Field></div>
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3"><div className="flex items-center gap-2"><Wallet className="h-4 w-4 text-brand" /><span className="text-sm font-semibold text-slate-700">বর্তমান ব্যালেন্স:</span><b className="text-brand-dark">{balance !== null ? `৳ ${balance.toLocaleString()}` : "—"}</b></div><button onClick={checkBalance} disabled={balLoading} className={secondaryBtn}>{balLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}চেক করুন</button></div>
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3"><div className="text-xs">{testMsg ? <span className={testOk ? "text-emerald-700" : "text-red-700"}>{testMsg}</span> : <span className="text-slate-400">কানেকশন টেস্ট করা হয়নি</span>}</div><div className="flex gap-2"><button onClick={test} disabled={testing} className={secondaryBtn}>{testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />}{testing ? "টেস্ট হচ্ছে..." : "Test Connection"}</button><button onClick={save} disabled={saving} className={primaryBtn}><Save className="h-4 w-4" />{saving ? "সেভ হচ্ছে..." : "সেভ করুন"}</button></div></div>
  </div>;
}

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/10";
const primaryBtn = "inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md disabled:opacity-50";
const secondaryBtn = "inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md disabled:opacity-50";
function Field({ label, children, full = false }: { label: string; children: React.ReactNode; full?: boolean }) { return <div className={full ? "sm:col-span-2" : ""}><label className="text-xs font-bold text-slate-500">{label}</label><div className="mt-1.5">{children}</div></div>; }


function GeminiAddressApiCard() {
  const getSettings = useServerFn(getGeminiAddressApiSettings);
  const saveSettings = useServerFn(saveGeminiAddressApiSettings);
  const testSettings = useServerFn(testGeminiAddressApi);
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("gemini-3.8-flash");
  const [configured, setConfigured] = useState(false);
  const [maskedKey, setMaskedKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState("");
  useEffect(() => {
    getSettings({}).then((r) => {
      setConfigured(r.configured);
      setMaskedKey(r.maskedKey);
      setModel(r.model);
    }).catch((e) => toast.error(e instanceof Error ? e.message : "Gemini API সেটিংস লোড হয়নি"))
      .finally(() => setLoading(false));
  }, []);
  const save = async () => {
    if (!apiKey.trim() && !configured) return toast.error("নতুন Gemini API Key দিন");
    setSaving(true);
    try {
      const r = await saveSettings({ data: { api_key: apiKey.trim(), model } });
      setConfigured(r.configured);
      setMaskedKey(r.maskedKey);
      setApiKey("");
      setTestMessage("");
      toast.success("Gemini AI API Key নিরাপদে সংরক্ষণ হয়েছে");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gemini API Key সংরক্ষণ হয়নি");
    } finally { setSaving(false); }
  };
  const test = async () => {
    setTesting(true); setTestMessage("");
    try {
      const r = await testSettings({});
      setTestMessage(r.message);
      toast.success("Gemini API সংযোগ সফল");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Gemini API টেস্ট ব্যর্থ";
      setTestMessage(message); toast.error(message);
    } finally { setTesting(false); }
  };
  return <div className="animate-in fade-in slide-in-from-right-3 duration-300 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6">
    <div className="mb-5 flex items-center gap-3">
      <div className="grid h-11 w-11 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><Sparkles className="h-5 w-5" /></div>
      <div className="min-w-0"><h2 className="text-lg font-bold">Gemini AI — Address Resolver</h2><p className="text-xs text-slate-500">অর্ডারের Bangla/Banglish ঠিকানা থেকে জেলা ও থানা/উপজেলা শনাক্ত করবে</p></div>
    </div>
    {loading ? <BrandLoader /> : <>
      <div className={`mb-4 rounded-xl border p-3 ${configured ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
        <p className="text-sm font-bold text-slate-900">{configured ? "Gemini API Key সংযুক্ত" : "Gemini API Key এখনো সংযুক্ত হয়নি"}</p>
        {configured && <p className="mt-1 text-xs font-mono text-slate-600">{maskedKey}</p>}
      </div>
      <div className="grid gap-4">
        <Field label="Gemini API Key"><input type="password" autoComplete="new-password" value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder={configured ? "নতুন API Key দিতে চাইলে এখানে দিন" : "AIza..."} className={inputClass + " font-mono"} /></Field>
        <Field label="Gemini Model"><select value={model} onChange={e => setModel(e.target.value)} className={inputClass + " font-mono"}>
          <option value="gemini-3.8-flash">Gemini 3.8 Flash (Recommended)</option>
        </select></Field>
      </div>
      <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">এই API Key Live Chat-এর Gemini Key থেকে আলাদা থাকবে। Key শুধু সার্ভারে সংরক্ষিত হবে; অর্ডারের ঠিকানা বিশ্লেষণ এই Key দিয়েই হবে।</p>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">{testMessage || "API সংযোগ যাচাই করতে Test Connection চাপুন।"}</p>
        <div className="flex gap-2">
          <button onClick={test} disabled={testing || saving || !configured} className={secondaryBtn}>{testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />}{testing ? "টেস্ট হচ্ছে..." : "Test Connection"}</button>
          <button onClick={save} disabled={saving || loading} className={primaryBtn}><Save className="h-4 w-4" />{saving ? "সেভ হচ্ছে..." : "API Key সেভ করুন"}</button>
        </div>
      </div>
    </>}
  </div>;
}

function UddoktaPayCard() {
  const statsFn = useServerFn(getAdvancePaymentStats);
  const [cfg, setCfg] = useState({ base_url: "https://sheikhseeds.paymently.io/api", api_key: "", advance_amount: 50 });
  const [active, setActive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [stats, setStats] = useState<any>(null);
  useEffect(() => { (async () => {
    const { data: row } = await supabase.from("integrations").select(INTEGRATIONS_COLUMNS).eq("name", "uddoktapay").maybeSingle();
    if (row) { setActive(row.is_active); setCfg({ base_url: "https://sheikhseeds.paymently.io/api", api_key: "", advance_amount: 50, ...((row.config as any) || {}) }); }
    setLoading(false);
    statsFn({}).then(setStats).catch(() => setStats(null));
  })(); }, []);
  const save = async () => { setSaving(true);
    const config = { base_url: cfg.base_url.trim().replace(/\/+$/, ""), api_key: cfg.api_key.trim(), advance_amount: Math.max(1, Number(cfg.advance_amount) || 50) };
    const { error } = await supabase.from("integrations").upsert({ name: "uddoktapay", is_active: active, config, updated_at: new Date().toISOString() }, { onConflict: "name" });
    setSaving(false); if (error) toast.error(error.message); else toast.success("UddoktaPay সেভ হয়েছে");
  };
  if (loading) return <div className="rounded-2xl border bg-white p-6 shadow-sm"><BrandLoader /></div>;
  const stat = (label: string, value: unknown) => <div className="rounded-xl bg-slate-50 p-3"><div className="text-[11px] font-bold text-slate-500">{label}</div><div className="text-lg font-extrabold text-slate-900">{String(value ?? "—")}</div></div>;
  return <div className="animate-in fade-in slide-in-from-right-3 duration-300 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">UddoktaPay Advance Payment</h2><p className="text-xs text-slate-500">খারাপ কুরিয়ার হিস্ট্রিতে COD বন্ধ, শুধু বিকাশ/নগদ অগ্রিম। ভালো কাস্টমার COD বা অগ্রিম বেছে নিতে পারবে।</p></div><div className="flex items-center gap-3"><StatusPill active={active} /><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} className="h-4 w-4" /> চালু রাখুন</label></div></div>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="API Base URL (preset)" full><input value={cfg.base_url} onChange={e => setCfg({ ...cfg, base_url: e.target.value })} className={inputClass + " font-mono"} /></Field>
      <Field label="Main API Key"><input type="password" value={cfg.api_key} onChange={e => setCfg({ ...cfg, api_key: e.target.value })} placeholder="UddoktaPay API Key বসান" className={inputClass + " font-mono"} /></Field>
      <Field label="Advance Amount (টাকা)"><input type="number" min={1} value={cfg.advance_amount} onChange={e => setCfg({ ...cfg, advance_amount: Number(e.target.value) })} className={inputClass} /></Field>
    </div>
    <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-500">Endpoints preset: checkout-v2, verify-payment, refund-payment। অগ্রিম টাকা মোট বিল থেকে বাদ যাবে, বাকিটা ডেলিভারির সময়। Payment verify হলেই সার্ভার থেকে অর্ডার তৈরি হবে।</p>
    <div className="mt-5 flex justify-end"><button onClick={save} disabled={saving} className={primaryBtn}><Save className="h-4 w-4" />{saving ? "সেভ হচ্ছে..." : "সেভ করুন"}</button></div>
    <h3 className="mt-6 mb-3 text-sm font-extrabold text-slate-900">Statistics (গত ৩০ দিন)</h3>
    {stats ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {stat("COD অর্ডার", stats.codOrders30d)}{stat("Advance অর্ডার", stats.advanceOrders30d)}
      {stat("Payment শুরু", stats.started)}{stat("Payment সফল", stats.paid)}
      {stat("ব্যর্থ", stats.failed)}{stat("Cancel/ছেড়ে দিয়েছে", stats.cancelled)}
      {stat("Pending", stats.pending)}{stat("মোট অগ্রিম সংগ্রহ ৳", stats.collected)}
    </div> : <p className="text-xs text-slate-400">Statistics লোড হয়নি (migration live হলে দেখাবে)</p>}
  </div>;
}

function AllApi() {
  const [selected, setSelected] = useState<ApiKey | null>(null);
  const [metaDemoNames, setMetaDemoNames] = useState<Record<string, string>>({});
  const [fb, setFb] = useState<FbConfig>(emptyFb);
  const [tt, setTt] = useState<TikTokConfig>(emptyTikTok);
  const [ttLoading, setTtLoading] = useState(true);
  const [ttSaving, setTtSaving] = useState(false);
  const [ttTesting, setTtTesting] = useState(false);
  const [ttStatus, setTtStatus] = useState<{ pixel_id_present: boolean; access_token_present: boolean; server_events_ready: boolean } | null>(null);
  const [allSettings, setAllSettings] = useState<Record<string, unknown>>({});
  const [rowId, setRowId] = useState<string | null>(null);
  const [hoorin, setHoorin] = useState<HoorinCfg>(emptyHoorin);
  const [hoorinActive, setHoorinActive] = useState(false);
  const [hTesting, setHTesting] = useState(false);
  const [hResult, setHResult] = useState<string | null>(null);
  const [hOk, setHOk] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingFb, setSavingFb] = useState(false);
  const [savingH, setSavingH] = useState(false);
  const [sms, setSms] = useState<SmsCfg>(emptySms);
  const [smsActive, setSmsActive] = useState(false);
  const [savingSms, setSavingSms] = useState(false);
  const [smsTesting, setSmsTesting] = useState(false);
  const [smsTestPhone, setSmsTestPhone] = useState("");
  const [smsResult, setSmsResult] = useState<string | null>(null);
  const [smsOk, setSmsOk] = useState<boolean | null>(null);
  const historyFn = useServerFn(fetchCourierHistory);
  const sendOtpFn = useServerFn(sendPhoneOtp);
  const testSmsFn = useServerFn(testSmsProvider);
  const getFacebookCapiConfigFn = useServerFn(getFacebookCapiConfig);

  useEffect(() => { let active = true; (async () => { try { const [{ data: ss }, { data: hRow }, { data: smsRow }, fbRow] = await Promise.all([supabase.from("site_settings").select(SITE_SETTINGS_COLUMNS).limit(1).maybeSingle(), supabase.from("integrations").select(INTEGRATIONS_COLUMNS).eq("name", "all_api_hoorin").maybeSingle(), supabase.from("integrations").select(INTEGRATIONS_COLUMNS).eq("name", "sms_hoorin").maybeSingle(), getFacebookCapiConfigFn()]); if (!active) return; if (ss) { setRowId(ss.id); const s = (ss.settings as Record<string, unknown>) || {}; setAllSettings(s); const sitePixel = ((s.facebook as { pixel_id?: string } | undefined)?.pixel_id) || ""; const integ = (fbRow?.config as Partial<FbConfig> | undefined) || {}; setFb({ ...emptyFb, pixel_id: integ.pixel_id || sitePixel || "", access_token: integ.access_token || "", test_event_code: integ.test_event_code || "", enabled: fbRow?.is_active ?? true }); } if (hRow) { setHoorinActive(hRow.is_active); setHoorin({ ...emptyHoorin, ...((hRow.config as Partial<HoorinCfg>) || {}) }); } if (smsRow) { setSmsActive(smsRow.is_active); setSms({ ...emptySms, ...((smsRow.config as Partial<SmsCfg>) || {}) }); } } catch (error) { toast.error(error instanceof Error ? error.message : "API settings load failed"); } finally { if (active) setLoading(false); } })(); return () => { active = false; }; }, [getFacebookCapiConfigFn]);

  useEffect(() => { let active = true; (async () => { const { data, error } = await supabase.from("integrations").select("config,is_active").eq("name", "tiktok_pixel").maybeSingle(); if (!active) return; if (error) toast.error("TikTok settings load failed: " + error.message); if (data) setTt({ ...emptyTikTok, ...((data.config as Partial<TikTokConfig>) || {}), enabled: data.is_active }); setTtLoading(false); })(); return () => { active = false; }; }, []);

  useEffect(() => { let cancelled = false; (async () => { const { data } = await supabase.from("integrations").select("name,config").in("name", ["meta_ad_account", "meta_ad_account_2"]); if (cancelled) return; const next: Record<string, string> = {}; for (const row of data || []) { const cfg = (row.config || {}) as Record<string, unknown>; const key = row.name === "meta_ad_account_2" ? "metaAdAccount2" : "metaAdAccount"; const label = String(cfg.demo_name || "").trim(); if (label) next[key] = label; } setMetaDemoNames(next); })(); return () => { cancelled = true; }; }, []);

  const saveSms = async () => { setSavingSms(true); const cfg = { url_template: sms.url_template.trim(), api_key: sms.api_key.trim() }; const { error } = await supabase.from("integrations").upsert({ name: "sms_hoorin", is_active: smsActive, config: cfg, updated_at: new Date().toISOString() }, { onConflict: "name" }); setSavingSms(false); if (error) toast.error(error.message); else toast.success("SMS সেভ হয়েছে"); };
  const testSms = async () => { if (!smsTestPhone.trim()) { toast.error("টেস্ট ফোন নাম্বার দিন"); return; } setSmsTesting(true); setSmsResult(null); setSmsOk(null); try { await saveSms(); const r = await testSmsFn({ data: { phone: smsTestPhone.trim() } }); if (r.ok && r.sent) { setSmsOk(true); setSmsResult("Test SMS পাঠানো হয়েছে — ফোন চেক করুন"); toast.success("Test SMS পাঠানো হয়েছে"); } else { setSmsOk(false); setSmsResult(r.message || "ব্যর্থ"); toast.error(r.message || "ব্যর্থ"); } } catch (e) { const m = e instanceof Error ? e.message : "Failed"; setSmsOk(false); setSmsResult(m); toast.error(m); } finally { setSmsTesting(false); } };
  const saveTikTok = async (): Promise<boolean> => {
    setTtSaving(true);
    const config = { pixel_id: tt.pixel_id.trim(), access_token: tt.access_token.trim(), test_event_code: tt.test_event_code.trim() };
    try {
      const { error } = await supabase.from("integrations").upsert(
        { name: "tiktok_pixel", is_active: tt.enabled, config, updated_at: new Date().toISOString() },
        { onConflict: "name" },
      );
      if (error) {
        toast.error("TikTok সেটিংস সেভ হয়নি: " + error.message);
        return false;
      }
      setTt({ ...tt, ...config });
      toast.success("TikTok Pixel সেটিংস সেভ হয়েছে");
      return true;
    } catch (error) {
      toast.error("TikTok সেটিংস সেভ হয়নি: " + (error instanceof Error ? error.message : "Unknown database error"));
      return false;
    } finally {
      setTtSaving(false);
    }
  };
  const testTikTok = async () => {
    setTtTesting(true);
    setTtStatus(null);
    try {
      if (!tt.pixel_id.trim()) { toast.error("TikTok Pixel ID দিন"); return; }
      if (!tt.access_token.trim()) { toast.error("Events API Access Token দিন"); return; }
      if (!tt.enabled) { toast.error("TikTok Pixel চালু রাখুন (Enable toggle)"); return; }
      const saved = await saveTikTok();
      if (!saved) return;

      const response = await fetch("/api/public/tiktok-events?status=1", { cache: "no-store" });
      if (!response.ok) throw new Error(`Server status check failed (HTTP ${response.status})`);
      const status = await response.json();
      setTtStatus(status);
      if (!status.server_events_ready) {
        const missing = [
          !status.enabled ? "Enable setting" : null,
          !status.pixel_id_present ? "Pixel ID" : null,
          !status.access_token_present ? "Access Token" : null,
        ].filter(Boolean).join(", ");
        throw new Error(`Server configuration not ready: ${missing || "check server integration settings"}`);
      }
      if (tt.test_event_code.trim()) {
        const test = await fetch("/api/public/tiktok-events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ event: "PageView", event_id: `tiktok-test-${Date.now()}`, event_source_url: window.location.href, externalId: `tiktok-test-${Date.now()}` }),
        });
        const result = await test.json().catch(() => ({}));
        if (!test.ok || !result.ok) throw new Error(result.message || result.error || `TikTok Test Event failed (HTTP ${test.status})`);
        toast.success("Test Event TikTok-এ পাঠানো হয়েছে। Events Manager → Test Events দেখুন।");
      } else {
        toast.success("Configuration ঠিক আছে। Live Test Event পাঠাতে Test Event Code দিন।");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "TikTok test failed");
    } finally {
      setTtTesting(false);
    }
  };

  const saveFb = async () => { setSavingFb(true); const publicFacebook = { pixel_id: fb.pixel_id, enabled: fb.enabled }; const next = { ...allSettings, facebook: publicFacebook }; const payload = { settings: next, updated_at: new Date().toISOString() }; const [siteRes, integRes] = await Promise.all([rowId ? supabase.from("site_settings").update(payload).eq("id", rowId) : supabase.from("site_settings").insert({ id: SETTINGS_ID, ...payload }), supabase.from("integrations").upsert({ name: "facebook_capi", is_active: fb.enabled, config: { pixel_id: fb.pixel_id, access_token: fb.access_token, test_event_code: fb.test_event_code }, updated_at: new Date().toISOString() }, { onConflict: "name" })]); setSavingFb(false); const err = siteRes.error || integRes.error; if (err) toast.error(err.message); else { try { await publishPublicSettingsCache(); } catch (cacheError) { toast.error(cacheError instanceof Error ? cacheError.message : "সাইট সেটিংসের ক্যাশ আপডেট হয়নি"); } toast.success("Facebook সেভ হয়েছে"); setAllSettings(next); } };
  const saveHoorin = async () => { setSavingH(true); const cfg = { endpoint: hoorin.endpoint.trim(), api_key: hoorin.api_key.trim() }; const { error } = await supabase.from("integrations").upsert({ name: "all_api_hoorin", is_active: hoorinActive, config: cfg, updated_at: new Date().toISOString() }, { onConflict: "name" }); setSavingH(false); if (error) toast.error(error.message); else toast.success("Hoorin সেভ হয়েছে"); };
  const testHoorin = async () => { setHTesting(true); setHResult(null); setHOk(null); try { await saveHoorin(); const r = await historyFn({ data: { phone: "01700000000" } }); if (r.error) { setHOk(false); setHResult(`ব্যর্থ: ${r.error}`); toast.error(r.error); } else { setHOk(true); setHResult(`সফল — ${r.stats.length} কুরিয়ার রেসপন্স পাওয়া গেছে`); toast.success("কানেকশন সফল"); } } catch (e) { const m = e instanceof Error ? e.message : "Failed"; setHOk(false); setHResult(m); toast.error(m); } finally { setHTesting(false); } };

  const goBack = async () => { const { data } = await supabase.from("integrations").select("name,config").in("name", ["meta_ad_account", "meta_ad_account_2"]); const names: Record<string, string> = {}; for (const row of data || []) { const cfg = (row.config || {}) as Record<string, unknown>; const key = row.name === "meta_ad_account_2" ? "metaAdAccount2" : "metaAdAccount"; const label = String(cfg.demo_name || "").trim(); if (label) names[key] = label; } setMetaDemoNames(names); setSelected(null); };
  const selectedItem = API_ITEMS.find(item => item.id === selected);

  return <AdminLayout>
    <div className="mx-auto max-w-5xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><div className="mb-2 inline-flex items-center gap-2 rounded-full border border-brand/15 bg-brand/5 px-3 py-1 text-[11px] font-bold text-brand"><ShieldCheck className="h-3.5 w-3.5" /> নিরাপদ API কনফিগারেশন</div><h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-slate-900"><Layers className="h-6 w-6 text-brand" />All API</h1><p className="mt-1 text-sm text-slate-500">সব 3rd-party API এক জায়গায় ম্যানেজ করুন। একটি ফিচারে ক্লিক করলে শুধু সেটির বিস্তারিত দেখা যাবে।</p></div></div>
      {selected === null ? <div className="animate-in fade-in duration-300"><div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{API_ITEMS.map((item, index) => { const Icon = item.icon; const displayTitle = metaDemoNames[item.id] || item.title; return <button key={item.id} type="button" onClick={() => setSelected(item.id)} style={{ animationDelay: `${index * 55}ms` }} className={`group animate-in fade-in slide-in-from-bottom-2 duration-500 rounded-2xl border border-slate-200 bg-gradient-to-br ${item.tone} p-4 text-left shadow-sm transition-all hover:-translate-y-1 hover:border-brand/30 hover:shadow-xl focus:outline-none focus:ring-2 focus:ring-brand/20`}><div className="mb-6 flex items-start justify-between"><div className="rounded-2xl bg-white/90 p-3 shadow-sm transition-transform duration-300 group-hover:scale-110"><Icon className="h-5 w-5 text-brand" /></div><span className="rounded-full bg-white/80 p-2 text-slate-400 transition-all group-hover:translate-x-1 group-hover:text-brand"><ChevronRight className="h-4 w-4" /></span></div><h2 className="font-bold text-slate-900">{displayTitle}</h2><p className="mt-1 text-xs leading-5 text-slate-500">{item.subtitle}</p><div className="mt-4 flex items-center gap-1 text-[11px] font-bold text-brand opacity-80 group-hover:opacity-100">বিস্তারিত দেখুন <ChevronRight className="h-3 w-3" /></div></button>; })}</div><div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-500 shadow-sm"><div className="flex items-center gap-2"><Smartphone className="h-4 w-4 text-brand" />মোবাইল ও ডেস্কটপ—দুই জায়গাতেই responsive UI। আপনার API credentials আগের মতোই একই database-এ থাকবে।</div></div></div> : <div className="animate-in fade-in slide-in-from-right-4 duration-300"><button onClick={goBack} className="mb-4 inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-bold text-slate-700 shadow-sm transition hover:-translate-x-0.5 hover:shadow-md"><ArrowLeft className="h-4 w-4" />All API-তে ফিরে যান</button><div className="mb-4 flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="rounded-xl bg-brand/10 p-2.5">{selectedItem && <selectedItem.icon className="h-5 w-5 text-brand" />}</div><div><div className="text-xs font-bold uppercase tracking-wider text-slate-400">API Configuration</div><h2 className="font-extrabold text-slate-900">{selectedItem?.title}</h2></div></div>
      {loading ? <BrandLoader /> : selected === "metaAdAccount" ? <MetaAdAccountCard settingsKey="meta_ad_account" slotTitle="Meta Ad Account 1" defaultDemoName="Ad Account 1" /> : selected === "metaAdAccount2" ? <MetaAdAccountCard settingsKey="meta_ad_account_2" slotTitle="Meta Ad Account 2" defaultDemoName="Ad Account 2" /> : selected === "geminiAddress" ? <GeminiAddressApiCard /> : selected === "uddoktapay" ? <UddoktaPayCard /> : selected === "steadfast1" ? <SteadfastCard account={1} /> : selected === "steadfast2" ? <SteadfastCard account={2} /> : selected === "hoorin" ? <div className="animate-in fade-in slide-in-from-right-3 duration-300 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6"><div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">Hoorin Courier History</h2><p className="text-xs text-slate-500">Steadfast / Pathao / RedX / Paperfly-এর delivery history</p></div><div className="flex items-center gap-3"><StatusPill active={hoorinActive} /><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={hoorinActive} onChange={e => setHoorinActive(e.target.checked)} className="h-4 w-4" /> চালু রাখুন</label></div></div><p className="mb-4 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-500">কাস্টমারের ফোন দিয়ে প্রতিটা কুরিয়ারে কত পার্সেল গেছে / ক্যানসেল হয়েছে—সব দেখাবে। dash.hoorin.com থেকে API Key নিন।</p><div className="grid gap-4"><Field label="API Endpoint"><input value={hoorin.endpoint} onChange={e => setHoorin({ ...hoorin, endpoint: e.target.value })} className={inputClass + " font-mono"} /></Field><Field label="API Key"><input type="password" value={hoorin.api_key} onChange={e => setHoorin({ ...hoorin, api_key: e.target.value })} placeholder="Hoorin API Key" className={inputClass + " font-mono"} /></Field></div><div className="mt-5 flex flex-wrap items-center justify-between gap-3"><div className="text-xs">{hResult ? <span className={hOk ? "text-emerald-700" : "text-red-700"}>{hResult}</span> : <span className="text-slate-400">কানেকশন টেস্ট করা হয়নি</span>}</div><div className="flex gap-2"><button onClick={testHoorin} disabled={hTesting} className={secondaryBtn}>{hTesting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />}{hTesting ? "টেস্ট হচ্ছে..." : "Test Connection"}</button><button onClick={saveHoorin} disabled={savingH} className={primaryBtn}><Save className="h-4 w-4" />{savingH ? "সেভ হচ্ছে..." : "সেভ করুন"}</button></div></div></div> : selected === "sms" ? <div className="animate-in fade-in slide-in-from-right-3 duration-300 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6"><div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">SMS Provider (Hoorin)</h2><p className="text-xs text-slate-500">Quick Login OTP-এর জন্য Hoorin SMS API</p></div><div className="flex items-center gap-3"><StatusPill active={smsActive} /><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={smsActive} onChange={e => setSmsActive(e.target.checked)} className="h-4 w-4" /> চালু রাখুন</label></div></div><p className="mb-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">URL template-এ <code className="rounded bg-white px-1">{"{api_key}"}</code> <code className="rounded bg-white px-1">{"{phone}"}</code> <code className="rounded bg-white px-1">{"{phone_intl}"}</code> <code className="rounded bg-white px-1">{"{message}"}</code> <code className="rounded bg-white px-1">{"{code}"}</code> ব্যবহার করতে পারবেন।</p><div className="grid gap-4"><Field label="URL Template"><input value={sms.url_template} onChange={e => setSms({ ...sms, url_template: e.target.value })} className={inputClass + " font-mono"} /></Field><Field label="API Key"><input type="password" value={sms.api_key} onChange={e => setSms({ ...sms, api_key: e.target.value })} placeholder="Hoorin SMS API Key" className={inputClass + " font-mono"} /></Field><Field label="টেস্ট ফোন"><input value={smsTestPhone} onChange={e => setSmsTestPhone(e.target.value)} placeholder="01XXXXXXXXX" className={inputClass + " font-mono"} /></Field></div><div className="mt-5 flex flex-wrap items-center justify-between gap-3"><div className="text-xs">{smsResult ? <span className={smsOk ? "text-emerald-700" : "text-red-700"}>{smsResult}</span> : <span className="text-slate-400">এখনো টেস্ট SMS পাঠানো হয়নি</span>}</div><div className="flex gap-2"><button onClick={testSms} disabled={smsTesting} className={secondaryBtn}>{smsTesting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{smsTesting ? "পাঠানো হচ্ছে..." : "Test SMS"}</button><button onClick={saveSms} disabled={savingSms} className={primaryBtn}><Save className="h-4 w-4" />{savingSms ? "সেভ হচ্ছে..." : "সেভ করুন"}</button></div></div></div> : selected === "tiktok" ? <div className="animate-in fade-in slide-in-from-right-3 duration-300 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6"><div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">TikTok Pixel & Events API</h2><p className="text-xs text-slate-500">Browser Pixel + Server-Side Events API</p></div><div className="flex items-center gap-3"><StatusPill active={tt.enabled} /><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={tt.enabled} onChange={e => setTt({ ...tt, enabled: e.target.checked })} className="h-4 w-4" /> চালু রাখুন</label></div></div><p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">Access Token সার্ভারেই ব্যবহৃত হবে, পাবলিক Pixel Config-এ প্রকাশ করা হবে না। Test Event Code দিলে TikTok Events Manager-এর Test Events-এ ইভেন্ট পাঠানো হবে। যাচাই শেষে Test Event Code মুছে ফেলুন, নইলে লাইভ ইভেন্টও Test Events-এ যাবে।</p>{ttLoading ? <BrandLoader /> : <div className="grid gap-4"><Field label="TikTok Pixel ID"><input value={tt.pixel_id} onChange={e => setTt({ ...tt, pixel_id: e.target.value })} placeholder="TikTok Pixel ID" className={inputClass + " font-mono"} /></Field><Field label="Test Event Code (ঐচ্ছিক)"><input value={tt.test_event_code} onChange={e => setTt({ ...tt, test_event_code: e.target.value })} placeholder="TEST..." className={inputClass + " font-mono"} /></Field><Field label="Events API Access Token"><textarea value={tt.access_token} onChange={e => setTt({ ...tt, access_token: e.target.value })} rows={4} placeholder="TikTok Events API Access Token" className={inputClass + " font-mono"} /></Field></div>}<div className="mt-5 flex flex-wrap items-center justify-between gap-3"><div className="text-xs text-slate-500">{ttStatus ? <span className={ttStatus.server_events_ready ? "text-emerald-700" : "text-amber-700"}>Pixel ID: {ttStatus.pixel_id_present ? "✓" : "—"} · Token: {ttStatus.access_token_present ? "✓" : "—"} · Server Events: {ttStatus.server_events_ready ? "Ready" : "Not ready"}</span> : "এখনো টেস্ট করা হয়নি"}</div><div className="flex gap-2"><button onClick={testTikTok} disabled={ttTesting || ttSaving} className={secondaryBtn}>{ttTesting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />}Test Setup</button><button onClick={saveTikTok} disabled={ttSaving || ttLoading} className={primaryBtn}><Save className="h-4 w-4" />{ttSaving ? "সেভ হচ্ছে..." : "সেভ করুন"}</button></div></div></div> : <div className="animate-in fade-in slide-in-from-right-3 duration-300 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6"><div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">Facebook Pixel & Conversion API</h2><p className="text-xs text-slate-500">Browser Pixel ও server-side Conversion API</p></div><div className="flex items-center gap-3"><StatusPill active={fb.enabled} /><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={fb.enabled} onChange={e => setFb({ ...fb, enabled: e.target.checked })} className="h-4 w-4" /> চালু রাখুন</label></div></div><div className="grid gap-4"><Field label="Pixel ID"><input value={fb.pixel_id} onChange={e => setFb({ ...fb, pixel_id: e.target.value })} placeholder="1234567890123456" className={inputClass + " font-mono"} /></Field><Field label="Test Event Code"><input value={fb.test_event_code} onChange={e => setFb({ ...fb, test_event_code: e.target.value })} placeholder="TEST12345" className={inputClass + " font-mono"} /></Field><Field label="Conversion API Access Token"><textarea value={fb.access_token} onChange={e => setFb({ ...fb, access_token: e.target.value })} rows={4} placeholder="EAAG..." className={inputClass + " font-mono"} /></Field></div><div className="mt-5 flex justify-end"><button onClick={saveFb} disabled={savingFb} className={primaryBtn}><Save className="h-4 w-4" />{savingFb ? "সেভ হচ্ছে..." : "সেভ করুন"}</button></div></div>}
      </div>}
    </div>
  </AdminLayout>;
}
