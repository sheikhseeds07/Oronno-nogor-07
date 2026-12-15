import { toImg } from "@/lib/img";
import { SafeImage } from "@/components/SafeImage";
import { INCOMPLETE_ORDERS_COLUMNS, ORDERS_COLUMNS, ORDER_ITEMS_COLUMNS } from "@/lib/read-columns";
import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { z } from "zod";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type MouseEvent } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { BrandLoader } from "@/components/layout/BrandLoader";
import { supabase } from "@/lib/personal-supabase/client";
import { taka } from "@/lib/format";
import logoUrl from "@/assets/logo.jpg";
import { format } from "date-fns";
import { toast } from "sonner";
import { BlockCustomerButton } from "@/components/admin/CustomerBlockList";
import { Search, Plus, Globe, Facebook, Music2, ListOrdered, Trash2, CheckCircle2, Phone, MessageCircle, ExternalLink, Send, Printer, Copy, X, Loader2, AlertCircle, ShoppingCart, Check, ArrowRightLeft, ArrowUpDown, SlidersHorizontal, Headphones, FileText, MapPin } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useServerFn } from "@tanstack/react-start";
import { fetchCourierHistory } from "@/lib/courier-history.functions";
import { getCustomerHistory } from "@/lib/customer-history.functions";
import { sendOrdersToSteadfast } from "@/lib/courier-test.functions";
import { createManualOrder, updateAdminOrder, markOrdersPrinted, deleteOrders } from "@/lib/admin-order.functions";
import { ensureOrderInvoices, reserveInvoiceNos } from "@/lib/order-invoice.functions";
import { getOrderStatusCounts } from "@/lib/reports.functions";
import { acquireOrderLock, heartbeatOrderLock, releaseOrderLock, listOrderLocks } from "@/lib/order-lock.functions";
import { useAuth } from "@/lib/auth";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { safeUUID } from "@/lib/uuid";
import { isMassageOrder } from "@/lib/order-origin";
import { resolveOrderAddress } from "@/lib/gemini-ai.functions";



const ordersSearchSchema = z.object({
  tab: z.enum(["search", "new", "web", "list"]).optional(),
  selected: z.string().optional(),
  status: z.string().optional(),
  webPage: z.coerce.number().int().min(1).optional(),
  listPage: z.coerce.number().int().min(1).optional(),
});

export const Route = createFileRoute("/admin/orders")({
  component: Orders,
  validateSearch: (s) => ordersSearchSchema.parse(s),
});

type OrderStatus =
  | "web_pending" | "incomplete" | "pending" | "rts" | "shipped"
  | "delivered" | "pending_return" | "returned"
  | "partial" | "cancelled" | "hold";

type Tab = "search" | "new" | "web" | "list";

const statusEn: Record<OrderStatus, string> = {
  web_pending: "Processing",
  incomplete: "Incomplete",
  pending: "Pending",
  rts: "RTS (Ready to Ship)",
  shipped: "Shipped",
  delivered: "Delivered",
  pending_return: "Return Pending",
  returned: "Returned",
  partial: "Partial",
  cancelled: "Cancelled",
  hold: "Hold",
};

const statusColor: Record<OrderStatus, string> = {
  web_pending: "bg-blue-100 text-blue-700",
  incomplete: "bg-slate-100 text-slate-700",
  pending: "bg-amber-100 text-amber-700",
  rts: "bg-indigo-100 text-indigo-700",
  shipped: "bg-purple-100 text-purple-700",
  delivered: "bg-green-100 text-green-700",
  pending_return: "bg-orange-100 text-orange-700",
  returned: "bg-rose-100 text-rose-700",
  partial: "bg-yellow-100 text-yellow-700",
  cancelled: "bg-red-100 text-red-700",
  hold: "bg-gray-200 text-gray-700",
};

// Web order pipeline statuses (before confirmation moves it to "list")
const WEB_STATUSES: OrderStatus[] = ["web_pending", "incomplete", "hold", "cancelled"];

// Format BD phone for WhatsApp (wa.me requires country code without +)
function waNumber(phone: string) {
  const digits = (phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("88")) return digits;
  if (digits.startsWith("0")) return "88" + digits;
  return "88" + digits;
}

async function copyPhoneNumber(phone: string) {
  try {
    await navigator.clipboard.writeText(phone);
    toast.success("নাম্বার কপি হয়েছে");
  } catch {
    toast.error("নাম্বার কপি করা যায়নি");
  }
}

async function copyCustomerInfo(order: Pick<OrderRow, "customer_name" | "customer_phone" | "customer_address" | "thana" | "district">) {
  const address = [order.customer_address, order.thana, order.district].filter(Boolean).join(", ");
  const text = [
    order.customer_phone || "",
    order.customer_name || "",
    address || "",
  ].join("\n");

  try {
    await navigator.clipboard.writeText(text);
    toast.success("কাস্টমারের তথ্য কপি হয়েছে");
  } catch {
    toast.error("কাস্টমারের তথ্য কপি করা যায়নি");
  }
}
// Confirmed order list statuses
const LIST_STATUSES: OrderStatus[] = [
  "pending", "rts", "shipped", "delivered",
  "pending_return", "returned", "partial", "cancelled",
];

const TABS: { key: Tab; label: string; icon: typeof Search }[] = [
  { key: "search", label: "Search", icon: Search },
  { key: "new", label: "New Order", icon: Plus },
  { key: "web", label: "Web Order", icon: Globe },
  { key: "list", label: "Order List", icon: ListOrdered },
];

// Keys that must refresh whenever any order data changes anywhere.
const ORDER_STATUS_COUNT_REFRESH_DELAY = 250;
let orderStatusCountRefreshTimer: number | null = null;

function scheduleOrderStatusCountRefresh(qc: ReturnType<typeof useQueryClient>) {
  if (orderStatusCountRefreshTimer !== null) return;
  orderStatusCountRefreshTimer = window.setTimeout(() => {
    orderStatusCountRefreshTimer = null;
    qc.invalidateQueries({ queryKey: ["order-status-counts"], refetchType: "active" });
  }, ORDER_STATUS_COUNT_REFRESH_DELAY);
}

const ORDER_QUERY_KEYS = [
  "admin-orders",
  "admin-orders-incomplete",
  "order-status-counts",
  "incomplete-count",
  "order-search",
  "order-detail",
] as const;

/** Realtime is intentionally disabled to keep Supabase egress flat. */
function useLiveOrders() {}

function Orders() {
  useLiveOrders();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/admin/orders" });
  const tab: Tab = search.tab ?? "web";
  const selected = search.selected ?? null;
  const setTab = (t: Tab) => navigate({ search: (p: typeof search) => ({ ...p, tab: t }) });
  const setSelected = (id: string | null) =>
    navigate({
      search: (p: typeof search) => ({ ...p, selected: id ?? undefined }),
      resetScroll: false,
    });
  const qc = useQueryClient();

  return (
    <AdminLayout
      headerExtra={
        <div className="w-full flex gap-1.5 p-1 rounded-xl bg-gradient-to-r from-slate-100 to-slate-50 border border-slate-200 shadow-inner">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-all duration-200 ${
                  active
                    ? "bg-gradient-to-br from-brand to-brand-dark text-white shadow-md"
                    : "text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-sm"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      }
    >
      {tab === "search" && <SearchPanel onOpen={setSelected} />}
      {tab === "new" && <NewOrderPanel onCreated={() => { setTab("list"); qc.invalidateQueries({ queryKey: ["admin-orders"] }); }} />}
      {tab === "web" && <OrdersTable statuses={WEB_STATUSES} mode="web" onOpen={setSelected} />}
      {tab === "list" && <OrdersTable statuses={LIST_STATUSES} mode="list" onOpen={setSelected} />}

      {selected && (
        <DetailModal
          id={selected}
          onClose={() => setSelected(null)}
          onConfirmed={() => { setSelected(null); qc.invalidateQueries({ queryKey: ["admin-orders"] }); }}
        />
      )}
    </AdminLayout>
  );
}

/* ───────────────── Search Panel (Super Edit) ─────────────────
 *  Search by phone / invoice / name across ALL orders. For each match,
 *  show its section (Web Order vs Order List) and current status with a
 *  one-click status changer.
 */
function SearchPanel({ onOpen }: { onOpen: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [submitted, setSubmitted] = useState("");
  // Pending status changes per order (not applied until confirm clicked)
  const [pending, setPending] = useState<Record<string, OrderStatus>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const qc = useQueryClient();

  const { data, isFetching, refetch } = useQuery({
    queryKey: ["order-search", submitted],
    enabled: !!submitted,
    queryFn: async () => {
      const term = submitted.trim();
      const escaped = term.replace(/[%_,]/g, "\\const orQuery = `customer_phone.ilike.%${term}%,invoice_no.ilike.%${term}%,customer_name.ilike.%${term}%`;");
      const orQuery = `customer_phone.ilike.%${escaped}%,invoice_no.ilike.%${escaped}%,customer_name.ilike.%${escaped}%,courier_consignment.ilike.%${escaped}%`;
      const { data } = await supabase
        .from("orders")
        .select("id,invoice_no,customer_name,customer_phone,total,status,created_at,courier_consignment,order_items(id,product_name,quantity,price,product_id)")
        .or(orQuery)
        .order("created_at", { ascending: false })
        .limit(100);
      return await attachProductImages((data ?? []) as unknown as OrderRow[]);
    },
  });

  const ensureInvoices = useServerFn(ensureOrderInvoices);

  const confirmChange = async (id: string, current: OrderStatus) => {
    const next = pending[id];
    if (!next || next === current) return;
    if (next === "incomplete") { toast.error("ইনকমপ্লিট স্ট্যাটাসে ম্যানুয়ালি যাওয়া যাবে না"); return; }
    const matchedOrder = data?.find((order) => order.id === id);
    if (next === "shipped" && (current !== "rts" || !matchedOrder?.courier_consignment)) {
      toast.error("Shipped করতে হলে অর্ডারটি RTS হতে হবে এবং কুরিয়ার কনসাইনমেন্ট থাকতে হবে");
      return;
    }
    setSavingId(id);
    if (current === "pending" && next !== "web_pending") {
      try { await ensureInvoices({ data: { ids: [id] } }); } catch { /* invoice পরে সেট হবে */ }
    }
    const { error } = await supabase.from("orders").update({ status: next }).eq("id", id);
    setSavingId(null);
    if (error) { toast.error(error.message); return; }
    toast.success("স্ট্যাটাস আপডেট হয়েছে");
    setPending((p) => { const c = { ...p }; delete c[id]; return c; });

    // Update the search result immediately; no second full search request.
    qc.setQueryData<OrderRow[]>(["order-search", submitted], (rows) =>
      (rows ?? []).map((row) => row.id === id
        ? { ...row, status: next, updated_at: new Date().toISOString() }
        : row),
    );
    scheduleOrderStatusCountRefresh(qc);
  };

  return (
    <div>
      <form
        onSubmit={(e) => { e.preventDefault(); setSubmitted(q); setPending({}); }}
        className="flex gap-2 mb-4"
      >
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="ফোন নাম্বার / ইনভয়েস / কুরিয়ার ID / নাম দিন"
            className="w-full pl-10 pr-3 py-2.5 border border-slate-200 rounded-xl text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
          />
        </div>
        <button className="bg-gradient-to-br from-brand to-brand-dark text-white px-5 py-2.5 rounded-xl text-sm font-bold shadow-sm hover:shadow-md transition">খুঁজুন</button>
      </form>
      {submitted && isFetching && <div className="py-4"><BrandLoader /></div>}
      {submitted && !isFetching && (data?.length ?? 0) === 0 && (
        <div className="bg-white border rounded-xl p-8 text-center text-sm text-muted-foreground">
          "{submitted}" — কোনো অর্ডার পাওয়া যায়নি
        </div>
      )}
      {submitted && !isFetching && (data?.length ?? 0) > 0 && (
        <div className="space-y-2">
          <div className="text-xs text-slate-500 font-semibold px-1">
            {data!.length} টি অর্ডার পাওয়া গেছে — নতুন স্ট্যাটাস সিলেক্ট করে "কনফার্ম" চাপুন
          </div>
          {data!.map((o) => {
            const inv = (o.invoice_no ?? o.id.slice(0, 8)).toUpperCase();
            const section = WEB_STATUSES.includes(o.status) ? "Web Order" : "Order List";
            const pendingStatus = pending[o.id];
            const hasChange = pendingStatus && pendingStatus !== o.status;
            return (
              <div key={o.id} className="bg-white border border-slate-200 rounded-xl p-3 flex items-center gap-3 flex-wrap shadow-sm hover:shadow-md transition">
                <div className="flex-1 min-w-[200px]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-bold text-slate-700">#{inv}</span>
                    <span className="text-sm font-semibold">{o.customer_name}</span>
                    <span className="text-xs text-slate-500">· {o.customer_phone}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{format(new Date(o.created_at), "dd MMM yyyy, hh:mm a")} · {taka(Number(o.total))}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="px-2 py-1 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold">{section}</span>
                  <span className={`px-2 py-1 rounded-full text-[10px] font-bold ${statusColor[o.status]}`}>{statusEn[o.status]}</span>
                </div>
                <select
                  value={pendingStatus ?? o.status}
                  onChange={(e) => setPending((p) => ({ ...p, [o.id]: e.target.value as OrderStatus }))}
                  className={`px-2.5 py-1.5 rounded-lg border bg-white text-xs font-semibold shadow-sm focus:outline-none focus:ring-2 focus:ring-brand/30 ${hasChange ? "border-amber-400 ring-2 ring-amber-200" : "border-slate-200 hover:border-brand"}`}
                  title="স্ট্যাটাস পরিবর্তন করুন"
                >
                  <optgroup label="Web Order">
                    {WEB_STATUSES.map((s) => <option key={s} value={s}>{statusEn[s]}</option>)}
                  </optgroup>
                  <optgroup label="Order List">
                    {LIST_STATUSES.map((s) => <option key={s} value={s}>{statusEn[s]}</option>)}
                  </optgroup>
                </select>
                <button
                  disabled={!hasChange || savingId === o.id}
                  onClick={() => confirmChange(o.id, o.status)}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold shadow-sm transition ${hasChange ? "bg-gradient-to-br from-amber-500 to-orange-600 text-white hover:shadow-md" : "bg-slate-100 text-slate-400 cursor-not-allowed"}`}
                  title="পরিবর্তন কনফার্ম করুন"
                >
                  {savingId === o.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                  কনফার্ম
                </button>
                <Link
                  to="/admin/orders"
                  search={{ tab: "search", selected: o.id }}
                  onClick={(e) => { if (!e.metaKey && !e.ctrlKey && e.button === 0) { e.preventDefault(); onOpen(o.id); } }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-gradient-to-br from-brand to-brand-dark text-white text-xs font-bold shadow-sm hover:shadow-md transition"
                >
                  Open <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ───────────────── Incomplete Orders Panel ─────────────────
 *  Shows checkout-abandoned carts (saved via upsertIncompleteOrder during
 *  the checkout phone-entry step). Admin can call/WhatsApp the customer,
 *  convert to a real order, or delete.
 */
type IncompleteRow = {
  id: string;
  phone: string;
  customer_name: string | null;
  customer_address: string | null;
  delivery_zone: string | null;
  delivery_fee: number;
  subtotal: number;
  total: number;
  note: string | null;
  items: { id: string; name: string; price: number; quantity: number }[];
  created_at: string;
  updated_at: string;
  marketing_source?: "facebook_ads" | "tiktok_ads" | "organic" | "direct" | "unknown" | null;
};

function IncompleteOrdersPanel() {
  const qc = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const runCreateManualOrder = useServerFn(createManualOrder);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ["incomplete-orders"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("incomplete_orders")
        .select("id,phone,customer_name,customer_address,delivery_zone,delivery_fee,subtotal,total,note,items,created_at,updated_at,marketing_source")
        .order("updated_at", { ascending: false })
        .limit(200);
      if (error) throw new Error(error.message);
      return (data ?? []) as unknown as IncompleteRow[];
    },
    refetchInterval: false,
  });

  const handleDelete = async (id: string, phone: string) => {
    if (!confirm("এই ইনকমপ্লিট অর্ডারটি ডিলিট করবেন?")) return;
    setBusyId(id);
    const { error } = await supabase.from("incomplete_orders").delete().eq("id", id);
    setBusyId(null);
    if (error) { toast.error(error.message); return; }
    await supabase.from("incomplete_events").insert({ phone, event: "cancelled" });
    toast.success("ডিলিট হয়েছে");
    refetch();
  };

  const handleConvert = async (row: IncompleteRow) => {
    if (!row.customer_name || !row.customer_address) {
      toast.error("নাম ও ঠিকানা ছাড়া অর্ডার কনভার্ট করা যাবে না");
      return;
    }
    if (!row.items || row.items.length === 0) {
      toast.error("কোনো প্রডাক্ট নাই");
      return;
    }
    setBusyId(row.id);
    try {
      await runCreateManualOrder({
        data: {
          customer_name: row.customer_name,
          customer_phone: row.phone,
          customer_address: row.customer_address,
          thana: null,
          district: row.delivery_zone ?? null,
          notes: row.note ?? null,
          subtotal: Number(row.subtotal),
          delivery_fee: Number(row.delivery_fee),
          discount: 0,
          total: Number(row.total),
          marketing_source: row.marketing_source ?? "unknown",
          items: row.items.map((it) => ({
            product_id: null,
            product_name: it.name,
            price: Number(it.price),
            quantity: Number(it.quantity),
          })),
        },
      });
      await supabase.from("incomplete_orders").delete().eq("id", row.id);
      await supabase.from("incomplete_events").insert({ phone: row.phone, event: "converted" });
      toast.success("অর্ডার তৈরি হয়েছে — Pending এ যোগ হয়েছে");
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
      scheduleOrderStatusCountRefresh(qc);
      refetch();
    } catch (e: any) {
      toast.error(e?.message ?? "কনভার্ট ব্যর্থ");
    } finally {
      setBusyId(null);
    }
  };

  if (isLoading) return <div className="py-8"><BrandLoader /></div>;

  const list = data ?? [];

  return (
    <div>
      <div className="flex items-center justify-between mb-3 px-1">
        <div className="text-sm font-bold text-slate-700">
          ইনকমপ্লিট অর্ডার <span className="text-slate-400 font-normal">({list.length})</span>
        </div>
        <button
          onClick={() => refetch()}
          className="text-xs font-semibold text-brand hover:text-brand-dark"
        >রিফ্রেশ</button>
      </div>

      {list.length === 0 ? (
        <div className="bg-white border rounded-xl p-10 text-center">
          <ShoppingCart className="w-10 h-10 mx-auto text-slate-300 mb-2" />
          <div className="text-sm text-muted-foreground">কোনো ইনকমপ্লিট অর্ডার নেই</div>
          <div className="text-xs text-slate-400 mt-1">কাস্টমার চেকআউটে ফোন দিয়ে অর্ডার শেষ না করলে এখানে দেখাবে</div>
        </div>
      ) : (
        <div className="space-y-2">
          {list.map((row) => {
            const wa = waNumber(row.phone);
            const itemCount = row.items?.reduce((s, i) => s + Number(i.quantity || 0), 0) ?? 0;
            const canConvert = !!row.customer_name && !!row.customer_address && (row.items?.length ?? 0) > 0;
            return (
              <div key={row.id} className="bg-white border border-slate-200 rounded-xl p-3 shadow-sm hover:shadow-md transition">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="flex-1 min-w-[220px]">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-800">{row.customer_name || <span className="text-slate-400 italic">নাম দেয়নি</span>}</span>
                      <span className="text-xs text-slate-500 font-mono">{row.phone}</span>
                    </div>
                    {row.customer_address && (
                      <div className="text-xs text-slate-600 mt-1">📍 {row.customer_address}</div>
                    )}
                    <div className="text-[11px] text-slate-400 mt-1">
                      {format(new Date(row.updated_at), "dd MMM yyyy, hh:mm a")}
                      {row.delivery_zone && ` · ${row.delivery_zone}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <a
                      href={`tel:${row.phone}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-xs font-bold border border-blue-200 hover:bg-blue-100"
                    ><Phone className="w-3 h-3" /> কল</a>
                    {wa && (
                      <a
                        href={`https://wa.me/${wa}?text=${encodeURIComponent("আসসালামু আলাইকুম, আপনার অর্ডারটি সম্পূর্ণ হয়নি। আমরা কি সাহায্য করতে পারি?")}`}
                        target="_blank" rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-green-50 text-green-700 text-xs font-bold border border-green-200 hover:bg-green-100"
                      ><MessageCircle className="w-3 h-3" /> WA</a>
                    )}
                    <button
                      disabled={!canConvert || busyId === row.id}
                      onClick={() => handleConvert(row)}
                      title={canConvert ? "এই কার্ট থেকে অর্ডার তৈরি করুন" : "নাম ও ঠিকানা ছাড়া কনভার্ট করা যাবে না"}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition ${canConvert ? "bg-gradient-to-br from-brand to-brand-dark text-white border-brand hover:shadow-md" : "bg-slate-50 text-slate-400 border-slate-200 cursor-not-allowed"}`}
                    >
                      {busyId === row.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                      কনভার্ট
                    </button>
                    <button
                      disabled={busyId === row.id}
                      onClick={() => handleDelete(row.id, row.phone)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-50 text-red-600 text-xs font-bold border border-red-200 hover:bg-red-100"
                    ><Trash2 className="w-3 h-3" /></button>
                  </div>
                </div>

                {row.items?.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-slate-100 flex items-center gap-3 flex-wrap">
                    <div className="flex items-center gap-1 text-xs text-slate-600">
                      <ShoppingCart className="w-3 h-3" />
                      <span className="font-semibold">{itemCount}</span> টি প্রডাক্ট
                    </div>
                    <div className="flex-1 text-xs text-slate-600 truncate">
                      {row.items.map((i) => `${i.name}×${i.quantity}`).join(", ")}
                    </div>
                    <div className="text-sm font-bold text-brand-dark whitespace-nowrap">{taka(Number(row.total))}</div>
                  </div>
                )}
                {row.note && (
                  <div className="mt-1 text-[11px] text-slate-500 italic">📝 {row.note}</div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ───────────────── Orders Table ───────────────── */
type SendProgress = { id: string; invoice: string; tracking: string; status: "pending" | "ok" | "fail"; message?: string };

function patchCachedOrderStatus(qc: ReturnType<typeof useQueryClient>, id: string, status: OrderStatus) {
  for (const [queryKey, cached] of qc.getQueriesData<OrdersPage | undefined>({ queryKey: ["admin-orders"] })) {
    const old = cached;
    if (!old) continue;
    const modeKey = String(queryKey?.[1] ?? "");
    const filterKey = String(queryKey?.[2] ?? "");
    const belongs = modeKey === "web"
      ? (filterKey === "all" ? ["web_pending", "hold", "cancelled"].includes(status) : filterKey === status)
      : modeKey === "list"
        ? (filterKey === "all"
            ? ["pending", "rts", "shipped", "delivered", "pending_return", "returned", "partial", "cancelled"].includes(status)
            : filterKey === status)
        : true;

    if (!old.rows.some((order) => order.id === id)) continue;
    if (!belongs) {
      qc.setQueryData<OrdersPage>(queryKey, {
        ...old,
        rows: old.rows.filter((order) => order.id !== id),
        total: Math.max(0, old.total - 1),
      });
      continue;
    }
    qc.setQueryData<OrdersPage>(queryKey, {
      ...old,
      rows: old.rows.map((order) => order.id === id
        ? { ...order, status, updated_at: new Date().toISOString() }
        : order),
    });
  }
}

function OrdersTable({
  statuses, mode, onOpen,
}: { statuses: OrderStatus[]; mode: "web" | "list"; onOpen: (id: string) => void }) {
  const defaultFilter: OrderStatus | "all" = mode === "list" ? "pending" : "web_pending";
  const urlSearch = Route.useSearch();
  const navigate = useNavigate({ from: "/admin/orders" });
  const allowed = new Set<string>([...(statuses as string[]), "all"]);
  const filter: OrderStatus | "all" =
    urlSearch.status && allowed.has(urlSearch.status)
      ? (urlSearch.status as OrderStatus | "all")
      : defaultFilter;
  const setFilter = (next: OrderStatus | "all") => {
    navigate({
      search: (p: typeof urlSearch) => ({ ...p, status: next === defaultFilter ? undefined : next }),
      replace: true,
    });
  };
  const [search, setSearch] = useState("");
  const PAGE_SIZE_KEY = "admin-orders-page-size";
  const PAGE_SIZES = [20, 50, 70, 100, 200] as const;
  type PageSize = (typeof PAGE_SIZES)[number];
  const [pageSize, setPageSize] = useState<PageSize>(() => {
    if (typeof window === "undefined") return 50;
    const stored = window.localStorage.getItem(PAGE_SIZE_KEY)
      ?? window.localStorage.getItem("order-list-page-size");
    const saved = Number(stored);
    return PAGE_SIZES.includes(saved as PageSize) ? (saved as PageSize) : 50;
  });
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(PAGE_SIZE_KEY, String(pageSize));
    }
  }, [PAGE_SIZE_KEY, pageSize]);
  // Keep each order tab's pagination in the URL so refresh/back navigation
  // restores the same page without mixing Web Order and Order List positions.
  const pageKey = mode === "list" ? "listPage" : "webPage";
  const page = Math.max(1, urlSearch[pageKey] ?? 1);
  const setPage = (next: number | ((current: number) => number)) => {
    navigate({
      search: (p: typeof urlSearch) => {
        const current = Math.max(1, p[pageKey] ?? 1);
        const value = Math.max(1, Math.floor(typeof next === "function" ? next(current) : next));
        return { ...p, [pageKey]: value === 1 ? undefined : value };
      },
      replace: true,
    });
  };
  const debouncedSearch = useDebouncedValue(search, 300);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sendModal, setSendModal] = useState<SendProgress[] | null>(null);
  const [sendDone, setSendDone] = useState(false);
  const [dupModal, setDupModal] = useState<{ loading: boolean; rows: DupRow[] } | null>(null);
  const qc = useQueryClient();
  const sendBulk = useServerFn(sendOrdersToSteadfast);
  const { data: courierDisplayNames = { 1: "কুরিয়ার ১", 2: "কুরিয়ার ২" } } = useQuery({
    queryKey: ["orders-courier-display-names"],
    queryFn: async () => {
      const { data, error } = await supabase.from("integrations").select("name,config").in("name", ["all_api_steadfast", "all_api_steadfast_2"]);
      if (error) throw new Error(error.message);
      const next: Record<1 | 2, string> = { 1: "কুরিয়ার ১", 2: "কুরিয়ার ২" };
      for (const row of data ?? []) {
        const cfg = (row.config ?? {}) as { display_name?: string };
        if (row.name === "all_api_steadfast" && cfg.display_name?.trim()) next[1] = cfg.display_name.trim();
        if (row.name === "all_api_steadfast_2" && cfg.display_name?.trim()) next[2] = cfg.display_name.trim();
      }
      return next;
    },
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const courier1Name = courierDisplayNames[1];
  const courier2Name = courierDisplayNames[2];
  const ensureInvoices = useServerFn(ensureOrderInvoices);
  const markPrinted = useServerFn(markOrdersPrinted);
  const deleteOrdersFn = useServerFn(deleteOrders);
  const fetchCounts = useServerFn(getOrderStatusCounts);
  // Status counts (for badges on filter buttons). Realtime subscription below
  // keeps this fresh — no polling needed.
  const { data: counts, isError: countsError } = useQuery({
    queryKey: ["order-status-counts", mode, statuses.join(",")],
    queryFn: () => fetchCounts({ data: { statuses: statuses as string[] } }),
    staleTime: 5 * 60_000,
  });

  const isIncomplete = filter === "incomplete";
  const isRtsFilter = mode === "list" && filter === "rts";
  const isPendingFilter = mode === "list" && filter === "pending";
  const isShippedFilter = mode === "list" && filter === "shipped";

  // Live count of incomplete checkout carts (separate table). Realtime keeps it fresh.
  const { data: incompleteCount } = useQuery({
    queryKey: ["incomplete-count"],
    enabled: mode === "web",
    queryFn: async () => {
      const { count } = await supabase
        .from("incomplete_orders")
        .select("id", { count: "exact", head: true });
      return count ?? 0;
    },
    staleTime: 5 * 60_000,
  });


  // Clear selection whenever the active status filter changes — selection should
  // only persist within a single status view.
  useEffect(() => { setSelectedIds(new Set()); }, [filter, mode]);

  // Courier status updates are handled by the scheduled steadfast-status-sync job.
  // Avoid triggering a second, legacy full sync whenever staff opens the Shipped filter.

  // Realtime is handled centrally by useLiveOrders() and AdminOrderStability().
  // Do not poll the Processing queue: a 5-second full-page refetch created
  // unnecessary database load and was a major source of Admin-panel slowness.

  const fetchOrdersPage = useCallback(async (pageNum: number): Promise<{ rows: OrderRow[]; total: number }> => {
    const list = (filter === "all" ? statuses : [filter]).filter((status) => status !== "incomplete");
    let query = supabase
      .from("orders")
      .select("id,invoice_no,status,source,marketing_source,customer_name,customer_phone,alternative_phone,customer_address,thana,district,total,courier_consignment,courier_display_name,printed_at,created_at,updated_at,shipped_at,created_by,assigned_to,originated_from_incomplete,originated_from_import,notes,order_items(id,product_name,quantity,price,product_id)", { count: debouncedSearch.trim() ? "exact" : undefined })
      .in("status", list as Exclude<OrderStatus, "incomplete">[]);
    query = mode === "list"
      ? (isShippedFilter
          ? query.order("shipped_at", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false })
          : query.order("invoice_no", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }))
      : query.order("created_at", { ascending: false });

    const term = debouncedSearch.trim().replace(/[%,()]/g, " ").trim();
    if (term) {
      const orQuery = `customer_phone.ilike.%${term}%,invoice_no.ilike.%${term}%,customer_name.ilike.%${term}%,courier_consignment.ilike.%${term}%`;
      query = query.or(orQuery);
    }

    const from = (pageNum - 1) * pageSize;
    const to = from + pageSize - 1;
    const { data: ords, count, error } = await query.range(from, to);
    if (error) throw new Error(error.message);
    return {
      rows: await attachProductImages((ords ?? []) as unknown as OrderRow[]),
      total: count ?? 0,
    };
  }, [filter, mode, debouncedSearch, pageSize, statuses]);

  const { data: orderResult, isFetching, isError, error: ordersError } = useQuery({
    queryKey: ["admin-orders", mode, filter, page, pageSize, debouncedSearch],
    // For unsearched lists, wait for the grouped status-count RPC and reuse
    // its exact totals instead of running an expensive COUNT(*) on every page.
    // If the RPC fails, fall back to the original exact-count query.
    enabled: !isIncomplete && (!!debouncedSearch.trim() || counts !== undefined || countsError),
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: () => fetchOrdersPage(page),
  });
  const orders = orderResult?.rows ?? [];

  // Fetch Crisal statuses in bounded batches. The Edge Function accepts at most
  // 100 UUIDs per request; larger page sizes must not fail the entire badge lookup.
  const visibleOrderIds = Array.from(new Set(
    orders.map((o) => String(o.id)).filter((id) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
    ),
  ));
  const { user: statusViewer } = useAuth();
  const { data: aiCallStatusData, error: aiCallStatusError } = useQuery({
    // Scope cached call statuses to the signed-in staff account. CEO/Admin and
    // Employee sessions must never reuse another account's empty/stale result.
    queryKey: ["crisal-order-call-status", statusViewer?.id ?? "signed-out", visibleOrderIds.join(",")],
    enabled: visibleOrderIds.length > 0 && !!statusViewer?.id,
    // Reuse recent statuses on navigation and avoid an extra focus-triggered
    // request; the live status refresh continues on a 60-second interval.
    // Call outcome badges are informational; a two-minute refresh keeps them
    // current while avoiding repeated authenticated Edge Function + DB reads.
    staleTime: 90_000,
    refetchOnWindowFocus: false,
    refetchInterval: 120_000,
    refetchIntervalInBackground: false,
    retry: 2,
    queryFn: async () => {
      const batches: string[][] = [];
      for (let i = 0; i < visibleOrderIds.length; i += 100) {
        batches.push(visibleOrderIds.slice(i, i + 100));
      }
      const results = await Promise.all(batches.map(async (order_ids) => {
        const { data, error } = await supabase.functions.invoke("crisal-ai-webhook", {
          body: { action: "order_call_statuses", order_ids },
        });
        if (error || !data?.ok) throw error || new Error(data?.error || "কলের স্ট্যাটাস লোড করা যায়নি");
        return data.statuses as Array<{ order_id: string; queue_status: string | null; attempts: number; call_label: string | null; call_disposition: string | null; call_outcome: string | null; error_reason: string | null }>;
      }));
      return results.flat();
    },
  });
  const aiCallStatusMap = useMemo(
    () => new Map((aiCallStatusData ?? []).map((s) => [s.order_id, s])),
    [aiCallStatusData],
  );

  const unsearchedStatusTotal = filter === "all"
    ? statuses.filter((status) => status !== "incomplete").reduce((sum, status) => sum + (counts?.[status] ?? 0), 0)
      + (mode === "web" ? (incompleteCount ?? 0) : 0)
    : filter === "incomplete" ? (incompleteCount ?? 0) : (counts?.[filter] ?? 0);

  // Prefetch only when an operator indicates intent to move to the next page.
  // This avoids downloading an unused page after every Orders tab/filter change.
  const total = debouncedSearch.trim()
    ? (orderResult?.total ?? 0)
    : (counts ? unsearchedStatusTotal : (orderResult?.total ?? 0));
  const prefetchNextPage = () => {
    if (isIncomplete || pageSize > 100 || page * pageSize >= total) return;
    void qc.prefetchQuery({
      queryKey: ["admin-orders", mode, filter, page + 1, pageSize, debouncedSearch],
      staleTime: 5 * 60_000,
      queryFn: () => fetchOrdersPage(page + 1),
    });
  };

  const creatorIds = Array.from(new Set((orders ?? []).flatMap((o) => [o.created_by, o.assigned_to]).filter((x): x is string => !!x)));
  const { data: creatorProfiles } = useQuery({
    queryKey: ["order-creators", creatorIds.join(",")],
    enabled: creatorIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("id,full_name").in("id", creatorIds);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
    staleTime: 5 * 60_000,
  });
  const creatorMap = useMemo(() => new Map((creatorProfiles ?? []).map((p) => [p.id, p.full_name || "Unknown user"])), [creatorProfiles]);

  // Incomplete checkout carts shaped as OrderRow so they render in the same table.
  // Realtime subscription below keeps this fresh — no polling.
  const { data: incompleteRows, isFetching: incompleteFetching } = useQuery({
    queryKey: ["admin-orders-incomplete"],
    enabled: isIncomplete,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,


    queryFn: async () => {
      const { data, error } = await supabase
        .from("incomplete_orders")
        .select(INCOMPLETE_ORDERS_COLUMNS)
        .order("updated_at", { ascending: false })
        .limit(500);
      if (error) throw new Error(error.message);
      const mapped: OrderRow[] = (data ?? []).map((r: any) => ({
        id: `inc:${r.id}`,
        invoice_no: null,
        customer_name: r.customer_name || "—",
        customer_phone: r.phone,
        customer_address: r.customer_address,
        thana: null,
        district: r.delivery_zone ?? null,
        created_at: r.updated_at ?? r.created_at,
        updated_at: r.updated_at ?? r.created_at,
        total: Number(r.total ?? 0),
        status: "incomplete",
        courier_consignment: null,
        printed_at: null,
        order_items: (r.items ?? []).map((it: any, idx: number) => ({
          id: `${r.id}-${idx}`,
          product_name: it.name,
          quantity: Number(it.quantity ?? 1),
          price: Number(it.price ?? 0),
          product_id: UUID_RE.test(String(it.id ?? "")) ? String(it.id) : null,
          image: typeof it.image === "string" ? it.image : "",
        })),
      }));
      return await attachProductImages(mapped);
    },
  });

  // Live locks for visible rows
  const { user: meUser, isAdmin } = useAuth();
  const currentUserId = meUser?.id ?? null;
  const fetchLocks = useServerFn(listOrderLocks);
  const orderIds = (orders ?? []).map((o) => o.id);
  const orderIdsKey = orderIds.join(",");
  const { data: locksData } = useQuery({
    queryKey: ["order-locks", orderIdsKey],
    enabled: orderIds.length > 0,
    queryFn: () => fetchLocks({ data: { order_ids: orderIds } }),
    refetchInterval: false,
  });
  const lockMap = useMemo(() => {
    const m = new Map<string, { user_id: string; user_name: string }>();
    for (const l of locksData?.locks ?? []) m.set(l.order_id, { user_id: l.user_id, user_name: l.user_name ?? "Staff" });
    return m;
  }, [locksData]);

  const updateStatus = async (id: string, status: OrderStatus) => {
    if (status === "incomplete") return;

    // Invoice allocation is only needed when an order is currently Pending.
    // The invoice helper intentionally skips all other statuses, so avoid a
    // needless server round-trip for RTS/Shipped/etc. transitions.
    const current = qc.getQueriesData<OrdersPage | undefined>({ queryKey: ["admin-orders"] })
      .map(([, data]) => data?.rows?.find((order) => order.id === id))
      .find(Boolean);
    const currentStatus = current?.status;

    if (currentStatus === "pending" && status !== "web_pending") {
      try { await ensureInvoices({ data: { ids: [id] } }); } catch { /* invoice পরে সেট হবে */ }
    }

    // Optimistically patch cached pages. Filtered queues remove the order;
    // an "all" queue keeps it and updates the status in-place.
    patchCachedOrderStatus(qc, id, status);

    const { error } = await supabase.from("orders").update({ status }).eq("id", id);
    if (error) {
      toast.error(error.message);
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
      return;
    }

    toast.success("আপডেট হয়েছে");
    scheduleOrderStatusCountRefresh(qc);
  };


  const baseRows = isIncomplete ? (incompleteRows ?? []) : (orders ?? []);

  // For incomplete rows we simply open the DetailModal in "draft" mode
  // (no real order created yet). The DetailModal will create the order
  // with status='pending' only when the admin clicks "Create Order".
  const handleOpen = (id: string) => { onOpen(id); };


  const searchTerm = search.trim().toLowerCase();
  const rows = isIncomplete && searchTerm
    ? baseRows.filter((o) => {
        const inv = (o.invoice_no ?? o.id).toLowerCase();
        const phone = (o.customer_phone ?? "").toLowerCase();
        const name = (o.customer_name ?? "").toLowerCase();
        const cn = (o.courier_consignment ?? "").toLowerCase();
        return inv.includes(searchTerm) || phone.includes(searchTerm) || name.includes(searchTerm) || cn.includes(searchTerm);
      })
    : baseRows;
  const totalRows = isIncomplete
    ? rows.length
    : debouncedSearch.trim()
      ? (orderResult?.total ?? 0)
      : counts
        ? unsearchedStatusTotal
        : (orderResult?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const displayRows = isIncomplete ? rows.slice((page - 1) * pageSize, page * pageSize) : rows;
  const scrollStateKey = `admin-orders-scroll:${mode}:${filter}:${page}:${pageSize}:${debouncedSearch}`;
  const scrollReady = isIncomplete ? incompleteRows !== undefined : orderResult !== undefined;
  useEffect(() => {
    if (!scrollReady || typeof window === "undefined") return;
    let restored = false;
    let frame = 0;
    let innerFrame = 0;
    let saveTimer: number | null = null;
    const stored = window.sessionStorage.getItem(scrollStateKey);
    const savedY = Math.max(0, Number(stored) || 0);
    const save = () => {
      if (!restored) return;
      window.sessionStorage.setItem(scrollStateKey, String(Math.max(0, Math.round(window.scrollY))));
    };
    const scheduleSave = () => {
      if (!restored || saveTimer !== null) return;
      saveTimer = window.setTimeout(() => {
        saveTimer = null;
        save();
      }, 150);
    };
    frame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, left: 0, behavior: "auto" });
        restored = true;
        window.addEventListener("scroll", scheduleSave, { passive: true });
      });
    });
    window.addEventListener("pagehide", save);
    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(innerFrame);
      window.removeEventListener("scroll", scheduleSave);
      window.removeEventListener("pagehide", save);
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      save();
    };
  }, [scrollReady, scrollStateKey]);
  const pageResetKeyRef = useRef(JSON.stringify([filter, mode, search, pageSize]));
  useEffect(() => {
    const nextKey = JSON.stringify([filter, mode, search, pageSize]);
    if (pageResetKeyRef.current === nextKey) return;
    pageResetKeyRef.current = nextKey;
    setPage(1);
    setSelectedIds(new Set());
  }, [filter, mode, search, pageSize]);
  // Do not clamp the URL page while the initial total is still loading.
  useEffect(() => {
    if (scrollReady && page > totalPages) setPage(totalPages);
  }, [page, totalPages, scrollReady]);
  const allChecked = displayRows.length > 0 && displayRows.every((o) => selectedIds.has(o.id));
  const toggleAll = () => {
    setSelectedIds(() => allChecked ? new Set() : new Set(displayRows.map((o) => o.id)));
  };
  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  };

  const bulkSendCourier = async (account: 1 | 2 = 1) => {
    if (!selectedIds.size) return;
    const picked = rows.filter((o) => selectedIds.has(o.id));
    const initial: SendProgress[] = picked.map((o) => ({
      id: o.id,
      invoice: (o.invoice_no ?? o.id.slice(0, 8)).toUpperCase(),
      tracking: o.courier_consignment ?? "",
      status: "pending",
    }));
    setSendModal(initial);
    setSendDone(false);

    // Send one-by-one for animation
    for (const item of initial) {
      try {
        // Each order is sent in its own request so a slow courier response
        // cannot hold the entire batch indefinitely. The server may perform up
        // to three 12-second courier calls for one order, so allow 45 seconds.
        let requestTimer: ReturnType<typeof setTimeout> | undefined;
        const res = await Promise.race([
          sendBulk({ data: { orderIds: [item.id], account } }),
          new Promise<never>((_, reject) => {
            requestTimer = setTimeout(
              () => reject(new Error("৪৫ সেকেন্ডেও সার্ভারের উত্তর আসেনি। এই অর্ডারের ইনভয়েস কুরিয়ারে যাচাই করে তারপর পুনরায় চেষ্টা করুন।")),
              45_000,
            );
          }),
        ]).finally(() => {
          if (requestTimer) clearTimeout(requestTimer);
        });

        const r = res.results?.[0];
        setSendModal((prev) => prev && prev.map((p) =>
          p.id === item.id
            ? r?.ok
              ? { ...p, status: "ok", tracking: r.consignment ?? p.tracking, message: r.message }
              : { ...p, status: "fail", message: r?.message ?? res.error ?? "Failed" }
            : p,
        ));
      } catch (e) {
        setSendModal((prev) => prev && prev.map((p) =>
          p.id === item.id ? { ...p, status: "fail", message: e instanceof Error ? e.message : "ব্যর্থ" } : p,
        ));
      }
    }
    setSendDone(true);
    qc.invalidateQueries({ queryKey: ["admin-orders"] });
  };

  const bulkPrintInvoice = async () => {
    const picked = rows
      .filter((o) => selectedIds.has(o.id))
      .sort((a, b) => {
        const aInvoice = (a.invoice_no ?? a.id).toUpperCase();
        const bInvoice = (b.invoice_no ?? b.id).toUpperCase();
        return bInvoice.localeCompare(aInvoice, undefined, { numeric: true, sensitivity: "base" });
      });
    if (!picked.length) return;
    const ids = picked.map((p) => p.id);
    const html = buildInvoicesHTML(picked, ids);
    const w = window.open("", "_blank");
    if (w) { w.document.write(html); w.document.close(); }
    markPrinted({ data: { ids } })
      .then(() => qc.invalidateQueries({ queryKey: ["admin-orders"] }))
      .catch(() => { /* non-fatal */ });
  };

  const bulkDuplicateCheck = async () => {
    const picked = rows.filter((o) => selectedIds.has(o.id));
    if (!picked.length) return toast.error("আগে অর্ডার সিলেক্ট করুন");
    setDupModal({ loading: true, rows: [] });
    const phones = Array.from(new Set(picked.map((p) => (p.customer_phone || "").replace(/\D/g, "").slice(-11)).filter(Boolean)));
    const { data } = await supabase
      .from("orders")
      .select("id,invoice_no,customer_name,customer_phone,total,status,created_at,courier_consignment")
      .in("status", ["pending", "rts", "shipped", "pending_return", "returned", "partial", "hold"])
      .order("created_at", { ascending: false });
    const all = (data ?? []).filter((o) => phones.includes((o.customer_phone || "").replace(/\D/g, "").slice(-11)));
    // group by phone, only keep groups with >1
    const groups = new Map<string, typeof all>();
    for (const o of all) {
      const key = (o.customer_phone || "").replace(/\D/g, "").slice(-11);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(o);
    }
    const dupRows: DupRow[] = [];
    for (const [phone, list] of groups) {
      if (list.length < 2) continue;
      for (const o of list) {
        dupRows.push({
          id: o.id,
          invoice: (o.invoice_no ?? o.id.slice(0, 8)).toUpperCase(),
          phone,
          name: o.customer_name,
          total: Number(o.total),
          status: o.status as OrderStatus,
          consignment: o.courier_consignment,
          created_at: o.created_at,
        });
      }
    }
    setDupModal({ loading: false, rows: dupRows });
  };

  const handleDeleteDup = async (id: string) => {
    if (!confirmWindow("এই অর্ডার ডিলিট করবেন?")) return;
    try {
      await deleteOrdersFn({ data: { ids: [id] } });
      toast.success("ডিলিট হয়েছে");
      setDupModal((prev) => prev ? { ...prev, rows: prev.rows.filter((r) => r.id !== id) } : prev);
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ব্যর্থ");
    }
  };

  const optimisticRemove = (ids: string[]) => {
    // Remove instantly from every cached admin-orders list so UI updates in ns
    qc.setQueriesData<OrdersPage | undefined>({ queryKey: ["admin-orders"] }, (old) => {
      if (!old) return old;
      const nextRows = old.rows.filter((order) => !ids.includes(order.id));
      const removed = old.rows.length - nextRows.length;
      return removed > 0
        ? { ...old, rows: nextRows, total: Math.max(0, old.total - removed) }
        : old;
    });
    setSelectedIds(new Set());
  };

  const bulkMoveTo = async (target: "rts" | "pending" | "shipped", label: string) => {
    if (!selectedIds.size) return;
    const ids = Array.from(selectedIds);
    optimisticRemove(ids);
    try { await ensureInvoices({ data: { ids } }); } catch { /* invoice পরে সেট হবে */ }
    const { error } = await supabase.from("orders").update({ status: target }).in("id", ids);
    if (error) {
      toast.error(error.message);
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
      return;
    }
    toast.success(`${ids.length} টি অর্ডার ${label} এ পাঠানো হয়েছে`);
    scheduleOrderStatusCountRefresh(qc);
    qc.invalidateQueries({ queryKey: ["admin-orders"] });
  };

  const bulkMoveToRts = () => bulkMoveTo("rts", "RTS");
  const bulkMoveToPending = () => bulkMoveTo("pending", "Pending");
  const bulkMoveToShipped = () => {
    if (!selectedIds.size) return;
    const picked = rows.filter((o) => selectedIds.has(o.id));
    // Never trust stale selections left behind after changing the active filter/page.
    if (picked.length !== selectedIds.size) {
      setSelectedIds(new Set());
      toast.error("অর্ডার তালিকা পরিবর্তিত হয়েছে। আবার অর্ডার সিলেক্ট করুন");
      return;
    }
    const invalid = picked.filter((o) => o.status !== "rts" || !o.courier_consignment);
    if (invalid.length) {
      toast.error(`${invalid.length} টি অর্ডার RTS নয় অথবা কুরিয়ার কনসাইনমেন্ট নেই — Shipped করা যাবে না`);
      return;
    }
    bulkMoveTo("shipped", "Shipped");
  };

  const bulkUpdateStatus = async (status: Exclude<OrderStatus, "incomplete">) => {
    if (!selectedIds.size) return;
    const ids = Array.from(selectedIds);
    optimisticRemove(ids);
    if (status !== "web_pending") {
      try { await ensureInvoices({ data: { ids } }); } catch { /* invoice পরে সেট হবে */ }
    }
    const { error } = await supabase.from("orders").update({ status }).in("id", ids);
    if (error) {
      toast.error(error.message);
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
      return;
    }
    toast.success(`${ids.length} টি অর্ডার "${statusEn[status]}" এ পাঠানো হয়েছে`);
    scheduleOrderStatusCountRefresh(qc);
    qc.invalidateQueries({ queryKey: ["admin-orders"] });
  };

  const bulkDeleteSelected = async () => {
    if (!selectedIds.size) return;
    const ids = Array.from(selectedIds);
    if (!confirmWindow(`${ids.length} টি অর্ডার ডিলিট করবেন? এই কাজ আর ফিরিয়ে আনা যাবে না।`)) return;
    
    // Optimistic remove
    optimisticRemove(ids);

    try {
      const res = await deleteOrdersFn({ data: { ids } });
      toast.success(`${res.deleted} টি অর্ডার ডিলিট হয়েছে`);
      scheduleOrderStatusCountRefresh(qc);
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ব্যর্থ");
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
    }
  };




  // Bulk actions for incomplete rows (ids prefixed with "inc:").
  const bulkIncompletePromote = async () => {
    const ids = Array.from(selectedIds).filter((x) => x.startsWith("inc:")).map((x) => x.slice(4));
    const picked = (incompleteRows ?? []).filter((r) => ids.includes(r.id.slice(4)));
    if (!picked.length) return;
    try {
      const inserts = picked.map((row) => {
        const its = row.order_items ?? [];
        const subtotal = its.reduce((a, i) => a + Number(i.price) * Number(i.quantity), 0);
        const deliveryFee = Math.max(0, Number(row.total) - subtotal);
        return {
          row,
          insert: {
            customer_name: row.customer_name || row.customer_phone,
            customer_phone: row.customer_phone,
            customer_address: row.customer_address ?? null,
            thana: null,
            district: row.district ?? null,
            notes: null,
            subtotal,
            delivery_fee: deliveryFee,
            discount: 0,
            total: Number(row.total),
            source: "web" as const,
            status: "web_pending" as const,
            payment_method: "cod",
            originated_from_incomplete: true,
          },
        };
      });
      const { data: created, error } = await supabase
        .from("orders")
        .insert(inserts.map((x) => x.insert))
        .select("id");
      if (error || !created) throw new Error(error?.message ?? "অর্ডার তৈরি ব্যর্থ");
      const itemRows: any[] = [];
      created.forEach((ord, idx) => {
        const its = inserts[idx].row.order_items ?? [];
        its.forEach((i) => {
          itemRows.push({
            order_id: ord.id,
            product_id: null,
            product_name: i.product_name,
            quantity: i.quantity,
            price: Number(i.price),
            subtotal: Number(i.price) * i.quantity,
          });
        });
      });
      if (itemRows.length) await supabase.from("order_items").insert(itemRows);
      await supabase.from("incomplete_orders").delete().in("id", ids);
      await supabase.from("incomplete_events").insert(picked.map((p) => ({ phone: p.customer_phone, event: "converted" })));
      toast.success(`${picked.length} টি পেন্ডিং এ পাঠানো হয়েছে`);
      setSelectedIds(new Set());
      qc.invalidateQueries({ queryKey: ["admin-orders-incomplete"] });
      qc.invalidateQueries({ queryKey: ["incomplete-count"] });
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
      scheduleOrderStatusCountRefresh(qc);
    } catch (e) { toast.error(e instanceof Error ? e.message : "ব্যর্থ"); }
  };

  const bulkIncompleteCancel = async () => {
    const ids = Array.from(selectedIds).filter((x) => x.startsWith("inc:")).map((x) => x.slice(4));
    if (!ids.length) return;
    if (!confirmWindow(`${ids.length} টি ইনকমপ্লিট অর্ডার ক্যান্সেল করবেন?`)) return;
    try {
      const picked = (incompleteRows ?? []).filter((r) => ids.includes(r.id.slice(4)));
      const { error } = await supabase.from("incomplete_orders").delete().in("id", ids);
      if (error) throw new Error(error.message);
      if (picked.length) {
        await supabase.from("incomplete_events").insert(picked.map((p) => ({ phone: p.customer_phone, event: "cancelled" })));
      }
      toast.success(`${ids.length} টি ক্যান্সেল হয়েছে`);
      setSelectedIds(new Set());
      qc.invalidateQueries({ queryKey: ["admin-orders-incomplete"] });
      qc.invalidateQueries({ queryKey: ["incomplete-count"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : "ব্যর্থ"); }
  };


  return (
    <div>
      {/* Search bar — works across the current status view */}
      <div className="mb-3 relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={`এই স্ট্যাটাসে সার্চ করুন — ফোন / ইনভয়েস / নাম / কনসাইনমেন্ট`}
          className="w-full pl-10 pr-9 py-2.5 rounded-xl border border-slate-200 bg-white text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand transition"
        />
        {search && (
          <button
            onClick={() => setSearch("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full hover:bg-slate-100 text-slate-500"
            title="ক্লিয়ার"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="flex gap-2 mb-3 overflow-x-auto pb-1">
        {statuses.map((s) => {
          const c = s === "incomplete" ? (incompleteCount ?? 0) : (counts?.[s] ?? 0);
          const active = filter === s;
          return (
            <button key={s} onClick={() => setFilter(s)}
              className={`px-3.5 py-1.5 rounded-full text-xs whitespace-nowrap font-bold inline-flex items-center gap-1.5 transition-all duration-200 ${
                active
                  ? "bg-gradient-to-br from-brand to-brand-dark text-white shadow-md scale-105"
                  : "bg-white border border-slate-200 text-slate-700 hover:border-brand/40 hover:shadow-sm"
              }`}
            >
              {statusEn[s]}
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${active ? "bg-white/25" : c > 0 ? "bg-brand/10 text-brand-dark" : "bg-slate-100 text-slate-500"}`}>
                {c}
              </span>
            </button>
          );
        })}
      </div>


      {selectedIds.size > 0 && (
        <div className="mb-3 flex w-full items-center gap-2 rounded-xl border border-slate-200 bg-gradient-to-r from-white via-slate-50 to-white px-3 py-2.5 text-sm flex-wrap overflow-visible shadow-sm">
          <span className="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full bg-gradient-to-br from-brand to-brand-dark text-white text-xs font-bold shadow-sm">
            <span className="w-5 h-5 inline-flex items-center justify-center rounded-full bg-white/25 text-[11px]">{selectedIds.size}</span>
            সিলেক্টেড
          </span>
          {mode === "list" && !isPendingFilter && (
            <ActionBtn onClick={bulkMoveToPending} icon={CheckCircle2} tone="amber">Pending এ পাঠান</ActionBtn>
          )}
          {mode === "list" && !isRtsFilter && (
            <ActionBtn onClick={bulkMoveToRts} icon={CheckCircle2} tone="indigo">RTS এ পাঠান</ActionBtn>
          )}
          {(filter === "pending" || filter === "rts" || filter === "cancelled") && (
            <ActionBtn onClick={bulkDeleteSelected} icon={Trash2} tone="rose">ডিলিট করুন</ActionBtn>
          )}

          
          {isRtsFilter && (
            <>
              <ActionBtn onClick={() => bulkSendCourier(1)} icon={Send} tone="emerald">{courier1Name} এ পাঠান</ActionBtn>
              <ActionBtn onClick={() => bulkSendCourier(2)} icon={Send} tone="emerald">{courier2Name} এ পাঠান</ActionBtn>

              <ActionBtn onClick={bulkPrintInvoice} icon={Printer} tone="blue">ইনভয়েস প্রিন্ট</ActionBtn>
              <ActionBtn onClick={bulkDuplicateCheck} icon={Copy} tone="purple">ডুবলিকেট চেক</ActionBtn>
              <ActionBtn onClick={bulkMoveToShipped} icon={CheckCircle2} tone="violet" title="কুরিয়ারে পাঠানোর পর Shipped এ মুভ করুন">Shipped এ মুভ</ActionBtn>
            </>
          )}
          {mode === "web" && !isIncomplete && (
            <>
              <ActionBtn onClick={() => bulkUpdateStatus("pending")} icon={CheckCircle2} tone="emerald" title="অর্ডার লিস্টে পাঠান (Pending)">অর্ডার লিস্টে পাঠান</ActionBtn>
              <select
                onChange={(e) => { const v = e.target.value; if (v && v !== "incomplete") { const ok = window.confirm(`স্ট্যাটাস "${statusEn[v as OrderStatus]}" এ পরিবর্তন করবেন?`); if (ok) bulkUpdateStatus(v as Exclude<OrderStatus, "incomplete">); e.target.value = ""; } }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold shadow-sm hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-brand/30"
                defaultValue=""
              >
                <option value="" disabled>স্ট্যাটাস চেন্জ...</option>
                <option value="hold">হোল্ড</option>
                <option value="cancelled">ক্যান্সেলড</option>
                <option value="web_pending">ওয়েব পেন্ডিং</option>
              </select>
              
            </>
          )}
          {isIncomplete && (
            <>
              <ActionBtn onClick={bulkIncompletePromote} icon={CheckCircle2} tone="emerald">ওয়েব পেন্ডিং এ পাঠান</ActionBtn>
              <ActionBtn onClick={bulkIncompleteCancel} icon={Trash2} tone="rose">ক্যান্সেল</ActionBtn>
            </>
          )}

          <button onClick={() => setSelectedIds(new Set())} className="ml-auto text-xs text-slate-500 hover:text-slate-900 font-semibold underline-offset-2 hover:underline">ক্লিয়ার</button>
        </div>
      )}

      {!isIncomplete && isError && (
        <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
          অর্ডার লোড হয়নি: {ordersError instanceof Error ? ordersError.message : "API request failed"}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-visible shadow-sm">
        <OrdersTableRows
          orders={displayRows}
          loading={isIncomplete ? (incompleteFetching && !incompleteRows) : (isFetching && !orderResult)}
          mode={mode}
          onOpen={handleOpen}
          selectedIds={selectedIds}
          onToggleOne={toggleOne}
          onToggleAll={toggleAll}

          allChecked={allChecked}
          headerExtra={isPendingFilter ? (
            <AmountSelectPopover rows={displayRows} onApply={(ids) => setSelectedIds(new Set(ids))} />
          ) : undefined}
          lockMap={lockMap}
          currentUserId={currentUserId}
          creatorMap={creatorMap}
          aiCallStatusMap={aiCallStatusMap}
          empty={isIncomplete ? "কোনো ইনকমপ্লিট অর্ডার নেই — কাস্টমার চেকআউটে ফোন দিয়ে অর্ডার শেষ না করলে এখানে আসবে" : (search ? `"${search}" এর সাথে মিলে এমন কোনো অর্ডার নেই` : "কোনো অর্ডার নেই")}
        />

      </div>

      {(mode === "list" || mode === "web") && totalRows > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span className="font-semibold">প্রতি পেইজে</span>
            <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value) as PageSize)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-brand/30"><option value={20}>20</option><option value={50}>50</option><option value={70}>70</option><option value={100}>100</option><option value={200}>200</option></select>
            <span>অর্ডার · মোট {totalRows}</span>
          </div>
          <div className="flex items-center gap-1">
            <button disabled={page === 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold disabled:opacity-40">Previous</button>
            {Array.from({ length: Math.min(10, totalPages) }, (_, i) => {
              const start = Math.floor((page - 1) / 10) * 10 + 1;
              return start + i;
            }).filter((p) => p <= totalPages).map((p) => (
              <button key={p} onClick={() => setPage(p)} className={`min-w-8 rounded-lg px-2 py-1.5 text-xs font-bold ${page===p ? 'bg-gradient-to-br from-brand to-brand-dark text-white shadow-sm' : 'border border-slate-200 text-slate-700 hover:bg-slate-50'}`}>{p}</button>
            ))}
            <button disabled={page === totalPages} onMouseEnter={prefetchNextPage} onFocus={prefetchNextPage} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold disabled:opacity-40">Next</button>
          </div>
        </div>
      )}

      {sendModal && (
        <SendProgressModal
          rows={sendModal}
          done={sendDone}
          onClose={() => { setSendModal(null); setSelectedIds(new Set()); }}
        />
      )}

      {dupModal && (
        <DuplicateModal
          loading={dupModal.loading}
          rows={dupModal.rows}
          onDelete={handleDeleteDup}
          onClose={() => setDupModal(null)}
        />
      )}
    </div>
  );
}

function confirmWindow(msg: string) {
  if (typeof window === "undefined") return false;
  return window.confirm(msg);
}

type Tone = "emerald" | "amber" | "indigo" | "blue" | "purple" | "violet" | "rose";
const TONE_CLASSES: Record<Tone, string> = {
  emerald: "bg-gradient-to-br from-emerald-500 to-emerald-700 hover:shadow-emerald-300/40",
  amber:   "bg-gradient-to-br from-amber-500 to-amber-600 hover:shadow-amber-300/40",
  indigo:  "bg-gradient-to-br from-indigo-500 to-indigo-700 hover:shadow-indigo-300/40",
  blue:    "bg-gradient-to-br from-sky-500 to-blue-700 hover:shadow-blue-300/40",
  purple:  "bg-gradient-to-br from-fuchsia-500 to-purple-700 hover:shadow-purple-300/40",
  violet:  "bg-gradient-to-br from-violet-500 to-violet-700 hover:shadow-violet-300/40",
  rose:    "bg-gradient-to-br from-rose-500 to-rose-700 hover:shadow-rose-300/40",
};
function ActionBtn({ onClick, icon: Icon, tone, title, children }: {
  onClick: () => void; icon: typeof Send; tone: Tone; title?: string; children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-lg text-white text-xs font-bold shadow-sm hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition-all duration-150 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5" /> {children}
    </button>
  );
}

type DupRow = {
  id: string; invoice: string; phone: string; name: string;
  total: number; status: OrderStatus; consignment: string | null; created_at: string;
};

/* ───────────── Send Progress Modal ───────────── */
function SendProgressModal({ rows, done, onClose }: { rows: SendProgress[]; done: boolean; onClose: () => void }) {
  const okCount = rows.filter((r) => r.status === "ok").length;
  const failCount = rows.filter((r) => r.status === "fail").length;
  const pendingCount = rows.filter((r) => r.status === "pending").length;
  const processed = okCount + failCount;
  const pct = Math.round((processed / Math.max(rows.length, 1)) * 100);
  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 animate-fade-in">
      <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden animate-scale-in">
        {/* Gradient header */}
        <div className="relative bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 px-6 py-5 text-white">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-full bg-white/20 backdrop-blur flex items-center justify-center">
                {done ? <CheckCircle2 className="w-6 h-6" /> : <Send className="w-5 h-5 animate-pulse" />}
              </div>
              <div>
                <div className="font-bold text-lg leading-tight">{done ? "আপলোড সম্পন্ন" : "Steadfast এ আপলোড হচ্ছে"}</div>
                <div className="text-xs text-white/80 mt-0.5">{processed} / {rows.length} প্রসেসড · {pendingCount} বাকি</div>
              </div>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-full hover:bg-white/20 transition"><X className="w-4 h-4" /></button>
          </div>
          {/* Progress bar */}
          <div className="mt-4 flex items-center gap-3">
            <div className="flex-1 h-2.5 bg-white/20 rounded-full overflow-hidden">
              <div
                className="h-full bg-white rounded-full transition-all duration-700 ease-out relative overflow-hidden"
                style={{ width: `${pct}%` }}
              >
                {!done && <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/60 to-transparent animate-[shimmer_1.5s_infinite]" />}
              </div>
            </div>
            <span className="text-sm font-bold tabular-nums w-12 text-right">{pct}%</span>
          </div>
          {/* Stats pills */}
          <div className="flex gap-2 mt-3">
            <span className="px-2.5 py-1 rounded-full bg-white/20 text-xs font-semibold inline-flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" /> {okCount} সফল
            </span>
            {failCount > 0 && (
              <span className="px-2.5 py-1 rounded-full bg-rose-500/90 text-xs font-semibold inline-flex items-center gap-1">
                <X className="w-3 h-3" /> {failCount} ব্যর্থ
              </span>
            )}
            {pendingCount > 0 && (
              <span className="px-2.5 py-1 rounded-full bg-white/20 text-xs font-semibold inline-flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin" /> {pendingCount} প্রসেসিং
              </span>
            )}
          </div>
        </div>

        {/* Rows */}
        <div className="max-h-[55vh] overflow-y-auto divide-y">
          {rows.map((r, i) => (
            <div
              key={r.id}
              className={`flex items-center gap-3 px-5 py-3 transition-all duration-300 ${
                r.status === "ok" ? "bg-emerald-50/40" : r.status === "fail" ? "bg-rose-50/40" : ""
              }`}
              style={{ animation: r.status !== "pending" ? `fade-in 0.4s ease-out` : undefined }}
            >
              <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 bg-slate-100 text-slate-500">
                {i + 1}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold">{r.invoice}</span>
                  {r.tracking && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold font-mono">
                      CN: {r.tracking}
                    </span>
                  )}
                </div>
                {r.message && r.status === "fail" && (
                  <div className="text-[11px] text-rose-600 truncate mt-0.5" title={r.message}>{r.message}</div>
                )}
              </div>
              <div className="shrink-0">
                {r.status === "pending" && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 text-blue-600 text-xs font-semibold">
                    <Loader2 className="w-3 h-3 animate-spin" /> Uploading
                  </span>
                )}
                {r.status === "ok" && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold animate-scale-in">
                    <CheckCircle2 className="w-3 h-3" /> Uploaded
                  </span>
                )}
                {r.status === "fail" && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 text-xs font-bold animate-scale-in">
                    <X className="w-3 h-3" /> Failed
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="px-5 py-3 border-t bg-slate-50 flex justify-between items-center">
          <div className="text-xs text-muted-foreground">
            {done ? "✓ আপলোড সম্পন্ন হয়েছে" : "অনুগ্রহ করে অপেক্ষা করুন..."}
          </div>
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition disabled:opacity-50"
            disabled={!done}
          >
            {done ? "Close" : "Processing..."}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ───────────── Duplicate Modal ───────────── */
function DuplicateModal({ loading, rows, onDelete, onClose }: { loading: boolean; rows: DupRow[]; onDelete: (id: string) => void; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3">
      <div className="bg-white rounded-xl w-full max-w-3xl shadow-xl">
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <div>
            <div className="font-bold">Check Duplicate Orders</div>
            <div className="text-xs text-muted-foreground">ডেলিভার্ড বাদে সব স্ট্যাটাস (RTS, Shipped, Pending, ইত্যাদি) চেক করা হয়েছে</div>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-muted rounded"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 max-h-[65vh] overflow-y-auto">
          {loading && <p className="text-center py-8 text-sm text-muted-foreground">চেক করা হচ্ছে...</p>}
          {!loading && rows.length === 0 && <p className="text-center py-8 text-sm text-emerald-700 font-semibold">কোনো ডুবলিকেট পাওয়া যায়নি ✓</p>}
          {!loading && rows.length > 0 && (
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr><th className="text-left pb-2">Invoice</th><th className="text-left pb-2">নাম</th><th className="text-left pb-2">ফোন</th><th className="text-left pb-2">স্ট্যাটাস</th><th className="text-right pb-2">অ্যাকশন</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="py-2 font-mono text-xs">{r.invoice}</td>
                    <td className="py-2">{r.name}</td>
                    <td className="py-2 font-mono text-xs">{r.phone}</td>
                    <td className="py-2"><span className={`text-xs px-2 py-0.5 rounded font-semibold ${statusColor[r.status]}`}>{statusEn[r.status]}</span></td>
                    <td className="py-2 text-right">
                      <button onClick={() => onDelete(r.id)} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700">
                        <Trash2 className="w-3 h-3" /> ডিলিট
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type OrderItemRow = {
  id: string; product_name: string; quantity: number;
  price: number; product_id: string | null; image?: string;
};

type OrderRow = {
  id: string; invoice_no: string | null; source?: "web" | "manual" | "messenger" | "incomplete" | null; marketing_source?: "facebook_ads" | "tiktok_ads" | "organic" | "direct" | "unknown" | "manual_order" | null; customer_name: string;
  customer_phone: string; alternative_phone?: string | null; customer_address?: string | null;
  thana?: string | null; district?: string | null;
  created_at: string; updated_at?: string | null; total: number; status: OrderStatus;
  courier_consignment?: string | null; courier_display_name?: string | null; printed_at?: string | null;
  order_items?: OrderItemRow[];
  assigned_to?: string | null;
  created_by?: string | null;
  notes?: string | null;
  originated_from_incomplete?: boolean | null;
  originated_from_import?: boolean | null;
};

type OrdersPage = { rows: OrderRow[]; total: number };


/** Show first 3 product thumbnails; collapse the rest into a "+N" pill that
 *  opens a hover/click popover with all remaining items. */
function OrderItemsThumbs({ items }: { items: OrderItemRow[] }) {
  const [open, setOpen] = useState(false);
  if (!items?.length) return <span className="text-xs text-muted-foreground">—</span>;
  const visible = items.slice(0, 3);
  const rest = items.slice(3);
  const Thumb = ({ it, size = "w-12 h-12" }: { it: OrderItemRow; size?: string }) => (
    <div className="relative shrink-0" title={`${it.product_name} × ${it.quantity}`}>
      {it.image ? (
        <SafeImage src={it.image} alt="" loading="eager" className={`${size} object-cover rounded border`} />
      ) : (
        <div className={`${size} rounded border bg-muted`} />
      )}
      {it.quantity > 1 && (
        <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-brand text-white text-[10px] font-bold flex items-center justify-center border border-white">
          {it.quantity}
        </span>
      )}
    </div>
  );
  return (
    <div className="flex flex-wrap gap-1.5 items-center relative">
      {visible.map((it) => <Thumb key={it.id} it={it} />)}
      {rest.length > 0 && (
        <div className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="w-12 h-12 rounded border-2 border-dashed border-brand/40 bg-brand/5 text-brand-dark text-[11px] font-bold inline-flex items-center justify-center hover:bg-brand/10 transition"
            title={`আরও ${rest.length} টি প্রোডাক্ট দেখুন`}
            aria-label="more items"
          >
            +{rest.length}
            <span className="ml-0.5">···</span>
          </button>
          {open && (
            <div className="absolute z-30 left-0 top-full mt-1 p-2 bg-white border border-slate-200 rounded-xl shadow-xl min-w-[220px] max-w-[300px]">
              <div className="text-[11px] font-bold text-slate-500 mb-1.5 px-1">আরও {rest.length} টি প্রোডাক্ট</div>
              <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
                {rest.map((it) => (
                  <div key={it.id} className="flex items-center gap-2 w-full p-1 rounded hover:bg-slate-50">
                    <Thumb it={it} size="w-10 h-10" />
                    <div className="text-[11px] text-slate-700 line-clamp-2 flex-1">{it.product_name}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const normalizeProductName = (name: string) =>
  (name ?? "").toString().normalize("NFKC").toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();

/** Conservative fallback: exact/full-token matches only; ambiguous matches stay empty. */
function findBestProductImage(raw: string, candidates: Array<{ name: string; image: string }>) {
  const target = normalizeProductName(raw);
  if (!target) return "";
  const targetTokens = target.split(" ").filter(Boolean);
  let bestImage = "";
  let bestScore = 0;
  let tied = false;
  for (const candidate of candidates) {
    if (!candidate.name || !candidate.image) continue;
    const name = normalizeProductName(candidate.name);
    if (!name) continue;
    const tokens = name.split(" ").filter(Boolean);
    let score = 0;
    if (target === name) score = 100;
    else if (tokens.length >= 2 && target.includes(name)) score = 90 + tokens.length;
    else if (tokens.length >= 2 && tokens.every((token) => targetTokens.includes(token))) score = 80 + tokens.length;
    else if (tokens.length === 1 && tokens[0].length >= 4 && targetTokens.includes(tokens[0])) score = 70;
    if (score > bestScore) {
      bestScore = score;
      bestImage = candidate.image;
      tied = false;
    } else if (score > 0 && score === bestScore && candidate.image !== bestImage) {
      tied = true;
    }
  }
  return tied ? "" : bestImage;
}

/** Always deliver order thumbnails through the site's Cloudflare R2-backed media route.
 * Existing records may still contain legacy Supabase Storage URLs; those are converted
 * to the corresponding R2 asset key so the browser never loads the Supabase URL directly.
 */
function toR2MediaUrl(raw: string): string {
  return raw?.trim() ? toImg(raw) : "";
}

/** Resolve a thumbnail for every order item:
 *  1) by product_id, 2) by product name from the products table,
 *  3) by product name from landing page packages/addons (custom landing offers). */
const PRODUCT_IMAGE_CACHE_TTL = 30 * 60_000; // ৩০ মিনিট — ডেটা খরচ কমাতে
const PRODUCT_IMAGE_CACHE_KEY = "admin-product-image-cache-v9";
let productImageCache: { expiresAt: number; idMap: Record<string, string>; nameMap: Record<string, string>; comboImageMap: Record<string, string>; nutrimixImage: string; productCandidates: Array<{ name: string; image: string }>; landingCandidates: Array<{ name: string; image: string }> } | null = null;
let productImageCachePromise: Promise<typeof productImageCache> | null = null;

async function loadProductImageCache() {
  const now = Date.now();
  if (productImageCache && productImageCache.expiresAt > now) return productImageCache;
  if (!productImageCache && typeof window !== "undefined") {
    try {
      const saved = JSON.parse(window.localStorage.getItem(PRODUCT_IMAGE_CACHE_KEY) || "null");
      if (saved && saved.expiresAt > now && saved.idMap) { productImageCache = saved; return saved; }
    } catch {}
  }
  if (productImageCachePromise) return productImageCachePromise;

  productImageCachePromise = (async () => {
    const [{ data: catalog }, { data: pages }] = await Promise.all([
      supabase.from("products").select("id,name,images"),
      supabase.from("landing_pages").select("slug,title,hero_image,addons,planting_steps,products(name,images)").limit(200),
    ]);

    const idMap: Record<string, string> = {};
    const nameMap: Record<string, string> = {};
    const comboImageMap: Record<string, string> = {};
    let nutrimixImage = "";

    for (const p of catalog ?? []) {
      const img = ((p.images as string[] | null) ?? [])[0] ?? "";
      if (p.id && img) idMap[p.id] = img;
      const key = normalizeProductName(String(p.name ?? ""));
      if (key && img && !nameMap[key]) nameMap[key] = img;
    }

    const productCatalog = (catalog ?? [])
      .map((p: any) => ({
        name: normalizeProductName(String(p.name ?? "")),
        image: (((p.images as string[] | null) ?? [])[0] ?? "") as string,
      }))
      .filter((p) => p.name && p.image);

    const landingCandidates: Array<{ name: string; image: string }> = [];
    for (const pg of (pages ?? []) as any[]) {
      const pageSlug = normalizeProductName(String(pg?.slug ?? ""));
      const pageTitle = normalizeProductName(String(pg?.title ?? ""));
      const heroImage = String(pg?.hero_image ?? "").trim();
      if (heroImage) {
        if (pageSlug) landingCandidates.push({ name: pageSlug, image: heroImage });
        if (pageTitle) landingCandidates.push({ name: pageTitle, image: heroImage });
        // Prefer the CURRENT 48-type offer page (৳299, nationwide free delivery).
        // The legacy "48-seed-combo-new" page is an older ৳349/৳350 offer;
        // it must never overwrite the current offer image if Supabase returns it later.
        const isCurrent48ComboPage = pageSlug === "seedcombo copy mwanao76";
        const isLegacy48ComboPage = pageSlug === "48 seed combo new" || pageSlug.includes("48 seed combo");
        if (isCurrent48ComboPage || (isLegacy48ComboPage && !comboImageMap["48 seed combo"])) {
          comboImageMap["48 seed combo"] = heroImage;
          comboImageMap["৪৮ প্রকার কম্বো"] = heroImage;
          comboImageMap["২৪ প্রকার ২৪ প্রকার ফ্রি"] = heroImage;
          landingCandidates.push(
            { name: "48 seed combo", image: heroImage },
            { name: "৪৮ প্রকার কম্বো", image: heroImage },
            { name: "২৪ প্রকার ২৪ প্রকার ফ্রি", image: heroImage },
          );
        }
      }
      const mainProduct = pg?.products;
      if (mainProduct?.name) {
        const key = normalizeProductName(mainProduct.name);
        const image = (Array.isArray(mainProduct.images) ? mainProduct.images[0] : "") || "";
        if (key && image) nameMap[key] = image;
        landingCandidates.push({ name: key, image });
      }
      for (const a of Array.isArray(pg?.addons) ? pg.addons : []) {
        const key = normalizeProductName(a?.name ?? "");
        const image = String(a?.image ?? "").trim();
        // Use the exact image saved in this landing page's Product editor.
        if (key && image) nameMap[key] = image;
        if (a?.product_id && image) idMap[String(a.product_id)] = image;
        landingCandidates.push({ name: key, image });
      }
      const plantingSteps = pg?.planting_steps;
      const popup = plantingSteps;
      if (popup && typeof popup === "object" && popup.nutrimix_offer_image) {
        const key = normalizeProductName(String(popup.nutrimix_offer_name ?? ""));
        const image = String(popup.nutrimix_offer_image).trim();
        if (key) nameMap[key] = image;
        // The popup's dedicated Nutrimix image is the authoritative thumbnail
        // for Nutrimix/অনুখাদ্য line items, whose order name may be shortened.
        if (image && /nutrimix|নিউট্রিমিক্স|অনুখাদ্য/i.test(key)) nutrimixImage = image;
        landingCandidates.push({ name: key, image });
      }
      const comboOffers = plantingSteps && typeof plantingSteps === "object" && Array.isArray((plantingSteps as any).combo_offers)
        ? (plantingSteps as any).combo_offers
        : [];
      for (const offer of comboOffers) {
        const key = normalizeProductName(offer?.name ?? "");
        const image = String(offer?.image ?? "").trim();
        if (key && image) {
          comboImageMap[key] = image;
          nameMap[key] = image;
        }
        landingCandidates.push({ name: key, image });
      }
    }

    // Landing-page editor images above intentionally override the global catalog image.
    // Do not fuzzy-match similar product names: Rani Lanka must never resolve to Naga.

    // Persist only after landing-page add-ons and popup offers are merged.
    // Saving earlier left Nutrimix absent after a refresh until the cache expired.
    const expiresAt = Date.now() + PRODUCT_IMAGE_CACHE_TTL;
    productImageCache = { expiresAt, idMap, nameMap, comboImageMap, nutrimixImage, productCandidates: productCatalog, landingCandidates };
    try { window.localStorage.setItem(PRODUCT_IMAGE_CACHE_KEY, JSON.stringify(productImageCache)); } catch {}

    return productImageCache;
  })().finally(() => {
    productImageCachePromise = null;
  });

  return productImageCachePromise;
}

/** Resolve order-item thumbnails using a short-lived shared catalog cache.
 *  This preserves the existing matching priority while preventing every
 *  20/50/100-row page from downloading the full products + landing-page
 *  catalogs (and prevents duplicate concurrent catalog requests).
 */
async function attachProductImages(orders: OrderRow[]): Promise<OrderRow[]> {
  if (!orders.length) return orders;
  const allItems = orders.flatMap((o) => o.order_items ?? []);
  if (!allItems.length) return orders;

  const cache = await loadProductImageCache();
  if (!cache) return orders;

  const { idMap, nameMap, comboImageMap, nutrimixImage, productCandidates, landingCandidates } = cache;

  return orders.map((o) => ({
    ...o,
    order_items: (o.order_items ?? []).map((it) => {
      const key = normalizeProductName(it.product_name);
      const itemName = String(it.product_name ?? "");
      const is48SeedCombo = (/(?:48|৪৮)/.test(itemName) || /(?:24|২৪)[^0-9০-৯]*(?:24|২৪)/.test(itemName)) &&
        /(?:combo|কম্বো|প্রকার|seed|বীজ|free|ফ্রি)/i.test(itemName);
      return {
        ...it,
        image: toR2MediaUrl(
          (/nutrimix|নিউট্রিমিক্স|অনুখাদ্য/i.test(itemName) && nutrimixImage) ||
          (is48SeedCombo && comboImageMap["48 seed combo"]) ||
          nameMap[key] ||
          comboImageMap[key] ||
          (it.product_id ? idMap[it.product_id] : "") ||
          findBestProductImage(it.product_name, productCandidates ?? []) ||
          findBestProductImage(it.product_name, landingCandidates ?? []) ||
          it.image ||
          "",
        ),
      };
    }),
  }));
}

/* ───────────── Invoice HTML Builder (clean, minimal) ───────────── */
type InvoiceOrder = OrderRow & { courier_consignment?: string | null; courier_display_name?: string | null };
const LOGO_URL = (typeof window !== "undefined" ? window.location.origin : "") + logoUrl;
function buildInvoicesHTML(orders: InvoiceOrder[], ids: string[]) {
  const css = `
    *{box-sizing:border-box}
    @page{size:A4;margin:12mm}
    body{font-family:'Segoe UI',Arial,sans-serif;margin:0;padding:0;color:#0f172a;background:#fff}
    .inv{max-width:800px;margin:0 auto;padding:24px;page-break-after:always}
    .head{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;border-bottom:3px solid #0f172a;padding-bottom:14px;margin-bottom:18px;gap:18px}
    .logo{width:90px;height:90px;border-radius:10px;object-fit:cover;background:#f1f5f9;border:1px solid #e2e8f0}
    .invtitle{font-size:42px;font-weight:900;letter-spacing:4px;color:#0f172a;line-height:1;text-align:center;justify-self:center}
    .invtitle .num{color:#8b0000}
    .invtitle .courier{display:block;font-size:11px;font-weight:700;letter-spacing:.5px;color:#64748b;margin-top:6px;text-transform:none}
    .invspacer{width:90px}
    .meta{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:24px;font-size:13px;margin-bottom:14px;color:#334155;line-height:1.6}
    .meta b{color:#0f172a}
    .customer-details{min-width:0;overflow-wrap:anywhere}
    .courier-details{text-align:right;white-space:nowrap}
    .cust{border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;margin-bottom:14px;font-size:13px;line-height:1.6}
    .cust .name{font-size:17px;font-weight:800;color:#0f172a}
    table.items{width:100%;border-collapse:collapse;margin-top:6px;font-size:14px}
    table.items th{background:#0f172a;color:#fff;padding:10px 12px;text-align:left;font-size:12px;letter-spacing:1px;text-transform:uppercase}
    table.items td{padding:10px 12px;border-bottom:1px solid #e2e8f0}
    table.items th:last-child,table.items td:last-child{text-align:center;width:120px;font-weight:700}
    .totals{margin-top:18px;display:flex;justify-content:flex-end}
    .sumbox{min-width:280px;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden}
    .sumrow{display:flex;justify-content:space-between;padding:8px 14px;font-size:13px}
    .sumrow:nth-child(odd){background:#f8fafc}
    .sumrow.total{background:#0f172a;color:#fff;font-weight:800;font-size:16px}
    .footer{text-align:center;margin-top:24px;font-size:12px;color:#64748b;border-top:1px dashed #cbd5e1;padding-top:10px}
  `;
  const body = orders.map((o) => {
    const inv = (o.invoice_no ?? o.id.slice(0, 8)).toUpperCase();
    const invMatch = inv.match(/^([A-Za-z]+)(.*)$/);
    const invHtml = invMatch ? `${escapeHtml(invMatch[1])}<span class="num">${escapeHtml(invMatch[2])}</span>` : escapeHtml(inv);
    const items = o.order_items ?? [];
    const itemRows = items.map((i) => `<tr><td>${escapeHtml(i.product_name)}</td><td>${i.quantity}</td></tr>`).join("");
    const subtotal = items.length ? items.reduce((a, i) => a + Number(i.price) * i.quantity, 0) : Number(o.total);
    const delivery = Math.max(0, Number(o.total) - subtotal);
    const tracking = o.courier_consignment ?? "";
    const address = [o.customer_address, o.thana, o.district]
      .map((part) => part?.trim()).filter(Boolean).join(", ");
    return `
      <div class="inv">
        <div class="head">
          <img class="logo" src="${escapeHtml(LOGO_URL)}" alt="logo"/>
          <div class="invtitle">${invHtml}${o.courier_display_name ? `<span class="courier">${escapeHtml(o.courier_display_name)}</span>` : ""}</div>
          <div class="invspacer"></div>
        </div>
        <div class="meta">
          <div class="customer-details">
            <div><b>কাস্টমার:</b> ${escapeHtml(o.customer_name)}</div>
            <div><b>ফোন:</b> ${escapeHtml(o.customer_phone)}</div>
            ${address ? `<div><b>ঠিকানা:</b> ${escapeHtml(address)}</div>` : ""}
          </div>
          <div class="courier-details">
            <div><b>কুরিয়ার:</b> Steadfast${tracking ? ` · ${escapeHtml(tracking)}` : ""}</div>
            <div><b>তারিখ:</b> ${format(new Date(o.created_at), "dd MMM yyyy")}</div>
          </div>
        </div>
        <table class="items">
          <thead><tr><th>প্রোডাক্ট</th><th>কোয়ান্টিটি</th></tr></thead>
          <tbody>${itemRows}</tbody>
        </table>
        <div class="totals">
          <div class="sumbox">
            <div class="sumrow"><span>সাবটোটাল</span><span>৳ ${subtotal.toFixed(0)}</span></div>
            <div class="sumrow"><span>ডেলিভারি চার্জ</span><span>৳ ${delivery.toFixed(0)}</span></div>
            <div class="sumrow total"><span>মোট</span><span>৳ ${Number(o.total).toFixed(0)}</span></div>
          </div>
        </div>
        <div class="footer">ধন্যবাদ — Sheikh Seeds থেকে কেনাকাটার জন্য</div>
      </div>`;
  }).join("");
  const printScript = `<script>
    window.onload=function(){setTimeout(function(){window.print()},300)};
  </script>`;
  return `<!doctype html><html><head><meta charset="utf-8"/><title>Invoices</title><style>${css}</style></head>
    <body>${body}${printScript}</body></html>`;
}

function escapeHtml(s: string) {
  return (s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

// Successful courier history is scoped to a single web-order lifecycle.
const COURIER_CLIENT_CACHE_VERSION = "hoorin-courier-history-v13";
const COURIER_HISTORY_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function courierClientCacheKey(phone: string, orderCreatedAt?: string | null) {
  return `${COURIER_CLIENT_CACHE_VERSION}:${phone}:${orderCreatedAt ?? "no-order-date"}`;
}

function readCourierClientCache(phone: string, orderCreatedAt?: string | null): any | null {
  if (!phone || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(courierClientCacheKey(phone, orderCreatedAt));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const fetchedAt = Number(parsed?._fetchedAt ?? 0);
    const orderAt = orderCreatedAt ? new Date(orderCreatedAt).getTime() : 0;
    if (!parsed?.configured || parsed?.error || !parsed?.overall ||
        !Number.isFinite(fetchedAt) || fetchedAt <= 0 ||
        Date.now() - fetchedAt >= COURIER_HISTORY_MAX_AGE_MS ||
        (orderAt > 0 && fetchedAt < orderAt)) return null;
    return parsed;
  } catch { return null; }
}

function useSharedCourierHistory(phone: string, enabled: boolean, orderCreatedAt?: string | null) {
  const fn = useServerFn(fetchCourierHistory);
  const cached = readCourierClientCache(phone, orderCreatedAt);
  const query = useQuery({
    queryKey: [COURIER_CLIENT_CACHE_VERSION, phone, orderCreatedAt ?? null],
    enabled: enabled && phone.length >= 10,
    queryFn: async () => readCourierClientCache(phone, orderCreatedAt) ?? fn({ data: { phone, orderCreatedAt: orderCreatedAt ?? undefined } }),
    initialData: cached ?? undefined,
    staleTime: COURIER_HISTORY_MAX_AGE_MS,
    gcTime: COURIER_HISTORY_MAX_AGE_MS,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    retry: 1,
    retryDelay: (attempt) => 600 * (attempt + 1),
  });
  useEffect(() => {
    const result = query.data;
    if (!result?.configured || result.error || !result.overall || typeof window === "undefined") return;
    try { window.localStorage.setItem(courierClientCacheKey(phone, orderCreatedAt), JSON.stringify({ ...result, _fetchedAt: Date.now() })); } catch { /* server cache fallback */ }
  }, [phone, orderCreatedAt, query.data]);
  return query;
}

function CourierSuccessCell({ phone, orderCreatedAt, mode }: { phone: string; orderCreatedAt?: string | null; mode: "web" | "list" }) {
  const cellRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const digits = normalizePhone(phone);
  const enabled = mode === "web" && digits.length >= 10;
  const cachedClientResult = readCourierClientCache(digits, orderCreatedAt);

  useEffect(() => {
    if (!enabled || cachedClientResult || inView) return;
    const node = cellRef.current;
    if (!node || typeof IntersectionObserver === "undefined") { setInView(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) { setInView(true); observer.disconnect(); }
    }, { rootMargin: "320px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [cachedClientResult, enabled, inView]);

  const { data, isFetching } = useSharedCourierHistory(digits, enabled && (inView || !!cachedClientResult), orderCreatedAt);

  let content: ReactNode = <span className="text-xs text-muted-foreground">—</span>;
  const displayData = data ?? cachedClientResult;
  if (enabled && inView && isFetching && !displayData) {
    content = <span className="text-xs text-muted-foreground">লোড...</span>;
  } else if (displayData?.configured) {
    const total = displayData.overall?.total ?? displayData.stats.reduce((sum: number, stat: any) => sum + stat.total, 0);
    const success = displayData.overall?.success ?? displayData.stats.reduce((sum: number, stat: any) => sum + stat.success, 0);
    const cancelled = displayData.overall?.cancelled ?? displayData.stats.reduce((sum: number, stat: any) => sum + stat.cancelled, 0);
    if (total) {
      const rate = Math.round((success / total) * 100);
      const ring = rate >= 80 ? "border-emerald-500 text-emerald-700" : rate >= 50 ? "border-amber-500 text-amber-700" : "border-rose-500 text-rose-700";
      content = (
        <div className="flex items-center gap-2">
          <div className={`w-9 h-9 rounded-full border-[3px] ${ring} flex items-center justify-center text-[10px] font-bold`}>{rate}%</div>
          <div className="text-[11px] leading-tight">
            <div className="font-bold text-slate-700">Overall</div>
            <div className="text-emerald-700">Success: <b>{rate}%</b></div>
            <div className="text-muted-foreground">Order: <b>{success}/{total}</b></div>
            <div className="text-rose-600">Cancel: <b>{cancelled}</b></div>
          </div>
        </div>
      );
    } else {
      content = <span className="text-xs text-muted-foreground">কোনো রেকর্ড নেই</span>;
    }
  }
  return <div ref={cellRef} className="flex min-h-9 items-center">{content}</div>;
}

function RelativeUpdatedTime({ value }: { value?: string | null }) {
  const [, refresh] = useState(0);


  if (!value) return null;
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return null;

  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  let label = 'এইমাত্র';
  if (seconds >= 86400) label = `${Math.floor(seconds / 86400)} দিন`;
  else if (seconds >= 3600) label = `${Math.floor(seconds / 3600)} ঘণ্টা`;
  else if (seconds >= 60) label = `${Math.floor(seconds / 60)} মিনিট`;
  else if (seconds > 0) label = `${seconds} সেকেন্ড`;

  return (
    <div
      className="text-[10px] text-slate-400 mt-0.5"
      title={`শেষ আপডেট: ${format(new Date(value), "dd MMM yyyy, hh:mm a")}`}
    >
      শেষ আপডেট: {label}{label === 'এইমাত্র' ? '' : ' আগে'}
    </div>
  );
}

function AmountSelectPopover({
  rows,
  onApply,
}: {
  rows: OrderRow[];
  onApply: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [dir, setDir] = useState<"gte" | "lt">("gte");

  const amt = Number(amount);
  const valid = amount.trim() !== "" && Number.isFinite(amt) && amt > 0;
  const matched = valid
    ? rows.filter((o) => (dir === "gte" ? Number(o.total) >= amt : Number(o.total) < amt))
    : [];

  const apply = () => {
    if (!valid || matched.length === 0) return;
    onApply(matched.map((o) => o.id));
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="টাকা অনুরোধী সিলেক্ট"
          aria-label="টাকা অনুরোধী সিলেক্ট"
          className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:border-brand/50 hover:bg-brand/5 hover:text-brand-dark"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="bottom" sideOffset={8} className="w-[272px] rounded-2xl border border-slate-200 p-0 shadow-xl">
        <div className="flex items-center gap-2.5 rounded-t-2xl border-b border-slate-100 bg-gradient-to-r from-brand/10 via-brand/5 to-transparent px-3.5 py-2.5">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-xl bg-gradient-to-br from-brand to-brand-dark text-white shadow-sm">
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </span>
          <div className="leading-tight">
            <div className="text-[12px] font-bold text-slate-800">টাকা অনুরোধী সিলেক্ট</div>
            <div className="text-[10px] text-slate-500">Pending অর্ডার থেকে ফিল্টার করুন</div>
          </div>
        </div>

        <div className="space-y-3 p-3.5">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setDir("gte")}
              className={`rounded-lg py-1.5 text-[11px] font-bold transition ${dir === "gte" ? "bg-white text-brand-dark shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
            >
              এর বেশি
            </button>
            <button
              type="button"
              onClick={() => setDir("lt")}
              className={`rounded-lg py-1.5 text-[11px] font-bold transition ${dir === "lt" ? "bg-white text-brand-dark shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
            >
              এর কম
            </button>
          </div>

          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">৳</span>
            <input
              type="number"
              min={1}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") apply(); }}
              placeholder="যেমেন ৩০০"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-7 pr-3 text-sm font-bold text-slate-800 focus:border-brand focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand/25"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[300, 500, 1000].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setAmount(String(p))}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${amount === String(p) ? "border-brand/40 bg-brand/10 text-brand-dark" : "border-slate-200 bg-white text-slate-600 hover:border-brand/30 hover:text-brand-dark"}`}
              >
                ৳{p}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
            <span className="text-[11px] font-semibold text-slate-500">
              {dir === "gte" ? "এর বেশি" : "এর কম"} মিলেছো
            </span>
            <span className="text-[12px] font-bold text-brand-dark">{matched.length} টি অর্ডার</span>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={apply}
              disabled={!valid || matched.length === 0}
              className="flex-1 rounded-xl bg-gradient-to-br from-brand to-brand-dark py-2 text-[12px] font-bold text-white shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              সিলেক্ট করুন
            </button>
            <button
              type="button"
              onClick={() => { setAmount(""); onApply([]); }}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12px] font-bold text-slate-600 transition hover:bg-slate-50"
            >
              ক্লিয়ার
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function OrdersTableRows({
  orders, loading, mode, onOpen, empty,
  selectedIds, onToggleOne, onToggleAll, allChecked, headerExtra,
  lockMap, currentUserId, creatorMap, aiCallStatusMap,
}: {
  orders: OrderRow[]; loading?: boolean; mode?: "web" | "list";
  onOpen: (id: string) => void;
  empty: string;
  selectedIds?: Set<string>;
  onToggleOne?: (id: string) => void;
  onToggleAll?: () => void;
  allChecked?: boolean;
  headerExtra?: ReactNode;
  lockMap?: Map<string, { user_id: string; user_name: string }>;
  currentUserId?: string | null;
  creatorMap?: Map<string, string>;
  aiCallStatusMap: Map<string, { order_id: string; queue_status: string | null; attempts: number; call_label: string | null; call_disposition: string | null; error_reason: string | null }>;
}) {
  const isWeb = mode === "web";
  const isList = mode === "list";
  const { isAdmin } = useAuth();
  const showCheckbox = !!selectedIds && !!onToggleOne && (isWeb || isList);
  const colCount = (showCheckbox ? 1 : 0) + 5; // created, customer, items, courier, action

  return (
    <div className="overflow-x-auto overscroll-x-contain [-webkit-overflow-scrolling:touch]">
      <table className="w-full min-w-[980px] lg:min-w-full text-sm table-auto">
        <thead className="bg-muted">
          <tr>
            {showCheckbox && (
              <th className="p-3 w-10">
                <div className="flex items-center gap-1.5">
                  <input type="checkbox" checked={!!allChecked} onChange={onToggleAll} />
                  {headerExtra}
                </div>
              </th>
            )}
            <th className="text-left p-3">Created At</th>
            <th className="text-left p-3">Customer</th>
            <th className="text-left p-3">Order Items</th>
            <th className="text-left p-3 whitespace-nowrap min-w-[190px]">Courier Success Rate</th>
            <th className="text-right p-3 whitespace-nowrap min-w-[150px]">Action</th>
          </tr>
        </thead>
        <tbody>
          {loading && (
            <tr><td colSpan={colCount} className="p-2"><BrandLoader /></td></tr>
          )}
          {!loading && orders.map((o) => {
            const wa = waNumber(o.customer_phone);
            const inv = (o.invoice_no ?? o.id.slice(0, 8)).toUpperCase();
            const items = o.order_items ?? [];
            return (
              <tr
                key={o.id}
                className="border-t hover:bg-muted/50 align-top"
              >
                {showCheckbox && (
                  <td className="p-3">
                    <input
                      type="checkbox"
                      checked={selectedIds!.has(o.id)}
                      onChange={() => onToggleOne!(o.id)}
                    />
                  </td>
                )}
                {/* Created At */}
                <td className="p-3 text-xs whitespace-nowrap min-w-[140px]">
                  <div className="font-semibold">{format(new Date(o.created_at), "dd MMM, hh:mm a")}</div>
                  <div className="font-mono text-[11px] text-muted-foreground mt-0.5">ID: {inv}</div>
                  {(() => {
                    const call = aiCallStatusMap.get(o.id);
                    if (!call) return null;
                    const label = (call.call_label ?? "").toLowerCase().replace(/[\s-]+/g, "_");
                    const disposition = (call.call_disposition ?? "").toLowerCase().replace(/[\s-]+/g, "_");
                    const outcome = (call.call_outcome ?? "").toLowerCase();
                    const signal = label + " " + disposition;
                    const queue = (call.queue_status ?? "").toLowerCase();
                    let text = "";
                    let color = "border-slate-200 bg-slate-50 text-slate-700";
                    if (signal.includes("partial_order_confirmed") || signal.includes("order_confirmed_with_changes") || signal.includes("order_modified_confirmed") || signal.includes("modified_order_confirmed") || signal.includes("order_updated_confirmed")) { text = "পণ্য পরিবর্তনসহ কনফার্ম"; color = "border-teal-200 bg-teal-50 text-teal-800"; }
                    else if (signal.includes("order_confirmed") || signal.includes("confirmed")) { text = "কনফার্ম হয়েছে"; color = "border-emerald-200 bg-emerald-50 text-emerald-800"; }
                    else if (signal.includes("order_rejected") || signal.includes("cancel") || signal.includes("reject")) { text = "ক্যানসেল রিকুয়েস্ট"; color = "border-rose-200 bg-rose-50 text-rose-800"; }
                    else if (signal.includes("customer_requested_human") || signal.includes("human_requested") || signal.includes("request_human") || signal.includes("asked_for_agent") || signal.includes("wants_human") || signal.includes("talk_to_person") || signal.includes("speak_to_person") || signal.includes("transfer_requested")) { text = "মানুষের সাথে কথা বলতে চায়"; color = "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800"; }
                    else if (signal.includes("phone_off") || signal.includes("switched_off") || signal.includes("number_off") || signal.includes("not_reachable") || signal.includes("unreachable") || signal.includes("invalid_number")) { text = "নাম্বার বন্ধ"; color = "border-slate-300 bg-slate-100 text-slate-700"; }
                    else if (signal.includes("no_answer") || signal.includes("unanswered") || signal.includes("busy") || signal.includes("not_picked") || signal.includes("missed")) { text = "কল রিসিভ করে নাই"; color = "border-violet-200 bg-violet-50 text-violet-800"; }
                    else if (signal.includes("order_unresolved") || signal.includes("hangup") || signal.includes("hang_up") || signal.includes("customer_hang") || signal.includes("incomplete") || signal.includes("unfinished")) { text = "কথা শেষ করে নাই"; color = "border-amber-200 bg-amber-50 text-amber-800"; }
                    else if (signal.includes("needs_attention") || signal.includes("agent_ended") || signal.includes("agent-ended")) { text = "কথোপকথন যাচাই প্রয়োজন"; color = "border-amber-200 bg-amber-50 text-amber-800"; }
                    else if (outcome === "failed" && (disposition === "no_answer" || disposition === "unanswered" || disposition === "busy")) { text = "কল রিসিভ করে নাই"; color = "border-violet-200 bg-violet-50 text-violet-800"; }
                    else if (outcome === "failed") { text = "কল ব্যর্থ"; color = "border-slate-200 bg-slate-100 text-slate-700"; }
                    else if (label === "no_result") { text = "ফলাফল নিশ্চিত নয়"; color = "border-yellow-200 bg-yellow-50 text-yellow-800"; }
                    else if (queue === "sending") { text = "কল চলছে"; color = "border-sky-200 bg-sky-50 text-sky-800"; }
                    else if (queue === "pending" || queue === "retry" || queue === "queued") { text = "কলের অপেক্ষায়"; color = "border-blue-200 bg-blue-50 text-blue-800"; }
                    else if (queue === "failed") { text = "কল ব্যর্থ"; color = "border-slate-200 bg-slate-100 text-slate-700"; }
                    else if (queue === "completed" && !label) { text = "ফলাফল পাওয়া যায়নি"; color = "border-yellow-200 bg-yellow-50 text-yellow-800"; }
                    else return null;
                    return <div className="mt-1 flex max-w-full flex-wrap items-center gap-1" title={text}>
                      <span className={`inline-flex h-8 w-[116px] shrink-0 items-center justify-center rounded-lg border px-1.5 text-center font-bold leading-[1.1] ${color}`} title={text}>
                        <span className={`line-clamp-2 break-words ${text.length <= 10 ? "text-[11px]" : text.length <= 15 ? "text-[10px]" : text.length <= 22 ? "text-[9px]" : "text-[8px]"}`}>{text}</span>
                      </span>
                    </div>;
                  })()}
                  <div className="flex flex-wrap gap-1 mt-1">
                    {o.printed_at && <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px] font-semibold">Printed</span>}
                    {o.courier_consignment && <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-semibold" title="Courier Consignment ID">{o.courier_consignment}</span>}
                  </div>
                </td>
                {/* Customer */}
                <td className="p-3 min-w-[220px]">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="text-xs font-mono cursor-pointer select-text"
                        onClick={(e) => { e.stopPropagation(); void copyPhoneNumber(o.customer_phone); }}
                        title="নাম্বার কপি করুন"
                        role="button"
                        tabIndex={0}
                      >{o.customer_phone}</span>
                      <a href={`tel:${o.customer_phone}`} className="p-1 rounded-full bg-blue-50 text-blue-600 hover:bg-blue-100" title="কল"><Phone className="w-3 h-3" /></a>
                      {wa && <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className="p-1 rounded-full bg-green-50 text-green-600 hover:bg-green-100" title="WhatsApp"><MessageCircle className="w-3 h-3" /></a>}
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); void copyCustomerInfo(o); }}
                        className="p-1 rounded-full bg-slate-50 text-slate-600 hover:bg-slate-100"
                        title="নাম, নাম্বার ও ঠিকানা কপি করুন"
                        aria-label="কাস্টমারের তথ্য কপি করুন"
                      ><Copy className="w-3 h-3" /></button>
                    </div>
                    {o.alternative_phone && (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono text-slate-600">{o.alternative_phone}</span>
                        <a href={`tel:${o.alternative_phone}`} className="p-1 rounded-full bg-blue-50 text-blue-600 hover:bg-blue-100" title="বিকল্প নাম্বারে কল"><Phone className="w-3 h-3" /></a>
                        {waNumber(o.alternative_phone) && (
                          <a href={`https://wa.me/${waNumber(o.alternative_phone)}`} target="_blank" rel="noreferrer" className="p-1 rounded-full bg-green-50 text-green-600 hover:bg-green-100" title="বিকল্প নাম্বারে WhatsApp"><MessageCircle className="w-3 h-3" /></a>
                        )}
                      </div>
                    )}
                    <div className="font-semibold">{o.customer_name}</div>
                    <div className="text-xs text-muted-foreground break-words leading-relaxed">
                      {[o.customer_address, o.thana, o.district].filter(Boolean).join(", ")}
                    </div>
                    <RelativeUpdatedTime value={o.updated_at ?? o.created_at} />
                  </div>
                </td>
                {/* Order Items: first 3 images + popover for the rest */}
                <td className="p-3 min-w-[140px]">
                  <OrderItemsThumbs items={items} />
                  <div className="text-xs font-bold pt-1.5 mt-1.5 border-t">টোটাল: {taka(o.total)}</div>
                  <div className={`text-[11px] font-bold mt-1 ${o.originated_from_incomplete ? "text-red-600" : "text-green-600"}`}>
                    {isMassageOrder(o) ? "massage order" : o.originated_from_incomplete ? "incomplete source order" : "web order"}
                  </div>
                </td>
                {/* Courier Success Rate */}
                <td className="p-3 min-w-[190px] whitespace-nowrap">
                  <CourierSuccessCell phone={o.customer_phone} orderCreatedAt={o.created_at} mode={mode} />
                </td>
                {/* Action */}
                <td className="p-3 text-right min-w-[150px] whitespace-nowrap">
                  {(() => {
                    const lock = lockMap?.get(o.id);
                    const lockedByOther = lock && lock.user_id !== currentUserId;
                    const linkSearch = { tab: (isWeb ? "web" : "list") as "web" | "list", selected: o.id };
                    const handleClick = (e: MouseEvent) => {
                      if (!e.metaKey && !e.ctrlKey && e.button === 0) { e.preventDefault(); onOpen(o.id); }
                    };
                    const creatorName = o.created_by ? creatorMap?.get(o.created_by) : undefined;
                    const assignedName = o.assigned_to ? creatorMap?.get(o.assigned_to) : undefined;
                    const sourceMeta = (() => {
                      if (o.source === "incomplete" || o.originated_from_incomplete) return { label: "Incomplete", className: "text-slate-500", Icon: AlertCircle };
                      if (o.source === "manual") return { label: "Manual Order", className: "text-amber-700", Icon: ShoppingCart };
                      if (o.source === "messenger") return { label: "Messenger", className: "text-violet-700", Icon: MessageCircle };
                      if (o.marketing_source === "facebook_ads") return { label: "Facebook Ads", className: "text-blue-600", Icon: Facebook };
                      if (o.marketing_source === "tiktok_ads") return { label: "TikTok Ads", className: "text-pink-600", Icon: Music2 };
                      if (o.marketing_source === "organic") return { label: "Organic", className: "text-emerald-700", Icon: Globe };
                      if (o.marketing_source === "direct") return { label: "Direct", className: "text-slate-600", Icon: Globe };
                      return { label: "Unknown", className: "text-slate-500", Icon: AlertCircle };
                    })();
                    if (lockedByOther) {
                      return (
                        <div className="flex flex-col items-end">
                          <Link to="/admin/orders" search={linkSearch} onClick={handleClick} className="inline-flex flex-col items-end gap-0.5 px-2.5 py-1.5 rounded border border-red-300 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 animate-pulse" title={`${lock.user_name} এই অর্ডারটি ওপেন করেছেন — ক্লিক করলে ওয়ারনিং + টেকওভার অপশন আসবে`}>
                            <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-red-500" />লকড · Open</span>
                            <span className="text-[10px] font-normal text-red-600 max-w-[140px] truncate">{lock.user_name}</span>
                          </Link>
                          {isAdmin && assignedName && <span className="text-[10px] text-slate-600 font-semibold mt-1 max-w-[150px] truncate">Assigned to: {assignedName}</span>}
                        {creatorName && <span className="text-[10px] text-red-600 font-semibold mt-1 max-w-[150px] truncate">Created by: {creatorName}</span>}
                        {<span className={`inline-flex items-center justify-end gap-1 text-[10px] font-semibold mt-1 max-w-[150px] truncate ${sourceMeta.className}`} title={`Order source: ${sourceMeta.label}`}><sourceMeta.Icon className="w-3 h-3 shrink-0" />{sourceMeta.label}</span>}
                        </div>
                      );
                    }
                    return (
                      <div className="flex flex-col items-end">
                        <Link to="/admin/orders" search={linkSearch} onClick={handleClick} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-blue-200 bg-blue-50 text-blue-700 text-xs font-semibold hover:bg-blue-100" title="অর্ডার ওপেন (রাইট ক্লিক / নতুন ট্যাবে খুলুন)">
                          Open <ExternalLink className="w-3 h-3" />
                        </Link>
                        {isAdmin && assignedName && <span className="text-[10px] text-slate-600 font-semibold mt-1 max-w-[150px] truncate">Assigned to: {assignedName}</span>}
                        {creatorName && <span className="text-[10px] text-red-600 font-semibold mt-1 max-w-[150px] truncate">Created by: {creatorName}</span>}
                        {<span className={`inline-flex items-center justify-end gap-1 text-[10px] font-semibold mt-1 max-w-[150px] truncate ${sourceMeta.className}`} title={`Order source: ${sourceMeta.label}`}><sourceMeta.Icon className="w-3 h-3 shrink-0" />{sourceMeta.label}</span>}
                      </div>
                    );
                  })()}
                </td>
              </tr>
            );
          })}
          {!loading && !orders.length && (
            <tr><td colSpan={colCount} className="p-8 text-center text-muted-foreground">{empty}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/* ───────────────── New Order Panel ───────────────── */
type Cart = { product_id: string | null; product_name: string; price: number; quantity: number };

function NewOrderPanel({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [alternativePhone, setAlternativePhone] = useState("");
  const [address, setAddress] = useState("");
  const [thana, setThana] = useState("");
  const [district, setDistrict] = useState("");
  const [notes, setNotes] = useState("");
  const [delivery, setDelivery] = useState(60);
  const [items, setItems] = useState<Cart[]>([]);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [customProductOpen, setCustomProductOpen] = useState(false);
  const [customProductName, setCustomProductName] = useState("");
  const [customProductPrice, setCustomProductPrice] = useState("");
  const [customProductQuantity, setCustomProductQuantity] = useState("1");
  const [autoFilledFor, setAutoFilledFor] = useState<string>("");
  const createOrder = useServerFn(createManualOrder);

  // Customer history (auto-fill when phone has 10+ digits)
  const phoneDigits = normalizePhone(phone);
  const phoneReady = phoneDigits.length >= 10;
  const courierHistoryFn = useServerFn(fetchCourierHistory);
  const { data: history } = useQuery({
    queryKey: ["new-order-history", phoneDigits],
    enabled: phoneReady,
    queryFn: async () => {
      const phones = phoneVariants(phone);
      const { data } = await supabase
        .from("orders")
        .select("id,invoice_no,status,total,customer_name,customer_address,thana,district,created_at,order_items(product_name,quantity)")
        .in("customer_phone", phones)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
  });

  // Auto-fill from latest order once per unique phone
  if (phoneReady && history && history.length && autoFilledFor !== phoneDigits) {
    const latest = history[0];
    if (!name) setName(latest.customer_name ?? "");
    if (!address) setAddress(latest.customer_address ?? "");
    if (!thana && latest.thana) setThana(latest.thana);
    if (!district && latest.district) setDistrict(latest.district);
    setAutoFilledFor(phoneDigits);
  }

  const historyTotal = history?.length ?? 0;

  const { data: extHistory, isFetching: courierLoading } = useSharedCourierHistory(phoneDigits, phoneReady);
  const courierStats = extHistory?.configured ? extHistory.stats : [];
  const steadfastStat = courierStats.find((stat) => /steadfast/i.test(stat.name));
  const otherCourierStats = courierStats.filter((stat) => !/steadfast/i.test(stat.name));
  const overallTotal = extHistory?.overall?.total ?? courierStats.reduce((a, s) => a + s.total, 0);
  const overallSuccess = extHistory?.overall?.success ?? courierStats.reduce((a, s) => a + s.success, 0);
  const overallCancelled = extHistory?.overall?.cancelled ?? courierStats.reduce((a, s) => a + s.cancelled, 0);
  const hoorinError = extHistory?.error ?? null;
  const hoorinReady = !!extHistory?.configured;

  const debouncedSearch = useDebouncedValue(search, 300);
  const { data: products } = useQuery({
    queryKey: ["new-order-products", debouncedSearch],
    queryFn: async () => {
      let q = supabase.from("products").select("id,name,price,sale_price,sku").limit(20);
      if (debouncedSearch) q = q.ilike("name", `%${debouncedSearch}%`);
      return (await q).data ?? [];
    },
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
  });

  const subtotal = useMemo(() => items.reduce((a, i) => a + i.price * i.quantity, 0), [items]);
  const total = subtotal + Number(delivery || 0);

  const addItem = (p: { id: string; name: string; price: number; sale_price: number | null }) => {
    const price = p.sale_price ?? p.price;
    setItems((prev) => {
      const exist = prev.find((x) => x.product_id === p.id);
      if (exist) return prev.map((x) => x.product_id === p.id ? { ...x, quantity: x.quantity + 1 } : x);
      return [...prev, { product_id: p.id, product_name: p.name, price, quantity: 1 }];
    });
  };

  const addCustomProduct = () => {
    const productName = customProductName.trim();
    const price = Number(customProductPrice);
    const quantity = Number(customProductQuantity);
    if (!productName) return toast.error("প্রডাক্টের নাম দিন");
    if (!Number.isFinite(price) || price < 0) return toast.error("সঠিক প্রডাক্ট মূল্য দিন");
    if (!Number.isInteger(quantity) || quantity < 1) return toast.error("সঠিক পরিমাণ দিন");
    setItems((prev) => [...prev, { product_id: null, product_name: productName, price, quantity }]);
    setCustomProductName("");
    setCustomProductPrice("");
    setCustomProductQuantity("1");
    setCustomProductOpen(false);
  };

  const submit = async () => {
    if (!name || !phone) return toast.error("নাম ও ফোন দিন");
    if (normalizePhone(phone).length !== 11) return toast.error("মেইন ফোন নাম্বার অবশ্যই ১১ সংখ্যার হতে হবে");
    if (!items.length) return toast.error("অন্তত একটি প্রোডাক্ট যোগ করুন");
    setSaving(true);
    try {
      await createOrder({
        data: {
          customer_name: name,
          customer_phone: phone,
          alternative_phone: alternativePhone.trim() || null,
          customer_address: address,
          thana,
          district,
          notes,
          subtotal,
          delivery_fee: delivery,
          discount: 0,
          total,
          items: items.map((i) => ({ product_id: i.product_id, product_name: i.product_name, price: i.price, quantity: i.quantity })),
        },
      });
      toast.success("অর্ডার তৈরি হয়েছে");
      onCreated();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ব্যর্থ");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Customer history strip — appears as soon as phone is entered */}
      {phoneReady && (
        <div className="bg-white border rounded-xl p-3">
          <div className="text-xs font-semibold mb-2 text-muted-foreground">
            {historyTotal > 0 ? "এই কাস্টমারের আগের রেকর্ড" : "নতুন কাস্টমার — কোনো আগের অর্ডার নেই"}
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            <OurRecordCard history={history ?? []} />
            <CourierCard name="Overall" total={overallTotal} success={overallSuccess} cancelled={overallCancelled} />
            <CourierCard name="Steadfast" total={steadfastStat?.total ?? 0} success={steadfastStat?.success ?? 0} cancelled={steadfastStat?.cancelled ?? 0} />
            {otherCourierStats.map((c) => (
              <CourierCard key={c.name} name={c.name} total={c.total} success={c.success} cancelled={c.cancelled} />
            ))}
            {courierLoading && null}
            {!courierLoading && hoorinError && <div className="min-w-[220px] rounded-lg border border-dashed p-2.5 bg-amber-50 text-xs text-amber-800 self-center">Hoorin error: {hoorinError}</div>}
            {!courierLoading && !hoorinError && hoorinReady && courierStats.length === 0 && <div className="min-w-[200px] rounded-lg border border-dashed p-2.5 bg-muted/40 text-xs text-muted-foreground self-center">এই নাম্বারে কোনো কুরিয়ার রেকর্ড নেই</div>}
            {phoneReady && !courierLoading && !hoorinError && !hoorinReady && <div className="min-w-[220px] rounded-lg border border-dashed p-2.5 bg-amber-50 text-xs text-amber-800 self-center">Hoorin API কানেক্ট নেই — All API তে কী বসান</div>}
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-4">
      {/* Customer + items pick */}
      <div className="space-y-4">
        <div className="bg-white border rounded-xl p-4 space-y-3">
          <h3 className="font-bold">কাস্টমার তথ্য</h3>
          <input className="w-full border rounded-lg px-3 py-2 text-sm" type="tel" inputMode="numeric" maxLength={11} placeholder="ফোন নাম্বার *" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[০-৯]/g, (digit) => String("০১২৩৪৫৬৭৮৯".indexOf(digit))).replace(/[^0-9]/g, "").slice(0, 11))} />
          <input className="w-full border rounded-lg px-3 py-2 text-sm" placeholder="বিকল্প নাম্বার (অপশনাল)" value={alternativePhone} maxLength={11} inputMode="numeric" onChange={(e) => setAlternativePhone(e.target.value.replace(/[^0-9০-৯]/g, "").slice(0, 11))} />
          <input className="w-full border rounded-lg px-3 py-2 text-sm" placeholder="নাম *" value={name} onChange={(e) => setName(e.target.value)} />
          <textarea className="w-full border rounded-lg px-3 py-2 text-sm" placeholder="ঠিকানা" rows={2} value={address} onChange={(e) => setAddress(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <input className="border rounded-lg px-3 py-2 text-sm" placeholder="থানা" value={thana} onChange={(e) => setThana(e.target.value)} />
            <input className="border rounded-lg px-3 py-2 text-sm" placeholder="জেলা" value={district} onChange={(e) => setDistrict(e.target.value)} />
          </div>
          <textarea className="w-full border rounded-lg px-3 py-2 text-sm" placeholder="নোট (অপশনাল)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <div className="bg-white border rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold">প্রোডাক্ট খুঁজুন</h3>
            <button
              type="button"
              onClick={() => setCustomProductOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand/30 bg-brand/5 px-3 py-1.5 text-xs font-bold text-brand-dark hover:bg-brand/10"
            >
              <Plus className="h-3.5 w-3.5" /> Add Custom Product
            </button>
          </div>
          <input className="w-full border rounded-lg px-3 py-2 text-sm" placeholder="প্রোডাক্ট নাম দিন..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="max-h-60 overflow-y-auto divide-y">
            {products?.map((p) => (
              <button key={p.id} onClick={() => addItem(p)} className="w-full flex justify-between items-center py-2 text-left hover:bg-muted px-2 rounded">
                <div>
                  <div className="text-sm font-semibold">{p.name}</div>
                  <div className="text-xs text-muted-foreground">{p.sku ?? ""}</div>
                </div>
                <div className="text-sm font-bold">{taka(p.sale_price ?? p.price)}</div>
              </button>
            ))}
            {!products?.length && <p className="text-sm text-muted-foreground py-4 text-center">কোনো প্রোডাক্ট নেই</p>}
          </div>
        </div>
      </div>

      {/* Cart + summary */}
      <div className="space-y-4">
        <div className="bg-white border rounded-xl p-4">
          <h3 className="font-bold mb-3">কার্ট ({items.length})</h3>
          {!items.length && <p className="text-sm text-muted-foreground py-6 text-center">প্রোডাক্ট যোগ করুন</p>}
          {items.map((i, idx) => (
            <div key={i.product_id} className="flex items-center gap-2 py-2 border-b">
              <div className="flex-1 min-w-0"><div className="text-sm font-semibold truncate">{i.product_name}</div><div className="text-xs text-muted-foreground">পণ্যের মূল্য কাস্টমাইজ করা যাবে</div></div>
              <div className="w-24"><div className="text-[10px] text-muted-foreground mb-0.5">Price</div><input type="number" min={0} step="0.01" value={i.price} onChange={(e) => { const price = Math.max(0, Number(e.target.value)); setItems((prev) => prev.map((x, ix) => ix === idx ? { ...x, price } : x)); }} className="w-full border rounded px-2 py-1 text-sm font-semibold" /></div>
              <div className="w-16"><div className="text-[10px] text-muted-foreground mb-0.5">Qty</div><input type="number" min={1} value={i.quantity} onChange={(e) => { const qty = Math.max(1, Number(e.target.value)); setItems((prev) => prev.map((x, ix) => ix === idx ? { ...x, quantity: qty } : x)); }} className="w-full border rounded px-2 py-1 text-sm" /></div>
              <div className="w-20 text-right"><div className="text-[10px] text-muted-foreground">Total</div><div className="text-sm font-bold">{taka(i.price * i.quantity)}</div></div>
              <button onClick={() => setItems((prev) => prev.filter((_, ix) => ix !== idx))} className="p-1.5 text-red-600 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
        </div>

        <div className="bg-white border rounded-xl p-4 space-y-2">
          <div className="flex justify-between text-sm"><span>সাবটোটাল</span><span>{taka(subtotal)}</span></div>
          <div className="flex justify-between text-sm items-center">
            <span>ডেলিভারি ফি</span>
            <input type="number" value={delivery} onChange={(e) => setDelivery(Number(e.target.value))} className="w-24 border rounded px-2 py-1 text-sm text-right" />
          </div>
          <div className="flex justify-between font-bold text-lg border-t pt-2"><span>মোট</span><span className="text-brand-dark">{taka(total)}</span></div>
          <button onClick={submit} disabled={saving} className="w-full bg-brand text-white py-2.5 rounded-lg font-bold mt-2 disabled:opacity-50">
            {saving ? "সেভ হচ্ছে..." : "অর্ডার ক্রিয়েট করুন"}
          </button>
        </div>
      </div>
      </div>

      {customProductOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={() => setCustomProductOpen(false)}>
          <div className="w-full max-w-sm rounded-xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-extrabold">Add Custom Product</h3>
              <button type="button" onClick={() => setCustomProductOpen(false)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close">×</button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Product Name</label>
                <input autoFocus value={customProductName} onChange={(e) => setCustomProductName(e.target.value)} placeholder="প্রডাক্টের নাম" className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Price</label>
                  <input type="number" min={0} value={customProductPrice} onChange={(e) => setCustomProductPrice(e.target.value)} placeholder="0" className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20" />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Quantity</label>
                  <input type="number" min={1} value={customProductQuantity} onChange={(e) => setCustomProductQuantity(e.target.value)} placeholder="1" className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20" />
                </div>
              </div>
              <button type="button" onClick={addCustomProduct} className="w-full rounded-lg bg-brand px-3 py-2.5 text-sm font-bold text-white hover:opacity-90">Add Product</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ───────────────── Detail / Open Order Modal ───────────────── */
type DetailItem = { id: string; product_id: string | null; product_name: string; quantity: number; price: number; subtotal: number; is_freebie?: boolean };
type DetailOrder = {
  id: string; invoice_no: string | null; status: OrderStatus;
  customer_name: string; customer_phone: string; alternative_phone?: string | null; customer_address: string | null;
  thana: string | null; district: string | null; notes: string | null;
  subtotal: number; delivery_fee: number; discount: number; total: number;
  created_at: string; order_items: DetailItem[];
  assigned_to?: string | null;
  originated_from_incomplete?: boolean | null;
  originated_from_import?: boolean | null;
};


function normalizePhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("88") && digits.length === 13) return digits.slice(2);
  return digits;
}

function phoneVariants(phone: string) {
  const digits = normalizePhone(phone);
  const variants = [phone.trim(), digits, digits ? `88${digits}` : ""].filter(Boolean);
  return Array.from(new Set(variants));
}

function CourierCard({ name, total, success, cancelled, highlight, clickable }: { name: string; total: number; success: number; cancelled: number; highlight?: boolean; clickable?: boolean }) {
  const rate = total > 0 ? Math.round((success / total) * 100) : 0;
  return (
    <div className={`min-w-[150px] rounded-lg border p-2.5 text-xs space-y-1 ${highlight ? "bg-cyan-50 border-cyan-300" : "bg-white"} ${clickable ? "cursor-pointer hover:shadow-md hover:border-cyan-500 transition" : ""}`}>
      <div className="font-bold text-sm text-foreground flex items-center justify-between gap-1">
        <span>{name}</span>
        {clickable && total > 0 && <span className="text-[9px] font-normal text-cyan-700 bg-cyan-100 px-1.5 py-0.5 rounded">দেখুন</span>}
      </div>
      <div className="text-emerald-600 font-semibold">Success Rate: {rate}%</div>
      <div className="text-muted-foreground">Total: <span className="font-semibold text-foreground">{total}</span></div>
      <div className="text-emerald-700">Success: <span className="font-semibold">{success}</span></div>
      <div className="text-rose-600">Cancelled: <span className="font-semibold">{cancelled}</span></div>
      <div className="h-1.5 bg-muted rounded-full overflow-hidden mt-1">
        <div className="h-full bg-emerald-500" style={{ width: `${rate}%` }} />
      </div>
    </div>
  );
}

type HistoryOrder = {
  id: string;
  invoice_no?: string | null;
  status: string;
  total: number | string;
  created_at: string;
  customer_name?: string | null;
  customer_address?: string | null;
  thana?: string | null;
  district?: string | null;
  order_items?: { product_name: string; quantity: number }[] | null;
};

function OurRecordCard({ history }: { history: HistoryOrder[]; total?: number; success?: number; cancelled?: number; webCancel?: number }) {
  const qc = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const total = history.length;

  const groups = useMemo(() => {
    const map = new Map<string, HistoryOrder[]>();
    for (const o of history) {
      const arr = map.get(o.status) ?? [];
      arr.push(o);
      map.set(o.status, arr);
    }
    const order: string[] = ["web_pending", "incomplete", "hold", "pending", "rts", "shipped", "delivered", "partial", "pending_return", "returned", "cancelled"];
    return Array.from(map.entries()).sort((a, b) => {
      const ia = order.indexOf(a[0]); const ib = order.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  }, [history]);

  const cancelOrder = async (id: string) => {
    setBusyId(id);
    const { error } = await supabase.from("orders").update({ status: "cancelled" }).eq("id", id);
    setBusyId(null);
    if (error) { toast.error(error.message); return; }
    toast.success("অর্ডারটি ক্যানসেল হয়েছে");
    patchCachedOrderStatus(qc, id, "cancelled");
    qc.setQueriesData<HistoryOrder[]>({ queryKey: ["customer-history"] }, (rows) =>
      (rows ?? []).map((order) => order.id === id ? { ...order, status: "cancelled" } : order),
    );
    qc.invalidateQueries({ queryKey: ["customer-history"] });
    qc.invalidateQueries({ queryKey: ["new-order-history"] });
    qc.invalidateQueries({ queryKey: ["admin-orders"] });
    scheduleOrderStatusCountRefresh(qc);
  };

  return (
    <div className="min-w-[230px] rounded-lg border border-cyan-300 bg-cyan-50 p-2.5 text-xs space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold text-sm text-foreground">Our Record</span>
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-cyan-300 text-cyan-700 hover:bg-cyan-100 transition"
              title="সব অর্ডার দেখুন"
            >
              Total: {total}
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[340px] max-w-[92vw] p-0 overflow-hidden">
            <div className="px-3 py-2 border-b bg-slate-50 flex items-center justify-between">
              <span className="text-[12px] font-bold text-slate-800">Total Orders</span>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white border">{total} টি</span>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y bg-white">
              {[...history]
                .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
                .map((o) => {
                  const canCancel = o.status === "hold" || o.status === "web_pending" || o.status === "incomplete";
                  return (
                    <div key={o.id} className="px-3 py-2 text-[11px] hover:bg-slate-50 transition-colors">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-slate-800 text-[11.5px]">{o.invoice_no ? `#${o.invoice_no}` : "Draft"}</div>
                          <div className="text-[10px] text-muted-foreground">{format(new Date(o.created_at), "dd MMM yyyy, hh:mm a")}</div>
                          <div className="text-[10.5px] text-slate-700 truncate">{o.customer_name || "—"}</div>
                          {(o.order_items ?? []).length > 0 && (
                            <div className="text-[10px] text-muted-foreground truncate">
                              {(o.order_items ?? []).map((it) => `${it.product_name} × ${it.quantity}`).join(", ")}
                            </div>
                          )}
                        </div>
                        <div className="text-right shrink-0 space-y-1">
                          <div className="font-bold text-slate-900 text-[11.5px]">{taka(Number(o.total))}</div>
                          <span className={`inline-block px-1.5 py-0.5 rounded-full text-[9px] font-bold ${statusColor[o.status as OrderStatus] ?? "bg-gray-100 text-gray-700"}`}>
                            {statusEn[o.status as OrderStatus] ?? o.status}
                          </span>
                          {canCancel && (
                            <button
                              type="button"
                              disabled={busyId === o.id}
                              onClick={() => cancelOrder(o.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-600 text-white text-[10px] font-bold hover:bg-rose-700 disabled:opacity-50 transition"
                            >
                              {busyId === o.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <X className="w-3 h-3" />}
                              ক্যানসেল
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          </PopoverContent>
        </Popover>
      </div>
      {total === 0 ? (
        <div className="text-[11px] text-muted-foreground">এই নাম্বারে আগের কোনো অর্ডার নেই</div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {groups.map(([status, rows]) => {
            const canCancel = status === "hold" || status === "web_pending" || status === "incomplete";
            return (
              <Popover key={status}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={`px-2 py-1 rounded-full text-[10.5px] font-bold border border-black/5 hover:shadow-md hover:scale-[1.03] transition ${statusColor[status as OrderStatus] ?? "bg-gray-100 text-gray-700"}`}
                    title="দেখুন"
                  >
                    {statusEn[status as OrderStatus] ?? status}: {rows.length}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-[340px] max-w-[92vw] p-0 overflow-hidden">
                  <div className="px-3 py-2 border-b bg-slate-50 flex items-center justify-between">
                    <span className="text-[12px] font-bold text-slate-800">{statusEn[status as OrderStatus] ?? status}</span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white border">{rows.length} টি</span>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y bg-white">
                    {rows.map((o) => (
                      <div key={o.id} className="px-3 py-2 text-[11px] hover:bg-slate-50 transition-colors">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-800 text-[11.5px]">{o.invoice_no ? `#${o.invoice_no}` : "Draft"}</div>
                            <div className="text-[10px] text-muted-foreground">{format(new Date(o.created_at), "dd MMM yyyy, hh:mm a")}</div>
                            <div className="text-[10.5px] text-slate-700 truncate">{o.customer_name || "—"}</div>
                            {(o.order_items ?? []).length > 0 && (
                              <div className="text-[10px] text-muted-foreground truncate">
                                {(o.order_items ?? []).map((it) => `${it.product_name} × ${it.quantity}`).join(", ")}
                              </div>
                            )}
                          </div>
                          <div className="text-right shrink-0 space-y-1">
                            <div className="font-bold text-slate-900 text-[11.5px]">{taka(Number(o.total))}</div>
                            {canCancel && (
                              <button
                                type="button"
                                disabled={busyId === o.id}
                                onClick={() => cancelOrder(o.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-600 text-white text-[10px] font-bold hover:bg-rose-700 disabled:opacity-50 transition"
                              >
                                {busyId === o.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <X className="w-3 h-3" />}
                                ক্যানসেল
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            );
          })}
        </div>
      )}
    </div>
  );
}


function DetailModal({ id, onClose, onConfirmed }: { id: string; onClose: () => void; onConfirmed?: () => void }) {
  const qc = useQueryClient();
  const updateOrder = useServerFn(updateAdminOrder);
  const reserveInvoices = useServerFn(reserveInvoiceNos);
  const acquire = useServerFn(acquireOrderLock);
  const heartbeat = useServerFn(heartbeatOrderLock);
  const release = useServerFn(releaseOrderLock);
  const resolveAddressWithGemini = useServerFn(resolveOrderAddress);

  // Draft mode: id like "inc:<uuid>" — no real order exists yet.
  const isDraft = id.startsWith("inc:");
  const incId = isDraft ? id.slice(4) : null;

  const [lockState, setLockState] = useState<"checking" | "ok" | "blocked">(isDraft ? "ok" : "checking");
  const [lockedBy, setLockedBy] = useState<string>("");

  // Acquire lock on open (skip in draft mode — no real order yet)
  useEffect(() => {
    if (isDraft) return;
    let mounted = true;
    (async () => {
      try {
        const res = await acquire({ data: { order_id: id } });
        if (!mounted) return;
        if (res.ok) { setLockState("ok"); }
        else { setLockedBy(res.locked_by ?? "অন্য একজন"); setLockState("blocked"); }
      } catch { if (mounted) setLockState("ok"); }
    })();
    return () => { mounted = false; };
  }, [id, acquire, isDraft]);

  // Heartbeat every 25s while open
  useEffect(() => {
    if (isDraft || lockState !== "ok") return;
    const t = setInterval(() => { heartbeat({ data: { order_id: id } }).catch(() => {}); }, 45_000);
    return () => clearInterval(t);
  }, [lockState, id, heartbeat, isDraft]);

  // Release on close
  useEffect(() => {
    if (isDraft) return;
    return () => { release({ data: { order_id: id } }).catch(() => {}); };
  }, [id, release, isDraft]);

  const doTakeover = async () => {
    setLockState("checking");
    const res = await acquire({ data: { order_id: id, takeover: true } });
    if (res.ok) setLockState("ok"); else { setLockedBy(res.locked_by ?? ""); setLockState("blocked"); }
  };

  const { data: detail } = useQuery<DetailOrder | null>({
    queryKey: ["order-detail", id],
    enabled: lockState === "ok",
    queryFn: async () => {
      if (isDraft && incId) {
        const { data } = await supabase.from("incomplete_orders").select(INCOMPLETE_ORDERS_COLUMNS).eq("id", incId).maybeSingle();
        if (!data) return null;
        const r = data as any;
        const its = (r.items ?? []) as Array<{ name: string; price: number; quantity: number; product_id?: string | null }>;
        const subtotal = its.reduce((a, i) => a + Number(i.price) * Number(i.quantity), 0);
        const draft: DetailOrder = {
          id,
          invoice_no: null,
          status: "incomplete" as OrderStatus,
          customer_name: r.customer_name || "",
          customer_phone: r.phone,
          customer_address: r.customer_address ?? null,
          thana: null,
          district: r.delivery_zone ?? null,
          notes: r.note ?? null,
          subtotal,
          delivery_fee: Number(r.delivery_fee ?? 0),
          discount: 0,
          total: Number(r.total ?? 0),
          created_at: r.created_at,
          order_items: its.map((it, idx) => ({
            id: `${incId}-${idx}`,
            product_id: it.product_id ?? null,
            product_name: it.name,
            quantity: Number(it.quantity ?? 1),
            price: Number(it.price ?? 0),
            subtotal: Number(it.price) * Number(it.quantity),
          })),
        };
        return draft;
      }
      const { data } = await supabase.from("orders").select(`${ORDERS_COLUMNS}, order_items(${ORDER_ITEMS_COLUMNS})`).eq("id", id).maybeSingle();
      return (data as unknown as DetailOrder | null) ?? null;
    },
  });


  // Editable form state
  const [name, setName] = useState("");
  const [phoneVal, setPhoneVal] = useState("");
  const [alternativePhoneVal, setAlternativePhoneVal] = useState("");
  const [address, setAddress] = useState("");
  const [thana, setThana] = useState("");
  const [district, setDistrict] = useState("");
  const [addressLookupLoading, setAddressLookupLoading] = useState(false);
  const [addressFormatted, setAddressFormatted] = useState(false);
  const originalAddressRef = useRef<{ address: string; thana: string; district: string } | null>(null);
  const [shippingNote, setShippingNote] = useState("");
  const [discount, setDiscount] = useState(0);
  const [advance, setAdvance] = useState(0);
  const [deliveryCharge, setDeliveryCharge] = useState(0);
  const [items, setItems] = useState<DetailItem[]>([]);
  const [search, setSearch] = useState("");
  const [customProductOpen, setCustomProductOpen] = useState(false);
  const [customProductName, setCustomProductName] = useState("");
  const [customProductPrice, setCustomProductPrice] = useState("");
  const [customProductQuantity, setCustomProductQuantity] = useState("1");
  const [saving, setSaving] = useState(false);
  const [assignedTo, setAssignedTo] = useState<string | null>(null);
  const [transferring, setTransferring] = useState(false);
  const [nextStatus, setNextStatus] = useState<OrderStatus | "">("");
  const [statusSaving, setStatusSaving] = useState(false);
  const [actionOpen, setActionOpen] = useState(false);
  const [actionHistoryOpen, setActionHistoryOpen] = useState(false);
  const [aiCallOpen, setAiCallOpen] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [recordingObjectUrl, setRecordingObjectUrl] = useState<string | null>(null);
  const [recordingPreloadState, setRecordingPreloadState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const ensureInvoicesFn = useServerFn(ensureOrderInvoices);

  type OrderActionHistoryRow = {
    id: string;
    actor_id: string | null;
    action: "created" | "assigned" | "status_changed" | "confirm" | "cancel";
    from_status: OrderStatus | null;
    to_status: OrderStatus | null;
    from_assigned_to: string | null;
    to_assigned_to: string | null;
    created_at: string;
  };

  const { data: orderActionHistory = [], isFetching: actionHistoryLoading } = useQuery({
    queryKey: ["order-action-history", id],
    enabled: !isDraft && lockState === "ok" && !!detail?.id,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const [historyResult, eventResult, employeesResult] = await Promise.all([        supabase
          .from("order_action_history" as any)
          .select("id,actor_id,action,from_status,to_status,from_assigned_to,to_assigned_to,created_at")
          .eq("order_id", id)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .limit(100),
        supabase
          .from("order_action_events")
          .select("id,actor_id,action,created_at")
          .eq("order_id", id)
          .order("created_at", { ascending: true })
          .limit(20),
        supabase.from("employees").select("user_id,name").eq("is_active", true),
      ]);
      if (historyResult.error) throw new Error(historyResult.error.message);
      const rows = (historyResult.data ?? []) as unknown as OrderActionHistoryRow[];
      for (const e of eventResult.data ?? []) {
        rows.push({
          id: `event-${e.id}`,
          actor_id: e.actor_id,
          action: e.action as OrderActionHistoryRow["action"],
          from_status: null,
          to_status: null,
          from_assigned_to: null,
          to_assigned_to: null,
          created_at: e.created_at,
        });
      }
      rows.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      const names = new Map<string, string>();
      for (const e of employeesResult.data ?? []) {
        if (e.user_id) names.set(e.user_id, e.name || "Staff");
      }
      return { rows, names };
    },
  });

  const actionHistoryRows = orderActionHistory?.rows ?? [];
  const actionHistoryNames = orderActionHistory?.names ?? new Map<string, string>();

  const { data: aiCallArtifacts, isFetching: aiCallArtifactsLoading, error: aiCallArtifactsError } = useQuery({
    queryKey: ["crisal-call-artifacts", detail?.id],
    enabled: !isDraft && lockState === "ok" && !!detail?.id,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("crisal-ai-webhook", {
        body: { action: "get_call_artifacts", order_id: detail!.id },
      });
      if (error || !data?.ok) throw error || new Error(data?.error || "AI কল রেকর্ডিং লোড করা যায়নি");
      return data.artifacts as {
        recording_url: string | null;
        transcript_url: string | null;
        duration_sec: number | null;
        received_at: string | null;
      } | null;
    },
  });

  // Download the complete recording as a Blob as soon as the order details load.
  // Unlike <audio preload="auto">, this waits for the full response before marking it ready.
  useEffect(() => {
    const recordingUrl = aiCallArtifacts?.recording_url;
    if (!recordingUrl) {
      setRecordingObjectUrl(null);
      setRecordingPreloadState("idle");
      return;
    }
    const controller = new AbortController();
    let objectUrl: string | null = null;
    setRecordingObjectUrl(null);
    setRecordingPreloadState("loading");
    fetch(recordingUrl, { signal: controller.signal, cache: "force-cache" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Recording download failed (${response.status})`);
        const blob = await response.blob();
        if (!blob.size) throw new Error("Recording file is empty");
        objectUrl = URL.createObjectURL(blob);
        setRecordingObjectUrl(objectUrl);
        setRecordingPreloadState("ready");
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.warn("Could not fully preload Crisal recording; falling back to streaming URL", error);
        setRecordingPreloadState("error");
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [aiCallArtifacts?.recording_url]);

  const { data: aiCallTranscript, isFetching: aiCallTranscriptLoading, error: aiCallTranscriptError } = useQuery({
    queryKey: ["crisal-call-transcript", detail?.id],
    enabled: transcriptOpen && !isDraft && lockState === "ok" && !!detail?.id,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("crisal-ai-webhook", {
        body: { action: "get_call_transcript", order_id: detail!.id },
      });
      if (error || !data?.ok) throw error || new Error(data?.error || "Transcript লোড করা যায়নি");
      return String(data.transcript_content || "");
    },
  });

  const splitAiTranscript = (raw: string) => {
    let text = raw || "";
    const messages: { speaker: "customer" | "ai"; time: string; text: string }[] = [];
    const append = (speaker: "customer" | "ai", time: string, words: string) => {
      const clean = words.trim();
      if (clean) messages.push({ speaker, time: time.trim(), text: clean });
    };

    // Crisal may return a JSON envelope: { ok, id, name, text }.
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed.text === "string") text = parsed.text;
      else if (parsed && typeof parsed.transcript === "string") text = parsed.transcript;
      else {
        const visit = (value: any) => {
          if (!value) return;
          if (Array.isArray(value)) { value.forEach(visit); return; }
          if (typeof value !== "object") return;
          const role = String(value.speaker ?? value.role ?? value.sender ?? value.type ?? "").toLowerCase();
          const words = String(value.text ?? value.content ?? value.transcript ?? value.message ?? "");
          const time = String(value.timestamp ?? value.time ?? value.created_at ?? "");
          if (words && /(customer|user|কাস্টমার|গ্রাহক)/i.test(role)) append("customer", time, words);
          else if (words && /(assistant|agent|ai|bot|এআই)/i.test(role)) append("ai", time, words);
          Object.values(value).forEach(visit);
        };
        visit(parsed);
      }
    } catch { /* Crisal can return plain text or HTML. */ }

    // Native Crisal TXT format: [23:28:36] USER: ... / [23:28:21] AGENT: ...
    if (!messages.length) {
      const lines = text.replace(/\r/g, "").split("\n");
      for (const line of lines) {
        const match = line.match(/^\s*\[([^\]]+)\]\s*(AGENT|ASSISTANT|AI|USER|CUSTOMER|কাস্টমার|গ্রাহক)\s*[:：]\s*(.*)$/i);
        if (!match) continue;
        const speaker = /^(USER|CUSTOMER|কাস্টমার|গ্রাহক)$/i.test(match[2]) ? "customer" : "ai";
        append(speaker, match[1], match[3]);
      }
    }

    // Generic label fallback for transcripts without timestamps.
    if (!messages.length) {
      const normalized = text.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
      const pattern = /(?:^|\s)(কাস্টমার|গ্রাহক|customer|user|এআই|ai|assistant|agent)\s*[:：-]\s*/gi;
      const matches = [...normalized.matchAll(pattern)];
      for (let i = 0; i < matches.length; i++) {
        const startAt = (matches[i].index || 0) + matches[i][0].length;
        const finishAt = i + 1 < matches.length ? (matches[i + 1].index || normalized.length) : normalized.length;
        const segment = normalized.slice(startAt, finishAt).trim();
        if (/^(কাস্টমার|গ্রাহক|customer|user)$/i.test(matches[i][1])) append("customer", "", segment);
        else append("ai", "", segment);
      }
    }

    return {
      messages,
      fallback: !messages.length ? text.replace(/<[^>]*>/g, " ").trim() : "",
    };
  };
  const parsedAiTranscript = aiCallTranscript ? splitAiTranscript(aiCallTranscript) : null;

  const applyStatusChange = async () => {
    if (!detail || !nextStatus || nextStatus === detail.status) return;
    if (nextStatus === "incomplete") { toast.error("ইনকমপ্লিট স্ট্যাটাসে ম্যানুয়ালি যাওয়া যাবে না"); return; }
    setStatusSaving(true);
    try {
      if (detail.status === "pending" && nextStatus !== "web_pending") {
        try { await ensureInvoicesFn({ data: { ids: [detail.id] } }); } catch { /* invoice পরে সেট হবে */ }
      }
      const { error } = await supabase.from("orders").update({ status: nextStatus }).eq("id", detail.id);
      if (error) throw error;
      const updatedAt = new Date().toISOString();
      toast.success(`স্ট্যাটাস "${statusEn[nextStatus]}" করা হয়েছে`);
      setNextStatus("");

      // Keep the open modal and cached order list responsive. Realtime will
      // reconcile other Admin clients; no full order-list refetch is needed.
      qc.setQueryData<DetailOrder | null>(["order-detail", detail.id], (old) =>
        old ? { ...old, status: nextStatus, updated_at: updatedAt } : old,
      );
      patchCachedOrderStatus(qc, detail.id, nextStatus);
      scheduleOrderStatusCountRefresh(qc);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "স্ট্যাটাস আপডেট ব্যর্থ");
    } finally {
      setStatusSaving(false);
    }
  };


  // Customer history by phone — updates immediately when the mobile number field changes.
  const lookupPhoneDigits = normalizePhone(phoneVal || detail?.customer_phone || "");
  const lookupPhone = phoneVal || detail?.customer_phone || "";
  const historyFn = useServerFn(getCustomerHistory);
  const { data: history } = useQuery({
    queryKey: ["customer-history", lookupPhoneDigits],
    enabled: lookupPhoneDigits.length >= 10,
    staleTime: 5 * 60_000,
    retry: 2,
    retryDelay: (attempt) => 500 * (attempt + 1),
    placeholderData: (prev) => prev,
    queryFn: async () => {
      // Primary: site-wide history through the SECURITY DEFINER server function.
      // It ignores per-employee row level security and matches loose phone
      // formats, so incomplete/draft orders always find the other orders.
      try {
        const rows = await historyFn({ data: { phone: lookupPhone || lookupPhoneDigits } });
        if (Array.isArray(rows) && rows.length) return rows as any[];
      } catch {
        /* fall back to the direct read below */
      }
      const last9 = lookupPhoneDigits.slice(-9);
      const filters = [
        ...phoneVariants(lookupPhone || lookupPhoneDigits).map((v) => `customer_phone.eq.${v}`),
        `customer_phone.ilike.%${last9}`,
        `customer_phone.ilike.%${last9}%`,
      ].join(",");
      const { data } = await supabase
        .from("orders")
        .select("id,invoice_no,status,total,created_at,customer_name,customer_address,thana,district,order_items(product_name,quantity)")
        .or(filters)
        .order("created_at", { ascending: false })
        .limit(200);
      return data ?? [];
    },
  });

  // Hydrate when detail loads
  useEffect(() => {
    if (!detail) return;
    setName(detail.customer_name);
    setPhoneVal(detail.customer_phone);
    setAlternativePhoneVal(detail.alternative_phone ?? "");
    setAddress(detail.customer_address ?? "");
    setThana(detail.thana ?? "");
    setDistrict(detail.district ?? "");
    setAddressFormatted(false);
    originalAddressRef.current = null;
    setShippingNote(detail.notes ?? "");
    setDiscount(Number(detail.discount) || 0);
    setDeliveryCharge(Number(detail.delivery_fee) || 0);
    setItems(detail.order_items ?? []);
    setAssignedTo(detail.assigned_to ?? null);
  }, [detail]);


  const lookupBangladeshAddress = async () => {
    if (addressLookupLoading) return;

    // Second click restores the exact address and admin fields that existed before formatting.
    if (addressFormatted) {
      const original = originalAddressRef.current;
      if (original) {
        setAddress(original.address);
        setThana(original.thana);
        setDistrict(original.district);
      }
      originalAddressRef.current = null;
      setAddressFormatted(false);
      return;
    }

    const query = address.trim();
    if (!query) { toast.error("আগে ঠিকানায় গ্রামের নাম বা বাজার লিখুন"); return; }
    originalAddressRef.current = { address, thana, district };

    const applyLocation = (nextThana: string, nextDistrict: string) => {
      const cleanThana = nextThana.trim();
      const cleanDistrict = nextDistrict.trim();
      if (!cleanThana && !cleanDistrict) return false;
      setThana(cleanThana);
      setDistrict(cleanDistrict);
      const parts = [cleanThana, cleanDistrict].filter(Boolean);
      setAddress((current) => {
        const base = current.trim();
        const missing = parts.filter((part) => !base.toLocaleLowerCase().includes(part.toLocaleLowerCase()));
        return missing.length ? [base, ...missing].filter(Boolean).join(", ") : base;
      });
      setAddressFormatted(true);
      return true;
    };

    // Verified local-name correction: Jalpaitali in Ghumdhum is Naikhongchhari, Bandarban.
    const normalizedAddress = query.normalize("NFKC").toLocaleLowerCase("bn");
    const jalpaitaliAliases = ["জলপাইতলী", "জলপাইতলি", "jalpaitali", "jalpaitoli", "jolpaitali", "jolpaitoli"];
    if (jalpaitaliAliases.some((alias) => normalizedAddress.includes(alias))) {
      applyLocation("Naikhongchhari", "Bandarban");
      return;
    }

    // Use the order's already-saved district/thana immediately when available.
    if ((thana || district) && applyLocation(thana, district)) return;

    setAddressLookupLoading(true);
    const cacheKey = `bd-address-lookup-v4:${query.normalize("NFKC").toLowerCase().replace(/\\s+/g, " ").trim()}`;
    try {
      // Gemini understands rural Bangla/Banglish village and bazar names better than map geocoders.
      // The API key remains server-side and only high-confidence, valid Bangladesh districts are applied.
      try {
        const aiResult = await resolveAddressWithGemini({ data: { address: query } });
        if (aiResult?.confidence === "HIGH" && applyLocation(aiResult.thana, aiResult.district)) return;
      } catch (aiError) {
        console.warn("Gemini address lookup unavailable; falling back to map lookup", aiError);
      }

      let features: any[] | null = null;
      try {
        const cached = localStorage.getItem(cacheKey);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed?.expiresAt > Date.now() && Array.isArray(parsed.features)) features = parsed.features;
        }
      } catch { /* Ignore unavailable or malformed cache. */ }

      if (!features) {
        const normalizedQuery = query.replace(/[\\t\\r]+/g, " ").replace(/\\s+/g, " ").trim();
        const segments = normalizedQuery.split(/[,;\\n/|]+/).map((part) => part.trim()).filter((part) => part.length >= 2);
        const words = normalizedQuery.split(/\\s+/).filter(Boolean);
        const phrases: string[] = [];
        for (const size of [3, 2]) {
          for (let i = words.length - size; i >= 0; i--) phrases.push(words.slice(i, i + size).join(" "));
        }
        const singleWords = [...words].reverse().filter((word) => word.length >= 2);
        const searchQueries = [...new Set([normalizedQuery, ...segments, ...phrases, ...singleWords])]
          .filter((part) => part.length >= 2)
          .slice(0, 10);
        const batches = await Promise.all(searchQueries.map(async (searchQuery) => {
          const params = new URLSearchParams({ q: searchQuery + ", Bangladesh", limit: "8", lang: "en", countrycode: "BD", bbox: "88.0,20.5,92.8,26.7" });
          const controller = new AbortController();
          const timeout = window.setTimeout(() => controller.abort(), 7000);
          try {
            const response = await fetch("https://photon.komoot.io/api/?" + params.toString(), { signal: controller.signal, headers: { Accept: "application/json" } });
            if (!response.ok) return [];
            const payload = await response.json();
            return Array.isArray(payload?.features) ? payload.features : [];
          } catch {
            return [];
          } finally {
            window.clearTimeout(timeout);
          }
        }));
        const found: any[] = batches.flat();
        const seenFeatures = new Set<string>();
        features = found.filter((feature) => {
          const p = feature?.properties ?? {};
          const country = String(p.countrycode ?? p.country ?? "").toLowerCase();
          if (country !== "bd" && !country.includes("bangladesh")) return false;
          const key = String(p.osm_type ?? "") + ":" + String(p.osm_id ?? "") + ":" + String(p.name ?? "");
          if (seenFeatures.has(key)) return false;
          seenFeatures.add(key);
          return true;
        });
        if (features.length > 0) {
          try { localStorage.setItem(cacheKey, JSON.stringify({ expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000, features })); }
          catch { /* Best-effort cache. */ }
        }
      }

      const cleanAdminName = (value: unknown, suffix: RegExp) =>
        String(value ?? "").replace(suffix, "").trim();
      const toCandidates = (items: any[], source: "photon" | "nominatim") => items.flatMap((item: any, index: number) => {
        const p = source === "photon" ? (item?.properties ?? {}) : (item?.address ?? {});
        const country = String(source === "photon" ? (p.countrycode ?? p.country ?? "") : (p.country_code ?? p.country ?? "")).toLowerCase();
        if (country !== "bd" && !country.includes("bangladesh")) return [];
        const districtRaw = p.state_district || p.district || p.county;
        const thanaRaw = p.county && p.county !== districtRaw
          ? p.county
          : (p.city_district || p.municipality || p.town || p.city || p.locality);
        const districtName = cleanAdminName(districtRaw, /\\s*(district|zila|জেলা)$/i);
        const thanaName = cleanAdminName(thanaRaw, /\\s*(upazila|thana|উপজেলা|থানা)$/i);
        if (!districtName || !thanaName || districtName === thanaName) return [];
        return [{
          id: `${source}-${p.osm_type ?? "place"}-${p.osm_id ?? index}-${districtName}-${thanaName}`,
          place: String(source === "photon" ? (p.name ?? thanaName) : (item?.display_name ?? thanaName)),
          thana: thanaName,
          district: districtName,
          division: String(p.state ?? ""),
        }];
      });

      let candidates = toCandidates(features ?? [], "photon");
      if (!candidates.length) {
        const fallbackParams = new URLSearchParams({
          q: query, format: "jsonv2", addressdetails: "1", country: "Bangladesh",
          limit: "8", "accept-language": "en",
        });
        const fallbackController = new AbortController();
        const fallbackTimeout = window.setTimeout(() => fallbackController.abort(), 9000);
        try {
          const fallbackResponse = await fetch(`https://nominatim.openstreetmap.org/search?${fallbackParams.toString()}`, {
            signal: fallbackController.signal, headers: { Accept: "application/json" },
          });
          if (fallbackResponse.ok) {
            const fallbackPayload = await fallbackResponse.json();
            candidates = toCandidates(Array.isArray(fallbackPayload) ? fallbackPayload : [], "nominatim");
          }
        } finally {
          window.clearTimeout(fallbackTimeout);
        }
      }
      if (!candidates.length) {
        const placeFeature = (features ?? []).find((feature: any) => {
          const coordinates = feature?.geometry?.coordinates;
          return Array.isArray(coordinates) && coordinates.length >= 2 &&
            Number.isFinite(Number(coordinates[0])) && Number.isFinite(Number(coordinates[1]));
        });
        if (placeFeature) {
          const [lon, lat] = placeFeature.geometry.coordinates;
          const reverseParams = new URLSearchParams({
            lat: String(lat), lon: String(lon), format: "jsonv2",
            addressdetails: "1", zoom: "12", "accept-language": "en",
          });
          const reverseController = new AbortController();
          const reverseTimeout = window.setTimeout(() => reverseController.abort(), 9000);
          try {
            const reverseResponse = await fetch(`https://nominatim.openstreetmap.org/reverse?${reverseParams.toString()}`, {
              signal: reverseController.signal, headers: { Accept: "application/json" },
            });
            if (reverseResponse.ok) {
              const reversePayload = await reverseResponse.json();
              if (reversePayload?.address) {
                candidates = toCandidates([reversePayload], "nominatim").map((candidate: any) => ({
                  ...candidate, place: String(placeFeature?.properties?.name ?? candidate.place),
                }));
              }
            }
          } finally {
            window.clearTimeout(reverseTimeout);
          }
        }
      }

      const unique = candidates.filter((item, index, all) =>
        all.findIndex((other) => other.thana.toLocaleLowerCase() === item.thana.toLocaleLowerCase() &&
          other.district.toLocaleLowerCase() === item.district.toLocaleLowerCase()) === index,
      );
      if (!unique.length) {
        originalAddressRef.current = null;
        toast.error("এই ঠিকানা থেকে জেলা–থানা নির্ভরযোগ্যভাবে মেলেনি।");
        return;
      }

      // Do not trust a geocoder's first result. Require the returned locality name
      // to match a meaningful word in the customer's address; reject ambiguous ties.
      const normalizePlace = (value: string) => value.normalize("NFKC").toLocaleLowerCase("bn")
        .replace(/[^\\p{L}\\p{N}]+/gu, " ").trim();
      const queryWords = new Set(normalizePlace(query).split(/\\s+/).filter((word) => word.length >= 3));
      const scored = unique.map((candidate) => {
        const placeWords = normalizePlace(candidate.place).split(/\\s+/).filter((word) => word.length >= 3);
        const score = placeWords.reduce((total, word) => total + (queryWords.has(word) ? 1 : 0), 0);
        return { candidate, score };
      }).filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score);
      if (!scored.length || (scored[1] && scored[1].score === scored[0].score &&
        (scored[1].candidate.thana !== scored[0].candidate.thana ||
          scored[1].candidate.district !== scored[0].candidate.district))) {
        originalAddressRef.current = null;
        toast.error("ঠিকানার সঙ্গে একাধিক লোকেশন মিলে যাচ্ছে; ভুল জেলা–থানা বসানো হয়নি।");
        return;
      }

      applyLocation(scored[0].candidate.thana, scored[0].candidate.district);
    } catch (error) {
      originalAddressRef.current = null;
      toast.error(error instanceof Error && error.name === "AbortError"
        ? "লোকেশন খুঁজতে বেশি সময় লাগছে, আবার চেষ্টা করুন"
        : error instanceof Error ? error.message : "লোকেশন খুঁজে পাওয়া যায়নি");
    } finally {
      setAddressLookupLoading(false);
    }
  };

  const debouncedSearch = useDebouncedValue(search, 300);
  const { data: products } = useQuery({
    queryKey: ["open-order-products", debouncedSearch],
    queryFn: async () => {
      let q = supabase.from("products").select("id,name,price,sale_price,sku,images,stock").limit(20);
      if (debouncedSearch) q = q.ilike("name", `%${debouncedSearch}%`);
      return (await q).data ?? [];
    },
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
  });

  const subtotal = useMemo(() => items.reduce((a, i) => a + Number(i.price) * i.quantity, 0), [items]);
  const grand = subtotal - Number(discount || 0) + Number(deliveryCharge || 0);

  // History stats — exclude the order currently being viewed
  const otherHistory = useMemo(() => (history ?? []).filter((o) => o.id !== detail?.id), [history, detail?.id]);


  // Real courier history via BD Courier Check API (configured in /admin/all-api)
  const { data: extHistory } = useSharedCourierHistory(lookupPhoneDigits, lookupPhoneDigits.length >= 10);

  // Per-courier stats come ONLY from Hoorin API. No fallback / no synthetic distribution.
  const courierStats: { name: string; total: number; success: number; cancelled: number }[] =
    extHistory?.configured ? extHistory.stats : [];
  const steadfastStat = courierStats.find((stat) => /steadfast/i.test(stat.name));
  const otherCourierStats = courierStats.filter((stat) => !/steadfast/i.test(stat.name));

  // Overall = sum of all couriers from Hoorin only. Independent of "Our Record".
  const overallTotal = extHistory?.overall?.total ?? courierStats.reduce((a, s) => a + s.total, 0);
  const overallSuccess = extHistory?.overall?.success ?? courierStats.reduce((a, s) => a + s.success, 0);
  const overallCancelled = extHistory?.overall?.cancelled ?? courierStats.reduce((a, s) => a + s.cancelled, 0);
  const hoorinError = extHistory?.error ?? null;
  const hoorinReady = !!extHistory?.configured;

  const addItem = (p: { id: string; name: string; price: number; sale_price: number | null }) => {
    const price = p.sale_price ?? p.price;
    setItems((prev) => {
      const exist = prev.find((x) => x.product_id === p.id);
      if (exist) return prev.map((x) => x.product_id === p.id ? { ...x, quantity: x.quantity + 1, subtotal: (x.quantity + 1) * Number(x.price) } : x);
      return [...prev, { id: safeUUID(), product_id: p.id, product_name: p.name, price, quantity: 1, subtotal: price }];
    });
  };

  const updateItem = (idx: number, patch: Partial<DetailItem>) => {
    setItems((prev) => prev.map((x, i) => {
      if (i !== idx) return x;
      const next = { ...x, ...patch };
      next.subtotal = Number(next.price) * next.quantity;
      return next;
    }));
  };

  const removeItem = (idx: number) => setItems((prev) => prev.filter((_, i) => i !== idx));

  const addCustomProduct = () => {
    const productName = customProductName.trim();
    const price = Number(customProductPrice);
    const quantity = Number(customProductQuantity);
    if (!productName) { toast.error("প্রডাক্টের নাম দিন"); return; }
    if (!Number.isFinite(price) || price < 0) { toast.error("সঠিক প্রাইজ দিন"); return; }
    if (!Number.isInteger(quantity) || quantity < 1) { toast.error("সঠিক কোয়ান্টিটি দিন"); return; }
    setItems((prev) => [...prev, {
      id: safeUUID(),
      product_id: null,
      product_name: productName,
      price,
      quantity,
      subtotal: price * quantity,
    }]);
    setCustomProductName("");
    setCustomProductPrice("");
    setCustomProductQuantity("1");
    setCustomProductOpen(false);
  };

  const save = async (confirm = false) => {
    if (!detail) return;
    setSaving(true);
    try {
      if (isDraft && incId) {
        if (!confirm) {
          // Update the incomplete row in place
          const { error } = await supabase.from("incomplete_orders").update({
            customer_name: name || null,
            phone: phoneVal,
            customer_address: address || null,
            delivery_zone: detail.district,
            delivery_fee: deliveryCharge,
            subtotal,
            total: grand,
            note: shippingNote || null,
            items: items.map((i) => ({ name: i.product_name, price: Number(i.price), quantity: i.quantity, product_id: i.product_id })),
          }).eq("id", incId);
          if (error) throw new Error(error.message);
          toast.success("ড্রাফট সেভ হয়েছে");
        } else {
          // Promote to a real order with status='pending'
          if (!items.length) throw new Error("কমপক্ষে ১টি প্রোডাক্ট যোগ করুন");
          if (!name.trim()) throw new Error("কাস্টমারের নাম দিন");
          const { invoices } = await reserveInvoices({ data: { count: 1 } });
          const { data: created, error } = await supabase
            .from("orders")
            .insert({
              invoice_no: invoices[0],
              customer_name: name,
              customer_phone: phoneVal,
              alternative_phone: alternativePhoneVal.trim() || null,
              customer_address: address || null,
              thana: thana || null,
              district: district || detail.district,
              notes: shippingNote || null,
              subtotal,
              delivery_fee: deliveryCharge,
              discount,
              total: grand,
              source: "web",
              status: "pending",
              payment_method: "cod",
            })
            .select("id")
            .single();
          if (error || !created) throw new Error(error?.message ?? "অর্ডার তৈরি ব্যর্থ");
          const rowsIns = items.map((i) => ({
            order_id: created.id,
            product_id: i.product_id ?? null,
            product_name: i.product_name,
            quantity: i.quantity,
            price: Number(i.price),
            subtotal: Number(i.price) * i.quantity,
          }));
          const { error: itErr } = await supabase.from("order_items").insert(rowsIns);
          if (itErr) throw new Error(itErr.message);
          await supabase.from("incomplete_orders").delete().eq("id", incId);
          toast.success("অর্ডার তৈরি হয়েছে — অর্ডার লিস্টের পেন্ডিং এ গেছে");
        }
        qc.invalidateQueries({ queryKey: ["admin-orders-incomplete"] });
        qc.invalidateQueries({ queryKey: ["incomplete-count"] });
        scheduleOrderStatusCountRefresh(qc);
        qc.invalidateQueries({ queryKey: ["admin-orders"] });
        if (confirm) onConfirmed?.();
        return;
      }
      await updateOrder({
        data: {
          id: detail.id,
          confirm,
          customer_name: name,
          customer_phone: phoneVal,
          alternative_phone: alternativePhoneVal.trim() || null,
          customer_address: address,
          thana: thana || null,
          district: district || null,
          notes: shippingNote,
          subtotal,
          delivery_fee: deliveryCharge,
          discount,
          total: grand,
          items: items.map((i) => ({ product_id: i.product_id, product_name: i.product_name, price: Number(i.price), quantity: i.quantity, is_freebie: !!i.is_freebie })),
        },
      });
      toast.success(confirm ? "অর্ডার তৈরি হয়েছে — অর্ডার লিস্টে গেছে" : "অর্ডার আপডেট হয়েছে");
      qc.invalidateQueries({ queryKey: ["order-detail", id] });
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
      if (confirm) onConfirmed?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ব্যর্থ");
    } finally {
      setSaving(false);
    }
  };
  



  if (lockState === "blocked") {
    return (
      <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={onClose}>
        <div className="bg-white rounded-xl p-6 max-w-sm w-full text-center border-2 border-red-500" onClick={(e) => e.stopPropagation()}>
          <div className="text-red-600 font-bold text-lg mb-2">⚠ অর্ডারটি অন্য একজন এডিট করছেন</div>
          <div className="text-sm text-muted-foreground mb-4">
            <span className="font-semibold text-foreground">{lockedBy}</span> এই মুহূর্তে এই অর্ডারটি ওপেন করেছেন।
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} className="flex-1 px-4 py-2 rounded-lg border font-semibold">বন্ধ করুন</button>
            <button onClick={doTakeover} className="flex-1 px-4 py-2 rounded-lg bg-red-600 text-white font-semibold">টেকওভার</button>
          </div>
        </div>
      </div>
    );
  }

  if (lockState === "checking" || !detail) {
    return (
      <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center" onClick={onClose}>
        <div className="bg-white rounded-xl p-2"><BrandLoader /></div>
      </div>
    );
  }

  const wa = waNumber(phoneVal);

  return (
    <div className="fixed inset-0 bg-black/50 z-50 overflow-y-auto" onClick={onClose}>
      <div className="min-h-full flex items-start justify-center p-2 sm:p-4">
        <div className="bg-white rounded-xl w-full max-w-5xl my-4" onClick={(e) => e.stopPropagation()}>
          {/* Header */}
          {(isDraft || !!detail?.originated_from_incomplete) && (
            <div className="px-5 py-3 border-b-2 border-red-200 bg-red-50 text-center">
              <div className="text-2xl sm:text-3xl font-extrabold tracking-wide text-red-600">INCOMPLETE ORDER</div>
            </div>
          )}
          <div className="px-5 py-3 border-b flex justify-between items-center sticky top-0 bg-white z-10 rounded-t-xl">
            <div className="flex items-center gap-3">
              <span className="font-bold">New Order</span>
              <span className="text-xs text-muted-foreground">#{(detail.invoice_no ?? detail.id.slice(0, 8)).toUpperCase()}</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setAiCallOpen((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition ${aiCallOpen ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:text-emerald-800"}`}
                >
                  <Headphones className="h-3.5 w-3.5" />
                  কল রেকর্ড শুনুন
                </button>
                {aiCallOpen && (
                  <div className="absolute left-0 z-[80] mt-1.5 w-[320px] max-w-[calc(100vw-24px)] overflow-hidden rounded-lg border border-emerald-200 bg-white shadow-xl">
                    <div className="flex items-center justify-between border-b bg-emerald-50 px-3 py-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-black text-emerald-900">
                        <Headphones className="h-3.5 w-3.5" /> AI কল রেকর্ডিং
                      </div>
                      <button type="button" onClick={() => setAiCallOpen(false)} className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-slate-700" aria-label="Close AI call recording">
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="space-y-2.5 p-3">
                      {aiCallArtifactsLoading ? (
                        <div className="flex items-center justify-center gap-2 py-5 text-xs text-slate-500">
                          <Loader2 className="h-4 w-4 animate-spin" /> রেকর্ডিং খোঁজা হচ্ছে...
                        </div>
                      ) : aiCallArtifactsError ? (
                        <div className="rounded-md bg-red-50 p-2.5 text-[11px] text-red-700">
                          {(aiCallArtifactsError as Error).message || "রেকর্ডিং লোড করা যায়নি"}
                        </div>
                      ) : aiCallArtifacts?.recording_url ? (
                        <>
                          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-700"><span>কাস্টমারের সঙ্গে AI-এর কথোপকথন</span><span className="text-[10px] font-medium text-slate-500">{recordingPreloadState === "loading" ? "অডিও সম্পূর্ণ লোড হচ্ছে…" : recordingPreloadState === "ready" ? "অডিও সম্পূর্ণ লোড হয়েছে" : recordingPreloadState === "error" ? "স্ট্রিমিং মোডে চলছে" : ""}</span></div>
                          <audio controls preload="auto" className="w-full" src={recordingObjectUrl || aiCallArtifacts.recording_url}>
                            আপনার ব্রাউজার অডিও প্লে সমর্থন করে না।
                          </audio>
                          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                            <span>{aiCallArtifacts.duration_sec != null ? `সময়: ${Math.floor(aiCallArtifacts.duration_sec / 60)}:${String(aiCallArtifacts.duration_sec % 60).padStart(2, "0")}` : "AI কল রেকর্ডিং"}</span>
                            {aiCallArtifacts.transcript_url && (
                              <button type="button" onClick={() => setTranscriptOpen(true)} className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 font-bold text-emerald-700 hover:bg-emerald-50">
                                <FileText className="h-3 w-3" /> টেক্সট আকারে দেখুন
                              </button>
                            )}
                          </div>
                        </>
                      ) : aiCallArtifacts?.transcript_url ? (
                        <>
                          <div className="text-[11px] text-slate-600">অডিও লিংক পাওয়া যায়নি, তবে কথোপকথনের Transcript পাওয়া গেছে।</div>
                          <button type="button" onClick={() => setTranscriptOpen(true)} className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-2 text-[11px] font-bold text-white hover:bg-emerald-700">
                            <FileText className="h-3.5 w-3.5" /> টেক্সট আকারে দেখুন
                          </button>
                        </>
                      ) : (
                        <div className="py-4 text-center text-[11px] leading-5 text-slate-500">
                          এই অর্ডারের AI কল রেকর্ডিং এখনো পাওয়া যায়নি। কল শেষ হওয়ার পর Crisal Webhook-এ Recording URL পাঠালে এখানে দেখা যাবে।
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
              {transcriptOpen && (
                <div className="fixed inset-0 z-[250] flex items-center justify-center bg-slate-950/55 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="ai-transcript-title" onMouseDown={(e) => { if (e.target === e.currentTarget) setTranscriptOpen(false); }}>
                  <div className="flex max-h-[80vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-emerald-100 bg-white shadow-2xl">
                    <div className="flex items-center justify-between border-b border-emerald-100 bg-gradient-to-r from-emerald-950 to-teal-800 px-4 py-3 text-white">
                      <div><h3 id="ai-transcript-title" className="text-sm font-extrabold">কথোপকথন · টেক্সট আকারে</h3><p className="mt-0.5 text-[10px] text-emerald-100">কাস্টমার ও AI-এর কথাগুলো আলাদা করে দেখুন</p></div>
                      <button type="button" onClick={() => setTranscriptOpen(false)} className="rounded-lg p-2 text-white/90 hover:bg-white/15" aria-label="Transcript বন্ধ করুন"><X className="h-5 w-5" /></button>
                    </div>
                    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain bg-slate-50/80 p-3">
                      {aiCallTranscriptLoading ? <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500"><Loader2 className="h-5 w-5 animate-spin text-emerald-700" /> বাংলা Transcript লোড হচ্ছে...</div> :
                       aiCallTranscriptError ? <div className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{(aiCallTranscriptError as Error).message || "Transcript লোড করা যায়নি"}</div> : <>
                        {parsedAiTranscript?.messages?.length ? (
                          <div className="space-y-2.5">
                            {parsedAiTranscript.messages.map((message, index) => (
                              <div key={index} className={`flex w-full ${message.speaker === "ai" ? "justify-start" : "justify-end"}`}>
                                <div className={`max-w-[88%] rounded-2xl px-3 py-2 shadow-sm ${message.speaker === "ai" ? "rounded-bl-md border border-emerald-100 bg-white text-slate-800" : "rounded-br-md border border-sky-200 bg-sky-100 text-slate-800"}`}>
                                  <div className={`mb-1 flex items-center gap-2 text-[10px] font-bold ${message.speaker === "ai" ? "text-emerald-700" : "text-sky-800"}`}>
                                    <span>{message.speaker === "ai" ? "AI" : "কাস্টমার"}</span>
                                    {message.time && <time className="font-medium text-slate-400">{message.time}</time>}
                                  </div>
                                  <p className="whitespace-pre-wrap break-words text-[13px] leading-5">{message.text}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : parsedAiTranscript?.fallback ? (
                          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3"><div className="mb-1 text-xs font-bold text-amber-800">সম্পূর্ণ Transcript</div><p className="whitespace-pre-wrap break-words text-[13px] leading-5 text-slate-800">{parsedAiTranscript.fallback}</p></div>
                        ) : <div className="py-8 text-center text-xs text-slate-500">কথোপকথনের টেক্সট পাওয়া যায়নি।</div>}
                       </>}
                    </div>
                    <div className="flex justify-end border-t border-slate-100 bg-slate-50 px-4 py-2.5"><button type="button" onClick={() => setTranscriptOpen(false)} className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-bold text-white hover:bg-slate-700">বন্ধ করুন</button></div>
                  </div>
                </div>
              )}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setActionHistoryOpen((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition ${actionHistoryOpen ? "border-brand bg-brand/5 text-brand-dark" : "border-slate-200 bg-white text-slate-700 hover:border-brand/40 hover:text-brand-dark"}`}
                >
                  <ListOrdered className="h-3.5 w-3.5" />
                  Order Action History
                </button>
                {actionHistoryOpen && (
                  <div className="absolute right-0 z-[80] mt-1.5 w-[300px] max-w-[calc(100vw-24px)] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
                    <div className="flex items-center justify-between border-b bg-slate-50 px-2.5 py-2">
                      <div className="text-[11px] font-black text-slate-800">Order Action History</div>
                      <button type="button" onClick={() => setActionHistoryOpen(false)} className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-slate-700" aria-label="Close history">
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="max-h-[280px] overflow-y-auto px-2 py-1.5">
                      {actionHistoryLoading ? (
                        <div className="flex items-center justify-center gap-1.5 py-6 text-[10px] text-slate-500">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> লোড হচ্ছে...
                        </div>
                      ) : actionHistoryRows.length === 0 ? (
                        <div className="py-6 text-center text-[10px] text-slate-500">কোনো action history পাওয়া যায়নি</div>
                      ) : (
                        <div className="relative">
                          {actionHistoryRows.filter((event) => !(event.action === "status_changed" && !event.from_status)).map((event, index) => {
                            const actor = event.actor_id ? (actionHistoryNames.get(event.actor_id) || "Staff") : "System";
                            const assignedFrom = event.from_assigned_to ? (actionHistoryNames.get(event.from_assigned_to) || "Unknown") : "—";
                            const assignedTo = event.to_assigned_to ? (actionHistoryNames.get(event.to_assigned_to) || "Unknown") : "—";
                            let title = "Action";
                            let detailText = "";
                            if (event.action === "created") {
                              title = "অর্ডার এসেছে";
                              detailText = event.to_status ? (statusEn[event.to_status] ?? event.to_status) : "Order created";
                            } else if (event.action === "assigned") {
                              title = assignedTo === "—" ? "অ্যাসাইনমেন্ট সরানো হয়েছে" : "অ্যাসাইন করা হয়েছে";
                              detailText = assignedTo === "—" ? "" : assignedFrom !== "—" ? `${assignedFrom} → ${assignedTo}` : assignedTo;
                            } else if (event.action === "confirm") {
                              title = "অর্ডার কনফার্ম";
                              detailText = "Confirmed";
                            } else if (event.action === "cancel") {
                              title = "অর্ডার ক্যানসেল";
                              detailText = "Cancelled";
                            } else {
                              title = "স্ট্যাটাস পরিবর্তন";
                              detailText = `${event.from_status ? (statusEn[event.from_status] ?? event.from_status) : "—"} → ${event.to_status ? (statusEn[event.to_status] ?? event.to_status) : "—"}`;
                            }
                            return (
                              <div key={event.id} className="relative flex gap-2 px-1 py-1.5">
                                {index < actionHistoryRows.length - 1 && <span className="absolute left-[5px] top-4 bottom-[-2px] w-px bg-slate-200" />}
                                <span className="relative z-10 mt-1 h-2.5 w-2.5 shrink-0 rounded-full border-2 border-white bg-brand shadow-sm" />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-baseline justify-between gap-2">
                                    <span className="truncate text-[10px] font-extrabold text-slate-800">{title}</span>
                                    <span className="shrink-0 text-[8px] text-slate-400">{format(new Date(event.created_at), "dd MMM, hh:mm a")}</span>
                                  </div>
                                  <div className="truncate text-[9px] font-semibold text-slate-500">{detailText}{detailText ? " · " : ""}<span className="text-slate-600">{actor}</span></div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
              <button onClick={onClose} className="text-2xl leading-none">×</button>
            </div>
          </div>

          {/* Courier history strip */}
          <div className="p-4 border-b">
            <div className="flex gap-2 overflow-x-auto pb-1">
              <OurRecordCard history={otherHistory} />
              <CourierCard name="Overall" total={overallTotal} success={overallSuccess} cancelled={overallCancelled} />
              <CourierCard name="Steadfast" total={steadfastStat?.total ?? 0} success={steadfastStat?.success ?? 0} cancelled={steadfastStat?.cancelled ?? 0} />
              {otherCourierStats.map((c) => (
                <CourierCard key={c.name} name={c.name} total={c.total} success={c.success} cancelled={c.cancelled} />
              ))}
              {hoorinError && (
                <div className="min-w-[220px] rounded-lg border border-dashed p-2.5 bg-amber-50 text-xs text-amber-800 self-center">
                  Hoorin error: {hoorinError}
                </div>
              )}
              {!hoorinError && hoorinReady && courierStats.length === 0 && (
                <div className="min-w-[200px] rounded-lg border border-dashed p-2.5 bg-muted/40 text-xs text-muted-foreground self-center">
                  Hoorin: এই নাম্বারে কোনো কুরিয়ার রেকর্ড নেই
                </div>
              )}
              {!hoorinError && !hoorinReady && (
                <div className="min-w-[220px] rounded-lg border border-dashed p-2.5 bg-amber-50 text-xs text-amber-800 self-center">
                  Hoorin API কানেক্ট নেই — All API তে কী বসান
                </div>
              )}
            </div>
          </div>

          {/* Customer fields */}
          <div className="p-4 grid sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <div>
                <label className="text-xs font-semibold mb-1 block">Mobile Number</label>
                <div className="relative">
                  <input value={phoneVal} onChange={(e) => setPhoneVal(e.target.value)} className="w-full border rounded-lg px-3 py-2 pr-20 text-sm bg-blue-50/40" />
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    <a href={`tel:${phoneVal}`} className="p-1.5 rounded-full bg-blue-50 text-blue-600" title="Call"><Phone className="w-4 h-4" /></a>
                    {wa && <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className="p-1.5 rounded-full bg-green-50 text-green-600" title="WhatsApp"><MessageCircle className="w-4 h-4" /></a>}
                  </div>
                </div>
              </div>
              <div className="flex justify-center -my-1">
                <button
                  type="button"
                  onClick={() => {
                    setPhoneVal(alternativePhoneVal);
                    setAlternativePhoneVal(phoneVal);
                  }}
                  disabled={!phoneVal && !alternativePhoneVal}
                  className="inline-flex items-center justify-center rounded-full border border-slate-200 bg-white p-1 text-slate-500 shadow-sm transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-600 disabled:cursor-not-allowed disabled:opacity-40"
                  title="দুইটি নাম্বার অদলবদল করুন"
                  aria-label="দুইটি নাম্বার অদলবদল করুন"
                >
                  <ArrowUpDown className="h-4 w-4" />
                </button>
              </div>
              <div>
                <label className="text-xs font-semibold mb-1 block">বিকল্প নাম্বার (অপশনাল)</label>
                <input value={alternativePhoneVal} onChange={(e) => setAlternativePhoneVal(e.target.value)} placeholder="বিকল্প মোবাইল নাম্বার" className="w-full border rounded-lg px-3 py-2 text-sm bg-blue-50/40" />
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold mb-1 block">Name</label>
              <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm bg-blue-50/40" />
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setActionOpen((v) => !v)}
                  className="flex w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-extrabold text-slate-700 shadow-sm transition hover:border-brand/40 hover:text-brand-dark"
                >
                  <ArrowRightLeft className="h-3.5 w-3.5" /><span>Order Action</span>
                  <span className="ml-auto max-w-[92px] truncate rounded-md bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-600">{statusEn[detail.status] ?? detail.status}</span>
                </button>
                {actionOpen && (
                  <div className="absolute right-0 z-30 mt-2 w-[230px] rounded-xl border border-slate-200 bg-white p-3 shadow-2xl">
                    <div className="mb-2 text-[11px] font-extrabold text-slate-800">Change Order Status</div>
                    <select
                      value={nextStatus}
                      onChange={(e) => setNextStatus(e.target.value as OrderStatus | "")}
                      className="w-full min-w-0 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-semibold bg-white focus:outline-none focus:ring-2 focus:ring-brand/30"
                    >
                      <option value="">স্ট্যাটাস পরিবর্তন...</option>
                      <optgroup label="Web Order">
                        {WEB_STATUSES.filter((st) => st !== "incomplete").map((st) => <option key={st} value={st}>{statusEn[st]}</option>)}
                      </optgroup>
                      <optgroup label="Order List">
                        {LIST_STATUSES.map((st) => <option key={st} value={st}>{statusEn[st]}</option>)}
                      </optgroup>
                    </select>
                    <button
                      type="button"
                      onClick={() => { void applyStatusChange(); setActionOpen(false); }}
                      disabled={!nextStatus || nextStatus === detail.status || statusSaving}
                      className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 px-3 py-2 text-xs font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {statusSaving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                      {statusSaving ? "Updating..." : "Update Status"}
                    </button>
                  </div>
                )}
              </div>
              <BlockCustomerButton name={name} phone={phoneVal} orderId={detail.id} />
            </div>
            <div className="sm:col-span-3">
              <label className="text-xs font-semibold mb-1 block">Address</label>
              <div className="relative">
                <textarea rows={2} value={address} onChange={(e) => { setAddress(e.target.value); setAddressFormatted(false); originalAddressRef.current = null; }} className="w-full border rounded-lg px-3 py-2 pr-28 text-sm bg-blue-50/40" />
                <button type="button" onClick={() => void lookupBangladeshAddress()} disabled={addressLookupLoading || (!address.trim() && !addressFormatted)} className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex min-h-9 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-[10px] font-extrabold text-emerald-800 shadow-sm transition hover:border-emerald-400 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50" title={addressFormatted ? "আগের ঠিকানায় ফিরে যান" : "ঠিকানা থেকে জেলা ও থানা/উপজেলা সাজান"}>
                  {addressLookupLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MapPin className="h-3.5 w-3.5" />}
                  {addressLookupLoading ? "খুঁজছে" : addressFormatted ? "আগের ঠিকানা" : "জেলা–থানা সাজাই"}
                </button>
              </div>
              {(thana || district) && <div className="mt-1 text-[11px] font-semibold text-emerald-700">শনাক্ত: {thana || "থানা পাওয়া যায়নি"}{district ? ` · ${district} জেলা` : ""}</div>}

            </div>
            <div className="sm:col-span-3">
              <label className="text-xs font-semibold mb-1 block">কাস্টমারের ঐচ্ছিক নোট</label>
              <textarea rows={3} value={shippingNote} onChange={(e) => setShippingNote(e.target.value)} maxLength={350} className="w-full border rounded-lg px-3 py-2 text-sm" />
              <div className="text-[11px] text-right text-muted-foreground">{shippingNote.length}/350</div>
            </div>

          </div>


          {/* Products: ordered + add */}
          <div className="p-4 grid lg:grid-cols-2 gap-4 border-t">
            <div className="bg-white border rounded-xl p-3">
              <h3 className="font-bold mb-2">Ordered Products <span className="text-xs text-muted-foreground">({items.length})</span></h3>
              <div className="space-y-2 max-h-[360px] overflow-y-auto">
                {items.map((i, idx) => (
                  <div key={i.id} className="border rounded-lg p-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2"><span className="text-sm font-semibold">{i.product_name}</span>{i.is_freebie && <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">🎁 ফ্রি গিফট</span>}</div>
                      <button onClick={() => removeItem(idx)} className="p-1.5 text-red-600 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4" /></button>
                    </div>
                    <div className="grid grid-cols-3 gap-2 mt-2 text-xs">
                      <div>
                        <div className="text-muted-foreground">Qty</div>
                        <input type="number" min={1} value={i.quantity}
                          onChange={(e) => updateItem(idx, { quantity: Math.max(1, Number(e.target.value)) })}
                          className="w-full border rounded px-2 py-1" />
                      </div>
                      <div>
                        <div className="text-muted-foreground">Price</div>
                        <input type="number" value={i.price}
                          onChange={(e) => updateItem(idx, { price: Number(e.target.value) })}
                          className="w-full border rounded px-2 py-1" />
                      </div>
                      <div>
                        <div className="text-muted-foreground">Total</div>
                        <input readOnly value={(Number(i.price) * i.quantity).toFixed(2)} className="w-full border rounded px-2 py-1 bg-muted" />
                      </div>
                    </div>
                  </div>
                ))}
                {!items.length && <p className="text-sm text-muted-foreground py-6 text-center">প্রোডাক্ট যোগ করুন</p>}
              </div>
            </div>

            <div className="bg-white border rounded-xl p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="font-bold">Click To Add Products</h3>
                <button type="button" onClick={() => setCustomProductOpen(true)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-brand/20 bg-brand-light/40 px-2.5 py-1.5 text-[11px] font-extrabold text-brand-dark transition hover:border-brand/40 hover:bg-brand-light">
                  <Plus className="h-3.5 w-3.5" /> Add Custom Product
                </button>
              </div>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type to search..." className="w-full border rounded-lg px-3 py-2 text-sm mb-2" />
              <div className="space-y-1 max-h-[360px] overflow-y-auto">
                {products?.map((p) => (
                  <button key={p.id} onClick={() => addItem(p)} className="w-full flex items-center gap-2 p-2 hover:bg-muted rounded-lg text-left">
                    {p.images?.[0] && <SafeImage src={p.images[0]} className="w-10 h-10 rounded object-cover" alt="" />}
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold truncate">{p.name}</div>
                      <div className="text-[11px] text-muted-foreground">SKU: {p.sku ?? "—"} · Stock: {p.stock}</div>
                    </div>
                    <div className="text-sm font-bold whitespace-nowrap">{taka(p.sale_price ?? p.price)}</div>
                  </button>
                ))}
                {!products?.length && <p className="text-sm text-muted-foreground py-4 text-center">কোনো প্রোডাক্ট নেই</p>}
              </div>
            </div>
          </div>

          {customProductOpen && (
            <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={() => setCustomProductOpen(false)}>
              <div className="w-full max-w-sm rounded-xl bg-white p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-extrabold">Add Custom Product</h3>
                  <button type="button" onClick={() => setCustomProductOpen(false)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold">Product Name</label>
                    <input autoFocus value={customProductName} onChange={(e) => setCustomProductName(e.target.value)} placeholder="প্রডাক্টের নাম" className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20" />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold">Price</label>
                      <input type="number" min={0} value={customProductPrice} onChange={(e) => setCustomProductPrice(e.target.value)} placeholder="0" className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold">Quantity</label>
                      <input type="number" min={1} step={1} value={customProductQuantity} onChange={(e) => setCustomProductQuantity(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20" />
                    </div>
                  </div>
                </div>
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => setCustomProductOpen(false)} className="flex-1 rounded-lg border px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
                  <button type="button" onClick={addCustomProduct} className="flex-1 rounded-lg bg-gradient-to-br from-brand to-brand-dark px-3 py-2 text-xs font-extrabold text-white shadow-sm hover:shadow-md">Add Product</button>
                </div>
              </div>
            </div>
          )}

          {/* Totals */}
          <div className="p-4 border-t grid sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-semibold mb-1 block">Discount</label>
              <input type="number" value={discount} onChange={(e) => setDiscount(Number(e.target.value))} className="w-full border rounded-lg px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold mb-1 block">Advance</label>
              <input type="number" value={advance} onChange={(e) => setAdvance(Number(e.target.value))} className="w-full border rounded-lg px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold mb-1 block">Sub Total</label>
              <input readOnly value={subtotal.toFixed(2)} className="w-full border rounded-lg px-3 py-2 text-sm bg-muted" />
            </div>
            <div>
              <label className="text-xs font-semibold mb-1 block">Delivery Charge</label>
              <input type="number" value={deliveryCharge} onChange={(e) => setDeliveryCharge(Number(e.target.value))} className="w-full border rounded-lg px-3 py-2 text-sm" />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold mb-1 block text-pink-600">Grand Total</label>
              <input readOnly value={grand.toFixed(2)} className="w-full border rounded-lg px-3 py-2 text-sm bg-muted font-bold" />
            </div>
          </div>

          <div className="p-4 border-t sticky bottom-0 bg-white rounded-b-xl">
            {(() => {
              const isWebStage = detail.status === "web_pending" || detail.status === "incomplete" || detail.status === "hold";
              const label = isWebStage
                ? `Create Order (${grand.toFixed(2)}৳)`
                : `আপডেট করুন (${grand.toFixed(2)}৳)`;
              return (
                <button
                  onClick={() => save(isWebStage)}
                  disabled={saving}
                  className="w-full bg-emerald-500 hover:bg-emerald-600 text-white py-3 rounded-lg font-bold disabled:opacity-50"
                >
                  {saving ? "সেভ হচ্ছে..." : label}
                </button>
              );
            })()}
          </div>
        </div>
      </div>
    </div>
  );
}

// Deploy sync: courier-history server function now includes direct Steadfast score cache.