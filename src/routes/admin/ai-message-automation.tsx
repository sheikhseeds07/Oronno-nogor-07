import { createFileRoute } from "@tanstack/react-router";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { SafeImage } from "@/components/SafeImage";
import { Facebook, MessageCircle, GraduationCap, ShoppingBag, Sparkles, Loader2, CheckCircle2, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { startFacebookPageOAuth, exchangeFacebookPageOAuth, completeFacebookPageOAuth, getFacebookPageConnection } from "@/lib/fb-page-oauth.functions";

type FbPage = { id: string; name: string; picture: string | null };
export const Route = createFileRoute("/admin/ai-message-automation")({ component: AiMessageAutomationPage });

function AiMessageAutomationPage() {
  const startOAuth = useServerFn(startFacebookPageOAuth);
  const exchangeOAuth = useServerFn(exchangeFacebookPageOAuth);
  const completeOAuth = useServerFn(completeFacebookPageOAuth);
  const getConnection = useServerFn(getFacebookPageConnection);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pages, setPages] = useState<FbPage[]>([]);
  const [selectedPage, setSelectedPage] = useState("");
  const [connectedPage, setConnectedPage] = useState<FbPage | null>(null);

  useEffect(() => {
    getConnection({})
      .then((r) => setConnectedPage(r.connected ? r.page : null))
      .catch((e) => toast.error(e instanceof Error ? e.message : "Facebook connection status could not be loaded"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (!["https://oronnonogor.com", "https://www.oronnonogor.com", "https://sheikhseeds.com", "https://www.sheikhseeds.com"].includes(event.origin)) return;
      const data = event.data as { type?: string; code?: string; state?: string; error?: string } | null;
      if (data?.type !== "fb-oauth") return;
      if (data.error) {
        setConnecting(false);
        toast.error(data.error);
        return;
      }
      if (!data.code || !data.state) return;
      try {
        const result = await exchangeOAuth({ data: { code: data.code, state: data.state } });
        setPages(result.pages);
        setSelectedPage(result.pages[0]?.id ?? "");
        toast.success("Facebook Page পাওয়া গেছে। একটি Page নির্বাচন করে Submit করুন।");
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Facebook authorization failed");
        setConnecting(false);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [exchangeOAuth]);

  const connectFacebook = async () => {
    setConnecting(true);
    const popup = window.open("about:blank", "facebook-page-connect", "popup=yes,width=640,height=760");
    if (!popup) {
      setConnecting(false);
      toast.error("Popup blocked হয়েছে। Browser popup permission চালু করে আবার চেষ্টা করুন।");
      return;
    }
    try {
      const result = await startOAuth({});
      popup.location.href = result.url;
    } catch (e) {
      popup.close();
      setConnecting(false);
      toast.error(e instanceof Error ? e.message : "Facebook connect শুরু করা যায়নি");
    }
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
      toast.success(`${result.page.name} Page সফলভাবে Connected হয়েছে`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Page connection failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-4">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-sky-100 p-3 text-sky-700"><MessageCircle className="h-6 w-6" /></div>
            <div>
              <h1 className="text-lg font-extrabold text-slate-900">AI Message Automation</h1>
              <p className="text-sm text-slate-500">Facebook মেসেজ, কমেন্ট ও অর্ডার এক জায়গায় পরিচালনা করুন।</p>
            </div>
            <span className="ml-auto rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700">সংযোগ সেটআপ</span>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2"><Facebook className="h-5 w-5 text-sky-700" /><h2 className="font-bold text-slate-900">Facebook Page Connect</h2></div>
            {connectedPage ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Connected</span> : <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-500">Not connected</span>}
          </div>
          {connectedPage && <div className="mb-4 flex items-center gap-3 rounded-xl border border-emerald-100 bg-emerald-50/50 p-3">
            {connectedPage.picture ? <SafeImage src={connectedPage.picture} alt="" className="h-11 w-11 rounded-full object-cover" /> : <div className="rounded-full bg-sky-100 p-3 text-sky-700"><Facebook className="h-5 w-5" /></div>}
            <div><p className="font-bold text-slate-900">{connectedPage.name}</p><p className="text-xs text-slate-500">Page ID: {connectedPage.id}</p></div>
          </div>}
          <p className="mb-4 text-sm leading-6 text-slate-600">Connect-এ ক্লিক করলে Facebook Login খুলবে। অনুমতি দেওয়ার পর আপনার অ্যাকাউন্টে যেসব Page পরিচালনার অনুমতি আছে সেগুলোর তালিকা আসবে। কোনো Access Token বা Secret হাতে দিতে হবে না।</p>
          <button onClick={connectFacebook} disabled={connecting || loading || saving} className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-sky-700 disabled:opacity-50">
            {connecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Facebook className="h-4 w-4" />}
            {connectedPage ? "অন্য Page Connect করুন" : "Connect Facebook"}
          </button>
          {pages.length > 0 && <div className="mt-5 rounded-xl border border-sky-100 bg-sky-50/50 p-4">
            {connectedPage && <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">বর্তমানে একটি Page সংযুক্ত আছে। নতুন Page Submit করলে বর্তমান Page-এর জায়গায় সেটি সক্রিয় হবে। বর্তমান সিস্টেমে এক সময়ে একটি Page চালু রাখা যায়।</p>}
            <h3 className="mb-3 font-bold text-slate-900">আপনার Facebook Pages</h3>
            <div className="space-y-2">
              {pages.map((page) => <label key={page.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${selectedPage === page.id ? "border-sky-400 bg-white" : "border-slate-200 bg-white"}`}>
                <input type="radio" name="fb-page" checked={selectedPage === page.id} onChange={() => setSelectedPage(page.id)} className="h-4 w-4 accent-sky-600" />
                {page.picture ? <SafeImage src={page.picture} alt="" className="h-9 w-9 rounded-full object-cover" /> : <Facebook className="h-8 w-8 text-sky-600" />}
                <span className="min-w-0"><span className="block truncate text-sm font-bold text-slate-800">{page.name}</span><span className="block text-xs text-slate-400">{page.id}</span></span>
              </label>)}
            </div>
            <button onClick={submitPage} disabled={!selectedPage || saving} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Submit & Connect Page
            </button>
          </div>}
          {loading && <p className="mt-3 text-xs text-slate-400">Connection status loading…</p>}
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          {[
            { title: "Messages & Comments", detail: "ইনবক্স, কমেন্ট এবং রিপ্লাই স্ট্যাটাস", icon: MessageCircle },
            { title: "AI Training", detail: "ওয়েবসাইটের প্রোডাক্ট ও ব্যবসার তথ্য থেকে AI-কে শেখানো", icon: GraduationCap },
            { title: "Message Orders", detail: "কথোপকথন থেকে অর্ডার তৈরি ও Web Orders-এ পাঠানো", icon: ShoppingBag },
          ].map(({ title, detail, icon: Icon }) => (
            <article key={title} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-2 flex items-center gap-2 text-slate-800"><Icon className="h-5 w-5 text-sky-700" /><h2 className="font-bold">{title}</h2></div>
              <p className="text-sm leading-6 text-slate-500">{detail}</p>
            </article>
          ))}
        </section>
        <div className="rounded-xl border border-sky-100 bg-sky-50 px-4 py-3 text-sm leading-6 text-sky-900">
          Facebook Page connect হলে webhook ও AI reply-এর পরের ধাপ চালু করা যাবে। এখনো AI reply বা অর্ডার অটোমেশন সক্রিয় করা হয়নি।
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400"><Sparkles className="h-4 w-4" /> AI automation বর্তমানে নিষ্ক্রিয়।</div>
      </div>
    </AdminLayout>
  );
}
