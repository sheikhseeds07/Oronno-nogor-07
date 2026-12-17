import { createFileRoute } from "@tanstack/react-router";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { SafeImage } from "@/components/SafeImage";
import { Facebook, MessageCircle, GraduationCap, ShoppingBag, Sparkles, Loader2, CheckCircle2, ArrowLeft, Bot, ChevronRight, Wrench } from "lucide-react";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { startFacebookPageOAuth, exchangeFacebookPageOAuth, completeFacebookPageOAuth, getFacebookPageConnection, connectFacebookPageWithToken, saveMetaMessageAiAppSecret, diagnoseAndRepairFacebookWebhook } from "@/lib/fb-page-oauth.functions";

type FbPage = { id: string; name: string; picture: string | null };
type Section = "home" | "facebook" | "messages" | "training" | "orders";
export const Route = createFileRoute("/admin/ai-message-automation")({ component: AiMessageAutomationPage });

function AiMessageAutomationPage() {
  const startOAuth = useServerFn(startFacebookPageOAuth);
  const exchangeOAuth = useServerFn(exchangeFacebookPageOAuth);
  const completeOAuth = useServerFn(completeFacebookPageOAuth);
  const getConnection = useServerFn(getFacebookPageConnection);
  const connectWithToken = useServerFn(connectFacebookPageWithToken);
  const saveAppSecret = useServerFn(saveMetaMessageAiAppSecret);\n  const diagnoseWebhook = useServerFn(diagnoseAndRepairFacebookWebhook);
  const [section, setSectionState] = useState<Section>(() => {
    if (typeof window === "undefined") return "home";
    const saved = window.location.hash.replace(/^#/, "");
    return (["facebook", "messages", "training", "orders"].includes(saved) ? saved : "home") as Section;
  });
  const setSection = (next: Section) => {
    setSectionState(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (next === "home") url.hash = "";
      else url.hash = next;
      window.history.replaceState(window.history.state, "", url);
    }
  };
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pages, setPages] = useState<FbPage[]>([]);
  const [selectedPage, setSelectedPage] = useState("");
  const [connectedPage, setConnectedPage] = useState<FbPage | null>(null);
  const [pageAccessToken, setPageAccessToken] = useState("");
  const [showAppSecretModal, setShowAppSecretModal] = useState(false);
  const [appSecret, setAppSecret] = useState("");
  const [appSecretSaving, setAppSecretSaving] = useState(false);
  const [appConfigured, setAppConfigured] = useState(false);
  const [connectionChecks, setConnectionChecks] = useState<{ permissions?: Record<string, boolean>; webhookSubscribed?: boolean } | null>(null);\n  const [webhookFixing, setWebhookFixing] = useState(false);\n  const [webhookReport, setWebhookReport] = useState<{ ok: boolean; repaired: string[]; app: { active: boolean; callbackMatches: boolean; fields: string[] }; page: { subscribed: boolean; fields: string[] } } | null>(null);

  useEffect(() => {
    getConnection({})
      .then((r) => { setConnectedPage(r.connected ? r.page : null); setConnectionChecks({ permissions: r.permissions, webhookSubscribed: r.webhookSubscribed }); })
      .catch((e) => toast.error(e instanceof Error ? e.message : "Connection status could not be loaded"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (!["https://oronnonogor.com", "https://www.oronnonogor.com", "https://sheikhseeds.com", "https://www.sheikhseeds.com"].includes(event.origin)) return;
      const data = event.data as { type?: string; code?: string; state?: string; error?: string } | null;
      if (data?.type !== "fb-oauth") return;
      if (data.error) { setConnecting(false); toast.error(data.error); return; }
      if (!data.code || !data.state) return;
      try {
        const result = await exchangeOAuth({ data: { code: data.code, state: data.state } });
        setPages(result.pages);
        setSelectedPage(result.pages[0]?.id ?? "");
        setConnecting(false);
        toast.success("আপনার Facebook Pages পাওয়া গেছে। একটি নির্বাচন করে সংযোগ দিন।");
      } catch (e) {
        setConnecting(false);
        toast.error(e instanceof Error ? e.message : "Facebook authorization failed");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [exchangeOAuth]);

  const connectFacebook = async () => {
    setConnecting(true);
    const popup = window.open("about:blank", "facebook-page-connect", "popup=yes,width=640,height=760");
    if (!popup) { setConnecting(false); toast.error("Browser popup permission চালু করে আবার চেষ্টা করুন।"); return; }
    try {
      const result = await startOAuth({});
      popup.location.href = result.url;
    } catch (e) {
      popup.close();
      setConnecting(false);
      toast.error(e instanceof Error ? e.message : "Facebook connect শুরু করা যায়নি");
    }
  };

  const runWebhookRepair = async () => {
    setWebhookFixing(true);
    try {
      const result = await diagnoseWebhook({});
      setWebhookReport(result);
      if (result.ok) toast.success(result.repaired.length ? "Meta Webhook পরীক্ষা করে প্রয়োজনীয় সংযোগ ঠিক করা হয়েছে।" : "Meta App ও Page Webhook ঠিক আছে।");
      else toast.error("Webhook-এর কিছু সেটিং এখনো ঠিক হয়নি। নিচের ফলাফল দেখুন।");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Webhook পরীক্ষা করা যায়নি");
    } finally { setWebhookFixing(false); }
  };

  const submitAppSecret = async () => {
    if (!appSecret.trim()) return toast.error("App Secret পেস্ট করুন");
    setAppSecretSaving(true);
    try {
      const result = await saveAppSecret({ data: { appSecret: appSecret.trim() } });
      setAppConfigured(true);
      setAppSecret("");
      setShowAppSecretModal(false);
      toast.success(result.appName + " App Secret নিরাপদে সংরক্ষিত ও যাচাই হয়েছে");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "App Secret যাচাই করা যায়নি");
    } finally { setAppSecretSaving(false); }
  };

  const submitManualToken = async () => {
    if (!pageAccessToken.trim()) return toast.error("Page Access Token পেস্ট করুন");
    setSaving(true);
    try {
      const result = await connectWithToken({ data: { pageAccessToken: pageAccessToken.trim() } });
      setConnectedPage(result.page);
      setConnectionChecks({ permissions: result.permissions, webhookSubscribed: result.webhookSubscribed });
      setPageAccessToken("");
      toast.success(result.page.name + " Page Connected হয়েছে");
      if (!result.webhookSubscribed) toast.error(result.webhookError || "Webhook subscription সম্পূর্ণ হয়নি");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Page token যাচাই করা যায়নি");
    } finally { setSaving(false); }
  };

  const submitPage = async () => {
    if (!selectedPage) return toast.error("একটি Facebook Page নির্বাচন করুন");
    setSaving(true);
    try {
      const result = await completeOAuth({ data: { pageId: selectedPage } });
      setConnectedPage(result.page);
      setPages([]);
      setSelectedPage("");
      setConnecting(false);
      toast.success(result.page.name + " সফলভাবে Connected হয়েছে");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Page connection failed");
    } finally { setSaving(false); }
  };

  const cards = [
    { id: "facebook" as const, title: "Facebook Page Connect", desc: "পেজ সংযোগ ও পরিচালনা", icon: Facebook, status: connectedPage ? connectedPage.name : "সংযুক্ত নয়" },
    { id: "messages" as const, title: "Messages & Comments", desc: "ইনবক্স, কমেন্ট ও রিপ্লাই", icon: MessageCircle, status: "সেটআপ বাকি" },
    { id: "training" as const, title: "AI Training", desc: "প্রোডাক্ট ও ব্যবসার তথ্য শেখানো", icon: GraduationCap, status: "সেটআপ বাকি" },
    { id: "orders" as const, title: "Message Orders", desc: "মেসেজ থেকে অর্ডার পরিচালনা", icon: ShoppingBag, status: "সেটআপ বাকি" },
  ];
  const current = cards.find((card) => card.id === section);

  return (
    <AdminLayout>
      <div className="mx-auto max-w-4xl space-y-3">
        <header className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
          <span className="rounded-lg bg-sky-50 p-2 text-sky-700"><Bot className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-extrabold text-slate-900">AI Message Automation</h1>
            <p className="text-xs text-slate-500">Facebook মেসেজ, কমেন্ট ও অর্ডার</p>
          </div>
          {section !== "home" && <button onClick={() => setSection("home")} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"><ArrowLeft className="h-3.5 w-3.5" /> সব অপশন</button>}
        </header>

        {section === "home" && (
          <div className="grid gap-3 sm:grid-cols-2">
            {cards.map(({ id, title, desc, icon: Icon, status }) => (
              <button key={id} onClick={() => setSection(id)} className="group flex min-h-[104px] items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-sky-300 hover:shadow-md">
                <span className="rounded-xl bg-sky-50 p-3 text-sky-700"><Icon className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-slate-900">{title}</span>
                  <span className="mt-0.5 block text-xs text-slate-500">{desc}</span>
                  <span className={"mt-2 inline-flex max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold " + (id === "facebook" && connectedPage ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>{loading && id === "facebook" ? "যাচাই হচ্ছে…" : status}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-sky-600" />
              </button>
            ))}
          </div>
        )}

        {section === "facebook" && (
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2"><h2 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Facebook className="h-4 w-4 text-sky-700" /> Facebook Page Connect</h2></div>
              <div className="flex items-center gap-2"><button onClick={() => setShowAppSecretModal(true)} className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[10px] font-bold text-sky-700">Meta App Secret সেটআপ</button>{connectedPage ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-700"><CheckCircle2 className="h-3 w-3" /> Connected</span> : <span className="text-[11px] text-slate-500">Not connected</span>}</div>
            </div>
            {appConfigured && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-700">Sheikh Seeds Message AI App ID: 2285540558972707 — Secret যাচাই করা হয়েছে।</p>}
            {connectedPage && <div className="flex items-center gap-3 rounded-lg bg-emerald-50/70 p-3">
              {connectedPage.picture ? <SafeImage src={connectedPage.picture} alt="" className="h-10 w-10 rounded-full object-cover" /> : <Facebook className="h-8 w-8 text-sky-600" />}
              <div className="min-w-0"><p className="truncate text-sm font-bold text-slate-900">{connectedPage.name}</p><p className="text-[11px] text-slate-500">Page ID: {connectedPage.id}</p></div>
            </div>}
            <div className="space-y-2 rounded-lg border border-sky-100 bg-sky-50/40 p-3">
              <label htmlFor="fb-page-access-token" className="block text-xs font-bold text-slate-800">Page Access Token</label>
              <textarea id="fb-page-access-token" value={pageAccessToken} onChange={(e) => setPageAccessToken(e.target.value)} rows={3} autoComplete="off" spellCheck={false} placeholder="এখানে Page Access Token পেস্ট করুন" className="w-full rounded-lg border border-slate-200 bg-white p-3 font-mono text-xs text-slate-800 outline-none focus:border-sky-400" />
              <p className="text-[10px] leading-4 text-slate-500">Token শুধু সার্ভারে যাচাই ও সংরক্ষণ হবে; পেজের নাম ও Permission যাচাই না হলে Save হবে না। Token কাউকে পাঠাবেন না।</p>
              <button onClick={submitManualToken} disabled={!pageAccessToken.trim() || saving || loading} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2.5 text-xs font-bold text-white disabled:opacity-50">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Connect & Save
              </button>
            </div>
            {connectedPage && <div className="space-y-2 rounded-lg border border-sky-100 bg-sky-50/40 p-3">
              <button onClick={runWebhookRepair} disabled={webhookFixing || saving || loading} className="inline-flex items-center gap-2 rounded-lg bg-sky-700 px-3.5 py-2.5 text-xs font-bold text-white disabled:opacity-50">
                {webhookFixing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wrench className="h-4 w-4" />}
                Webhook পরীক্ষা ও ঠিক করুন
              </button>
              {webhookReport && <div className="space-y-1 text-[11px]">
                <p className={webhookReport.ok ? "font-bold text-emerald-700" : "font-bold text-rose-700"}>{webhookReport.ok ? "App ও Page—দুই Webhook-ই সক্রিয়" : "Webhook সম্পূর্ণ ঠিক হয়নি"}</p>
                <p className="text-slate-600">App: {webhookReport.app.active && webhookReport.app.callbackMatches ? "সক্রিয়" : "সমস্যা"} · Page: {webhookReport.page.subscribed ? "সংযুক্ত" : "সংযুক্ত নয়"}</p>
                {webhookReport.repaired.length > 0 && <p className="text-emerald-700">স্বয়ংক্রিয়ভাবে ঠিক করা হয়েছে: {webhookReport.repaired.join(", ")}</p>}
              </div>}
            </div>}
            {connectionChecks && <div className="space-y-1 rounded-lg border border-slate-200 p-3">
              <p className="text-xs font-bold text-slate-800">Connection & Permission Status</p>
              {Object.entries(connectionChecks.permissions ?? {}).map(([name, granted]) => <div key={name} className="flex items-center justify-between gap-2 text-[11px]"><span className="text-slate-600">{name}</span><span className={granted ? "font-semibold text-emerald-700" : "font-semibold text-rose-600"}>{granted ? "Granted" : "Missing"}</span></div>)}
              <div className="flex items-center justify-between text-[11px]"><span className="text-slate-600">Messenger Webhook</span><span className={connectionChecks.webhookSubscribed ? "font-semibold text-emerald-700" : "font-semibold text-rose-600"}>{connectionChecks.webhookSubscribed ? "Subscribed" : "Not subscribed"}</span></div>
            </div>}
            <details className="rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-xs font-semibold text-slate-600">অথবা Facebook Login দিয়ে Connect করুন</summary>
              <button onClick={connectFacebook} disabled={connecting || loading || saving} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-sky-600 px-3.5 py-2.5 text-xs font-bold text-white hover:bg-sky-700 disabled:opacity-50">
                {connecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Facebook className="h-4 w-4" />}
                Facebook Connect
              </button>
            </details>
            {pages.length > 0 && <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="flex items-center justify-between"><h3 className="text-xs font-bold text-slate-800">আপনার Facebook Pages</h3><span className="text-[10px] text-slate-400">{pages.length} টি Page</span></div>
              {connectedPage && <p className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-800">Submit করলে বর্তমান সক্রিয় Page-এর জায়গায় নতুন Page যুক্ত হবে।</p>}
              <div className="max-h-72 space-y-1.5 overflow-y-auto">
                {pages.map((page) => <label key={page.id} className={"flex cursor-pointer items-center gap-2 rounded-lg border p-2 " + (selectedPage === page.id ? "border-sky-400 bg-sky-50/50" : "border-slate-200")}>
                  <input type="radio" name="fb-page" checked={selectedPage === page.id} onChange={() => setSelectedPage(page.id)} className="h-4 w-4 accent-sky-600" />
                  {page.picture ? <SafeImage src={page.picture} alt="" className="h-8 w-8 rounded-full object-cover" /> : <Facebook className="h-7 w-7 text-sky-600" />}
                  <span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold text-slate-800">{page.name}</span><span className="block text-[10px] text-slate-400">{page.id}</span></span>
                </label>)}
              </div>
              <button onClick={submitPage} disabled={!selectedPage || saving} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2.5 text-xs font-bold text-white disabled:opacity-50">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Submit & Connect
              </button>
            </div>}
            {loading && <p className="text-[11px] text-slate-400">সংযোগের অবস্থা যাচাই হচ্ছে…</p>}
          </section>
        )}

        {showAppSecretModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="meta-app-secret-title">
            <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div><h2 id="meta-app-secret-title" className="text-sm font-extrabold text-slate-900">Sheikh Seeds Message AI App Setup</h2><p className="mt-1 text-[11px] text-slate-500">App ID: 2285540558972707</p></div>
                <button onClick={() => { setShowAppSecretModal(false); setAppSecret(""); }} className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100">বন্ধ করুন</button>
              </div>
              <label htmlFor="meta-app-secret" className="block text-xs font-bold text-slate-800">Meta App Secret</label>
              <input id="meta-app-secret" type="password" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} autoComplete="new-password" spellCheck={false} placeholder="App Secret এখানে পেস্ট করুন" className="w-full rounded-lg border border-slate-200 bg-white p-3 font-mono text-xs text-slate-800 outline-none focus:border-sky-400" />
              <p className="text-[10px] leading-4 text-slate-500">Secret শুধু সার্ভারে পাঠানো হবে, Meta-এর সঙ্গে যাচাই করে সংরক্ষণ হবে; কখনো স্ক্রিনে বা ব্রাউজারে ফেরত দেখানো হবে না।</p>
              <div className="flex justify-end gap-2"><button onClick={() => { setShowAppSecretModal(false); setAppSecret(""); }} className="rounded-lg border px-3 py-2 text-xs font-semibold text-slate-600">Cancel</button><button onClick={submitAppSecret} disabled={!appSecret.trim() || appSecretSaving} className="inline-flex items-center gap-2 rounded-lg bg-sky-700 px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50">{appSecretSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Verify & Save</button></div>
            </div>
          </div>
        )}

        {section !== "home" && section !== "facebook" && current && (
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-2 flex items-center gap-2 text-slate-800"><current.icon className="h-5 w-5 text-sky-700" /><h2 className="text-sm font-bold">{current.title}</h2></div>
            <p className="text-xs leading-5 text-slate-500">{current.desc}। এই অংশের কার্যক্রম এখনো তৈরি/সক্রিয় করা হয়নি।</p>
            <div className="mt-3 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-700"><Sparkles className="h-3 w-3" /> পরবর্তী ধাপ</div>
          </section>
        )}
      </div>
    </AdminLayout>
  );
}
