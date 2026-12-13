import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ClipboardList, Headset, PanelsTopLeft, Save, ExternalLink, Eye, X, Clock3, CheckCircle2, PauseCircle } from "lucide-react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { SafeImage } from "@/components/SafeImage";
import { supabase } from "@/lib/personal-supabase/client";
import { publishPublicSettingsCache } from "@/lib/admin-public-cache";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";

type FAQ = { q: string; a: string };
type CustomerCareSettings = {
  title: string;
  subtitle: string;
  hero_image: string;
  video_url: string;
  audio_url: string;
  shop_url: string;
  complaint_url: string;
  phone: string;
  whatsapp: string;
  hours: string;
  faqs: FAQ[];
};
const defaults: CustomerCareSettings = {
  title: "আপনার বাগান ও কেনাকাটার যেকোনো প্রয়োজনে আমরা আছি আপনার পাশে",
  subtitle: "Sheikh Seeds-এর প্রতিটি অর্ডার ও বাগান করার অভিজ্ঞতায় প্রয়োজনীয় সহযোগিতা পেতে Customer Care-এর সঙ্গে থাকুন।",
  hero_image: "",
  video_url: "",
  audio_url: "",
  shop_url: "/landing/48-seed-combo-new",
  complaint_url: "/contact",
  phone: "+8809644553383",
  whatsapp: "8809644553383",
  hours: "প্রতিদিন সকাল ৯টা – রাত ১০টা",
  faqs: [
    { q: "অভিযোগ বা সমস্যার কথা কীভাবে জানাব?", a: "অর্ডার নম্বর ও মোবাইল নম্বর সঙ্গে রেখে আমাদের যোগাযোগ পেজ থেকে Customer Care-এর সঙ্গে যোগাযোগ করুন।" },
    { q: "বীজ থেকে চারা না হলে কী করব?", a: "বীজের প্যাকেট, বপনের তারিখ ও সমস্যার ছবি সংরক্ষণ করুন। এরপর আমাদের সঙ্গে যোগাযোগ করুন।" },
    { q: "অর্ডার সংক্রান্ত সহায়তা কীভাবে পাব?", a: "অর্ডারের সময় ব্যবহৃত মোবাইল নম্বর ও অর্ডার নম্বর দিয়ে আমাদের সঙ্গে যোগাযোগ করুন।" },
  ],
};
type SettingsRow = { id: string | number; settings: Record<string, unknown> | null };
type ComplaintRow = {
  id: string; complaint_no: number; customer_name: string; phone: string; order_id: string | null;
  address: string; category: string; details: string;
  attachments: { path: string; name: string; mime_type: string; size: number }[];
  status: "Processing" | "Hold" | "Complete"; admin_notes: string | null; created_at: string;
};

export const Route = createFileRoute("/admin/customer-care")({ component: CustomerCarePage });

function Field({ label, value, onChange, placeholder, multiline = false }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; multiline?: boolean }) {
  const cls = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100";
  return <label className="block space-y-1.5"><span className="text-sm font-semibold text-slate-700">{label}</span>{multiline ? <textarea rows={3} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={cls} /> : <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={cls} />}</label>;
}

function CustomerCarePage() {
  const qc = useQueryClient();
  const { isSuperAdmin } = useAuth();
  const [draft, setDraft] = useState<CustomerCareSettings>(defaults);
  const [saving, setSaving] = useState(false);
  const [contentEditorOpen, setContentEditorOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState("All");
  const [activeComplaint, setActiveComplaint] = useState<ComplaintRow | null>(null);
  const [activeStatus, setActiveStatus] = useState<ComplaintRow["status"]>("Processing");
  const [adminNote, setAdminNote] = useState("");
  const [activeMedia, setActiveMedia] = useState<{ url: string; mime_type: string; name: string }[]>([]);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const activeMediaObjectUrls = useRef<string[]>([]);
  const activeMediaRequest = useRef(0);
  const [updatingComplaint, setUpdatingComplaint] = useState(false);
  const [pendingStatusChange, setPendingStatusChange] = useState<{ complaint: ComplaintRow; status: ComplaintRow["status"] } | null>(null);
  const [confirmingStatusChange, setConfirmingStatusChange] = useState(false);
  const complaintsQuery = useQuery({
    queryKey: ["customer-care-complaints-admin"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("customer_care_complaints").select("id,complaint_no,customer_name,phone,order_id,address,category,details,attachments,status,admin_notes,created_at").order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return (data ?? []) as ComplaintRow[];
    },
    staleTime: 45_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
  const complaints = complaintsQuery.data ?? [];
  const filteredComplaints = statusFilter === "All" ? complaints : complaints.filter((item) => item.status === statusFilter);
  const complaintCounts = {
    Processing: complaints.filter((item) => item.status === "Processing").length,
    Hold: complaints.filter((item) => item.status === "Hold").length,
    Complete: complaints.filter((item) => item.status === "Complete").length,
  };

  const { data: rows, isLoading, error } = useQuery({
    queryKey: ["customer-care-settings-admin"],
    queryFn: async () => {
      const { data, error } = await supabase.from("site_settings").select("id,settings").order("id", { ascending: true }).limit(10);
      if (error) throw error;
      return (data ?? []) as SettingsRow[];
    },
    staleTime: 60_000,
    enabled: isSuperAdmin,
  });
  useEffect(() => {
    if (!isSuperAdmin || !rows) return;
    const merged = rows.reduce((acc, row) => ({ ...acc, ...((row.settings ?? {}) as Record<string, unknown>) }), {} as Record<string, unknown>);
    setDraft({ ...defaults, ...((merged.customer_care as Partial<CustomerCareSettings> | undefined) ?? {}) });
  }, [isSuperAdmin, rows]);
  const set = (key: keyof CustomerCareSettings, value: string) => setDraft((current) => ({ ...current, [key]: value }));
  useEffect(() => () => {
    activeMediaObjectUrls.current.forEach((url) => URL.revokeObjectURL(url));
    activeMediaObjectUrls.current = [];
  }, [activeComplaint?.id]);

  const closeComplaintModal = () => {
    activeMediaRequest.current += 1;
    setActiveComplaint(null);
    setActiveMedia([]);
  };

  const openComplaint = async (item: ComplaintRow) => {
    const requestId = ++activeMediaRequest.current;
    setActiveComplaint(item);
    setActiveStatus(item.status);
    setAdminNote(item.admin_notes ?? "");
    setActiveMedia([]);
    const attachments = item.attachments ?? [];
    if (!attachments.length) { setLoadingMedia(false); return; }
    setLoadingMedia(true);
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      const token = data.session?.access_token;
      if (!token) throw new Error("লগইন সেশন পাওয়া যায়নি");
      const blobs = await Promise.all(attachments.map(async (attachment) => {
        const response = await fetch(`/api/admin/customer-care/media?asset=${encodeURIComponent(attachment.path)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new Error("অভিযোগের মিডিয়া লোড করা যায়নি");
        return { blob: await response.blob(), attachment };
      }));
      if (requestId !== activeMediaRequest.current) return;
      const media = blobs.map(({ blob, attachment }) => ({
        url: URL.createObjectURL(blob),
        mime_type: attachment.mime_type,
        name: attachment.name,
      }));
      activeMediaObjectUrls.current = media.map((entry) => entry.url);
      setActiveMedia(media);
    } catch (error) {
      if (requestId === activeMediaRequest.current) toast.error(error instanceof Error ? error.message : "অভিযোগের মিডিয়া লোড করা যায়নি");
    } finally {
      if (requestId === activeMediaRequest.current) setLoadingMedia(false);
    }
  };
  const confirmQuickStatusChange = async () => {
    if (!pendingStatusChange) return;
    setConfirmingStatusChange(true);
    try {
      const { error } = await (supabase as any).from("customer_care_complaints")
        .update({ status: pendingStatusChange.status, updated_at: new Date().toISOString() })
        .eq("id", pendingStatusChange.complaint.id);
      if (error) throw error;
      toast.success("স্ট্যাটাস আপডেট হয়েছে");
      setPendingStatusChange(null);
      await qc.invalidateQueries({ queryKey: ["customer-care-complaints-admin"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "স্ট্যাটাস পরিবর্তন করা যায়নি");
    } finally {
      setConfirmingStatusChange(false);
    }
  };
  const saveComplaint = async () => {
    if (!activeComplaint) return;
    setUpdatingComplaint(true);
    try {
      const { error } = await (supabase as any).from("customer_care_complaints")
        .update({ status: activeStatus, admin_notes: adminNote.trim() || null, updated_at: new Date().toISOString() })
        .eq("id", activeComplaint.id);
      if (error) throw error;
      toast.success("অভিযোগের তথ্য আপডেট হয়েছে");
      closeComplaintModal();
      await qc.invalidateQueries({ queryKey: ["customer-care-complaints-admin"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "অভিযোগ আপডেট করা যায়নি");
    } finally {
      setUpdatingComplaint(false);
    }
  };
  const save = async () => {
    if (!isSuperAdmin) { toast.error("শুধুমাত্র CEO এই পেজের কনটেন্ট পরিবর্তন করতে পারবেন"); return; }
    setSaving(true);
    try {
      const latestRows = rows ?? [];
      const target = latestRows[latestRows.length - 1];
      const settings = { ...((target?.settings ?? {}) as Record<string, unknown>), customer_care: draft };
      const result = target
        ? await supabase.from("site_settings").update({ settings, updated_at: new Date().toISOString() }).eq("id", target.id)
        : await supabase.from("site_settings").insert({ settings });
      if (result.error) throw result.error;
      try { await publishPublicSettingsCache(); } catch (cacheError) { toast.error(cacheError instanceof Error ? cacheError.message : "সাইট সেটিংসের ক্যাশ আপডেট হয়নি"); }
      toast.success("Customer Care ল্যান্ডিং পেজের তথ্য সংরক্ষণ হয়েছে");
      setContentEditorOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["customer-care-settings-admin"] }),
        qc.invalidateQueries({ queryKey: ["site-settings-public"] }),
      ]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "তথ্য সংরক্ষণ করা যায়নি");
    } finally {
      setSaving(false);
    }
  };
  return (
    <AdminLayout>
      <section className="mx-auto max-w-5xl space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <a href="#customer-care-inbox" className="flex min-h-32 items-start gap-4 rounded-2xl border border-amber-100 bg-white p-5 shadow-sm transition hover:border-amber-300 hover:shadow-md"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><ClipboardList className="h-5 w-5" /></div><div><h2 className="text-lg font-bold text-slate-900">অভিযোগ ইনবক্স</h2><p className="mt-1 text-sm leading-6 text-slate-500">নতুন অভিযোগ দেখুন, যাচাই করুন এবং সমাধানের স্ট্যাটাস আপডেট করুন।</p><span className="mt-2 inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">{complaintCounts.Processing}টি Processing</span></div></a>
          {isSuperAdmin ? <div className="flex min-h-32 items-start gap-4 rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><PanelsTopLeft className="h-5 w-5" /></div><div className="min-w-0 flex-1"><h2 className="text-lg font-bold text-slate-900">ল্যান্ডিং পেজ</h2><p className="mt-1 text-sm leading-6 text-slate-500">পাবলিক Customer Care পেজের কনটেন্ট পরিচালনা করুন।</p><div className="mt-3 flex flex-wrap items-center gap-2"><a href="/customer-care" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700">পেজ দেখুন <ExternalLink className="h-3.5 w-3.5" /></a><button type="button" onClick={() => setContentEditorOpen(true)} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-800"><Save className="h-3.5 w-3.5" /> এডিট</button></div></div></div> : null}
        </div>
        <section id="customer-care-inbox" className="overflow-hidden rounded-[22px] border border-slate-200 bg-white shadow-[0_12px_36px_-26px_rgba(15,23,42,.35)]">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-[#123d2a] to-[#1c5a3d] px-4 py-5 text-white sm:px-6">
            <div className="flex items-center gap-3"><span className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-white/10"><ClipboardList className="h-5 w-5 text-[#e7c779]" /></span><div><p className="text-[10px] font-bold tracking-[.16em] text-emerald-100/75">CUSTOMER SUPPORT</p><h2 className="mt-0.5 text-lg font-black">গ্রাহকের অভিযোগ ইনবক্স</h2><p className="mt-0.5 text-[11px] text-emerald-50/75">অভিযোগ যাচাই, স্ট্যাটাস ও সমাধান পরিচালনা করুন</p></div></div>
            <button type="button" onClick={() => complaintsQuery.refetch()} disabled={complaintsQuery.isFetching} className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2.5 text-xs font-bold text-white transition hover:bg-white/15 disabled:opacity-60"><span className={complaintsQuery.isFetching ? "animate-spin" : ""}>↻</span> {complaintsQuery.isFetching ? "লোড হচ্ছে…" : "রিফ্রেশ"}</button>
          </div>
          <div className="grid grid-cols-3 gap-2.5 border-b border-slate-100 bg-slate-50/70 p-3 sm:gap-4 sm:p-5">
            <div className="rounded-2xl border border-blue-100 bg-white p-3 shadow-sm sm:p-4"><div className="flex items-center gap-1.5 text-[10px] font-bold text-blue-700 sm:text-xs"><Clock3 className="h-3.5 w-3.5"/> Processing</div><p className="mt-2 text-2xl font-black tabular-nums text-slate-900 sm:text-3xl">{complaintCounts.Processing}</p><p className="mt-0.5 text-[9px] text-slate-400 sm:text-[10px]">চলমান অভিযোগ</p></div>
            <div className="rounded-2xl border border-amber-100 bg-white p-3 shadow-sm sm:p-4"><div className="flex items-center gap-1.5 text-[10px] font-bold text-amber-700 sm:text-xs"><PauseCircle className="h-3.5 w-3.5"/> Hold</div><p className="mt-2 text-2xl font-black tabular-nums text-slate-900 sm:text-3xl">{complaintCounts.Hold}</p><p className="mt-0.5 text-[9px] text-slate-400 sm:text-[10px]">অপেক্ষমাণ অভিযোগ</p></div>
            <div className="rounded-2xl border border-emerald-100 bg-white p-3 shadow-sm sm:p-4"><div className="flex items-center gap-1.5 text-[10px] font-bold text-emerald-700 sm:text-xs"><CheckCircle2 className="h-3.5 w-3.5"/> Complete</div><p className="mt-2 text-2xl font-black tabular-nums text-slate-900 sm:text-3xl">{complaintCounts.Complete}</p><p className="mt-0.5 text-[9px] text-slate-400 sm:text-[10px]">সমাধান সম্পন্ন</p></div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
            <div><h3 className="text-sm font-extrabold text-slate-800">অভিযোগের তালিকা</h3><p className="mt-0.5 text-[10px] text-slate-400">মোট {complaints.length}টি অভিযোগ</p></div>
            <div className="flex max-w-full flex-wrap gap-1.5 rounded-xl bg-slate-100 p-1">
              {["All","Processing","Hold","Complete"].map((status) => <button key={status} type="button" onClick={() => setStatusFilter(status)} className={`rounded-lg px-3 py-2 text-[10px] font-bold transition sm:text-xs ${statusFilter === status ? "bg-white text-[#174c35] shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>{status === "All" ? "সব" : status}</button>)}
            </div>
          </div>
          <div className="border-t border-slate-100">
            {complaintsQuery.isLoading ? <p className="p-6 text-center text-sm text-slate-500">অভিযোগ লোড হচ্ছে…</p> : null}
            {complaintsQuery.error ? <p className="p-6 text-sm text-red-600">অভিযোগ লোড করা যায়নি: {complaintsQuery.error instanceof Error ? complaintsQuery.error.message : "Unknown error"}</p> : null}
            {!complaintsQuery.isLoading && !complaintsQuery.error && filteredComplaints.length === 0 ? <div className="p-10 text-center"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400"><ClipboardList className="h-6 w-6"/></span><p className="mt-3 text-sm font-bold text-slate-700">এই তালিকায় কোনো অভিযোগ নেই</p><p className="mt-1 text-xs text-slate-400">নতুন অভিযোগ এলে এখানে দেখা যাবে।</p></div> : null}
            {filteredComplaints.map((item) => (
              <article key={item.id} className="mx-3 my-2 flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-3 shadow-[0_2px_8px_-5px_rgba(15,23,42,.25)] transition hover:border-emerald-200 hover:shadow-sm sm:mx-5 sm:my-2.5 sm:px-4">
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate text-[11px] font-extrabold text-slate-800">CC-{String(item.created_at).slice(2,10).replaceAll("-","")}-{String(item.complaint_no).padStart(6,"0")}</span>
                    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[9px] font-bold ${item.status === "Complete" ? "bg-emerald-50 text-emerald-700" : item.status === "Hold" ? "bg-amber-50 text-amber-700" : "bg-blue-50 text-blue-700"}`}><span className={`h-1.5 w-1.5 rounded-full ${item.status === "Complete" ? "bg-emerald-500" : item.status === "Hold" ? "bg-amber-500" : "bg-blue-500"}`}/>{item.status}</span>
                    <span className="truncate text-[10px] text-slate-400">{new Date(item.created_at).toLocaleString("bn-BD")}</span>
                  </div>
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
                    <span className="max-w-[130px] truncate font-bold text-slate-900">{item.customer_name}</span>
                    <span className="text-slate-500">{item.phone}</span>
                    <span className="text-slate-500">{item.category}</span>
                    {item.order_id ? <span className="text-slate-500">অর্ডার: {item.order_id}</span> : null}
                    <span className="text-slate-400">{(item.attachments ?? []).length}টি মিডিয়া</span>
                  </div>
                  <p className="mt-1 truncate text-[11px] text-slate-500">{item.details}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <select aria-label="অভিযোগের স্ট্যাটাস" value={item.status} onChange={(e) => { const nextStatus = e.target.value as ComplaintRow["status"]; if (nextStatus !== item.status) setPendingStatusChange({ complaint: item, status: nextStatus }); }} className="h-9 max-w-[112px] rounded-lg border border-slate-200 bg-white px-2 text-[10px] font-semibold text-slate-700 outline-none focus:border-emerald-500 sm:max-w-none sm:px-3 sm:text-xs"><option value="Processing">Processing</option><option value="Hold">Hold</option><option value="Complete">Complete</option></select>
                  <button type="button" onClick={() => openComplaint(item)} className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-[#174c35] px-2.5 text-[10px] font-bold text-white transition hover:bg-[#226344] sm:gap-1.5 sm:px-3 sm:text-xs"><Eye className="h-3.5 w-3.5"/> <span className="hidden xs:inline">বিস্তারিত</span><span className="xs:hidden">দেখুন</span></button>
                </div>
              </article>
            ))}
          </div>
        </section>
        {pendingStatusChange ? (
          <div className="fixed inset-0 z-[700] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget && !confirmingStatusChange) setPendingStatusChange(null); }}>
            <section role="alertdialog" aria-modal="true" aria-labelledby="status-confirm-title" className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl">
              <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><CheckCircle2 className="h-5 w-5" /></span>
                <div><h2 id="status-confirm-title" className="text-base font-extrabold text-slate-900">স্ট্যাটাস পরিবর্তন করুন?</h2><p className="mt-0.5 text-xs text-slate-500">আপনি কি নিশ্চিতভাবে স্ট্যাটাসটি পরিবর্তন করতে চান?</p></div>
              </div>
              <div className="space-y-3 px-5 py-4">
                <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-500">{pendingStatusChange.complaint.customer_name}</p><p className="mt-1 text-sm font-bold text-slate-800">{pendingStatusChange.complaint.status}<span className="mx-2 text-slate-400">→</span><span className="text-emerald-700">{pendingStatusChange.status}</span></p></div>
                <div className="flex gap-2">
                  <button type="button" disabled={confirmingStatusChange} onClick={() => setPendingStatusChange(null)} className="min-h-11 flex-1 rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">ক্যানসেল</button>
                  <button type="button" disabled={confirmingStatusChange} onClick={confirmQuickStatusChange} className="min-h-11 flex-1 rounded-xl bg-[#174c35] px-4 text-sm font-bold text-white transition hover:bg-[#226344] disabled:opacity-60">{confirmingStatusChange ? "আপডেট হচ্ছে…" : "কনফার্ম করুন"}</button>
                </div>
              </div>
            </section>
          </div>
        ) : null}
        {activeComplaint ? (
          <div className="fixed inset-0 z-[500] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) closeComplaintModal(); }}>
            <section role="dialog" aria-modal="true" className="relative flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
              <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-6"><div><p className="text-[10px] font-bold tracking-wider text-emerald-700">CUSTOMER CARE COMPLAINT</p><h2 className="mt-1 text-lg font-black text-slate-900">CC-{String(activeComplaint.created_at).slice(2,10).replaceAll("-","")}-{String(activeComplaint.complaint_no).padStart(6,"0")}</h2></div><button type="button" onClick={closeComplaintModal} aria-label="বন্ধ করুন" className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-700"><X className="h-5 w-5"/></button></header>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
                <div className="grid gap-3 sm:grid-cols-2">
                  {[["নাম",activeComplaint.customer_name],["মোবাইল",activeComplaint.phone],["অর্ডার আইডি",activeComplaint.order_id || "—"],["অভিযোগের ধরন",activeComplaint.category],["ঠিকানা",activeComplaint.address],["জমার সময়",new Date(activeComplaint.created_at).toLocaleString("bn-BD")]].map(([label,value]) => <div key={label} className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-semibold text-slate-500">{label}</p><p className="mt-1 break-words text-sm font-semibold text-slate-800">{value}</p></div>)}
                </div>
                <div><p className="text-xs font-bold text-slate-600">সমস্যার বিস্তারিত</p><p className="mt-1 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm leading-6 text-slate-800">{activeComplaint.details}</p></div>
                <div><p className="text-xs font-bold text-slate-600">ছবি / ভিডিও ({(activeComplaint.attachments ?? []).length})</p>
                  {loadingMedia ? <p className="mt-2 text-xs text-slate-400">মিডিয়া লোড হচ্ছে…</p> : activeMedia.length ? <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">{activeMedia.map((media) => <a key={media.url} href={media.url} target="_blank" rel="noreferrer" className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">{media.mime_type.startsWith("video/") ? <video src={media.url} controls playsInline className="h-32 w-full bg-black object-contain"/> : <SafeImage src={media.url} alt={media.name} className="h-32 w-full object-cover"/>}<p className="truncate px-2 py-1.5 text-[10px] text-slate-600">{media.name}</p></a>)}</div> : <p className="mt-2 text-xs text-slate-400">{(activeComplaint.attachments ?? []).length ? "মিডিয়া লোড করা যায়নি" : "কোনো মিডিয়া যুক্ত নেই"}</p>}
                </div>
                <div className="grid gap-3 sm:grid-cols-2"><label className="block space-y-1.5"><span className="text-xs font-bold text-slate-600">অভিযোগের স্ট্যাটাস</span><select value={activeStatus} onChange={(e) => setActiveStatus(e.target.value as ComplaintRow["status"])} className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"><option value="Processing">Processing</option><option value="Hold">Hold</option><option value="Complete">Complete</option></select></label><label className="block space-y-1.5"><span className="text-xs font-bold text-slate-600">অ্যাডমিন নোট / সমাধানের তথ্য</span><textarea rows={2} value={adminNote} onChange={(e) => setAdminNote(e.target.value)} placeholder="সমাধানের তথ্য লিখুন…" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"/></label></div>
              </div>
              <footer className="shrink-0 border-t border-slate-100 bg-white p-4 sm:px-6"><button type="button" onClick={saveComplaint} disabled={updatingComplaint} className="w-full rounded-xl bg-[#174c35] px-4 py-3 text-sm font-bold text-white disabled:opacity-60">{updatingComplaint ? "সংরক্ষণ হচ্ছে…" : "পরিবর্তন সংরক্ষণ করুন"}</button></footer>
            </section>
          </div>
        ) : null}
        {isSuperAdmin && contentEditorOpen ? (
          <div className="fixed inset-0 z-[600] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) setContentEditorOpen(false); }}>
            <section role="dialog" aria-modal="true" aria-labelledby="customer-care-content-title" className="relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
              <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-6">
                <div><p className="text-[10px] font-bold tracking-wider text-emerald-700">PUBLIC CUSTOMER CARE PAGE</p><h2 id="customer-care-content-title" className="mt-1 text-lg font-black text-slate-900">ল্যান্ডিং পেজের কনটেন্ট এডিট</h2><p className="mt-1 text-xs text-slate-500">এখানে সংরক্ষণ করলে পাবলিক পেজে আপডেট হবে।</p></div>
                <button type="button" onClick={() => setContentEditorOpen(false)} disabled={saving} aria-label="বন্ধ করুন" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-700 disabled:opacity-50"><X className="h-5 w-5" /></button>
              </header>
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4"><div><h2 className="font-bold text-slate-900">ল্যান্ডিং পেজের কনটেন্ট</h2><p className="mt-1 text-xs text-slate-500">এখানে পরিবর্তন করলে পাবলিক Customer Care পেজে দেখাবে।</p></div><a href="/customer-care" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-semibold text-slate-700"><Eye className="h-4 w-4" /> Preview</a></div>
                <div className="space-y-5 p-5">
                {isLoading && <p className="text-sm text-slate-500">সেটিংস লোড হচ্ছে…</p>}
                {error && <p className="text-sm text-red-600">সেটিংস লোড করা যায়নি: {error instanceof Error ? error.message : "Unknown error"}</p>}
                <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2"><Field label="প্রধান শিরোনাম" value={draft.title} onChange={(v) => set("title", v)} /></div>
                <div className="sm:col-span-2"><Field label="সংক্ষিপ্ত পরিচিতি" value={draft.subtitle} onChange={(v) => set("subtitle", v)} multiline /></div>
                <Field label="হিরো ছবির URL (ঐচ্ছিক)" value={draft.hero_image} onChange={(v) => set("hero_image", v)} placeholder="https://…" />
                <Field label="ভিডিও URL (ঐচ্ছিক)" value={draft.video_url} onChange={(v) => set("video_url", v)} placeholder="সরাসরি MP4 URL" />
                <Field label="অডিও URL (ঐচ্ছিক)" value={draft.audio_url} onChange={(v) => set("audio_url", v)} placeholder="সরাসরি MP3 URL" />
                <Field label="নতুন বীজ কেনার বাটনের লিংক" value={draft.shop_url} onChange={(v) => set("shop_url", v)} />
                <Field label="অভিযোগ/যোগাযোগ বাটনের লিংক" value={draft.complaint_url} onChange={(v) => set("complaint_url", v)} />
                <Field label="ফোন নম্বর" value={draft.phone} onChange={(v) => set("phone", v)} />
                <Field label="WhatsApp নম্বর (দেশের কোডসহ)" value={draft.whatsapp} onChange={(v) => set("whatsapp", v)} />
                <Field label="সাপোর্টের সময়সূচি" value={draft.hours} onChange={(v) => set("hours", v)} />
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4">
                <a href="/customer-care" target="_blank" rel="noreferrer" className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700">পাবলিক পেজ দেখুন</a>
                <button type="button" onClick={save} disabled={saving || isLoading || !!error} className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"><Save className="h-4 w-4" />{saving ? "সংরক্ষণ হচ্ছে…" : "পরিবর্তন সংরক্ষণ করুন"}</button>
                </div>
                </div>
              </div>
            </section>
          </div>
        ) : null}
      </section>
    </AdminLayout>
  );
}
