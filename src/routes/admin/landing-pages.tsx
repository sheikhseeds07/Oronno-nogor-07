import { SafeImage } from "@/components/SafeImage";
import { LANDING_PAGES_COLUMNS } from "@/lib/read-columns";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { supabase } from "@/lib/personal-supabase/client";
import { toast } from "sonner";
import { Plus, Trash2, ExternalLink, Edit, X, PackagePlus, Copy, Search, GripVertical, Link2 } from "lucide-react";
import { uploadToBucket, safeFileName } from "@/lib/storage-upload";
import {
  mergeContent,
  DEFAULT_CONTENT,
  DEFAULT_FEATURES,
  DEFAULT_WHY,
  DEFAULT_REVIEWS,
  type LandingContent,
  type SeedRow,
  type Feature,
  type WhyItem,
  type Review,
  type ComboOffer,
} from "@/lib/landing-content";

type Addon = {
  product_id?: string;
  name: string;
  price: number;
  image?: string;
  old_price?: number;
  badge?: string;
  delivery_fee?: number | null;
  cost?: number | null;
};

type BrandKey = "agriculture" | "organic_food";

type LP = {
  id?: string;
  brand_key: BrandKey;
  slug: string;
  title: string;
  top_bar_text?: string | null;
  product_id?: string | null;
  hero_title?: string;
  hero_subtitle?: string | null;
  hero_image?: string;
  cta_text?: string;
  is_published?: boolean;
  regular_price?: number | null;
  sale_price?: number | null;
  main_delivery_fee?: number | null;
  features?: Feature[];
  why_choose_us?: WhyItem[];
  reviews?: Review[];
  addons?: Addon[];
  theme_color?: string;
  planting_steps?: LandingContent | null;
  description?: string | null;
  guarantee_text?: string | null;
  warning_title?: string | null;
  benefits_title?: string | null;
  benefits_subtitle?: string | null;
  faq_heading?: string | null;
  order_kicker?: string | null;
  order_heading?: string | null;
  order_subtitle?: string | null;
  product_card_title?: string | null;
  product_card_offer?: string | null;
  product_card_price?: string | null;
  name_placeholder?: string | null;
  phone_placeholder?: string | null;
  address_placeholder?: string | null;
  subtotal_label?: string | null;
  delivery_label?: string | null;
  total_label?: string | null;
  footer_title?: string | null;
  footer_disclaimer?: string | null;
  floating_label?: string | null;
  floating_offer?: string | null;
  floating_price?: string | null;
  floating_cta?: string | null;
  faq?: { q: string; a: string }[] | null;
};

export const Route = createFileRoute("/admin/landing-pages")({ component: LandingPagesAdmin });

const empty: LP = {
  brand_key: "agriculture",
  slug: "",
  title: "",
  top_bar_text: "",
  cta_text: "অর্ডার করুন",
  main_delivery_fee: 70,
  features: DEFAULT_FEATURES,
  why_choose_us: DEFAULT_WHY,
  reviews: DEFAULT_REVIEWS,
  addons: [],
  theme_color: "#16a34a",
  planting_steps: DEFAULT_CONTENT,
};

type Product = { id: string; brand_key: BrandKey; name: string; price: number; sale_price: number | null; images: string[] | null; is_active?: boolean | null; cost?: number | null; display_section?: "home" | "landing" };

function ProductPicker({ products, value, onChange, placeholder, size = "sm" }: { products?: Product[]; value?: string | null; onChange: (id: string | null) => void; placeholder: string; size?: "sm" | "md" }) {
  const list = products ?? [];
  const cls = size === "md" ? "w-full border rounded-lg px-3 py-2" : "w-full border rounded-lg px-3 py-2 text-sm";
  return (
    <div className="flex-1 min-w-0">
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} className={cls}>
        <option value="">{placeholder}</option>
        {list.map((p) => (
          <option key={p.id} value={p.id}>{p.name}{p.is_active === false ? " (নিষ্ক্রিয়)" : ""}</option>
        ))}
      </select>
    </div>
  );
}



function EditorCard({ enabled, title, description, children }: { enabled: boolean; title: string; description: string; children: ReactNode }) {
  if (!enabled) return <>{children}</>;
  return (
    <details className="group overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition-colors open:border-emerald-300 open:ring-1 open:ring-emerald-100">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-emerald-50/60 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-sm font-bold text-slate-800">{title}</span>
          <span className="mt-0.5 block text-xs text-slate-500">{description}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 text-xs font-semibold text-emerald-700">
          <span className="group-open:hidden">এডিট করুন</span>
          <span className="hidden group-open:inline">বন্ধ করুন</span>
          <span className="text-lg leading-none transition-transform group-open:rotate-180">⌄</span>
        </span>
      </summary>
      <div className="space-y-3 border-t border-slate-100 bg-slate-50/40 p-4">{children}</div>
    </details>
  );
}

function LandingPagesAdmin() {
  const qc = useQueryClient();
  const [selectedBrand, setSelectedBrand] = useState<BrandKey>("agriculture");
  const [editing, setEditing] = useState<LP | null>(null);
  const [tab, setTab] = useState<"main" | "page" | "content" | "products" | "combo-offer">("main");
  const [createProductFor, setCreateProductFor] = useState<"main" | number | null>(null);
  const [productEditor, setProductEditor] = useState<"main" | number | null>(null);
  const [productDragIndex, setProductDragIndex] = useState<number | null>(null);
  const [comboEditor, setComboEditor] = useState<number | null>(null);
  const [comboDragIndex, setComboDragIndex] = useState<number | null>(null);
  const [productCostDrafts, setProductCostDrafts] = useState<Record<string, number>>({});
  const [productSectionDrafts, setProductSectionDrafts] = useState<Record<string, "home" | "landing">>({});
  const [clonedAddonProductIds, setClonedAddonProductIds] = useState<string[]>([]);

  const { data } = useQuery({
    queryKey: ["admin-landing", selectedBrand],
    queryFn: async () =>
      (await supabase.from("landing_pages").select(LANDING_PAGES_COLUMNS).eq("brand_key", selectedBrand).order("created_at", { ascending: false }).limit(100)).data ?? [],
  });
  const { data: products, refetch: refetchProducts } = useQuery({    queryKey: ["lp-products", selectedBrand],
    queryFn: async () =>
      ((await supabase
        .from("products")
        .select("id,name,price,sale_price,images,is_active,cost,display_section,brand_key")
        .eq("brand_key", selectedBrand)
        .order("name")
        .limit(200)).data ?? []) as Product[],
  });
  const { data: categories } = useQuery({
    queryKey: ["lp-categories", selectedBrand],
    queryFn: async () =>
      ((await supabase.from("categories").select("id,name,brand_key").eq("brand_key", selectedBrand).order("display_order").limit(100)).data ?? []) as { id: string; name: string }[],
  });

  const publishLandingPageCache = async (slug: string) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error("লগইন সেশন পাওয়া যায়নি");
    const response = await fetch("/api/admin/cache/landing-page", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ slug }),
    });
    const result = await response.json().catch(() => null) as { error?: string } | null;
    if (!response.ok) throw new Error(result?.error || "ক্যাশ আপডেট হয়নি");
  };

  const set = (patch: Partial<LP>) => editing && setEditing({ ...editing, ...patch });
  const C: LandingContent = mergeContent(editing?.planting_steps);
  const setC = (patch: Partial<LandingContent>) =>
    editing && setEditing({ ...editing, planting_steps: { ...C, ...patch } });

  const openEdit = (row: unknown) => {
    const p = row as LP;
    const currentMethiContent = mergeContent(p.planting_steps) as LandingContent & { methi_initialized?: boolean };
    const methiIngredientNames = ["মেথি দানা","কালোজিরা","জিরা","মৌরি","সরিষা দানা","ধনিয়া","তিসি বীজ","চিয়া সিড","তোকমা দানা","কালো তিল","সাদা তিল","ইসবগুলের ভুসি","আমলকী গুঁড়া","দারুচিনি","এলাচ","লবঙ্গ","শুকনো আদা গুঁড়া"];
    const methiContent = p.slug === "methi-mix"
      ? { ...currentMethiContent, template: "premium" as const, ...(!currentMethiContent.methi_initialized ? { seed_table: methiIngredientNames.map((name) => ({ name, qty: "", image: "" })), methi_initialized: true } : {}) }
      : currentMethiContent;
    setProductCostDrafts({});
    setEditing({
      ...empty,
      ...p,
      brand_key: p.brand_key ?? "agriculture",
      ...((p.slug === "seedcombo-copy-mwanao76" || p.slug === "48-seed-combo-new") ? {
        planting_steps: {
          ...mergeContent(p.planting_steps),
          // Consolidate both legacy hero-gallery sources into one editable list for this page.
          hero_gallery_images: Array.from(new Set([
            ...mergeContent(p.planting_steps).hero_gallery_images ?? [],
            ...mergeContent(p.planting_steps).gallery_images ?? [],
          ])),
          gallery_images: [],
        },
      } : {}),
      features: p.slug === "methi-mix" && (!p.features?.length || p.features.length !== 5 || p.features[0]?.title === "১৭টি তালিকাভুক্ত উপাদান")
        ? [
            { title: "গ্যাস্ট্রিক সমস্যা দূর হবে।", text: "" },
            { title: "ঘন ঘন টক ঢেকুর বন্ধ হবে।", text: "" },
            { title: "খাওয়াই রুচি বাড়বে।", text: "" },
            { title: "বুকে জ্বালাপোড়া বন্ধ হবে।", text: "" },
            { title: "বদহজম উঠবে না।", text: "" },
          ]
        : p.features?.length ? p.features : DEFAULT_FEATURES,
      why_choose_us: p.slug === "methi-mix" && !currentMethiContent.methi_initialized
        ? [
            { title: "অর্ডারের আগে তথ্য", text: "পণ্যের উপাদান ও প্যাকেজের তথ্য দেখে নিন।", icon: "📋" },
            { title: "সারা দেশে ডেলিভারি", text: "আপনার ঠিকানায় পণ্য পাঠানোর ব্যবস্থা।", icon: "🚚" },
            { title: "ক্যাশ অন ডেলিভারি", text: "প্রযোজ্য ক্ষেত্রে পণ্য হাতে পেয়ে মূল্য পরিশোধ করুন।", icon: "💵" },
            { title: "কাস্টমার সাপোর্ট", text: "অর্ডার সংক্রান্ত সহায়তার জন্য যোগাযোগ করুন।", icon: "☎️" },
          ]
        : p.why_choose_us?.length ? p.why_choose_us : DEFAULT_WHY,
      faq: p.slug === "methi-mix" && !p.faq?.length ? [
        { q: "মেথি মিক্স কী এবং এর কাজ কী?", a: "মেথি মিক্স বিভিন্ন ভেষজ ও মসলাজাতীয় উপাদানের সমন্বয়ে তৈরি একটি খাদ্যপণ্য। এটি কোনো নির্দিষ্ট রোগ সারায় বা গ্যাস্ট্রিকের চিকিৎসা করে—এমন প্রমাণিত দাবি করা যায় না। পেটের অস্বস্তি বা হজমের সমস্যা নিয়মিত হলে চিকিৎসকের পরামর্শ নিন।" },
        { q: "এতে কী কী উপাদান রয়েছে?", a: "উপাদানের সম্পূর্ণ ও নির্ভুল তালিকা জানতে পণ্যের ফাইলের লেবেল দেখুন।" },
        { q: "এটি কি ওষুধ? জেনে রাখুন", a: "এটি খাদ্য সম্পূরক, ওষুধ নয়। গর্ভবতী, স্তন্যদানকারী মা, শিশু বা নিয়মিত ওষুধ সেবনকারী হলে খাওয়ার আগে চিকিৎসকের পরামর্শ নিন।" },
      ] : p.faq,
      reviews: p.slug === "methi-mix" && !currentMethiContent.methi_initialized ? [] : p.reviews?.length ? p.reviews : DEFAULT_REVIEWS,
      planting_steps: { ...(p.slug === "methi-mix" ? methiContent : mergeContent(p.planting_steps)), top_bar_enabled: (p.planting_steps as (LandingContent & { top_bar_enabled?: boolean }) | null)?.top_bar_enabled ?? true },
    });
    setTab("main");
  };

  const save = async () => {
    if (!editing?.title || !editing?.slug) return toast.error("টাইটেল ও slug দিন");
    const payload = { ...editing, brand_key: editing.brand_key ?? selectedBrand };
    delete payload.id;
    // যে অতিরিক্ত প্রডাক্টে product ID নেই, সেগুলোর জন্য স্বয়ংক্রিয়ভাবে প্রডাক্ট তৈরি করা হয় ("নতুন" বাটনের মতোই),
    // যাতে অর্ডারের সময় "product ID পাওয়া যায়নি" এরর না আসে।
    if (Array.isArray(payload.addons)) {
      const fixed: Addon[] = [];
      for (const a of payload.addons) {
        const id = String(a.product_id ?? "");
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
        let productExists = false;
        if (isUuid) {
          const { data: existingProduct, error: productCheckError } = await supabase
            .from("products")
            .select("id")
            .eq("id", id)
            .eq("brand_key", editing.brand_key ?? selectedBrand)
            .maybeSingle();
          if (productCheckError) return toast.error(`প্রডাক্ট যাচাই করা যায়নি: ${productCheckError.message}`);
          productExists = !!existingProduct;
        }
        if (productExists) { fixed.push(a); continue; }
        if (!a.name?.trim()) return toast.error("অতিরিক্ত প্রডাক্টের নাম দিন");
        const created = await quickCreateProduct({ name: a.name.trim(), price: Number(a.price) || 0, image: a.image });
        if (!created) return;
        fixed.push({ ...a, product_id: created.id });
      }
      payload.addons = fixed;
      setEditing((prev) => (prev ? { ...prev, addons: fixed } : prev));
    }
    // Keep landing-page product costs in the canonical products table so the dashboard's
    // order_items × products.cost calculation can include these items.
    const costUpdates = new Map<string, number>();
    const sectionUpdates = new Map<string, "home" | "landing">();
    if (editing.product_id && productSectionDrafts[editing.product_id]) sectionUpdates.set(editing.product_id, productSectionDrafts[editing.product_id]);
    for (const addon of payload.addons ?? []) if (addon.product_id && productSectionDrafts[addon.product_id]) sectionUpdates.set(addon.product_id, productSectionDrafts[addon.product_id]);
    for (const [productId, display_section] of sectionUpdates) {
      const { error: sectionError } = await supabase.from("products").update({ display_section }).eq("id", productId);
      if (sectionError) return toast.error(`প্রডাক্ট সেকশন সংরক্ষণ হয়নি: ${sectionError.message}`);
    }
    if (editing.product_id && Object.prototype.hasOwnProperty.call(productCostDrafts, editing.product_id)) {
      costUpdates.set(editing.product_id, productCostDrafts[editing.product_id]);
    }
    for (const addon of payload.addons ?? []) {
      if (addon.product_id && typeof addon.cost === "number" && Number.isFinite(addon.cost)) {
        costUpdates.set(addon.product_id, Math.max(0, addon.cost));
      }
    }
    for (const [productId, cost] of costUpdates) {
      const { error: costError } = await supabase.from("products").update({ cost }).eq("id", productId);
      if (costError) return toast.error(`প্রডাক্ট কস্ট সংরক্ষণ হয়নি: ${costError.message}`);
    }
    // Keep the newly duplicated catalog product in sync with edits made in its addon editor.
    for (const addon of payload.addons ?? []) {
      if (!addon.product_id || !clonedAddonProductIds.includes(addon.product_id)) continue;
      const { error: cloneSyncError } = await supabase.from("products").update({
        name: addon.name,
        price: Number(addon.price) || 0,
        images: addon.image ? [addon.image] : [],
        ...(typeof addon.cost === "number" ? { cost: Math.max(0, addon.cost) } : {}),
      }).eq("id", addon.product_id);
      if (cloneSyncError) return toast.error(`ডুপ্লিকেট প্রোডাক্ট আপডেট হয়নি: ${cloneSyncError.message}`);
    }
    const { data: savedPage, error } = editing.id
      ? await supabase.from("landing_pages").update(payload).eq("id", editing.id).select(LANDING_PAGES_COLUMNS).single()
      : await supabase.from("landing_pages").insert(payload).select(LANDING_PAGES_COLUMNS).single();
    if (error) return toast.error(error.message);
    if (!savedPage) return toast.error("সংরক্ষণের পর আপডেট তথ্য পাওয়া যায়নি");
    const savedSlug = editing.slug;
    let cachePublished = true;
    try { await publishLandingPageCache(savedSlug); } catch { cachePublished = false; }
    if (cachePublished) toast.success("সংরক্ষণ হয়েছে এবং পাবলিক ক্যাশ আপডেট হয়েছে");
    else toast.error("পেজ সংরক্ষণ হয়েছে, কিন্তু পাবলিক ক্যাশ আপডেট হয়নি — আবার Save করুন");
    // Keep any already-open landing page in the same app in sync immediately.
    // Seed Combo uses the clean landing query; All Product pages use their own key.
    if (savedSlug === "methi-mix") {
      qc.setQueryData(["landing-methi-mix", savedSlug], (current: Record<string, unknown> | undefined) => ({
        ...(current ?? {}),
        ...savedPage,
        products: (current as { products?: unknown } | undefined)?.products ?? null,
      }));
    }
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-landing"] }),
      qc.invalidateQueries({ queryKey: ["admin-landing-linked-product-ids"] }),
      qc.invalidateQueries({ queryKey: ["landing-clean", savedSlug] }),
      qc.invalidateQueries({ queryKey: ["landing-methi-mix", savedSlug] }),
      qc.invalidateQueries({ queryKey: ["landing-all-product", savedSlug] }),
      qc.invalidateQueries({ queryKey: ["landing-template", savedSlug] }),
    ]);
    setEditing(null);
  };

  const copyLandingPageLink = async (slug: string) => {
    const url = new URL(`/landing/${encodeURIComponent(slug)}`, window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(url);
      toast.success("ল্যান্ডিং পেজের লিংক কপি হয়েছে");
    } catch {
      toast.error("লিংক কপি করা যায়নি — ব্রাউজারের Clipboard permission পরীক্ষা করুন");
    }
  };

  const remove = async (id: string) => {
    if (!confirm("ডিলিট?")) return;
    const target = (data ?? []).find((row) => (row as LP).id === id) as LP | undefined;
    const { error } = await supabase.from("landing_pages").delete().eq("id", id);
    if (error) return toast.error(error.message);
    if (target?.slug) {
      try { await publishLandingPageCache(target.slug); }
      catch { toast.error("পেজ ডিলিট হয়েছে, কিন্তু পাবলিক ক্যাশ আপডেট হয়নি"); }
    }
    qc.invalidateQueries({ queryKey: ["admin-landing"] });
  };

  const duplicateLandingPage = async (row: LP) => {
    if (!row.id) return toast.error("ল্যান্ডিং পেজের ID পাওয়া যায়নি");
    const suffix = Date.now().toString(36);
    const source = { ...row } as Record<string, unknown>;
    delete source.id;
    delete source.created_at;
    delete source.updated_at;
    const baseSlug = (row.slug || "landing-page").replace(/-copy(?:-[a-z0-9]+)?$/i, "");
    const payload = {
      ...source,
      title: `${row.title || "Landing page"} (কপি)`,
      slug: `${baseSlug}-copy-${suffix}`,
      is_published: false,
    };
    const { data: created, error } = await supabase
      .from("landing_pages")
      .insert(payload)
      .select(LANDING_PAGES_COLUMNS)
      .single();
    if (error) return toast.error(`ডুপ্লিকেট তৈরি হয়নি: ${error.message}`);
    toast.success("ল্যান্ডিং পেজ ডুপ্লিকেট হয়েছে — এখন এডিট করুন");
    qc.invalidateQueries({ queryKey: ["admin-landing"] });
    if (created) openEdit(created);
  };

  const uploadImage = async (file: File): Promise<string | null> => {
    try {
      return await uploadToBucket("site-assets", `landing-asset-${Date.now()}-${safeFileName(file.name)}`, file);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "আপলোড হয়নি");
      return null;
    }
  };

  const quickCreateProduct = async (data: { name: string; price: number; category_id?: string; image?: string; display_section?: "home" | "landing" }): Promise<Product | null> => {
    const slug = data.name.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 60) + "-" + Date.now().toString(36);
    const { data: row, error } = await supabase
      .from("products")
      .insert({
        name: data.name,
        brand_key: editing?.brand_key ?? selectedBrand,
        slug,
        price: data.price,
        stock: 100,
        is_active: true,
        display_section: data.display_section ?? "landing",
        category_id: data.category_id || null,
        images: data.image ? [data.image] : [],
      })
      .select("id,name,price,sale_price,images")
      .single();
    if (error) {      toast.error(error.message);
      return null;
    }
    toast.success("প্রোডাক্ট তৈরি হয়েছে — মেইন সাইটেও যুক্ত");
    refetchProducts();
    return row as Product;
  };

  // Duplicating an addon must also create a distinct catalog product and UUID.
  const duplicateAddon = async (index: number, item: Addon) => {
    let nextAddon: Addon = { ...item };
    if (item.product_id) {
      const { data: source, error: sourceError } = await supabase
        .from("products")
        .select("description,short_description,cost,stock,category_id,images,is_active,is_featured,is_popular,display_section")
        .eq("id", item.product_id)
        .maybeSingle();
      if (sourceError) return toast.error(`মূল প্রোডাক্ট পড়া যায়নি: ${sourceError.message}`);
      if (!source) return toast.error("মূল প্রোডাক্টটি পাওয়া যায়নি");
      const baseSlug = (item.name || "product").trim().toLowerCase().replace(/\\s+/g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 45) || "product";
      const { data: created, error: createError } = await supabase
        .from("products")
        .insert({
          brand_key: editing?.brand_key ?? selectedBrand,
          name: item.name,
          slug: `${baseSlug}-copy-${Date.now().toString(36)}`,
          sku: null,
          description: source.description,
          short_description: source.short_description,
          price: Number(item.price) || 0,
          sale_price: null,
          cost: Number(item.cost ?? source.cost ?? 0),
          stock: Number(source.stock ?? 100),
          category_id: source.category_id,
          images: item.image ? [item.image] : (source.images ?? []),
          is_active: true,
          is_featured: source.is_featured ?? false,
          is_popular: false,
          display_section: source.display_section ?? "landing",
        })
        .select("id")
        .single();
      if (createError || !created) return toast.error(`ডুপ্লিকেট প্রোডাক্ট তৈরি হয়নি: ${createError?.message ?? "ID পাওয়া যায়নি"}`);
      nextAddon = { ...item, product_id: created.id };
      setClonedAddonProductIds((current) => [...current, created.id]);
      await refetchProducts();
    }
    const list = [...(editing?.addons || [])];
    list.splice(index + 1, 0, nextAddon);
    set({ addons: list });
    setProductEditor(index + 1);
    toast.success(nextAddon.product_id ? "নতুন ID-সহ আলাদা প্রোডাক্ট ডুপ্লিকেট হয়েছে" : "অপশন ডুপ্লিকেট হয়েছে; সংরক্ষণের সময় নতুন প্রোডাক্ট তৈরি হবে");
  };

  const selectedMainProduct = products?.find(p => p.id === editing?.product_id);

  return (
    <AdminLayout>
      <div className="mb-3 flex items-center gap-2"><span className="text-sm font-semibold text-muted-foreground">Brand:</span><select value={selectedBrand} onChange={(e) => { setSelectedBrand(e.target.value as BrandKey); setEditing(null); }} className="rounded-lg border bg-white px-3 py-2 text-sm font-semibold"><option value="agriculture">Agriculture</option><option value="organic_food">Organic Food</option></select></div>
      <div className="flex justify-between items-center mb-4">
        <h1 className="text-2xl font-bold">ল্যান্ডিং পেজ</h1>
        <button onClick={() => { setEditing({ ...empty, brand_key: selectedBrand }); setTab("main"); }} className="bg-brand text-white px-4 py-2 rounded-lg font-semibold flex items-center gap-2">
          <Plus className="w-4 h-4" /> নতুন
        </button>
      </div>

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
        {data?.map((p) => (
          <div key={p.id} className="bg-card border rounded-xl overflow-hidden">
            {(p.hero_image || products?.find((product) => product.id === p.product_id)?.images?.[0]) && (
              <SafeImage
                src={p.hero_image || products?.find((product) => product.id === p.product_id)?.images?.[0]}
                fallbackSrc={products?.find((product) => product.id === p.product_id)?.images?.[0]}
                className="w-full h-32 object-cover"
                alt=""
              />
            )}
            <div className="p-4">
              <div className="font-bold">{p.title}</div>
              <div className="text-xs text-muted-foreground">/landing/{p.slug}</div>
              <div className="mt-2">
                <span className={`text-xs px-2 py-0.5 rounded ${p.is_published ? "bg-green-100 text-green-700" : "bg-muted"}`}>
                  {p.is_published ? "পাবলিশড" : "ড্রাফট"}
                </span>
              </div>
              <div className="flex gap-1 mt-3">
                <a href={`/landing/${encodeURIComponent(p.slug)}?admin_preview=1`} target="_blank" rel="noopener noreferrer" className="flex-1 text-center p-1.5 hover:bg-muted rounded text-xs">
                  <ExternalLink className="w-3.5 h-3.5 inline" /> দেখুন
                </a>
                <button onClick={() => openEdit(p)} className="flex-1 p-1.5 hover:bg-muted rounded text-xs">
                  <Edit className="w-3.5 h-3.5 inline" /> এডিট
                </button>
                <button onClick={() => duplicateLandingPage(p as never)} className="flex-1 p-1.5 hover:bg-green-50 text-green-700 rounded text-xs" title="ডুপ্লিকেট">
                  <Copy className="w-3.5 h-3.5 inline" /> ডুপ্লিকেট
                </button>
                <button onClick={() => copyLandingPageLink(p.slug)} className="flex-1 p-1.5 hover:bg-blue-50 text-blue-700 rounded text-xs" title="লিংক কপি">
                  <Link2 className="w-3.5 h-3.5 inline" /> লিংক কপি
                </button>
                <button onClick={() => remove(p.id)} className="p-1.5 hover:bg-destructive/10 text-destructive rounded">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {editing && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-3" onClick={() => setEditing(null)}>
          <div className="bg-card rounded-xl max-w-3xl w-full max-h-[92vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 border-b flex items-center justify-between">
              <div><div className="font-bold">{editing.id ? "এডিট" : "নতুন"} ল্যান্ডিং পেজ</div><div className="mt-1 text-xs text-muted-foreground">Brand: <span className="font-semibold">{editing.brand_key === "organic_food" ? "Organic Food" : "Agriculture"}</span></div></div>
              <button onClick={() => setEditing(null)}><X className="w-5 h-5" /></button>
            </div>

            <div className="flex gap-1 px-3 pt-3 border-b text-sm">
              {((editing.slug === "lichu-sorisha-honey-combo" || editing.slug === "sorisha-honey-combo") ? ([["main", "Pure Haat Landing"]] as const) : editing.slug === "methi-mix"
                ? ([["main", "সাধারণ"], ["page", "হেডলাইন ও ছবি"], ["content", "বিস্তারিত"]] as const)
                : ([
                    ["main", "Main"],
                    ["page", "Full page"],
                    ...((C.template as string) === "all" || C.template === "product" || C.template === "all-product" ? [] : [["content", "কনটেন্ট"] as const]),
                    ["products", C.template === "product" || C.template === "all-product" ? "Product" : "Products"],
                    ...((C.template as string) === "all-product" ? [["combo-offer", "Combo Offer"] as const] : []),
                  ] as const)).map(([k, l]) => (
                <button key={k} onClick={() => setTab(k as typeof tab)}
                  className={`px-4 py-2 rounded-t-lg font-semibold ${tab === k ? "bg-brand text-white" : "hover:bg-muted"}`}>
                  {l}
                </button>
              ))}
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {tab === "main" && (
                <>
                  {(editing.slug === "lichu-sorisha-honey-combo" || editing.slug === "sorisha-honey-combo") ? (
                    <div className="space-y-4">
                      {(() => { const P:any = C as any; const setP=(patch:any)=>setC(patch); const inp="w-full border rounded-lg px-3 py-2"; const list=(key:string,label:string)=>(
                        <Field label={label}><div className="space-y-2">{(P[key]||[]).map((it:any,i:number)=>(<div key={i} className="grid grid-cols-2 gap-2"><input value={it[0]||""} onChange={(e)=>{const a=[...(P[key]||[])];a[i]=[e.target.value,it[1]||""];setP({[key]:a});}} className={inp}/><input value={it[1]||""} onChange={(e)=>{const a=[...(P[key]||[])];a[i]=[it[0]||"",e.target.value];setP({[key]:a});}} className={inp}/></div>))}</div></Field>); return <>
                      <Field label="পেজের নাম"><input value={editing.title} onChange={(e)=>set({title:e.target.value})} className={inp}/></Field>
                      <Field label="পেজ লিংক"><input value={editing.slug} disabled className={inp+" bg-muted"}/></Field>
                      <div className="grid grid-cols-2 gap-3"><Field label="ব্র্যান্ড নাম"><input value={P.brand_name||"Pure Haat"} onChange={(e)=>setP({brand_name:e.target.value})} className={inp}/></Field><Field label="ট্যাগলাইন"><input value={P.tagline||""} onChange={(e)=>setP({tagline:e.target.value})} className={inp}/></Field></div>
                      <Field label="টপ বার টেক্সট"><input value={editing.top_bar_text||""} onChange={(e)=>set({top_bar_text:e.target.value})} className={inp}/></Field>
                      <Field label="ব্যাজ টেক্সট"><input value={P.badge||""} onChange={(e)=>setP({badge:e.target.value})} className={inp}/></Field>
                      <div className="grid grid-cols-2 gap-3"><Field label="হেডলাইন লাইন ১"><input value={P.hero_line1||""} onChange={(e)=>setP({hero_line1:e.target.value})} className={inp}/></Field><Field label="হেডলাইন লাইন ২"><input value={P.hero_line2||""} onChange={(e)=>setP({hero_line2:e.target.value})} className={inp}/></Field></div>
                      <Field label="হেডলাইনের নিচের টেক্সট"><textarea rows={2} value={P.hero_sub||""} onChange={(e)=>setP({hero_sub:e.target.value})} className={inp}/></Field>
                      <Field label="মূল ইমেজ (Upload image)"><input type="file" accept="image/*" onChange={async(e)=>{const f=e.target.files?.[0];if(!f)return;const url=await uploadImage(f);if(url)set({hero_image:url});e.target.value="";}} className="w-full text-sm"/><input value={editing.hero_image??""} onChange={(e)=>set({hero_image:e.target.value})} placeholder="ইমেজ URL" className={inp+" mt-2 text-sm"}/>{editing.hero_image && <SafeImage src={editing.hero_image} alt="" className="mt-2 max-h-64 w-full rounded-lg border object-contain"/>}</Field>
                      <div className="grid grid-cols-3 gap-3"><Field label="ছাড় ব্যাজ"><input value={P.discount_badge||""} onChange={(e)=>setP({discount_badge:e.target.value})} className={inp}/></Field><Field label="ডেলিভারি ব্যাজ"><input value={P.delivery_badge||""} onChange={(e)=>setP({delivery_badge:e.target.value})} className={inp}/></Field><Field label="অর্ডার বাটন"><input value={P.cta||""} onChange={(e)=>setP({cta:e.target.value})} className={inp}/></Field></div>
                      <div className="grid grid-cols-2 gap-3"><Field label="রেগুলার দাম (৳)"><input type="number" value={editing.regular_price??""} onChange={(e)=>set({regular_price:e.target.value?Number(e.target.value):null})} className={inp}/></Field><Field label="অফার দাম (৳)"><input type="number" value={editing.sale_price??""} onChange={(e)=>set({sale_price:e.target.value?Number(e.target.value):null})} className={inp}/></Field></div>
                      {list("trust","Trust badges (শিরোনাম | ছোট লেখা)")}
                      <Field label="কম্বো সেকশন শিরোনাম"><input value={P.combo_title||""} onChange={(e)=>setP({combo_title:e.target.value})} className={inp}/></Field>
                      {list("combo","কম্বোতে যা পাচ্ছেন (শিরোনাম | বিবরণ)")}
                      <div className="grid grid-cols-2 gap-3"><Field label="নোট ছোট শিরোনাম"><input value={P.note_kicker||""} onChange={(e)=>setP({note_kicker:e.target.value})} className={inp}/></Field><Field label="নোট শিরোনাম"><input value={P.note_title||""} onChange={(e)=>setP({note_title:e.target.value})} className={inp}/></Field></div>
                      <Field label="নোট বিবরণ"><textarea rows={3} value={P.note_text||""} onChange={(e)=>setP({note_text:e.target.value})} className={inp}/></Field>
                      <Field label="কেন কিনবেন শিরোনাম"><input value={P.why_title||""} onChange={(e)=>setP({why_title:e.target.value})} className={inp}/></Field>
                      {list("why","কেন Pure Haat (শিরোনাম | বিবরণ)")}
                      <Field label="FAQ শিরোনাম"><input value={P.faq_title||""} onChange={(e)=>setP({faq_title:e.target.value})} className={inp}/></Field>
                      <Field label="FAQ (প্রশ্ন | উত্তর)"><div className="space-y-2">{(editing.faq||[]).map((f:any,i:number)=>(<div key={i} className="space-y-1"><input value={f.q||""} onChange={(e)=>{const a=[...(editing.faq||[])];a[i]={...f,q:e.target.value};set({faq:a});}} className={inp}/><textarea rows={2} value={f.a||""} onChange={(e)=>{const a=[...(editing.faq||[])];a[i]={...f,a:e.target.value};set({faq:a});}} className={inp}/></div>))}</div></Field>
                      <div className="grid grid-cols-2 gap-3"><Field label="অর্ডার ফর্ম ছোট শিরোনাম"><input value={P.order_kicker||""} onChange={(e)=>setP({order_kicker:e.target.value})} className={inp}/></Field><Field label="অর্ডার ফর্ম শিরোনাম"><input value={P.order_title||""} onChange={(e)=>setP({order_title:e.target.value})} className={inp}/></Field></div>
                      <Field label="অর্ডার ফর্ম বিবরণ"><input value={P.order_sub||""} onChange={(e)=>setP({order_sub:e.target.value})} className={inp}/></Field>
                      <div className="grid grid-cols-2 gap-3"><Field label="প্রোডাক্ট নাম"><input value={P.product_name||""} onChange={(e)=>setP({product_name:e.target.value})} className={inp}/></Field><Field label="প্রোডাক্ট অফার লাইন"><input value={P.product_offer||""} onChange={(e)=>setP({product_offer:e.target.value})} className={inp}/></Field></div>
                      <Field label="ফুটার টেক্সট"><input value={P.footer||""} onChange={(e)=>setP({footer:e.target.value})} className={inp}/></Field>
                      <label className="flex items-center gap-2 border-t pt-3"><input type="checkbox" checked={editing.is_published??false} onChange={(e)=>set({is_published:e.target.checked})}/><span className="font-semibold">লাইভ পেজ পাবলিশড রাখুন</span></label>
                      </>; })()}
                    </div>
                  ) : editing.slug === "methi-mix" ? (
                    <div className="space-y-4">
                      <Field label="পেজের নাম"><input value={editing.title} onChange={(e) => set({ title: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="পেজ লিংক"><input value={editing.slug} disabled className="w-full border rounded-lg px-3 py-2 bg-muted" /><div className="mt-1 text-xs text-muted-foreground">/landing/methi-mix</div></Field>
                      <label className="flex items-center gap-2 border-t pt-3"><input type="checkbox" checked={editing.is_published ?? false} onChange={(e) => set({ is_published: e.target.checked })} /><span className="font-semibold">লাইভ পেজ পাবলিশড রাখুন</span></label>
                    </div>
                  ) : <>
                  <EditorCard enabled={C.template === "all-product"} title="পেজের পরিচিতি" description="টেমপ্লেট, পেজের নাম এবং URL/Slug">
                    {editing.slug !== "methi-mix" && <Field label="টেমপ্লেট">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {([["combo", "Combo", "ফানেল স্টাইল — প্রোমো স্ক্রল, গিফট, কাউন্টডাউন, পপআপ"], ["all-product", "All product", "লাইভ Karala landing page-এর হুবহু ডিজাইন ও ফিচার"]] as const).map(([val, label, hint]) => (
                          <button key={val} type="button" onClick={() => setC({ template: val })}
                            className={`text-left border rounded-lg p-3 ${C.template === val ? "border-brand bg-brand/5" : "hover:bg-muted"}`}>
                            <div className="font-bold text-sm">{label}</div>
                            <div className="text-[11px] text-muted-foreground mt-0.5">{hint}</div>
                          </button>
                        ))}
                      </div>
                    </Field>}
                    <Field label="Landing page name">
                      <input value={editing.title} onChange={(e) => set({ title: e.target.value })} placeholder="যেমন: প্রিমিয়াম টমেটো বীজ" className="w-full border rounded-lg px-3 py-2" />
                    </Field>
                    <Field label="Slug (URL)">
                      <input value={editing.slug} onChange={(e) => set({ slug: e.target.value })} placeholder="super-tomato" className="w-full border rounded-lg px-3 py-2 font-mono" />
                      <div className="text-xs text-muted-foreground mt-1">URL: /landing/{editing.slug || "..."}</div>
                    </Field>
                  </EditorCard>
                  <EditorCard enabled={C.template === "all-product"} title="হেডার ও টপ বার" description="পেজের উপরের ঘোষণা ও টপ বার চালু/বন্ধ">
                    <Field label="হেডারের উপরের টেক্সট (top bar)">
                      <div className="flex items-center gap-2">
                        <input value={editing.top_bar_text ?? ""} onChange={(e) => set({ top_bar_text: e.target.value })} placeholder="যেমন: 🎉 আজকের বিশেষ অফার — ফ্রি ডেলিভারি!" className="min-w-0 flex-1 border rounded-lg px-3 py-2" />
                        <button type="button" role="switch" aria-checked={C.top_bar_enabled !== false} onClick={() => setC({ top_bar_enabled: C.top_bar_enabled === false })} className={`shrink-0 rounded-lg px-3 py-2 text-xs font-bold text-white ${C.top_bar_enabled === false ? "bg-slate-500" : "bg-emerald-600"}`}>{C.top_bar_enabled === false ? "OFF" : "ON"}</button>
                      </div>
                      <div className="text-xs text-muted-foreground mt-1">OFF করলে landing page-এ top bar দেখাবে না; লেখা সংরক্ষিত থাকবে।</div>
                    </Field>
                  </EditorCard>
                  <EditorCard enabled={C.template === "all-product"} title="থিম ও পাবলিশ সেটিংস" description="থিম কালার এবং পেজ প্রকাশের অবস্থা">
                    <Field label="থিম কালার"><input type="color" value={editing.theme_color ?? "#16a34a"} onChange={(e) => set({ theme_color: e.target.value })} className="w-full h-10 border rounded-lg" /></Field>
                    <label className="flex items-center gap-2"><input type="checkbox" checked={editing.is_published ?? false} onChange={(e) => set({ is_published: e.target.checked })} /><span className="font-semibold">পাবলিশ করুন</span></label>
                  </EditorCard>
                  {(editing.slug !== "nutrimix" && (editing.slug === "seedcombo" || C.template === "all-product")) && (
                    <EditorCard enabled={C.template === "all-product"} title="Nutrimix Popup সেটিংস" description="পপআপ চালু/বন্ধ, প্রোডাক্ট, মূল্য ও বার্তা">
                    <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50/50 p-3 space-y-3">
                      {editing.slug !== "nutrimix" && (
                      <label className="flex items-start gap-3 cursor-pointer">
                        <input type="checkbox" className="mt-1 h-4 w-4 accent-emerald-600" checked={C.nutrimix_popup_enabled !== false} onChange={(e) => setC({ nutrimix_popup_enabled: e.target.checked })} />
                        <span>
                          <span className="block font-bold text-sm text-emerald-900">NUTRIMIX popup — ON / OFF</span>
                          <span className="block text-[11px] leading-4 text-emerald-800/80 mt-0.5">ON করলে অর্ডার কনফার্ম বাটনে নিচের সেট করা প্রোডাক্টের অফার popup দেখাবে। OFF করলে popup-এর পুরো logic বন্ধ থাকবে এবং এই landing page আগের মতো সরাসরি অর্ডার নেবে।</span>
                        </span>
                      </label>
                      )}
{(editing.slug === "seedcombo" || C.template === "all-product") && (
                      <div className="border-t border-emerald-200 pt-3">
                        <div className="font-bold text-sm text-slate-900">Popup Product</div>
                        <div className="text-[11px] text-slate-500 mb-3">এটি আলাদা popup product হিসেবে সংরক্ষণ হবে। Products table-এর কোনো existing product-এর সাথে এর কোনো সম্পর্ক থাকবে না।</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <Field label="প্রডাক্ট নাম">
                            <input value={C.nutrimix_offer_name} onChange={(e) => setC({ nutrimix_offer_name: e.target.value })} placeholder="যেমন: 🎁 NUTRIMIX - গাছের খাদ্য" className="w-full border rounded-lg px-3 py-2" />
                          </Field>
                          <Field label="দাম (৳)">
                            <input type="number" min={0} value={C.nutrimix_offer_price} onChange={(e) => setC({ nutrimix_offer_price: Math.max(0, Number(e.target.value) || 0) })} className="w-full border rounded-lg px-3 py-2 font-bold" />
                          </Field>
                          <Field label="আগের দাম (৳) — optional">
                            <input type="number" min={0} value={C.nutrimix_offer_old_price ?? ""} onChange={(e) => setC({ nutrimix_offer_old_price: e.target.value ? Math.max(0, Number(e.target.value)) : undefined })} className="w-full border rounded-lg px-3 py-2" />
                          </Field>
                          <Field label="Popup Heading">
                              <input value={C.nutrimix_popup_heading} onChange={(e) => setC({ nutrimix_popup_heading: e.target.value })} placeholder="বীজ কম্বোর সাথে “অনুখাদ্য” নিন 🌱" className="w-full border rounded-lg px-3 py-2" />
                            </Field>
                            <Field label="Popup Description">
                              <textarea value={C.nutrimix_popup_description} onChange={(e) => setC({ nutrimix_popup_description: e.target.value })} rows={4} placeholder="Popup-এর বিস্তারিত বর্ণনা লিখুন" className="w-full border rounded-lg px-3 py-2 resize-none" />
                            </Field>
                            <Field label="বাটন ১ — Nutrimix নেয়ার টেক্সট">
                              <input value={C.nutrimix_popup_accept_text} onChange={(e) => setC({ nutrimix_popup_accept_text: e.target.value })} placeholder="🎁 ২৪ প্রকার বীজ কম্বোর সাথে অনুখাদ্যও নিন" className="w-full border rounded-lg px-3 py-2" />
                            </Field>
                            <Field label="বাটন ২ — Nutrimix না নেয়ার টেক্সট">
                              <input value={C.nutrimix_popup_decline_text} onChange={(e) => setC({ nutrimix_popup_decline_text: e.target.value })} placeholder="না, শুধু ২৪ প্রকার বীজই নিবো" className="w-full border rounded-lg px-3 py-2" />
                            </Field>
                            <Field label="প্রডাক্ট ইমেজ">
                            <input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const url = await uploadImage(f); if (url) setC({ nutrimix_offer_image: url }); e.target.value = ""; }} className="w-full text-sm" />
                            <input value={C.nutrimix_offer_image} onChange={(e) => setC({ nutrimix_offer_image: e.target.value })} placeholder="অথবা Image URL পেস্ট" className="w-full border rounded-lg px-3 py-2 text-xs mt-2" />
                            {C.nutrimix_offer_image && <SafeImage src={C.nutrimix_offer_image} alt="" className="mt-2 h-20 w-20 rounded-xl border object-cover" />}
                          </Field>
                        </div>
                      </div>
                      )}
                    </div>
                    </EditorCard>
                  )}
                  </>}
                </>
              )}
              {tab === "page" && (
                <>
                  {editing.slug === "methi-mix" ? (
                    <div className="space-y-4">
                      <Field label="প্রধান হেডলাইন"><input value={editing.hero_title ?? "মেথি মিক্স"} onChange={(e) => set({ hero_title: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="অফার লাইন"><input value={editing.hero_subtitle ?? "১ ফাইল কিনলেই ১ ফাইল ফ্রি!"} onChange={(e) => set({ hero_subtitle: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="গ্যারান্টি বক্সের লেখা"><textarea rows={2} value={editing.guarantee_text ?? "মাত্র ৭ দিনে স্বস্তি না পেলে ১০০% টাকা ফেরত গ্যারান্টি!"} onChange={(e) => set({ guarantee_text: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="প্রধান প্রোডাক্ট ইমেজ">
                        <input type="file" accept="image/*" onChange={async (e) => { const file=e.target.files?.[0]; if(!file)return; const url=await uploadImage(file); if(url)set({hero_image:url}); e.target.value=""; }} className="w-full text-sm" />
                        <input value={editing.hero_image ?? ""} onChange={(e)=>set({hero_image:e.target.value})} placeholder="ইমেজ URL" className="mt-2 w-full border rounded-lg px-3 py-2 text-sm" />
                        {editing.hero_image && <SafeImage src={editing.hero_image} alt="" className="mt-2 max-h-48 w-full rounded-lg border object-contain" />}
                      </Field>
                      <div className="grid grid-cols-2 gap-3">
                        <Field label="অর্ডার বাটনের লেখা"><input value={editing.cta_text ?? "অর্ডার কনফার্ম করুন"} onChange={(e)=>set({cta_text:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="অফার মূল্য (৳)"><input type="number" min={1} value={editing.sale_price ?? 599} onChange={(e)=>set({sale_price:Number(e.target.value)||0})} className="w-full border rounded-lg px-3 py-2" /></Field>
                        <Field label="ডেলিভারি চার্জ (৳)"><input type="number" min={0} value={editing.main_delivery_fee ?? 0} onChange={(e)=>set({main_delivery_fee:Number(e.target.value)||0})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      </div>
                      <Field label="অর্ডার প্রোডাক্ট"><ProductPicker products={products} value={editing.product_id} onChange={(product_id)=>set({product_id})} placeholder="প্রোডাক্ট নির্বাচন করুন" /></Field>
                    </div>
                  ) : <>
                  <EditorCard enabled={C.template === "all-product"} title="হেডলাইন ও মূল ছবি" description="প্রধান শিরোনাম, সাবটাইটেল এবং প্রোডাক্টের মূল ছবি">
                    <Field label="হেডলাইন"><input value={editing.hero_title ?? ""} onChange={(e) => set({ hero_title: e.target.value })} placeholder="বড় টাইটেল" className="w-full border rounded-lg px-3 py-2" /></Field>
                    <Field label="হেডলাইনের নিচের টেক্সট"><textarea rows={2} value={editing.hero_subtitle ?? ""} onChange={(e) => set({ hero_subtitle: e.target.value })} placeholder="যেমন: সারাদেশে ৭০ টাকায় হোম ডেলিভারি" className="w-full border rounded-lg px-3 py-2" /></Field>
                    <Field label="মূল ইমেজ">
                      <input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const url = await uploadImage(f); if (url) set({ hero_image: url }); }} />
                      <input value={editing.hero_image ?? ""} onChange={(e) => set({ hero_image: e.target.value })} placeholder="অথবা URL পেস্ট" className="w-full border rounded-lg px-3 py-2 text-sm mt-2" />
                      {editing.hero_image && <SafeImage src={editing.hero_image} className="mt-2 w-full max-h-48 object-cover rounded" alt="" />}
                    </Field>
                  </EditorCard>
                  {editing.slug === "nutrimix" && (
                    <Field label="Extra Image — ব্যবহারের উপকারিতার উপরে">
                      <input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const url = await uploadImage(f); if (url) { setC({ extra_image: url }); toast.success("Extra Image আপলোড হয়েছে — এখন আপডেট/সংরক্ষণ করুন"); } e.target.value = ""; }} className="w-full text-sm" />
                      <input value={C.extra_image ?? ""} onChange={(e) => setC({ extra_image: e.target.value })} placeholder="অথবা Image URL পেস্ট করুন" className="mt-2 w-full rounded-lg border px-3 py-2 text-sm" />
                      {C.extra_image && <div className="mt-2 space-y-2"><SafeImage src={C.extra_image} alt="NUTRIMIX Extra Image preview" className="max-h-64 w-full rounded-lg border bg-white object-contain" /><button type="button" onClick={() => setC({ extra_image: "" })} className="text-xs font-semibold text-destructive hover:underline">ইমেজ সরান</button></div>}
                      <div className="mt-1 text-xs text-muted-foreground">এই ইমেজটি শুধু /landing/nutrimix পেজে “ব্যবহারের উপকারিতা” সেকশনের ঠিক উপরে দেখাবে।</div>
                    </Field>
                  )}
                  {(editing.slug === "nutrimix" || editing.slug === "seedcombo" || editing.slug === "seedcombo-copy-mwanao76" || C.template === "all-product") && (
                    <EditorCard enabled={C.template === "all-product"} title="অতিরিক্ত হিরো ছবি" description="হিরো অংশে একাধিক ছবি যোগ ও সাজান">
                      <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50/40 p-3">
                        <div className="mb-2">
                          <div className="font-bold text-sm">অতিরিক্ত হিরো ইমেজ — Seed Combo / All Product</div>
                          <div className="text-[11px] text-muted-foreground">মূল ইমেজের সাথে এখানে যোগ করা একাধিক ইমেজ Seed Combo পেজের হিরো সেকশনে একই জায়গায় ৫ সেকেন্ড পরপর প্রিমিয়াম smooth fade transition-এ দেখাবে।</div>
                        </div>
                        <ImageList
                          items={editing.slug === "seedcombo-copy-mwanao76" ? Array.from(new Set([...(C.hero_gallery_images ?? []), ...(C.gallery_images ?? [])])) : (C.hero_gallery_images ?? [])}
                          onChange={(hero_gallery_images) => setC({ hero_gallery_images })}
                          uploadImage={uploadImage}
                        />
                      </div>
                    </EditorCard>
                  )}
                  {C.template === "all-product" && (
                    <EditorCard enabled={true} title="গ্যারান্টি কার্ড পপআপ" description="পপআপের শিরোনাম ও বর্ণনা সম্পাদনা করুন">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-3">
                      <div>
                        <div className="font-bold text-sm text-emerald-900">গ্যারান্টি কার্ড পপআপ এডিট করুন</div>
                        <p className="mt-1 text-xs text-muted-foreground">পপআপের শিরোনাম ও বর্ণনা পরিবর্তন করতে পারবেন। অর্ডার বাটন ও তার কাজ অপরিবর্তিত থাকবে।</p>
                      </div>
                      <Field label="গ্যারান্টি কার্ডের শিরোনাম">
                        <input value={C.guarantee_popup_title ?? "গ্যারান্টি কার্ড"} onChange={(e) => setC({ guarantee_popup_title: e.target.value })} className="w-full border rounded-lg px-3 py-2" />
                      </Field>
                      <Field label="গ্যারান্টি কার্ডের নিচের টেক্সট">
                        <textarea rows={3} value={C.guarantee_popup_text ?? "আমাদের কাছ থেকে বীজ কিনলেই পাবেন গ্যারান্টি কার্ড এবং বীজ থেকে চারা তৈরির সম্পূর্ণ গাইডলাইন"} onChange={(e) => setC({ guarantee_popup_text: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
                      </Field>
                    </div>
                    </EditorCard>
                  )}
                  <EditorCard enabled={C.template === "all-product"} title="CTA বাটন ও মূল্য" description="অর্ডার বাটনের লেখা, নিয়মিত দাম এবং অফার দাম">
                  <Field label="CTA বাটন টেক্সট"><input value={editing.cta_text ?? ""} onChange={(e) => set({ cta_text: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="রেগুলার দাম (৳)"><input type="number" value={editing.regular_price ?? ""} onChange={(e) => set({ regular_price: e.target.value ? Number(e.target.value) : null })} className="w-full border rounded-lg px-3 py-2" /></Field>
                    <Field label="অফার দাম (৳)"><input type="number" value={editing.sale_price ?? ""} onChange={(e) => set({ sale_price: e.target.value ? Number(e.target.value) : null })} className="w-full border rounded-lg px-3 py-2" /></Field>
                  </div>
                  </EditorCard>
                  {editing.slug !== "seedcombo" && (
                    <>
                  <EditorCard enabled={C.template === "all-product"} title="প্রোডাক্টের বৈশিষ্ট্য" description="বৈশিষ্ট্যের তালিকা যোগ, পরিবর্তন বা মুছুন">
                    <div className="pt-1"><div className="font-semibold text-sm mb-2">প্রোডাক্টের বৈশিষ্ট্য (টেবিল)</div><RepeatList<Feature> items={editing.features || []} onChange={(features) => set({ features })} empty={{ title: "", text: "" }} render={(f, upd) => (<><input placeholder="বৈশিষ্ট্য (যেমন: ৯৫% অঙ্কুরোদগম)" value={f.title} onChange={(e) => upd({ ...f, title: e.target.value })} className="w-full border rounded-lg px-3 py-2 mb-2" /><input placeholder="বিস্তারিত (optional)" value={f.text ?? ""} onChange={(e) => upd({ ...f, text: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" /></>)} /></div>
                  </EditorCard>
                  <EditorCard enabled={C.template === "all-product"} title="বৈশিষ্ট্যের নিচের ছবি" description="বৈশিষ্ট্য তালিকার নিচে প্রদর্শিত ছবি আপলোড করুন">
                  <div className="pt-1 space-y-2">
                    <div className="font-semibold text-sm">প্রোডাক্ট বৈশিষ্ট্যের নিচে ইমেজ</div>
                    <p className="text-xs text-muted-foreground">ইমেজ আপলোড করলে লাইভ পেজে বৈশিষ্ট্য তালিকার ঠিক নিচে সুন্দরভাবে দেখাবে। আপলোড না করলে এই অংশ দেখা যাবে না।</p>
                    <input type="file" accept="image/*" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; const url = await uploadImage(file); if (url) setC({ ...C, features_image: url } as Partial<LandingContent>); e.target.value = ""; }} className="w-full text-sm" />
                    {(C as LandingContent & { features_image?: string }).features_image && <div className="relative max-w-sm overflow-hidden rounded-xl border bg-muted">
                      <SafeImage src={(C as LandingContent & { features_image?: string }).features_image!} alt="প্রোডাক্ট বৈশিষ্ট্যের নিচের ইমেজ" className="w-full max-h-64 object-contain" />
                      <button type="button" onClick={() => setC({ ...C, features_image: "" } as Partial<LandingContent>)} className="absolute right-2 top-2 rounded-full bg-black/70 p-2 text-white" aria-label="ইমেজ সরান"><X className="h-4 w-4" /></button>
                    </div>}
                  </div>
                  </EditorCard>
                  <EditorCard enabled={C.template === "all-product"} title="আমাদের থেকে কেন কিনবেন" description="কেনার কারণ ও সুবিধার পয়েন্টগুলো সম্পাদনা করুন">
                  <div className="pt-1"><div className="font-semibold text-sm mb-2">আমাদের থেকে কেনো কিনবে (টেবিল)</div><RepeatList<WhyItem> items={editing.why_choose_us || []} onChange={(why_choose_us) => set({ why_choose_us })} empty={{ title: "", text: "" }} render={(w, upd) => (<><input placeholder="পয়েন্ট (যেমন: অরিজিনাল গ্যারান্টি)" value={w.title} onChange={(e) => upd({ ...w, title: e.target.value })} className="w-full border rounded-lg px-3 py-2 mb-2" /><input placeholder="বিস্তারিত" value={w.text ?? ""} onChange={(e) => upd({ ...w, text: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" /></>)} /></div>
                  </EditorCard>
                  <EditorCard enabled={C.template === "all-product" || editing.slug === "seedcombo-copy-mwanao76"} title="কাস্টমার রিভিউ" description="রিভিউ সেকশনের হেডলাইন ও ছবি সম্পাদনা করুন">
                    {editing.slug === "seedcombo-copy-mwanao76" ? (
                      <div className="space-y-3">
                        <EditorCard enabled={true} title="হেডলাইন টেক্সট" description="রিভিউ ছবিগুলোর উপরে হলুদ ব্যাকগ্রাউন্ডে দেখাবে">
                          <Field label="রিভিউ হেডলাইন">
                            <input value={C.customer_review_title ?? ""} onChange={(e) => setC({ customer_review_title: e.target.value })} placeholder="যেমন: আমাদের কাস্টমাররা যা বলছেন" className="w-full border rounded-lg px-3 py-2" />
                          </Field>
                        </EditorCard>
                        <EditorCard enabled={true} title="ইমেজ আপলোড" description="এক বা একাধিক কাস্টমার রিভিউয়ের ছবি আপলোড করুন">
                          <p className="text-xs text-muted-foreground">ছবির আসল অনুপাত অপরিবর্তিত থাকবে; Crop করা হবে না।</p>
                          <ImageList items={C.customer_review_images ?? []} onChange={(customer_review_images) => setC({ customer_review_images })} uploadImage={uploadImage} />
                        </EditorCard>
                      </div>
                    ) : (
                      <div className="pt-1"><div className="font-semibold text-sm mb-2">কাস্টমার রিভিউ</div><RepeatList<Review> items={editing.reviews || []} onChange={(reviews) => set({ reviews })} empty={{ name: "", rating: 5, text: "" }} render={(r, upd) => (<><div className="grid grid-cols-3 gap-2 mb-2"><input placeholder="নাম" value={r.name} onChange={(e) => upd({ ...r, name: e.target.value })} className="col-span-2 border rounded-lg px-3 py-2" /><input type="number" min={1} max={5} value={r.rating} onChange={(e) => upd({ ...r, rating: Number(e.target.value) })} className="border rounded-lg px-3 py-2" /></div><textarea placeholder="রিভিউ" rows={2} value={r.text} onChange={(e) => upd({ ...r, text: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></>)} /></div>
                    )}
                  </EditorCard>
                    </>
                  )}
                  </>}
                </>
              )}
              {tab === "content" && (C.template as string) !== "all" && (
                <>
                  {editing.slug === "methi-mix" ? (
                    <div className="space-y-4">
                      <Field label="ইমেজের নিচের সতর্কবার্তা"><textarea rows={3} value={editing.description ?? "দীর্ঘদিন ধরে পেটের অস্বস্তি, বদহজম বা অস্বাভাবিক উপসর্গ থাকলে অবহেলা না করে চিকিৎসকের পরামর্শ নিন।"} onChange={(e)=>set({description:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <div className="border-t pt-3">
                        <div className="mb-2 font-bold text-sm">লাইভ পেজের বৈশিষ্ট্য তালিকা</div>
                        <RepeatList<Feature> items={editing.features ?? []} onChange={(features)=>set({features})} empty={{title:"",text:""}} render={(item,upd)=><div className="space-y-2"><input value={item.title} onChange={(e)=>upd({...item,title:e.target.value})} placeholder="বৈশিষ্ট্যের লেখা" className="w-full border rounded-lg px-3 py-2"/><input value={item.text ?? ""} onChange={(e)=>upd({...item,text:e.target.value})} placeholder="অতিরিক্ত বর্ণনা (ঐচ্ছিক)" className="w-full border rounded-lg px-3 py-2 text-sm"/></div>} />
                      </div>
                      <div className="border-t pt-3 space-y-3">
                        <div className="font-bold text-sm">লাইভ পেজের অন্যান্য লেখা — মূল লেখাগুলো অপরিবর্তিত রাখা হয়েছে</div>
                      <Field label="সতর্কবার্তার শিরোনাম"><input value={editing.warning_title ?? "আপনি জানেন কি?"} onChange={(e)=>set({warning_title:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="বৈশিষ্ট্য অংশের শিরোনাম"><input value={editing.benefits_title ?? "মেথি মিক্স পাউডারের উপকারিতা"} onChange={(e)=>set({benefits_title:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="বৈশিষ্ট্য অংশের ছোট লেখা"><input value={editing.benefits_subtitle ?? "প্রতিদিনের খাবারের সঙ্গে ভেষজ উপাদানের সমন্বয়"} onChange={(e)=>set({benefits_subtitle:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="FAQ অংশের শিরোনাম"><input value={editing.faq_heading ?? "সাধারণ প্রশ্ন"} onChange={(e)=>set({faq_heading:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="চেকআউটের ছোট শিরোনাম"><input value={editing.order_kicker ?? "অর্ডার ফর্ম"} onChange={(e)=>set({order_kicker:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="চেকআউটের শিরোনাম"><input value={editing.order_heading ?? "অর্ডার কনফার্ম করুন"} onChange={(e)=>set({order_heading:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="চেকআউটের অফার লেখা"><input value={editing.order_subtitle ?? "১ ফাইল + ১ ফাইল ফ্রি — ৳৫৯৯"} onChange={(e)=>set({order_subtitle:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="চেকআউট প্রোডাক্টের নাম"><input value={editing.product_card_title ?? "মেথি মিক্স পাউডার"} onChange={(e)=>set({product_card_title:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="চেকআউট প্রোডাক্টের অফার"><input value={editing.product_card_offer ?? "১ ফাইল কিনুন, ১ ফাইল ফ্রি"} onChange={(e)=>set({product_card_offer:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="চেকআউট প্রোডাক্টের মূল্য লেখা"><input value={editing.product_card_price ?? "২ ফাইলের প্যাকেজ • ৳৫৯৯"} onChange={(e)=>set({product_card_price:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="নাম ফিল্ডের লেখা"><input value={editing.name_placeholder ?? "আপনার নাম *"} onChange={(e)=>set({name_placeholder:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="ফোন ফিল্ডের লেখা"><input value={editing.phone_placeholder ?? "মোবাইল নম্বর *"} onChange={(e)=>set({phone_placeholder:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="ঠিকানা ফিল্ডের লেখা"><input value={editing.address_placeholder ?? "সম্পূর্ণ ঠিকানা *"} onChange={(e)=>set({address_placeholder:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="মূল্য হিসাবের লেবেল"><input value={editing.subtotal_label ?? "পণ্যের মূল্য"} onChange={(e)=>set({subtotal_label:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="ডেলিভারি হিসাবের লেবেল"><input value={editing.delivery_label ?? "ডেলিভারি চার্জ"} onChange={(e)=>set({delivery_label:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="সর্বমোটের লেবেল"><input value={editing.total_label ?? "সর্বমোট"} onChange={(e)=>set({total_label:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="ফুটারের পণ্যের নাম"><input value={editing.footer_title ?? "মেথি মিক্স পাউডার"} onChange={(e)=>set({footer_title:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="ফুটারের নিচের লেখা"><input value={editing.footer_disclaimer ?? "এটি খাদ্যপণ্য; চিকিৎসা বা ওষুধের বিকল্প নয়।"} onChange={(e)=>set({footer_disclaimer:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="ফ্লোটিং অফারের ছোট লেখা"><input value={editing.floating_label ?? "বিশেষ অফার • সারা দেশে ডেলিভারি ফ্রি"} onChange={(e)=>set({floating_label:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="ফ্লোটিং অফারের মূল লেখা"><input value={editing.floating_offer ?? "১ ফাইল কিনুন, ১ ফাইল ফ্রি পান"} onChange={(e)=>set({floating_offer:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="ফ্লোটিং অফারের মূল্য লেখা"><input value={editing.floating_price ?? "২ ফাইল মাত্র ৳৫৯৯"} onChange={(e)=>set({floating_price:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      <Field label="ফ্লোটিং বাটনের লেখা"><input value={editing.floating_cta ?? "এখনই অর্ডার"} onChange={(e)=>set({floating_cta:e.target.value})} className="w-full border rounded-lg px-3 py-2" /></Field>
                      </div>
                      <div className="border-t pt-3">
                        <div className="mb-2 font-bold text-sm">সাধারণ প্রশ্ন (FAQ)</div>
                        <RepeatList<{q:string;a:string}> items={editing.faq ?? []} onChange={(faq)=>set({faq})} empty={{q:"",a:""}} render={(item,upd)=><div className="space-y-2"><input value={item.q} onChange={(e)=>upd({...item,q:e.target.value})} placeholder="প্রশ্ন" className="w-full border rounded-lg px-3 py-2"/><textarea rows={2} value={item.a} onChange={(e)=>upd({...item,a:e.target.value})} placeholder="উত্তর" className="w-full border rounded-lg px-3 py-2 text-sm"/></div>} />
                      </div>
                    </div>
                  ) : <>
                  <div className="text-xs text-muted-foreground">পেজের প্রতিটি টেক্সট ও ইমেজ এখান থেকে বদলানো যাবে। খালি রাখলে সেই অংশ পেজে দেখাবে না।</div>
                  <EditorCard enabled={true} title="গ্যারান্টি কার্ড পপআপ" description="পপআপ চালু/বন্ধ, লেখা ও ছবি সম্পাদনা করুন">
                  <div className="rounded-lg border p-3 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3"><div><div className="text-sm font-bold text-slate-800">গ্যারান্টি কার্ড পপআপ</div><div className="text-xs text-muted-foreground mt-0.5">ON করলে পেজে প্রবেশের পর পপআপ দেখাবে, OFF করলে দেখাবে না।</div></div><div className="inline-flex rounded-xl border bg-muted/40 p-1 gap-1"><button type="button" aria-pressed={C.show_popup !== false} onClick={() => setC({ show_popup: true })} className={`min-w-16 rounded-lg px-4 py-2 text-sm font-extrabold transition ${C.show_popup !== false ? "bg-emerald-600 text-white shadow-sm" : "text-muted-foreground hover:bg-background"}`}>ON</button><button type="button" aria-pressed={C.show_popup === false} onClick={() => setC({ show_popup: false })} className={`min-w-16 rounded-lg px-4 py-2 text-sm font-extrabold transition ${C.show_popup === false ? "bg-rose-600 text-white shadow-sm" : "text-muted-foreground hover:bg-background"}`}>OFF</button></div></div>
                    {editing.slug === "seedcombo" && (
                      <Field label="পপআপ কনটেন্ট টাইপ">
                        <div className="grid grid-cols-2 gap-2">
                          <button type="button" onClick={() => setC({ popup_mode: "text" })} className={`rounded-lg border px-3 py-2 text-sm font-semibold ${C.popup_mode !== "image" ? "border-brand bg-brand/5 text-brand" : "hover:bg-muted"}`}>টেক্সট</button>
                          <button type="button" onClick={() => setC({ popup_mode: "image" })} className={`rounded-lg border px-3 py-2 text-sm font-semibold ${C.popup_mode === "image" ? "border-brand bg-brand/5 text-brand" : "hover:bg-muted"}`}>ইমেজ</button>
                        </div>
                      </Field>
                    )}
                    {editing.slug === "seedcombo" && C.popup_mode === "image" ? (
                      <Field label="পপআপ ইমেজ">
                        <input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const url = await uploadImage(f); if (url) setC({ popup_image: url, popup_mode: "image" }); }} />
                        <input value={C.popup_image} onChange={(e) => setC({ popup_image: e.target.value, popup_mode: "image" })} placeholder="অথবা ইমেজ URL পেস্ট করুন" className="w-full border rounded-lg px-3 py-2 text-sm mt-2" />
                        {C.popup_image && <div className="mt-2 space-y-2"><SafeImage src={C.popup_image} className="w-full max-h-64 object-contain rounded-lg border bg-muted/20" alt="পপআপ প্রিভিউ" /><button type="button" onClick={() => setC({ popup_image: "" })} className="text-xs font-semibold text-destructive hover:underline">ইমেজ সরান</button></div>}
                      </Field>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-3">
                          <Field label="পপআপ টাইটেল"><input value={C.popup_title} onChange={(e) => setC({ popup_title: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                          <Field label="পপআপ বাটন টেক্সট"><input value={C.popup_cta} onChange={(e) => setC({ popup_cta: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                        </div>
                        <Field label="পপআপ টেক্সট"><textarea rows={3} value={C.popup_text} onChange={(e) => setC({ popup_text: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" /></Field>
                      </>
                    )}
                    <Field label="কত মিলিসেকেন্ড পরে দেখাবে"><input type="number" value={C.popup_delay} onChange={(e) => setC({ popup_delay: Number(e.target.value) })} className="w-full border rounded-lg px-3 py-2" /></Field>
                  </div>
                  </EditorCard>
                  <EditorCard enabled={true} title="উপরের স্ক্রলিং টেক্সট" description="হেডারের স্ক্রলিং বার্তাগুলো সম্পাদনা করুন">
                  <Field label="উপরের স্ক্রলিং টেক্সট (এক লাইনে একটি)"><textarea rows={5} value={C.promo_messages.join("\n")} onChange={(e) => setC({ promo_messages: e.target.value.split("\n").filter((x) => x.trim()) })} className="w-full border rounded-lg px-3 py-2 text-sm" /></Field>
                  </EditorCard>
                  <EditorCard enabled={true} title="হেডার ও অফার ব্যাজ" description="হেডারের বাটন, ব্যাজ ও মূল্য-সংক্রান্ত শব্দ পরিবর্তন করুন">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="হেডারের বাটন টেক্সট"><input value={C.header_cta_text} onChange={(e) => setC({ header_cta_text: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                    <Field label="অফার ব্যাজ (BEST OFFER)"><input value={C.offer_badge_text} onChange={(e) => setC({ offer_badge_text: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                    <Field label="দামের আগের শব্দ"><input value={C.price_prefix} onChange={(e) => setC({ price_prefix: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                    <Field label="ছাড়ের পরের শব্দ"><input value={C.discount_suffix} onChange={(e) => setC({ discount_suffix: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                  </div>
                  <Field label="হিরো কার্ডের নিচের লাইন"><input value={C.hero_note} onChange={(e) => setC({ hero_note: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                  <Field label="লাল অর্ডার বাটনের টেক্সট"><input value={C.red_cta_text} onChange={(e) => setC({ red_cta_text: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                  </EditorCard>
                  <EditorCard enabled={true} title="হিরো ইমেজের নিচের ছবি" description="হিরো অংশের নিচে এক বা একাধিক ছবি আপলোড করুন">
                  <div className="pt-3 border-t"><div className="font-semibold text-sm mb-2">অতিরিক্ত ইমেজ (হিরো ইমেজের নিচে)</div><ImageList items={C.gallery_images} onChange={(gallery_images) => setC({ gallery_images })} uploadImage={uploadImage} /></div>
                  </EditorCard>
                  <EditorCard enabled={true} title="ফ্রি গিফট সেকশন" description="গিফটের লেখা, ছবি ও পয়েন্ট সম্পাদনা করুন">
                  <div className="pt-3 border-t space-y-3">
                    <div className="font-semibold text-sm">ফ্রি গিফট সেকশন</div>
                    <Field label="উপরের লাল বাটনের টেক্সট"><input value={C.gift_cta_text} onChange={(e) => setC({ gift_cta_text: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                    <div className="grid grid-cols-2 gap-3"><Field label="টাইটেল (কালো অংশ)"><input value={C.gift_title_1} onChange={(e) => setC({ gift_title_1: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="টাইটেল (কমলা অংশ)"><input value={C.gift_title_2} onChange={(e) => setC({ gift_title_2: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field></div>
                    <Field label="সাব-টেক্সট"><input value={C.gift_subtitle} onChange={(e) => setC({ gift_subtitle: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field>
                    <Field label="গিফট ইমেজ"><input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const url = await uploadImage(f); if (url) setC({ gift_image: url }); }} /><input value={C.gift_image} onChange={(e) => setC({ gift_image: e.target.value })} placeholder="অথবা URL পেস্ট" className="w-full border rounded-lg px-3 py-2 text-sm mt-2" />{C.gift_image && <SafeImage src={C.gift_image} className="mt-2 w-full max-h-48 object-cover rounded" alt="" />}</Field>
                    <Field label="গিফট বুলেট পয়েন্ট (এক লাইনে একটি)"><textarea rows={4} value={C.gift_bullets.join("\n")} onChange={(e) => setC({ gift_bullets: e.target.value.split("\n").filter((x) => x.trim()) })} className="w-full border rounded-lg px-3 py-2 text-sm" /></Field>
                  </div>
                  </EditorCard>
                  <EditorCard enabled={true} title="বীজের তালিকা" description="বীজের নাম, পরিমাণ ও ছবি যোগ বা সম্পাদনা করুন">
                  <div className="pt-3 border-t space-y-3">
                    <div className="font-semibold text-sm">{editing.slug === "methi-mix" ? "মেথি মিক্সের ১৭টি উপাদান" : "বীজের তালিকা (টেবিল)"}</div>
                    <div className="grid grid-cols-2 gap-3"><Field label="ছোট হেডিং"><input value={C.seed_kicker} onChange={(e) => setC({ seed_kicker: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="বড় হেডিং"><input value={C.seed_title} onChange={(e) => setC({ seed_title: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="কলাম ১ নাম"><input value={C.seed_col_1} onChange={(e) => setC({ seed_col_1: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="কলাম ২ নাম"><input value={C.seed_col_2} onChange={(e) => setC({ seed_col_2: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field></div>
                    <p className="text-xs text-muted-foreground">নিচের + বোতামে নতুন বীজ যোগ করুন, ডিলিট আইকনে বাদ দিন। যত রো থাকবে, ল্যান্ডিং পেজে ঠিক তত লাইনই দেখাবে।</p>
                    <RepeatList<SeedRow> items={C.seed_table} onChange={(seed_table) => setC({ seed_table })} empty={{ name: "", qty: "", image: "" }} render={(s, upd) => (<div className="pr-6 space-y-2"><div className="grid grid-cols-2 gap-2"><input placeholder={editing.slug === "methi-mix" ? "উপাদানের নাম" : "বীজের নাম"} value={s.name} onChange={(e) => upd({ ...s, name: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" /><input placeholder="পরিমাণ" value={s.qty} onChange={(e) => upd({ ...s, qty: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" /></div><div className="flex items-center gap-2">{s.image ? <SafeImage src={s.image} alt={s.name} className="w-12 h-12 object-cover rounded-lg border" /> : <div className="w-12 h-12 rounded-lg border bg-muted flex items-center justify-center text-lg">🌱</div>}<input type="file" accept="image/*" onChange={async (ev) => { const fl = ev.target.files?.[0]; if (!fl) return; const url = await uploadImage(fl); if (url) upd({ ...s, image: url }); }} className="text-xs flex-1" />{s.image && <button type="button" onClick={() => upd({ ...s, image: "" })} className="text-xs text-destructive font-semibold">সরান</button>}</div></div>)} />
                  </div>
                  </EditorCard>
                  <EditorCard enabled={true} title="কাউন্টডাউন টাইমার" description="টাইমার দেখানো ও সময় নির্ধারণ করুন">
                  <div className="pt-3 border-t space-y-3"><label className="flex items-center gap-2 font-semibold text-sm"><input type="checkbox" checked={C.show_countdown !== false} onChange={(e) => setC({ show_countdown: e.target.checked })} />কাউন্টডাউন টাইমার দেখান</label><div className="grid grid-cols-2 gap-3"><Field label="টাইমারের টেক্সট"><input value={C.countdown_title} onChange={(e) => setC({ countdown_title: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="কত ঘণ্টা"><input type="number" min={1} value={C.countdown_hours} onChange={(e) => setC({ countdown_hours: Number(e.target.value) || 1 })} className="w-full border rounded-lg px-3 py-2" /></Field></div></div>
                  </EditorCard>
                  <EditorCard enabled={true} title="সেকশন হেডিং" description="বৈশিষ্ট্য, কেন কিনবেন, রিভিউ ও প্যাকেজের শিরোনাম">
                  <div className="pt-3 border-t space-y-3"><div className="font-semibold text-sm">সেকশন হেডিং</div><div className="grid grid-cols-2 gap-3"><Field label="বৈশিষ্ট্য — ছোট"><input value={C.features_kicker} onChange={(e) => setC({ features_kicker: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="বৈশিষ্ট্য — বড়"><input value={C.features_title} onChange={(e) => setC({ features_title: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="কেন কিনবেন — ছোট"><input value={C.why_kicker} onChange={(e) => setC({ why_kicker: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="কেন কিনবেন — বড়"><input value={C.why_title} onChange={(e) => setC({ why_title: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="রিভিউ — ছোট"><input value={C.reviews_kicker} onChange={(e) => setC({ reviews_kicker: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="রিভিউ — বড়"><input value={C.reviews_title} onChange={(e) => setC({ reviews_title: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="প্যাকেজ — ছোট"><input value={C.package_kicker} onChange={(e) => setC({ package_kicker: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="প্যাকেজ — বড়"><input value={C.package_title} onChange={(e) => setC({ package_title: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field></div></div>
                  </EditorCard>
                  <EditorCard enabled={true} title="চেকআউট ফর্মের লেখা" description="নাম, ফোন, ঠিকানা ও অর্ডার বাটনের লেবেল">
                  <div className="pt-3 border-t space-y-3"><div className="grid grid-cols-2 gap-3"><Field label="নামের লেবেল"><input value={C.name_label} onChange={(e) => setC({ name_label: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="ফোনের লেবেল"><input value={C.phone_label} onChange={(e) => setC({ phone_label: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="ঠিকানার লেবেল"><input value={C.address_label} onChange={(e) => setC({ address_label: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field><Field label="সাবমিট বাটন"><input value={C.submit_text} onChange={(e) => setC({ submit_text: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field></div><Field label="ফর্মের নিচের ছোট নোট"><input value={C.cod_note} onChange={(e) => setC({ cod_note: e.target.value })} className="w-full border rounded-lg px-3 py-2" /></Field></div>
                  </EditorCard>
                  <EditorCard enabled={true} title="কনটেন্ট রিসেট" description="এই ল্যান্ডিং পেজের অতিরিক্ত কনটেন্ট ডিফল্টে ফেরত নিন">
                  <button type="button" onClick={() => setEditing({ ...editing, planting_steps: { ...DEFAULT_CONTENT } })} className="text-xs underline text-muted-foreground">সব কনটেন্ট ডিফল্টে ফিরিয়ে নিন</button>
                  </EditorCard>
                  </>}
                </>
              )}
              {tab === "combo-offer" && C.template === "all-product" && (
                <>
                  <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-black text-slate-900">CTA Product Selection Popup</div>
                        <div className="mt-0.5 text-[11px] font-semibold leading-5 text-slate-600">ON থাকলে CTA চাপলে Product Selection Popup আসবে। OFF থাকলে CTA সরাসরি নিচের Checkout ফর্মে Scroll করবে।</div>
                      </div>
                      <button type="button" role="switch" aria-checked={C.product_selection_popup_enabled !== false} onClick={() => setC({ product_selection_popup_enabled: C.product_selection_popup_enabled === false })} className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors ${C.product_selection_popup_enabled !== false ? "bg-emerald-600" : "bg-slate-300"}`} title={C.product_selection_popup_enabled !== false ? "Popup চালু" : "Popup বন্ধ"}>
                        <span className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${C.product_selection_popup_enabled !== false ? "translate-x-5" : "translate-x-0"}`} />
                      </button>
                    </div>
                    <div className={`mt-2 text-[10px] font-bold ${C.product_selection_popup_enabled !== false ? "text-emerald-700" : "text-slate-500"}`}>{C.product_selection_popup_enabled !== false ? "বর্তমান: Popup ON" : "বর্তমান: Popup OFF"}</div>
                  </div>
                  <div className="space-y-2 pt-1">
                    {(C.combo_offers || []).map((item, index) => (
                      <div
                        key={index}
                        draggable
                        onDragStart={() => setComboDragIndex(index)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (comboDragIndex === null || comboDragIndex === index) return;
                          const list = [...(C.combo_offers || [])];
                          const [moved] = list.splice(comboDragIndex, 1);
                          list.splice(index, 0, moved);
                          setC({ combo_offers: list });
                          setComboDragIndex(index);
                          if (comboEditor !== null) {
                            if (comboEditor === comboDragIndex) setComboEditor(index);
                            else if (comboDragIndex < comboEditor && index >= comboEditor) setComboEditor(comboEditor - 1);
                            else if (comboDragIndex > comboEditor && index <= comboEditor) setComboEditor(comboEditor + 1);
                          }
                        }}
                        onDragEnd={() => setComboDragIndex(null)}
                        className={`group flex cursor-grab items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2 shadow-sm transition hover:border-emerald-200 hover:shadow-md active:cursor-grabbing ${comboDragIndex === index ? "opacity-60" : ""}`}
                      >
                        <div className="flex shrink-0 items-center gap-1.5">
                          <div className="grid h-8 w-5 place-items-center text-slate-400" title="চেপে ধরে টেনে সাজান">
                            <GripVertical className="h-4 w-4" />
                          </div>
                          <div className="h-11 w-11 overflow-hidden rounded-lg border bg-slate-50">
                          {item.image ? (
                            <SafeImage src={item.image} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <div className="grid h-full w-full place-items-center text-[10px] font-bold text-slate-400">IMG</div>
                          )}
                          </div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-black text-slate-900">{item.name || "নাম নেই"}</div>
                          <div className="mt-0.5 flex items-center gap-2 text-[10px] font-medium text-slate-500">
                            <span>{item.quantity || "১ পিস"}</span>
                            <span>•</span>
                            <span>{Number(item.delivery_fee) === 0 ? "ফ্রি ডেলিভারি" : `ডেলিভারি ৳${item.delivery_fee ?? 70}`}</span>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="text-sm font-black text-emerald-700">৳{item.price || 0}</div>
                          {item.old_price ? <div className="text-[10px] text-slate-400 line-through">৳{item.old_price}</div> : null}
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={item.is_active !== false}
                          onClick={() => setC({ combo_offers: (C.combo_offers || []).map((offer, i) => i === index ? { ...offer, is_active: offer.is_active === false } : offer) })}
                          className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors ${item.is_active !== false ? "bg-emerald-600" : "bg-slate-300"}`}
                          title={item.is_active !== false ? "Landing page-এ দেখানো হচ্ছে — বন্ধ করতে চাপুন" : "Landing page-এ দেখানো হচ্ছে না — চালু করতে চাপুন"}
                        >
                          <span className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${item.is_active !== false ? "translate-x-5" : "translate-x-0"}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setComboEditor(index)}
                          className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700"
                          title="এডিট / ভিউ"
                        >
                          <Edit className="mr-1 inline h-3.5 w-3.5" />এডিট / ভিউ
                        </button>
                        <button
                          type="button"
                          onClick={() => setC({ combo_offers: (C.combo_offers || []).filter((_, i) => i !== index) })}
                          className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                          title="ডিলিট"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}

                    <button
                      type="button"
                      onClick={() => {
                        const next = [...(C.combo_offers || []), { name: "", price: 0, old_price: undefined, image: "", delivery_fee: 70, quantity: "১ পিস" }];
                        setC({ combo_offers: next });
                        setComboEditor(next.length - 1);
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-emerald-200 py-2.5 text-sm font-black text-emerald-700 transition hover:bg-emerald-50"
                    >
                      <Plus className="h-4 w-4" /> Combo Offer যোগ করুন
                    </button>
                  </div>

                  {comboEditor !== null && C.combo_offers?.[comboEditor] && (
                    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-3" onClick={() => setComboEditor(null)}>
                      <div className="w-full max-w-lg overflow-hidden rounded-2xl border bg-card shadow-2xl" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between border-b bg-gradient-to-r from-emerald-50 to-white px-4 py-3">
                          <div>
                            <div className="text-sm font-black text-slate-900">Combo Offer এডিট</div>
                            <div className="text-[11px] text-slate-500">নাম, ইমেজ, দাম, পরিমাণ ও ডেলিভারি চার্জ</div>
                          </div>
                          <button type="button" onClick={() => setComboEditor(null)} className="rounded-lg p-1.5 hover:bg-slate-100">
                            <X className="h-5 w-5" />
                          </button>
                        </div>

                        {(() => {
                          const item = C.combo_offers![comboEditor];
                          const update = (patch: Partial<ComboOffer>) => {
                            const list = [...(C.combo_offers || [])];
                            list[comboEditor] = { ...list[comboEditor], ...patch };
                            setC({ combo_offers: list });
                          };
                          return (
                            <div className="max-h-[70vh] space-y-4 overflow-y-auto p-4">
                              <div className="grid grid-cols-[88px_1fr] gap-3">
                                <div className="h-[88px] w-[88px] overflow-hidden rounded-xl border bg-slate-50">
                                  {item.image ? <SafeImage src={item.image} alt="" className="h-full w-full object-cover" /> : <div className="grid h-full place-items-center text-xs text-slate-400">No image</div>}
                                </div>
                                <div className="space-y-2">
                                  <Field label="প্রডাক্টের নাম">
                                    <input value={item.name} onChange={(e) => update({ name: e.target.value })} placeholder="যেমন: ২৪ প্রকার সবজির বীজ কম্বো" className="w-full rounded-xl border px-3 py-2.5 font-semibold" />
                                  </Field>
                                  <div className="flex gap-2">
                                    <label className="flex-1 rounded-lg border bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-600 cursor-pointer">
                                      <span className="block">ইমেজ আপলোড</span>
                                      <input type="file" accept="image/*" className="mt-1 w-full text-[10px]" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const url = await uploadImage(f); if (url) update({ image: url }); }} />
                                    </label>
                                    <input value={item.image ?? ""} onChange={(e) => update({ image: e.target.value })} placeholder="Image URL" className="flex-1 rounded-lg border px-2.5 py-2 text-xs" />
                                  </div>
                                </div>
                              </div>

                              <div className="grid grid-cols-2 gap-2.5">
                                <Field label="প্রডাক্ট প্রাইজ (৳)">
                                  <input type="number" min={0} value={item.price} onChange={(e) => update({ price: Math.max(0, Number(e.target.value) || 0) })} className="w-full rounded-xl border px-3 py-2.5 font-black" />
                                </Field>
                                <Field label="আগের দাম (৳) — optional">
                                  <input type="number" min={0} value={item.old_price ?? ""} onChange={(e) => update({ old_price: e.target.value ? Math.max(0, Number(e.target.value)) : undefined })} className="w-full rounded-xl border px-3 py-2.5" />
                                </Field>
                                <Field label="পরিমাণ / পিস">
                                  <input value={item.quantity ?? ""} onChange={(e) => update({ quantity: e.target.value })} placeholder="১ পিস / ৫ পিস / ১ প্যাক" className="w-full rounded-xl border px-3 py-2.5 font-semibold" />
                                </Field>
                                <Field label="ডেলিভারি চার্জ (৳)">
                                  <input type="number" min={0} value={item.delivery_fee ?? 70} onChange={(e) => update({ delivery_fee: Math.max(0, Number(e.target.value) || 0) })} className="w-full rounded-xl border px-3 py-2.5 font-semibold" />
                                </Field>
                              </div>

                              <label className="flex items-center gap-2 rounded-xl border bg-slate-50 px-3 py-2.5 text-xs font-semibold">
                                <input type="checkbox" checked={Number(item.delivery_fee) === 0} onChange={(e) => update({ delivery_fee: e.target.checked ? 0 : 70 })} />
                                ফ্রি ডেলিভারি
                              </label>

                              <div className="flex justify-between gap-2 border-t pt-3">
                                <button type="button" onClick={() => { setC({ combo_offers: (C.combo_offers || []).filter((_, i) => i !== comboEditor) }); setComboEditor(null); }} className="rounded-lg px-3 py-2 text-xs font-bold text-red-600 hover:bg-red-50">
                                  <Trash2 className="mr-1 inline h-3.5 w-3.5" /> ডিলিট
                                </button>
                                <button type="button" onClick={() => setComboEditor(null)} className="rounded-lg bg-brand px-4 py-2 text-xs font-black text-white">সম্পন্ন</button>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  )}
                </>
              )}

              {tab === "products" && (
                <>
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3">
                    <div className="mb-2">
                      <div className="text-sm font-black text-slate-900">প্রডাক্ট</div>
                      <div className="text-[11px] text-slate-500">{C.template === "all-product" ? "☷ ধরে টেনে প্রডাক্টের ক্রম সাজান। পরিবর্তনটি সংরক্ষণ করলে Landing Page-এ একই ক্রমে দেখাবে। বিস্তারিত পরিবর্তনে এডিট / ভিউ চাপুন।" : "সাধারণ অবস্থায় শুধু প্রডাক্টের নাম, ইমেজ ও দাম দেখাবে। বিস্তারিত পরিবর্তন করতে এডিট / ভিউ চাপুন।"}</div>
                    </div>
                    {editing.slug === "methi-mix" && (editing.addons || []).length > 0 && (
                      <button type="button" onClick={() => setProductEditor(0)} className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-white px-3 py-2.5 text-sm font-black text-emerald-800 hover:bg-emerald-50">
                        <Edit className="h-4 w-4" /> মেথি মিক্স প্রডাক্ট এডিট করুন
                      </button>
                    )}
                    <div className="space-y-1.5">
                      {(editing.addons || []).map((item, index) => (
                        <div
                          key={`${item.product_id || item.name}-${index}`}
                          draggable={C.template === "all-product"}
                          onDragStart={() => C.template === "all-product" && setProductDragIndex(index)}
                          onDragOver={(e) => {
                            if (C.template !== "all-product") return;
                            e.preventDefault();
                            if (productDragIndex === null || productDragIndex === index) return;
                            const list = [...(editing.addons || [])];
                            const [moved] = list.splice(productDragIndex, 1);
                            list.splice(index, 0, moved);
                            set({ addons: list });
                            setProductDragIndex(index);
                            if (productEditor !== null && productEditor !== "main") {
                              if (productEditor === productDragIndex) setProductEditor(index);
                              else if (productDragIndex < productEditor && index >= productEditor) setProductEditor(productEditor - 1);
                              else if (productDragIndex > productEditor && index <= productEditor) setProductEditor(productEditor + 1);
                            }
                          }}
                          onDragEnd={() => setProductDragIndex(null)}
                          className={`flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2 shadow-sm ${C.template === "all-product" ? "cursor-grab active:cursor-grabbing" : ""} ${productDragIndex === index ? "opacity-60" : ""}`}
                        >
                          {C.template === "all-product" && <div className="grid h-8 w-5 shrink-0 place-items-center text-slate-400" title="চেপে ধরে টেনে প্রডাক্টের ক্রম পরিবর্তন করুন"><GripVertical className="h-4 w-4" /></div>}
                          <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border bg-slate-50">{item.image ? <SafeImage src={item.image} alt="" className="h-full w-full object-cover" /> : <div className="grid h-full w-full place-items-center text-[10px] font-bold text-slate-400">IMG</div>}</div>
                          <div className="min-w-0 flex-1"><div className="truncate text-sm font-black text-slate-900">{item.name || "নাম নেই"}</div><div className="text-[10px] text-slate-500">অতিরিক্ত প্যাকেজ</div></div>
                          <div className="shrink-0 text-sm font-black text-emerald-700">৳{item.price || 0}</div>
                          <button type="button" onClick={() => setProductEditor(index)} className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700"><Edit className="mr-1 inline h-3.5 w-3.5" />এডিট / ভিউ</button>
                          <button type="button" onClick={() => set({ addons: (editing.addons || []).filter((_, i) => i !== index) })} className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                          {C.template === "all-product" && <button type="button" onClick={() => void duplicateAddon(index, item)} className="basis-full flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-emerald-200 bg-emerald-50/60 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:border-emerald-400 hover:bg-emerald-50"><Copy className="h-3.5 w-3.5" />ডুপ্লিকেট করুন</button>}
                        </div>
                      ))}
                    </div>
                    <button type="button" onClick={() => { const list=[...(editing.addons||[]), {name:"",price:0,delivery_fee:70}]; set({addons:list}); setProductEditor(list.length-1); }} className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-200 py-2.5 text-sm font-black text-slate-700 hover:bg-slate-50"><Plus className="h-4 w-4" />অতিরিক্ত প্রডাক্ট যোগ করুন</button>
                  </div>

                  {productEditor !== null && (
                    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-3" onClick={() => setProductEditor(null)}>
                      <div className="w-full max-w-lg overflow-hidden rounded-2xl border bg-card shadow-2xl" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between border-b bg-gradient-to-r from-emerald-50 to-white px-4 py-3">
                          <div><div className="text-sm font-black text-slate-900">{productEditor === "main" ? "মেইন প্রডাক্ট এডিট" : "প্রডাক্ট এডিট"}</div><div className="text-[11px] text-slate-500">প্রডাক্ট, ইমেজ, দাম ও ডেলিভারি সেটিংস</div></div>
                          <button type="button" onClick={() => setProductEditor(null)} className="rounded-lg p-1.5 hover:bg-slate-100"><X className="h-5 w-5" /></button>
                        </div>
                        {productEditor === "main" ? (
                          <div className="max-h-[70vh] space-y-4 overflow-y-auto p-4">
                            <Field label="মেইন প্রডাক্ট নির্বাচন"><div className="flex gap-2"><ProductPicker products={products} value={editing.product_id} onChange={(id) => { set({ product_id: id }); const selected = products?.find(p => p.id === id); if (id && selected) setProductSectionDrafts(prev => ({ ...prev, [id]: selected.display_section ?? "landing" })); }} placeholder="— প্রডাক্ট নির্বাচন করুন —" size="md" /><button type="button" onClick={() => setCreateProductFor("main")} className="shrink-0 rounded-lg border-2 border-brand px-3 py-2 text-sm font-semibold text-brand flex items-center gap-1"><PackagePlus className="h-4 w-4" />নতুন</button></div></Field>
                            {selectedMainProduct && (
                              <div className="space-y-3 rounded-xl border bg-slate-50 p-3">
                                <Field label="প্রডাক্ট সেকশন">
                                  <select
                                    value={productSectionDrafts[selectedMainProduct.id] ?? selectedMainProduct.display_section ?? "landing"}
                                    onChange={e => {
                                      const section = e.target.value === "home" ? "home" : "landing";
                                      setProductSectionDrafts(prev => ({ ...prev, [selectedMainProduct.id]: section }));
                                    }}
                                    className="w-full rounded-lg border bg-white px-3 py-2 text-sm"
                                  >
                                    <option value="landing">Landing Page Product</option>
                                    <option value="home">Home Page Product</option>
                                  </select>
                                </Field>
                                <div className="flex items-center gap-3">
                                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border bg-white">
                                    {selectedMainProduct.images?.[0] ? <SafeImage src={selectedMainProduct.images[0]} alt="" className="h-full w-full object-cover" /> : <div className="grid h-full place-items-center text-xs text-slate-400">IMG</div>}
                                  </div>
                                  <div>
                                    <div className="text-sm font-black">{selectedMainProduct.name}</div>
                                    <div className="text-xs text-slate-500 mt-1">বর্তমান দাম: ৳{selectedMainProduct.sale_price ?? selectedMainProduct.price}</div>
                                    <Field label="প্রডাক্ট কস্ট (৳)">
                                      <input type="number" min={0} value={productCostDrafts[selectedMainProduct.id] ?? Number(selectedMainProduct.cost ?? 0)} onChange={e => setProductCostDrafts(prev => ({ ...prev, [selectedMainProduct.id]: Math.max(0, Number(e.target.value) || 0) }))} className="mt-1 w-36 rounded-lg border bg-white px-2.5 py-2 text-sm font-bold" />
                                    </Field>
                                  </div>
                                </div>
                              </div>
                            )}
                            <Field label="মেইন প্রডাক্টের ডেলিভারি চার্জ (৳)"><div className="flex items-center gap-2"><input type="number" min={0} value={editing.main_delivery_fee??70} onChange={e=>set({main_delivery_fee:Math.max(0,Number(e.target.value)||0)})} className="flex-1 rounded-xl border px-3 py-2.5 font-semibold"/><label className="flex items-center gap-1.5 rounded-lg border bg-slate-50 px-3 py-2 text-sm font-semibold"><input type="checkbox" checked={Number(editing.main_delivery_fee)===0} onChange={e=>set({main_delivery_fee:e.target.checked?0:70})}/>ফ্রি</label></div></Field>
                            <div className="flex justify-end border-t pt-3"><button type="button" onClick={()=>setProductEditor(null)} className="rounded-lg bg-brand px-4 py-2 text-xs font-black text-white">সম্পন্ন</button></div>
                          </div>
                        ) : (() => {
                          const index=typeof productEditor==="number"?productEditor:-1; const item=(editing.addons||[])[index]; if(!item) return null;
                          const update=(patch:Partial<Addon>)=>{const list=[...(editing.addons||[])]; list[index]={...list[index],...patch}; set({addons:list,...(editing.slug === "methi-mix" && index === 0 && typeof patch.price === "number" ? {sale_price:patch.price} : {})});};
                          return <div className="max-h-[70vh] space-y-4 overflow-y-auto p-4">
                            <Field label="প্রডাক্ট নির্বাচন"><div className="flex gap-2"><ProductPicker products={products} value={item.product_id??null} onChange={pid=>{const p=products?.find(x=>x.id===pid); update(p?{product_id:p.id,name:p.name,price:p.sale_price??p.price,image:p.images?.[0],cost:Number(p.cost??0)}:{product_id:undefined,cost:undefined}); if(pid&&p)setProductSectionDrafts(prev=>({...prev,[pid]:p.display_section??"landing"}));}} placeholder="— Existing প্রডাক্ট —"/><button type="button" onClick={()=>setCreateProductFor(index)} className="shrink-0 rounded-lg border-2 border-brand px-3 py-2 text-sm font-semibold text-brand flex items-center gap-1"><PackagePlus className="h-4 w-4"/>নতুন</button></div></Field>
                            <Field label="প্রডাক্ট সেকশন"><select value={item.product_id ? (productSectionDrafts[item.product_id] ?? products?.find(p=>p.id===item.product_id)?.display_section ?? "landing") : "landing"} onChange={e=>{if(item.product_id){const section=e.target.value==="home"?"home":"landing";setProductSectionDrafts(prev=>({...prev,[item.product_id!]:section}));}}} disabled={!item.product_id} className="w-full rounded-lg border bg-white px-3 py-2 text-sm disabled:opacity-60"><option value="landing">Landing Page Product</option><option value="home">Home Page Product</option></select></Field><div className="grid grid-cols-[88px_1fr] gap-3"><div className="h-[88px] w-[88px] overflow-hidden rounded-xl border bg-slate-50">{item.image?<SafeImage src={item.image} alt="" className="h-full w-full object-cover"/>:<div className="grid h-full place-items-center text-xs text-slate-400">No image</div>}</div><Field label="প্রডাক্টের নাম"><input value={item.name} onChange={e=>update({name:e.target.value})} className="w-full rounded-xl border px-3 py-2.5 font-semibold"/></Field><Field label="প্রডাক্ট ইমেজ"><input type="file" accept="image/*" onChange={async e=>{const f=e.target.files?.[0];if(!f)return;const url=await uploadImage(f);if(url)update({image:url});e.target.value="";}} className="w-full rounded-xl border px-3 py-2 text-sm"/><input value={item.image??""} onChange={e=>update({image:e.target.value||undefined})} placeholder="অথবা Image URL পেস্ট" className="mt-2 w-full rounded-xl border px-3 py-2 text-xs"/>{item.image&&<SafeImage src={item.image} alt="" className="mt-2 h-20 w-20 rounded-xl border object-cover"/>}</Field></div>
                            <Field label="প্রডাক্ট কস্ট (৳)"><input type="number" min={0} value={item.cost ?? Number(products?.find(p=>p.id===item.product_id)?.cost ?? 0)} onChange={e=>update({cost:Math.max(0,Number(e.target.value)||0)})} className="w-full rounded-xl border px-3 py-2.5 font-bold"/></Field><div className="grid grid-cols-2 gap-2.5"><Field label="দাম (৳)"><input type="number" min={0} value={item.price} onChange={e=>update({price:Math.max(0,Number(e.target.value)||0)})} className="w-full rounded-xl border px-3 py-2.5 font-black"/></Field><Field label="পুরোনো দাম (৳)"><input type="number" min={0} value={item.old_price??""} onChange={e=>update({old_price:e.target.value?Number(e.target.value):undefined})} className="w-full rounded-xl border px-3 py-2.5"/></Field><Field label="ব্যাজ"><input value={item.badge??""} onChange={e=>update({badge:e.target.value||undefined})} className="w-full rounded-xl border px-3 py-2.5"/></Field><Field label="ডেলিভারি চার্জ (৳)"><input type="number" min={0} value={item.delivery_fee??70} onChange={e=>update({delivery_fee:Math.max(0,Number(e.target.value)||0)})} className="w-full rounded-xl border px-3 py-2.5"/></Field></div>
                            <label className="flex items-center gap-2 rounded-xl border bg-slate-50 px-3 py-2.5 text-xs font-semibold"><input type="checkbox" checked={Number(item.delivery_fee)===0} onChange={e=>update({delivery_fee:e.target.checked?0:70})}/>ফ্রি ডেলিভারি</label>
                            <div className="flex justify-between border-t pt-3"><button type="button" onClick={()=>{set({addons:(editing.addons||[]).filter((_,i)=>i!==index)});setProductEditor(null)}} className="rounded-lg px-3 py-2 text-xs font-bold text-red-600 hover:bg-red-50"><Trash2 className="mr-1 inline h-3.5 w-3.5"/>ডিলিট</button><button type="button" onClick={()=>setProductEditor(null)} className="rounded-lg bg-brand px-4 py-2 text-xs font-black text-white">সম্পন্ন</button></div>
                          </div>;
                        })()}
                      </div>
                    </div>
                  )}
                </>
              )}

            </div>

            <div className="p-4 border-t flex gap-2 justify-end"><button onClick={() => setEditing(null)} className="px-4 py-2 border rounded-lg">ক্যান্সেল</button><button onClick={save} className="px-4 py-2 bg-brand text-white rounded-lg font-semibold">সংরক্ষণ</button></div>
          </div>
        </div>
      )}

      {createProductFor !== null && editing && (
        <QuickCreateProduct categories={categories ?? []} onClose={() => setCreateProductFor(null)} onCreate={async (data) => { const p = await quickCreateProduct(data); if (!p) return; if (createProductFor === "main") { set({ product_id: p.id }); } else { const idx = createProductFor; const list = [...(editing.addons || [])]; list[idx] = { ...list[idx], product_id: p.id, name: p.name, price: p.sale_price ?? p.price, image: p.images?.[0] }; set({ addons: list }); } setCreateProductFor(null); }} uploadImage={uploadImage} />
      )}
    </AdminLayout>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <div><div className="text-sm font-semibold mb-1.5">{label}</div>{children}</div>; }

function RepeatList<T>({ items, onChange, empty, render }: { items: T[]; onChange: (next: T[]) => void; empty: T; render: (item: T, update: (v: T) => void, idx: number) => React.ReactNode; }) {
  return <div className="space-y-2">{items.map((item, i) => <div key={i} className="border rounded-lg p-3 bg-muted/30 relative"><button onClick={() => onChange(items.filter((_, j) => j !== i))} className="absolute top-2 right-2 text-destructive"><Trash2 className="w-4 h-4" /></button>{render(item, (v) => onChange(items.map((it, j) => (j === i ? v : it))), i)}</div>)}<button onClick={() => onChange([...items, { ...empty }])} className="w-full border-2 border-dashed rounded-lg py-2 text-sm font-semibold text-brand hover:bg-brand/5 flex items-center justify-center gap-1"><Plus className="w-4 h-4" /> যোগ করুন</button></div>;
}

function QuickCreateProduct({ categories, onClose, onCreate, uploadImage }: { categories: { id: string; name: string }[]; onClose: () => void; onCreate: (data: { name: string; price: number; category_id?: string; image?: string; display_section: "home" | "landing" }) => Promise<void>; uploadImage: (f: File) => Promise<string | null>; }) {
  const [name, setName] = useState(""); const [price, setPrice] = useState<number>(199); const [categoryId, setCategoryId] = useState<string>(""); const [image, setImage] = useState<string>(""); const [displaySection, setDisplaySection] = useState<"home" | "landing">("landing"); const [busy, setBusy] = useState(false);
  return <div className="fixed inset-0 bg-black/60 z-[60] flex items-center justify-center p-3" onClick={onClose}><div className="bg-card rounded-xl max-w-md w-full overflow-hidden" onClick={(e) => e.stopPropagation()}><div className="p-4 border-b flex justify-between items-center"><div className="font-bold">নতুন প্রোডাক্ট তৈরি করুন</div><button onClick={onClose}><X className="w-5 h-5" /></button></div><div className="p-4 space-y-3"><div className="text-xs text-muted-foreground">এই প্রোডাক্ট মেইন সাইটেও যুক্ত হবে যাতে অর্ডার আসলে দেখায়।</div><input value={name} onChange={(e) => setName(e.target.value)} placeholder="প্রোডাক্টের নাম *" className="w-full border rounded-lg px-3 py-2" /><input type="number" value={price} onChange={(e) => setPrice(Number(e.target.value))} placeholder="দাম (৳) *" className="w-full border rounded-lg px-3 py-2" /><select value={displaySection} onChange={(e) => setDisplaySection(e.target.value as "home" | "landing")} className="w-full border rounded-lg px-3 py-2"><option value="home">Home Page Product</option><option value="landing">Landing Page Product</option></select><select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="w-full border rounded-lg px-3 py-2"><option value="">— ক্যাটাগরি (optional) —</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select><div><input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const url = await uploadImage(f); if (url) setImage(url); }} className="text-sm" />{image && <SafeImage src={image} alt="" className="mt-2 w-24 h-24 object-cover rounded-lg" />}</div></div><div className="p-4 border-t flex gap-2 justify-end"><button onClick={onClose} className="px-4 py-2 border rounded-lg">ক্যান্সেল</button><button disabled={busy || !name || !price} onClick={async () => { setBusy(true); await onCreate({ name, price, category_id: categoryId || undefined, image: image || undefined, display_section: displaySection }); setBusy(false); }} className="px-4 py-2 bg-brand text-white rounded-lg font-semibold disabled:opacity-60">{busy ? "তৈরি হচ্ছে..." : "তৈরি করুন"}</button></div></div></div>;
}

function ImageList({ items, onChange, uploadImage }: { items: string[]; onChange: (next: string[]) => void; uploadImage: (f: File) => Promise<string | null>; }) {
  return <div className="space-y-2">{items.map((url, i) => <div key={url + i} className="flex items-center gap-2 border rounded-lg p-2 bg-muted/30"><SafeImage src={url} alt="" className="w-14 h-14 rounded object-cover shrink-0" /><input value={url} onChange={(e) => onChange(items.map((it, j) => (j === i ? e.target.value : it)))} className="flex-1 border rounded-lg px-2 py-1.5 text-xs" /><button type="button" onClick={() => onChange(items.filter((_, j) => j !== i))} className="text-destructive"><Trash2 className="w-4 h-4" /></button></div>)}<label className="w-full border-2 border-dashed rounded-lg py-2 text-sm font-semibold text-brand hover:bg-brand/5 flex items-center justify-center gap-1 cursor-pointer"><Plus className="w-4 h-4" /> ইমেজ আপলোড<input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const url = await uploadImage(f); if (url) onChange([...items, url]); e.target.value = ""; }} /></label></div>;
}