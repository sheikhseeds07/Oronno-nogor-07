import { SafeImage } from "@/components/SafeImage";
import { BANNERS_COLUMNS } from "@/lib/read-columns";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { supabase } from "@/lib/personal-supabase/client";
import { toast } from "sonner";
import { Plus, Trash2, Pencil, X, ArrowLeft, Sprout, Leaf, ImagePlus } from "lucide-react";
import { uploadToBucket, safeFileName } from "@/lib/storage-upload";

export const Route = createFileRoute("/admin/banners")({ component: Banners });

type BannerBrand = "agriculture" | "organic_food";
type Banner = { id: string; title: string | null; image_url: string; link_url: string | null; display_order: number; is_active: boolean; brand_key: BannerBrand };
type BannerForm = { title: string; image_url: string; link_url: string; display_order: number; brand_key: BannerBrand };
const emptyForm = (brand_key: BannerBrand): BannerForm => ({ title: "", image_url: "", link_url: "", display_order: 0, brand_key });
const BRAND_LABEL: Record<BannerBrand, string> = { agriculture: "Agriculture", organic_food: "Organic Food" };

function Banners() {
  const qc = useQueryClient();
  const [selectedBrand, setSelectedBrand] = useState<BannerBrand | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Banner | null>(null);
  const [form, setForm] = useState<BannerForm>(emptyForm("agriculture"));

  const { data = [], isLoading, error } = useQuery<Banner[]>({
    queryKey: ["admin-banners", selectedBrand],
    enabled: !!selectedBrand,
    queryFn: async () => {
      if (!selectedBrand) return [];
      const { data, error } = await supabase.from("banners").select(BANNERS_COLUMNS)
        .eq("brand_key", selectedBrand).order("display_order").limit(100);
      if (error) throw error;
      return (data ?? []) as Banner[];
    },
  });

  const upload = async (file: File) => {
    try {
      const url = await uploadToBucket("banners", safeFileName(file.name), file);
      setForm((f) => ({ ...f, image_url: url }));
    } catch (e) { toast.error(e instanceof Error ? e.message : "আপলোড হয়নি"); }
  };

  const openAdd = () => {
    if (!selectedBrand) return;
    setEditing(null); setForm(emptyForm(selectedBrand)); setAdding(true);
  };
  const openEdit = (b: Banner) => {
    setAdding(false); setEditing(b);
    setForm({ title: b.title ?? "", image_url: b.image_url, link_url: b.link_url ?? "", display_order: b.display_order ?? 0, brand_key: b.brand_key });
  };
  const closeForm = () => { setAdding(false); setEditing(null); setForm(emptyForm(selectedBrand ?? "agriculture")); };

  const save = async () => {
    if (!form.brand_key) return toast.error("ব্র্যান্ড নির্বাচন করুন");
    if (!form.image_url) return toast.error("ব্যানার ইমেজ আপলোড করুন");
    if (editing) {
      const { error } = await supabase.from("banners").update(form).eq("id", editing.id);
      if (error) return toast.error(error.message);
      toast.success("ব্যানার আপডেট হয়েছে");
    } else {
      const { error } = await supabase.from("banners").insert({ ...form, is_active: true });
      if (error) return toast.error(error.message);
      toast.success("ব্যানার যোগ হয়েছে");
    }
    closeForm();
    await qc.invalidateQueries({ queryKey: ["admin-banners", form.brand_key] });
    await qc.invalidateQueries({ queryKey: ["home-data-v2"] });
  };

  const toggle = async (id: string, val: boolean) => {
    const { error } = await supabase.from("banners").update({ is_active: val }).eq("id", id);
    if (error) toast.error(error.message);
    await qc.invalidateQueries({ queryKey: ["admin-banners", selectedBrand] });
    await qc.invalidateQueries({ queryKey: ["home-data-v2"] });
  };

  const remove = async (id: string) => {
    if (!confirm("ডিলিট?")) return;
    const { error } = await supabase.from("banners").delete().eq("id", id);
    if (error) return toast.error(error.message);
    await qc.invalidateQueries({ queryKey: ["admin-banners", selectedBrand] });
    await qc.invalidateQueries({ queryKey: ["home-data-v2"] });
  };

  const formOpen = adding || !!editing;

  return (
    <AdminLayout>
      {selectedBrand === null ? (
        <div className="mx-auto max-w-3xl py-5">
          <div className="mb-5 text-center">
            <h1 className="text-2xl font-extrabold">ব্যানার ম্যানেজমেন্ট</h1>
            <p className="mt-1 text-sm text-muted-foreground">কোন ব্র্যান্ডের ব্যানার পরিচালনা করবেন নির্বাচন করুন</p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <button onClick={() => setSelectedBrand("agriculture")} className="group rounded-2xl border border-emerald-200 bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-400 hover:shadow-md">
              <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><Sprout className="h-6 w-6" /></span>
              <span className="block text-lg font-extrabold text-slate-900">Agriculture</span>
              <span className="mt-1 block text-sm text-slate-500">বর্তমান কৃষি পণ্যের ব্যানার</span>
              <span className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-emerald-700">ব্যানার দেখুন <ArrowLeft className="h-4 w-4 rotate-180" /></span>
            </button>
            <button onClick={() => setSelectedBrand("organic_food")} className="group rounded-2xl border border-amber-200 bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-amber-400 hover:shadow-md">
              <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><Leaf className="h-6 w-6" /></span>
              <span className="block text-lg font-extrabold text-slate-900">Organic Food</span>
              <span className="mt-1 block text-sm text-slate-500">অর্গানিক ফুড ব্র্যান্ডের ব্যানার</span>
              <span className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-amber-700">ব্যানার দেখুন <ArrowLeft className="h-4 w-4 rotate-180" /></span>
            </button>
          </div>
        </div>
      ) : (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button onClick={() => { closeForm(); setSelectedBrand(null); }} className="rounded-lg border p-2 hover:bg-muted" aria-label="ব্র্যান্ড নির্বাচন"><ArrowLeft className="h-4 w-4" /></button>
              <div><h1 className="text-xl font-extrabold">{BRAND_LABEL[selectedBrand]} ব্যানার</h1><p className="text-xs text-muted-foreground">এই ব্র্যান্ডের ব্যানার আলাদাভাবে পরিচালিত হবে</p></div>
            </div>
            <button onClick={openAdd} className="flex items-center gap-2 rounded-lg bg-brand px-4 py-2 font-semibold text-white"><Plus className="h-4 w-4" /> নতুন ব্যানার</button>
          </div>

          {formOpen && (
            <div className="mb-4 space-y-3 rounded-xl border bg-white p-4">
              <div className="flex items-center justify-between"><h2 className="font-bold">{editing ? "ব্যানার এডিট করুন" : "নতুন ব্যানার"}</h2><button onClick={closeForm} className="p-1"><X className="h-5 w-5" /></button></div>
              <label className="block space-y-1 text-sm font-medium">ব্র্যান্ড
                <select value={form.brand_key} onChange={(e) => setForm({ ...form, brand_key: e.target.value as BannerBrand })} className="w-full rounded-lg border px-3 py-2">
                  <option value="agriculture">Agriculture</option><option value="organic_food">Organic Food</option>
                </select>
              </label>
              <input placeholder="টাইটেল" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full rounded-lg border px-3 py-2" />
              <input placeholder="লিংক URL (ঐচ্ছিক)" value={form.link_url} onChange={(e) => setForm({ ...form, link_url: e.target.value })} className="w-full rounded-lg border px-3 py-2" />
              <input type="number" placeholder="অর্ডার" value={form.display_order} onChange={(e) => setForm({ ...form, display_order: +e.target.value })} className="w-full rounded-lg border px-3 py-2" />
              <input type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
              {form.image_url && <SafeImage src={form.image_url} className="w-full max-w-sm rounded" alt="ব্যানার প্রিভিউ" />}
              <div className="flex gap-2"><button onClick={save} className="rounded bg-brand px-4 py-2 text-white">{editing ? "আপডেট" : "সংরক্ষণ"}</button><button onClick={closeForm} className="rounded border px-4 py-2">ক্যান্সেল</button></div>
            </div>
          )}

          {isLoading ? <div className="rounded-xl border bg-white p-8 text-center text-sm text-muted-foreground">ব্যানার লোড হচ্ছে...</div> :
            error ? <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">ব্যানার লোড করা যায়নি: {(error as Error).message}</div> :
            data.length === 0 ? (
              <div className="rounded-xl border border-dashed bg-white px-5 py-12 text-center">
                <ImagePlus className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
                <h3 className="font-bold">এখনো কোনো ব্যানার যোগ করা হয়নি</h3>
                <p className="mt-1 text-sm text-muted-foreground">{BRAND_LABEL[selectedBrand]}-এর প্রথম ব্যানার যোগ করুন।</p>
                <button onClick={openAdd} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 font-semibold text-white"><Plus className="h-4 w-4" /> ব্যানার যোগ করুন</button>
              </div>
            ) : (
              <div className="space-y-3">{data.map((b) => (
                <div key={b.id} className="flex items-center gap-3 rounded-xl border bg-white p-3">
                  <SafeImage src={b.image_url} className="h-16 w-32 rounded object-cover" alt="" />
                  <div className="min-w-0 flex-1"><div className="truncate font-semibold">{b.title || "—"}</div><div className="truncate text-xs text-muted-foreground">{b.link_url}</div></div>
                  <label className="flex shrink-0 items-center gap-1 text-sm"><input type="checkbox" checked={b.is_active} onChange={(e) => toggle(b.id, e.target.checked)} /> সক্রিয়</label>
                  <button onClick={() => openEdit(b)} className="rounded-lg p-2 text-brand hover:bg-brand/10" title="এডিট" aria-label="ব্যানার এডিট করুন"><Pencil className="h-4 w-4" /></button>
                  <button onClick={() => remove(b.id)} className="rounded-lg p-2 text-destructive hover:bg-destructive/10" title="ডিলিট" aria-label="ব্যানার ডিলিট করুন"><Trash2 className="h-4 w-4" /></button>
                </div>
              ))}</div>
            )
          }
        </div>
      )}
    </AdminLayout>
  );
}
