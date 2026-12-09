import { createFileRoute, useSearch, Link } from "@tanstack/react-router";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Apple, Flower2, Leaf, Shovel, ShoppingBag, Sparkles, Sprout, Wheat, Wrench } from "lucide-react";
import { SiteLayout } from "@/components/layout/SiteLayout";
import { ProductCard, type Product } from "@/components/shop/ProductCard";
import { publicSupabase } from "@/lib/personal-supabase/client";
import { trackSearch } from "@/lib/fbq";

export const Route = createFileRoute("/shop")({
  head: () => ({
    meta: [
      { title: "শপ — সব বীজ, গার্ডেন টুলস ও সার | Sheikh Seeds" },
      { name: "description", content: "Sheikh Seeds শপ — সবজি, ফল ও ফুলের অরিজিনাল বীজ, গার্ডেন টুলস, সার ও কীটনাশকের সম্পূর্ণ কালেকশন। সারাদেশে ক্যাশ অন ডেলিভারি।" },
      { property: "og:title", content: "শপ — সব বীজ, গার্ডেন টুলস ও সার | Sheikh Seeds" },
      { property: "og:description", content: "অরিজিনাল বীজ, টুলস ও সারের সম্পূর্ণ কালেকশন।" },
      { property: "og:url", content: "https://sheikhseeds.com/shop" },
    ],
    links: [{ rel: "canonical", href: "https://sheikhseeds.com/shop" }],
  }),
  validateSearch: (s: Record<string, unknown>): { q?: string; cat?: string } => ({ q: typeof s.q === "string" ? s.q : undefined, cat: typeof s.cat === "string" ? s.cat : undefined }),
  loaderDeps: ({ search }: { search: { q?: string; cat?: string } }) => ({ q: search.q, cat: search.cat }),
  // Resolve the listing on the server so the grid arrives with the HTML.
  loader: async ({ deps, context }: { deps: { q?: string; cat?: string }; context: unknown }) => {
    const queryClient = (context as { queryClient?: import("@tanstack/react-query").QueryClient }).queryClient;
    if (!queryClient) return null;
    await Promise.all([
      queryClient.ensureQueryData(shopCategoriesOptions()),
      queryClient.ensureQueryData(shopProductsOptions(deps.q, deps.cat)),
    ]);
    return null;
  },
  component: Shop,
});

type ShopCategory = { id: string; name: string; slug: string; parent_id: string | null; display_order: number };

const shopCategoriesOptions = () => queryOptions({
  queryKey: ["shop-categories"],
  staleTime: 10 * 60_000,
  queryFn: async () => {
    const { data, error } = await (publicSupabase.from("categories") as any).select("id,name,slug,parent_id,display_order").order("display_order").order("created_at").limit(100);
    if (error) throw error;
    return (data ?? []) as ShopCategory[];
  },
});

const shopProductsOptions = (q?: string, cat?: string) => queryOptions({
  queryKey: ["shop-products", q, cat],
  // Keep hydrated SSR catalog data stable; refresh only when invalidated or stale.
  staleTime: 30_000,
  refetchOnMount: true,
  queryFn: async () => {
    let categoryIds: string[] | null = null;
    if (cat) {
      const { data: selected, error: selectedError } = await (publicSupabase.from("categories") as any).select("id").eq("slug", cat).maybeSingle();
      if (selectedError) throw selectedError;
      if (!selected?.id) return [] as Product[];
      const { data: children, error: childError } = await (publicSupabase.from("categories") as any).select("id").eq("parent_id", selected.id);
      if (childError) throw childError;
      categoryIds = [selected.id, ...((children ?? []) as Array<{ id: string }>).map((c) => c.id)];
    }
    let query = publicSupabase.from("products").select("id,name,slug,price,sale_price,images,stock,short_description,description,category_id,sort_order,created_at").eq("is_active", true).eq("is_offer", false).eq("is_archived", false).eq("display_section", "home");
    if (categoryIds) query = query.in("category_id", categoryIds);
    if (q) query = query.ilike("name", `%${q}%`);
    const [{ data, error }, { data: categoryRows, error: categoryError }] = await Promise.all([
      query.order("created_at", { ascending: false }),
      (publicSupabase.from("categories") as any).select("id,parent_id,display_order").limit(100),
    ]);
    if (error) throw error;
    if (categoryError) throw categoryError;
    const categoryMap = new Map((categoryRows ?? []).map((c: { id: string; parent_id: string | null; display_order: number }) => [c.id, c]));
    const roots = (categoryRows ?? []).filter((c: { parent_id: string | null }) => !c.parent_id).sort((a: any, b: any) => a.display_order - b.display_order);
    const rootPosition = new Map(roots.map((c: any, index: number) => [c.id, index]));
    const subPosition = new Map((categoryRows ?? []).filter((c: { parent_id: string | null }) => Boolean(c.parent_id)).map((c: any) => [c.id, c.display_order]));
    const ordered = (data ?? []).slice().sort((a: any, b: any) => {
      const ac = a.category_id ? categoryMap.get(a.category_id) : null;
      const bc = b.category_id ? categoryMap.get(b.category_id) : null;
      const ar = ac?.parent_id ? categoryMap.get(ac.parent_id) : ac;
      const br = bc?.parent_id ? categoryMap.get(bc.parent_id) : bc;
      const aRoot = ar ? (rootPosition.get(ar.id) ?? 9999) : 9999;
      const bRoot = br ? (rootPosition.get(br.id) ?? 9999) : 9999;
      if (aRoot !== bRoot) return aRoot - bRoot;
      const aSub = ac?.parent_id ? (subPosition.get(ac.id) ?? 9999) : -1;
      const bSub = bc?.parent_id ? (subPosition.get(bc.id) ?? 9999) : -1;
      if (aSub !== bSub) return aSub - bSub;
      const ao = a.sort_order == null ? Number.MAX_SAFE_INTEGER : Number(a.sort_order);
      const bo = b.sort_order == null ? Number.MAX_SAFE_INTEGER : Number(b.sort_order);
      if (ao !== bo) return ao - bo;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
    return ordered as unknown as Product[];
  },
});
const categoryIcons = [Sprout, Wrench, Wheat, Flower2, Leaf, Apple, Shovel, Sparkles];

function getCategoryIcon(name: string, index: number) {
  const n = name.toLowerCase();
  if (n.includes("বীজ") || n.includes("seed")) return Sprout;
  if (n.includes("টুল") || n.includes("tool") || n.includes("সরঞ্জাম")) return Wrench;
  if (n.includes("সার") || n.includes("fertil")) return Wheat;
  if (n.includes("ফুল") || n.includes("flower")) return Flower2;
  if (n.includes("কীট") || n.includes("পেস্ট") || n.includes("pest")) return Sparkles;
  return categoryIcons[index % categoryIcons.length];
}

function Shop() {
  const { q, cat } = useSearch({ from: "/shop" });
  const lastSearch = useRef("");

  useEffect(() => {
    const term = q?.trim() ?? "";
    if (term && term !== lastSearch.current) { lastSearch.current = term; trackSearch(term); }
  }, [q]);

  const { data: categories = [] } = useQuery(shopCategoriesOptions());
  const { data: products = [] } = useQuery(shopProductsOptions(q, cat));

  const activeCat = categories.find((c) => c.slug === cat);
  const heading = q ? `"${q}" এর ফলাফল` : activeCat ? activeCat.name : "সকল পণ্য";

  return (
    <SiteLayout>
      <style>{`
        @keyframes shopHeaderGlow { 0%,100%{opacity:.55;transform:scaleX(.72)} 50%{opacity:1;transform:scaleX(1)} }
        @keyframes shopHeaderShine { 0%{transform:translateX(-130%)} 55%,100%{transform:translateX(130%)} }
        @keyframes shopTabFloat { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-1px)} }
        @keyframes shopTabPulse { 0%,100%{box-shadow:0 0 0 0 rgba(22,163,74,0)} 50%{box-shadow:0 0 0 4px rgba(22,163,74,.08)} }
        @keyframes shopReveal { from{opacity:0;transform:translateY(10px) scale(.985)} to{opacity:1;transform:none} }
        .shop-header-glow { animation:shopHeaderGlow 3.2s ease-in-out infinite; }
        .shop-header-shine { animation:shopHeaderShine 4.8s cubic-bezier(.4,0,.2,1) infinite; }
        .shop-tab-float { animation:shopTabFloat 3.8s ease-in-out infinite; }
        .shop-tab-pulse { animation:shopTabPulse 2.8s ease-in-out infinite; }
        .shop-product-reveal { animation:shopReveal .48s cubic-bezier(.22,1,.36,1) both; }
        @media (prefers-reduced-motion:reduce){.shop-header-glow,.shop-header-shine,.shop-tab-float,.shop-tab-pulse,.shop-product-reveal{animation:none!important}}
      `}</style>

      <main className="container mx-auto px-2.5 py-2.5 sm:px-4 sm:py-4 pb-5">
        <section className="mb-3 sm:mb-4">
          <div className="relative overflow-hidden rounded-2xl border border-emerald-200/80 bg-[linear-gradient(125deg,#f0fdf7_0%,#ffffff_52%,#ecfdf5_100%)] px-4 py-4 shadow-[0_10px_28px_-22px_rgba(6,95,70,.42)] sm:px-5 sm:py-4.5">
            <div className="pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-emerald-200/25 blur-2xl" />
            <div className="relative">
              <div className="mb-3 flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-sm shadow-emerald-900/15">
                  <ShoppingBag className="h-[17px] w-[17px]" />
                </span>
                <div>
                  <h1 className="font-['Hind_Siliguri','Noto_Sans_Bengali',sans-serif] text-[17px] font-bold leading-tight tracking-[-.02em] text-emerald-950 sm:text-[19px]">বিশেষ কেনাকাটার উপহার</h1>
                  <p className="mt-0.5 font-['Hind_Siliguri','Noto_Sans_Bengali',sans-serif] text-[11px] font-medium tracking-wide text-emerald-800/75 sm:text-xs">আপনার কেনাকাটায় থাকছে বাড়তি উপহার</p>
                </div>
              </div>
              <div className="space-y-2.5 font-['Hind_Siliguri','Noto_Sans_Bengali',sans-serif]">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-emerald-700/10 text-[12px] font-bold text-emerald-800">১</span>
                  <p className="text-[13px] font-medium leading-[1.65] text-slate-700 sm:text-[14px]"><strong className="font-bold text-emerald-900">৳৫০০ বা তার বেশি কেনাকাটায়</strong> ডেলিভারি চার্জ ফ্রি, সঙ্গে ১ প্যাকেট বীজ উপহার।</p>
                </div>
                <div className="ml-9 border-t border-emerald-200/80" />
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-emerald-700/10 text-[12px] font-bold text-emerald-800">২</span>
                  <p className="text-[13px] font-medium leading-[1.65] text-slate-700 sm:text-[14px]"><strong className="font-bold text-emerald-900">৳১,০০০ বা তার বেশি কেনাকাটায়</strong> ডেলিভারি চার্জ ফ্রি, সঙ্গে ২ প্যাকেট বীজ উপহার।</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {products.length > 0 ? (
          <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-3 lg:grid-cols-4">
            {products.map((p, i) => (
              <div key={p.id} className="shop-product-reveal" style={{ animationDelay: `${Math.min(i * 35, 350)}ms` }}><ProductCard p={p} priority={i < 2} /></div>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-brand/20 bg-brand-light/20 py-12 text-center text-sm font-semibold text-muted-foreground">কোনো পণ্য পাওয়া যায়নি</div>
        )}
      </main>
    </SiteLayout>
  );
}
