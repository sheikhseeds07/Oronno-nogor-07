import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CheckCircle2, CreditCard, Loader2, Save, ShieldCheck, XCircle } from "lucide-react";
import { getUddoktaPaySettings, saveUddoktaPaySettings } from "@/lib/uddoktapay-admin.functions";
import { BrandLoader } from "@/components/layout/BrandLoader";

type Config = {
  base_url: string;
  checkout_endpoint: string;
  checkout_v2_endpoint: string;
  verify_endpoint: string;
  refund_endpoint: string;
  api_key: string;
  enabled: boolean;
};

const defaults: Config = {
  base_url: "https://sheikhseeds.paymently.io/api",
  checkout_endpoint: "https://sheikhseeds.paymently.io/api/checkout",
  checkout_v2_endpoint: "https://sheikhseeds.paymently.io/api/checkout-v2",
  verify_endpoint: "https://sheikhseeds.paymently.io/api/verify-payment",
  refund_endpoint: "https://sheikhseeds.paymently.io/api/refund-payment",
  api_key: "",
  enabled: false,
};

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-mono outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/10";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className="block min-w-0"><span className="text-xs font-bold text-slate-600">{label}</span>{hint && <span className="mt-0.5 block text-[11px] text-slate-400">{hint}</span>}<span className="mt-1.5 block">{children}</span></label>;
}

export function UddoktaPayApiCard() {
  const getSettings = useServerFn(getUddoktaPaySettings);
  const saveSettings = useServerFn(saveUddoktaPaySettings);
  const [cfg, setCfg] = useState<Config>(defaults);
  const [configured, setConfigured] = useState(false);
  const [maskedKey, setMaskedKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    getSettings({}).then((r) => {
      if (!alive) return;
      setCfg({
        ...defaults,
        base_url: r.base_url,
        checkout_endpoint: r.checkout_endpoint,
        checkout_v2_endpoint: r.checkout_v2_endpoint,
        verify_endpoint: r.verify_endpoint,
        refund_endpoint: r.refund_endpoint,
        enabled: r.enabled,
      });
      setConfigured(r.configured);
      setMaskedKey(r.maskedApiKey);
    }).catch((e) => toast.error(e instanceof Error ? e.message : "UddoktaPay সেটিংস লোড হয়নি"))
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const r = await saveSettings({ data: cfg });
      setConfigured(r.configured);
      setMaskedKey(r.maskedApiKey);
      setCfg((old) => ({ ...old, api_key: "" }));
      toast.success("UddoktaPay API সেটিংস নিরাপদে সেভ হয়েছে");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "UddoktaPay সেটিংস সেভ হয়নি");
    } finally {
      setSaving(false);
    }
  };

  return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6">
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <div className="grid h-11 w-11 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><CreditCard className="h-5 w-5" /></div>
        <div><h2 className="text-lg font-bold text-slate-900">UddoktaPay Payment API</h2><p className="text-xs text-slate-500">Checkout, Verify ও Refund API Configuration</p></div>
      </div>
      <span className={cfg.enabled ? "inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700" : "inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-500"}>
        {cfg.enabled ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}{cfg.enabled ? "সক্রিয়" : "নিষ্ক্রিয়"}
      </span>
    </header>

    {loading ? <BrandLoader /> : <>
      <div className={configured ? "mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3" : "mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3"}>
        <div className="flex items-center gap-2 text-sm font-bold text-slate-800"><ShieldCheck className="h-4 w-4" />{configured ? "API Key সংরক্ষিত আছে" : "API Key এখনো সংরক্ষণ করা হয়নি"}</div>
        {configured && <p className="mt-1 font-mono text-xs text-slate-600">{maskedKey}</p>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Base API URL"><input value={cfg.base_url} onChange={(e) => setCfg({ ...cfg, base_url: e.target.value })} placeholder="https://your-domain.com/api" className={inputClass} /></Field></div>
        <Field label="Payment Checkout Endpoint"><input value={cfg.checkout_endpoint} onChange={(e) => setCfg({ ...cfg, checkout_endpoint: e.target.value })} placeholder="https://.../api/checkout" className={inputClass} /></Field>
        <Field label="Payment Checkout V2 Endpoint"><input value={cfg.checkout_v2_endpoint} onChange={(e) => setCfg({ ...cfg, checkout_v2_endpoint: e.target.value })} placeholder="https://.../api/checkout-v2" className={inputClass} /></Field>
        <Field label="Payment Verify Endpoint"><input value={cfg.verify_endpoint} onChange={(e) => setCfg({ ...cfg, verify_endpoint: e.target.value })} placeholder="https://.../api/verify-payment" className={inputClass} /></Field>
        <Field label="Payment Refund Endpoint (ঐচ্ছিক)"><input value={cfg.refund_endpoint} onChange={(e) => setCfg({ ...cfg, refund_endpoint: e.target.value })} placeholder="https://.../api/refund-payment" className={inputClass} /></Field>
        <div className="sm:col-span-2"><Field label="UddoktaPay API Key" hint={configured ? "আগের Key রাখা আছে। পরিবর্তন না করলে ফাঁকা রাখুন।" : "API Key শুধু নিরাপদ সার্ভার-সাইডে সংরক্ষিত হবে।"}><input type="password" autoComplete="new-password" value={cfg.api_key} onChange={(e) => setCfg({ ...cfg, api_key: e.target.value })} placeholder={configured ? "নতুন API Key দিলে পুরোনোটি পরিবর্তন হবে" : "আপনার UddoktaPay API Key"} className={inputClass} /></Field></div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div><p className="text-sm font-bold text-slate-800">API Integration চালু রাখুন</p><p className="text-xs text-slate-500">এটি শুধু সেটিংস সংরক্ষণ ও প্রস্তুতি নিয়ন্ত্রণ করে; এখনো Checkout চালু করে না।</p></div>
        <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" checked={cfg.enabled} onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })} className="h-4 w-4 accent-emerald-600" /> চালু রাখুন</label>
      </div>

      <div className="mt-5 flex justify-end"><button type="button" onClick={save} disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md disabled:opacity-50">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{saving ? "সেভ হচ্ছে..." : "API সেটিংস সেভ করুন"}</button></div>
    </>}
  </section>;
}
