import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDownLeft, ArrowUpRight, Check, Clock3, Send, X } from "lucide-react";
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
  const [saving, setSaving] = useState(false);
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["employee-order-requests"],
    queryFn: () => load(),
    staleTime: 10_000,
    refetchInterval: 30_000,
  });

  const sendRequest = async () => {
    const count = Number(requestedCount);
    if (!recipientId) return toast.error("একজন এমপ্লয়ি নির্বাচন করুন");
    if (!Number.isInteger(count) || count < 1 || count > 200) return toast.error("১ থেকে ২০০-এর মধ্যে অর্ডার সংখ্যা দিন");
    setSaving(true);
    try {
      await create({ data: { recipientId, requestedCount: count } });
      toast.success("অর্ডার রিকোয়েস্ট পাঠানো হয়েছে");
      setRecipientId("");
      await refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "রিকোয়েস্ট পাঠানো যায়নি");
    } finally {
      setSaving(false);
    }
  };

  const answerRequest = async (requestId: string, accept: boolean) => {
    setSaving(true);
    try {
      const result = await respond({ data: { requestId, accept } });
      toast.success(accept ? `${digits(result.transferred)}টি অর্ডার আপনার প্যানেলে এসেছে` : "রিকোয়েস্ট Reject করা হয়েছে");
      await Promise.all([
        refetch(),
        qc.invalidateQueries({ queryKey: ["employee-live-processing"] }),
        qc.invalidateQueries({ queryKey: ["admin-orders"] }),
        qc.invalidateQueries({ queryKey: ["order-status-counts"] }),
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "রিকোয়েস্ট আপডেট করা যায়নি");
    } finally {
      setSaving(false);
    }
  };

  const pendingIncoming = (data?.requests ?? []).filter((request: any) => request.direction === "incoming" && request.status === "pending");
  const history = (data?.requests ?? []).filter((request: any) => !(request.direction === "incoming" && request.status === "pending"));

  return <div className="space-y-3 p-3 sm:p-4">
    <div className="grid grid-cols-2 gap-2">
      <div className="rounded-xl border border-emerald-100 bg-emerald-50/70 p-3">
        <div className="text-[9px] font-bold text-emerald-700">আপনার Web Pending</div>
        <div className="mt-1 text-2xl font-black text-emerald-800">{digits(data?.currentAvailable ?? 0)}</div>
      </div>
      <div className="rounded-xl border border-sky-100 bg-sky-50/70 p-3">
        <div className="text-[9px] font-bold text-sky-700">নতুন রিকোয়েস্ট</div>
        <div className="mt-1 text-2xl font-black text-sky-800">{digits(pendingIncoming.length)}</div>
      </div>
    </div>

    <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
      <div className="mb-2 flex items-center gap-2 text-xs font-black text-slate-800"><Send className="h-4 w-4 text-emerald-600" /> অন্য এমপ্লয়ির কাছে অর্ডার চান</div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_110px_auto]">
        <select value={recipientId} onChange={(event) => setRecipientId(event.target.value)} className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs">
          <option value="">এমপ্লয়ি নির্বাচন করুন</option>
          {(data?.employees ?? []).map((employee: any) => <option key={employee.userId} value={employee.userId}>{employee.name} · আছে {digits(employee.availableOrders)}টি</option>)}
        </select>
        <input type="number" min="1" max="200" value={requestedCount} onChange={(event) => setRequestedCount(event.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs" aria-label="অর্ডারের সংখ্যা" />
        <button onClick={() => void sendRequest()} disabled={saving || isLoading} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50"><Send className="h-3.5 w-3.5" /> পাঠান</button>
      </div>
      <p className="mt-2 text-[9px] text-slate-400">অপর এমপ্লয়ি Accept করলে তার Web Pending অর্ডার থেকে নির্ধারিত সংখ্যক অর্ডার আপনার প্যানেলে চলে আসবে।</p>
    </div>

    {pendingIncoming.length > 0 && <div className="space-y-2">
      <div className="text-[11px] font-black text-slate-700">আপনার কাছে আসা রিকোয়েস্ট</div>
      {pendingIncoming.map((request: any) => <div key={request.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3">
        <div className="min-w-0"><div className="text-xs font-black text-slate-800">{request.requesterName}</div><div className="mt-1 text-[10px] text-slate-500">{digits(request.requested_count)}টি Web Pending অর্ডার চেয়েছেন</div><div className="mt-0.5 text-[9px] text-slate-400">{new Date(request.created_at).toLocaleString("bn-BD")}</div></div>
        <div className="flex shrink-0 gap-2">
          <button onClick={() => void answerRequest(request.id, false)} disabled={saving} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-2 text-[10px] font-bold text-rose-700 disabled:opacity-50"><X className="h-3 w-3" /> Reject</button>
          <button onClick={() => void answerRequest(request.id, true)} disabled={saving} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-[10px] font-bold text-white disabled:opacity-50"><Check className="h-3 w-3" /> Accept</button>
        </div>
      </div>)}
    </div>}

    <div className="space-y-2">
      <div className="text-[11px] font-black text-slate-700">রিকোয়েস্টের ইতিহাস</div>
      {isLoading ? <div className="rounded-xl border border-slate-100 p-5 text-center text-xs text-slate-400">লোড হচ্ছে...</div> : history.length === 0 ? <div className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-[10px] text-slate-400">এখনো কোনো রিকোয়েস্ট নেই</div> : history.map((request: any) => {
        const outgoing = request.direction === "outgoing";
        const statusText = request.status === "accepted" ? "Accepted" : request.status === "rejected" ? "Rejected" : "Pending";
        const statusTone = request.status === "accepted" ? "bg-emerald-50 text-emerald-700" : request.status === "rejected" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700";
        return <div key={request.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-white p-3">
          <div className="flex min-w-0 items-center gap-2">
            {outgoing ? <ArrowUpRight className="h-4 w-4 shrink-0 text-sky-600" /> : <ArrowDownLeft className="h-4 w-4 shrink-0 text-emerald-600" />}
            <div className="min-w-0"><div className="truncate text-[10px] font-bold text-slate-700">{outgoing ? `আপনি → ${request.recipientName}` : `${request.requesterName} → আপনি`}</div><div className="text-[9px] text-slate-400">{digits(request.requested_count)}টি অর্ডার · {new Date(request.created_at).toLocaleDateString("bn-BD")}</div></div>
          </div>
          <span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-black ${statusTone}`}>{statusText}{request.status === "accepted" ? ` · ${digits(request.transferredCount)}টি` : ""}</span>
        </div>;
      })}
    </div>
    {data && data.employees.length === 0 && <div className="text-center text-[9px] text-slate-400">অন্য কোনো সক্রিয় এমপ্লয়ি পাওয়া যায়নি</div>}
  </div>;
}
