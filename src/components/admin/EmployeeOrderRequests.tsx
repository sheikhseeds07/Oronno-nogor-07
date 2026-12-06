import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDownLeft, ArrowUpRight, Check, Send, X, ClipboardList } from "lucide-react";
import { toast } from "sonner";
import { createEmployeeOrderRequest, getEmployeeOrderRequests, respondEmployeeOrderRequest } from "@/lib/employee-order-requests.functions";

const digits = (value: number) => new Intl.NumberFormat("bn-BD").format(value);

export function EmployeeOrderRequests() {
  const qc = useQueryClient();
  const load = useServerFn(getEmployeeOrderRequests);
  const create = useServerFn(createEmployeeOrderRequest);
  const respond = useServerFn(respondEmployeeOrderRequest);
  const [recipientId, setRecipientId] = useState("");
  const [requestedCount, setRequestedCount] = useState("10");
  const [selectedByRequest, setSelectedByRequest] = useState<Record<string, string[]>>({});
  const [modeByRequest, setModeByRequest] = useState<Record<string, "auto" | "manual">>({});
  const [saving, setSaving] = useState(false);
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["employee-order-requests"],
    queryFn: () => load(),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: 20_000,
  });

  const requests = data?.requests ?? [];
  const pendingIncoming = requests.filter((r: any) => r.direction === "incoming" && r.status === "pending");
  const history = requests.filter((r: any) => !(r.direction === "incoming" && r.status === "pending"));
  const availableEmployees = data?.employees ?? [];
  const pendingOrders = data?.pendingOrders ?? [];

  const refreshAll = async () => {
    await Promise.all([
      refetch(),
      qc.invalidateQueries({ queryKey: ["employee-live-processing"] }),
      qc.invalidateQueries({ queryKey: ["admin-orders"] }),
      qc.invalidateQueries({ queryKey: ["order-status-counts"] }),
      qc.invalidateQueries({ queryKey: ["employee-orders"] }),
    ]);
  };

  const sendRequest = async () => {
    const count = Number(requestedCount);
    if (!recipientId) return toast.error("একজন এমপ্লয়ি নির্বাচন করুন");
    if (!Number.isInteger(count) || count < 1 || count > 200) return toast.error("১ থেকে ২০০-এর মধ্যে অর্ডার সংখ্যা দিন");
    const target = availableEmployees.find((e: any) => e.userId === recipientId);
    if (!target) return toast.error("নির্বাচিত এমপ্লয়ি আর Active নেই");
    if (target.availableOrders < 1) return toast.error("এই এমপ্লয়ির কাছে Web Pending অর্ডার নেই");
    setSaving(true);
    try {
      await create({ data: { recipientId, requestedCount: count } });
      toast.success("অর্ডার রিকোয়েস্ট পাঠানো হয়েছে");
      setRecipientId("");
      await refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "রিকোয়েস্ট পাঠানো যায়নি");
    } finally { setSaving(false); }
  };

  const toggleOrder = (requestId: string, orderId: string, max: number) => {
    setSelectedByRequest(prev => {
      const current = prev[requestId] ?? [];
      const next = current.includes(orderId) ? current.filter(id => id !== orderId) : current.length < max ? [...current, orderId] : current;
      if (!current.includes(orderId) && current.length >= max) toast.error(`সর্বোচ্চ ${digits(max)}টি অর্ডার নির্বাচন করা যাবে`);
      return { ...prev, [requestId]: next };
    });
  };

  const answerRequest = async (requestId: string, accept: boolean) => {
    const orderIds = selectedByRequest[requestId] ?? [];
    // Empty selection intentionally requests automatic selection by the database RPC.
    setSaving(true);
    try {
      const result = await respond({ data: { requestId, accept, orderIds: accept ? ((modeByRequest[requestId] ?? "auto") === "manual" ? orderIds : []) : [] } });
      toast.success(accept ? `${digits(result.transferred)}টি অর্ডার স্থানান্তর হয়েছে` : "রিকোয়েস্ট Reject করা হয়েছে");
      setSelectedByRequest(prev => { const next = { ...prev }; delete next[requestId]; return next; });
      await refreshAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "রিকোয়েস্ট আপডেট করা যায়নি");
      await refetch();
    } finally { setSaving(false); }
  };

  const dateLabel = (value: string) => new Date(value).toLocaleString("bn-BD", { dateStyle: "medium", timeStyle: "short" });

  return <div className="space-y-3 p-3 sm:p-4">
    <div className="grid grid-cols-2 gap-2">
      <div className="rounded-xl border border-emerald-100 bg-emerald-50/70 p-3">
        <div className="text-[10px] font-bold text-emerald-700">আপনার Web Pending</div>
        <div className="mt-1 text-2xl font-black text-emerald-800">{digits(data?.currentAvailable ?? 0)}</div>
      </div>
      <div className="rounded-xl border border-sky-100 bg-sky-50/70 p-3">
        <div className="text-[10px] font-bold text-sky-700">নতুন রিকোয়েস্ট</div>
        <div className="mt-1 text-2xl font-black text-sky-800">{digits(pendingIncoming.length)}</div>
      </div>
    </div>

    <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
      <div className="mb-3 flex items-center gap-2 text-xs font-black text-slate-800"><Send className="h-4 w-4 text-emerald-600" /> অন্য এমপ্লয়ির কাছে অর্ডার চান</div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_110px_auto]">
        <select value={recipientId} onChange={e => setRecipientId(e.target.value)} className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs">
          <option value="">এমপ্লয়ি নির্বাচন করুন</option>
          {availableEmployees.map((employee: any) => <option key={employee.userId} value={employee.userId}>{employee.name} · {digits(employee.availableOrders)}টি অর্ডার</option>)}
        </select>
        <input type="number" min="1" max="200" value={requestedCount} onChange={e => setRequestedCount(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs" aria-label="অর্ডারের সংখ্যা" />
        <button onClick={() => void sendRequest()} disabled={saving || isLoading || availableEmployees.length === 0} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50"><Send className="h-3.5 w-3.5" /> পাঠান</button>
      </div>
      {availableEmployees.length === 0 && !isLoading && <p className="mt-2 text-[10px] text-amber-700">অন্য কোনো Active Employee পাওয়া যায়নি। Order Division-এ কর্মীর Active অবস্থা ও Employee অ্যাকাউন্ট যাচাই করুন।</p>}
      <p className="mt-2 text-[10px] leading-relaxed text-slate-400">রিকোয়েস্ট পাওয়া কর্মী নিজের Web Pending তালিকা থেকে অনুরোধকৃত সংখ্যার মধ্যে যেকোনো অর্ডার বেছে দিতে পারবেন। কম সংখ্যাও দিতে পারবেন।</p>
    </div>

    {pendingIncoming.length > 0 && <div className="space-y-2">
      <div className="flex items-center justify-between"><div className="text-xs font-black text-slate-800">আপনার কাছে আসা রিকোয়েস্ট</div><span className="rounded-full bg-amber-50 px-2 py-1 text-[9px] font-bold text-amber-700">{digits(pendingIncoming.length)}টি Pending</span></div>
      {pendingIncoming.map((request: any) => {
        const selected = selectedByRequest[request.id] ?? [];
        const limit = Number(request.requested_count);
        return <div key={request.id} className="space-y-3 rounded-xl border border-amber-200 bg-white p-3">
          <div className="flex items-start justify-between gap-2">
            <div><div className="text-xs font-black text-slate-800">{request.requesterName}</div><div className="mt-1 text-[10px] text-slate-500">{digits(limit)}টি Web Pending অর্ডার চেয়েছেন</div><div className="mt-1 text-[9px] text-slate-400">{dateLabel(request.created_at)}</div></div>
            <span className="rounded-full bg-amber-50 px-2 py-1 text-[9px] font-bold text-amber-700">Pending</span>
          </div>
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { setModeByRequest(p => ({...p,[request.id]:"auto"})); setSelectedByRequest(p => ({...p,[request.id]:[]})); }} className={`rounded-xl border-2 p-3 text-left transition ${(modeByRequest[request.id] ?? "auto")==="auto" ? "border-emerald-500 bg-emerald-50 shadow-sm" : "border-slate-200 bg-white"}`}>
                <span className="flex items-center justify-between gap-1"><span className="text-sm font-extrabold text-slate-900">অটো নির্বাচন</span><span className={`flex h-5 w-5 items-center justify-center rounded-full border ${(modeByRequest[request.id] ?? "auto")==="auto" ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300"}`}>{(modeByRequest[request.id] ?? "auto")==="auto" && <Check className="h-3.5 w-3.5"/>}</span></span>
                <span className="mt-1 block text-xs font-semibold text-emerald-800">{digits(limit)}টি অর্ডার নিজে বেছে নেবে</span>
              </button>
              <button type="button" onClick={() => setModeByRequest(p => ({...p,[request.id]:"manual"}))} className={`rounded-xl border-2 p-3 text-left transition ${(modeByRequest[request.id] ?? "auto")==="manual" ? "border-sky-500 bg-sky-50 shadow-sm" : "border-slate-200 bg-white"}`}>
                <span className="flex items-center justify-between gap-1"><span className="text-sm font-extrabold text-slate-900">নিজে বাছাই</span><span className={`flex h-5 w-5 items-center justify-center rounded-full border ${(modeByRequest[request.id] ?? "auto")==="manual" ? "border-sky-600 bg-sky-600 text-white" : "border-slate-300"}`}>{(modeByRequest[request.id] ?? "auto")==="manual" && <Check className="h-3.5 w-3.5"/>}</span></span>
                <span className="mt-1 block text-xs font-semibold text-sky-800">পছন্দমতো অর্ডার নির্বাচন</span>
              </button>
            </div>
            {(modeByRequest[request.id] ?? "auto")==="auto" ? <div className="flex items-center justify-between rounded-xl bg-emerald-50 px-3 py-3"><span className="text-sm font-bold text-emerald-900">অটোমেটিকভাবে পাঠানো হবে</span><span className="text-xl font-black text-emerald-700">{digits(limit)}টি</span></div> :
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <div className="mb-2 flex items-center justify-between"><span className="text-sm font-bold text-slate-800">অর্ডার নির্বাচন করুন</span><span className="text-sm font-black text-sky-700">{digits(selected.length)} / {digits(limit)}</span></div>
                {pendingOrders.length===0 ? <div className="py-4 text-center text-sm text-slate-500">আপনার কাছে বর্তমানে Web Pending অর্ডার নেই।</div> :
                <div className="max-h-60 space-y-1 overflow-y-auto">{pendingOrders.map((order:any)=>{const checked=selected.includes(order.id); const disabled=!checked&&selected.length>=limit; return <label key={order.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2.5 ${checked?"border-emerald-300 bg-emerald-50":"border-slate-200 bg-white"} ${disabled?"opacity-50":""}`}>
                  <input type="checkbox" checked={checked} disabled={saving||disabled} onChange={()=>toggleOrder(request.id,order.id,limit)} className="h-4 w-4 accent-emerald-600"/>
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold text-slate-800">{order.customer_name||"Customer"} · {order.invoice_no||order.id.slice(0,8)}</span><span className="block text-xs text-slate-500">{order.customer_phone||"ফোন নেই"}</span></span>
                  <span className="text-xs text-slate-400">{new Date(order.created_at).toLocaleDateString("bn-BD")}</span></label>;})}</div>}
              </div>}
          </div>
          <div className="grid grid-cols-[auto_1fr] gap-2">
            <button onClick={() => void answerRequest(request.id, false)} disabled={saving} className="inline-flex items-center justify-center gap-1 rounded-xl border border-rose-200 bg-white px-3 py-3 text-sm font-bold text-rose-700 disabled:opacity-50"><X className="h-3 w-3"/> Reject</button>
            <button onClick={() => void answerRequest(request.id, true)} disabled={saving} className="inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 px-3 py-3 text-sm font-extrabold text-white shadow-sm disabled:opacity-50"><Check className="h-3 w-3"/> {(modeByRequest[request.id] ?? "auto")==="manual" ? (selected.length ? `${digits(selected.length)}টি অর্ডার Accept` : "অর্ডার বেছে নিন") : `${digits(limit)}টি অর্ডার পাঠান` }</button>
          </div>
        </div>;
      })}
    </div>}

    <div className="space-y-2">
      <div className="text-xs font-black text-slate-800">রিকোয়েস্টের ইতিহাস</div>
      {isLoading ? <div className="rounded-xl border border-slate-100 p-5 text-center text-xs text-slate-400">লোড হচ্ছে...</div> :
        history.length === 0 ? <div className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-[10px] text-slate-400">এখনো কোনো রিকোয়েস্ট নেই</div> :
        history.map((request: any) => {
          const outgoing = request.direction === "outgoing";
          const accepted = request.status === "accepted";
          const rejected = request.status === "rejected";
          const tone = accepted ? "bg-emerald-50 text-emerald-700" : rejected ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700";
          return <div key={request.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-white p-3">
            <div className="flex min-w-0 items-center gap-2">
              {outgoing ? <ArrowUpRight className="h-4 w-4 shrink-0 text-sky-600"/> : <ArrowDownLeft className="h-4 w-4 shrink-0 text-emerald-600"/>}
              <div className="min-w-0"><div className="truncate text-[10px] font-bold text-slate-700">{outgoing ? `আপনি → ${request.recipientName}` : `${request.requesterName} → আপনি`}</div><div className="text-[9px] text-slate-400">{digits(request.requested_count)}টি চেয়েছেন · {dateLabel(request.created_at)}{accepted ? ` · ${digits(request.transferredCount)}টি দেওয়া হয়েছে` : ""}</div></div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-black ${tone}`}>{accepted ? "Accepted" : rejected ? "Rejected" : "Pending"}</span>
          </div>;
        })}
    </div>
  </div>;
}
