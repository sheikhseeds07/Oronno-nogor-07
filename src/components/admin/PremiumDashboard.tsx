import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, Bar, ComposedChart, Line } from "recharts";
import { Activity, AlertTriangle, CheckCircle2, ChevronDown, Clock3, Package, RefreshCw, ShoppingCart, TrendingUp, Users, XCircle, Sparkles, Target } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/personal-supabase/client";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { taka, enDigits } from "@/lib/format";
import { getOptimizedDashboardReport, getWebProcessingOrderCount, getTodayImportedOrderSummary, getEmployeeLiveProcessingCounts, getEmployeeMetricOrders, bulkUpdateEmployeeMetricOrders, getBusinessPerformanceTrend, getMetaProfitSnapshot } from "@/lib/dashboard-optimized.functions";
import { DashboardTimeFilter, getDashboardPresetRange, type DashboardPreset, type DashboardRange } from "@/components/admin/DashboardTimeFilter";
import { MetaAdsResultCard } from "@/components/admin/MetaAdsResultCard";
import { toast } from "sonner";
type DashboardSessionSnapshot<T> = { savedAt: number; data: T };
function readDashboardSessionSnapshot<T>(key:string):DashboardSessionSnapshot<T>|undefined {
  if(typeof window==="undefined")return undefined;
  try{const value=JSON.parse(window.sessionStorage.getItem(key)||"null");return value&&Number.isFinite(value.savedAt)&&value.data!=null?value:undefined;}catch{return undefined;}
}
function writeDashboardSessionSnapshot<T>(key:string,data:T){if(typeof window==="undefined"||data==null)return;try{window.sessionStorage.setItem(key,JSON.stringify({savedAt:Date.now(),data}));}catch{}}


function Card({title,value,hint,icon:Icon,tone}:{title:string;value:string;hint:string;icon:any;tone:string}){return <div className={`group relative isolate flex min-h-[156px] h-full min-w-0 flex-col overflow-hidden rounded-[22px] border bg-white/95 p-4 shadow-[0_8px_30px_rgba(15,23,42,0.06)] backdrop-blur transition-all duration-500 hover:-translate-y-1.5 hover:shadow-[0_18px_45px_rgba(15,23,42,0.12)] ${tone}`}><div className="pointer-events-none absolute -right-10 -top-10 h-24 w-24 rounded-full bg-slate-100/70 blur-2xl transition-transform duration-700 group-hover:scale-150"/><div className="relative flex items-center justify-between"><div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-50 ring-1 ring-slate-100 transition-all duration-500 group-hover:rotate-6 group-hover:scale-110"><Icon className="h-5 w-5"/></div><Activity className="h-4 w-4 text-slate-300 transition-all duration-500 group-hover:animate-pulse group-hover:text-slate-500"/></div><div className="relative mt-4 text-[11px] font-semibold text-slate-500">{title}</div><div className="relative mt-1 text-[27px] font-black tracking-tight text-slate-950 transition-transform duration-300 group-hover:translate-x-0.5">{value}</div><div className="relative mt-auto pt-2 text-[10px] font-medium text-slate-400">{hint}</div></div>}


function StockAlertsCard({summary}:{summary:any}){
  const total=Number(summary?.total??0),low=Number(summary?.low??0),out=Number(summary?.out??0);
  const alerts=low+out;
  const stats=[{label:"Products",value:total,tone:"border-slate-100 bg-slate-50/90 text-slate-600"},{label:"Low Stock",value:low,tone:"border-orange-100 bg-orange-50/80 text-orange-700"},{label:"Out of Stock",value:out,tone:"border-rose-100 bg-rose-50/80 text-rose-700"}];
  return <div className="group relative isolate flex h-full min-h-[156px] min-w-0 flex-col overflow-hidden rounded-[22px] border border-orange-100 bg-white/95 p-3.5 shadow-[0_8px_30px_rgba(15,23,42,0.06)] backdrop-blur transition-all duration-500 hover:-translate-y-1.5 hover:shadow-[0_18px_45px_rgba(15,23,42,0.12)]">
    <div className="pointer-events-none absolute -right-10 -top-10 h-24 w-24 rounded-full bg-orange-100/70 blur-2xl transition-transform duration-700 group-hover:scale-150"/>
    <div className="relative flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-50 ring-1 ring-orange-100"><AlertTriangle className="h-[18px] w-[18px] text-orange-600"/></div>
        <div className="min-w-0"><div className="truncate text-[11px] font-bold text-slate-600">Stock Alerts</div><div className="mt-0.5 text-[25px] font-black leading-none tracking-tight text-slate-950">{enDigits(alerts)}</div></div>
      </div>
      <span className="shrink-0 rounded-full border border-orange-100 bg-orange-50 px-2 py-1 text-[8px] font-black tracking-wide text-orange-700">ALERTS</span>
    </div>
    <div className="relative mt-auto grid grid-cols-3 gap-1.5 pt-3">
      {stats.map((item)=><div key={item.label} className={`min-w-0 rounded-xl border px-1.5 py-2 text-center ${item.tone}`}>
        <div className="text-[15px] font-black leading-tight tabular-nums">{enDigits(item.value)}</div>
        <div className="mt-0.5 truncate text-[8px] font-semibold leading-tight opacity-75">{item.label}</div>
      </div>)}
    </div>
  </div>;
}


function BusinessPerformanceTrend(){
  const fetchTrend = useServerFn(getBusinessPerformanceTrend);
  const now = new Date();
  const localMonth = new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Dhaka",year:"numeric",month:"2-digit"}).format(now);
  const today = new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Dhaka"}).format(now);
  const [mode,setMode] = useState<"month"|"custom">("month");
  const [month,setMonth] = useState(localMonth);
  const [from,setFrom] = useState(today);
  const [to,setTo] = useState(today);
  const safeRange = mode === "month"
    ? (()=>{const [y,m]=month.split("-").map(Number);const start=new Date(Date.UTC(y,m-1,1));const end=new Date(Date.UTC(y,m,0));return {from:new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth(),start.getUTCDate(),-6)).toISOString(),to:new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth(),end.getUTCDate(),17,59,59,999)).toISOString()}})()
    : {from:new Date(from+"T00:00:00+06:00").toISOString(),to:new Date(to+"T23:59:59.999+06:00").toISOString()};
  const valid = mode === "month" ? /^\d{4}-\d{2}$/.test(month) : Boolean(from && to && from <= to);
  const {data=[],isFetching,error} = useQuery({
    queryKey:["business-performance-trend",mode,mode==="month"?month:from,mode==="month"?month:to],
    queryFn:()=>fetchTrend({data:safeRange}),
    enabled:valid,staleTime:60000,refetchOnWindowFocus:false,
  });
  const money = (value:number)=>"৳"+new Intl.NumberFormat("en-US",{maximumFractionDigits:0}).format(value);
  const totalSales = data.reduce((sum:any,row:any)=>sum+Number(row.sales||0),0);
  const totalOrders = data.reduce((sum:any,row:any)=>sum+Number(row.orders||0),0);
  const monthOptions = Array.from({length:24},(_,i)=>{const dt=new Date();dt.setDate(1);dt.setMonth(dt.getMonth()-i);return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Dhaka",year:"numeric",month:"2-digit"}).format(dt)});
  const compactDate = (v:string)=>v?.slice(8,10) || "";
  return <section className="business-trend-card relative isolate -mx-2 mb-4 min-w-0 overflow-hidden rounded-none border-y border-[#C9E8D9] bg-gradient-to-br from-[#FFFFFF] via-[#F2FAF5] to-[#EAF4EE] text-slate-900 shadow-[0_10px_30px_rgba(15,23,42,.08)] sm:-mx-3 sm:rounded-[20px] sm:border">
    <div className="pointer-events-none absolute inset-0 opacity-60" style={{background:"radial-gradient(ellipse at 12% 0%,rgba(5,150,105,.15),transparent 48%),radial-gradient(ellipse at 88% 100%,rgba(202,146,43,.14),transparent 44%)"}}/>
    <div className="relative px-3 py-3 sm:px-4 sm:py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0"><div className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-[#10A86B] shadow-[0_0_10px_rgba(16,168,107,.65)]"/><h2 className="text-[11px] font-black tracking-[.14em] text-slate-700">BUSINESS PERFORMANCE</h2></div><div className="mt-1 text-[9px] font-medium text-slate-500">Confirmed order sales · Dhaka time</div></div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={()=>setMode("month")} className={`rounded-lg border px-2.5 py-1.5 text-[9px] font-bold transition ${mode==="month"?"border-[#16885B] bg-[#DDF4E7] text-[#086341] shadow-sm":"border-slate-200 bg-white/90 text-slate-600"}`}>Monthly</button>
          <button type="button" onClick={()=>setMode("custom")} className={`rounded-lg border px-2.5 py-1.5 text-[9px] font-bold transition ${mode==="custom"?"border-[#C18A2D] bg-[#FFF1CF] text-[#80520B] shadow-sm":"border-slate-200 bg-white/90 text-slate-600"}`}>Custom Range</button>
          {mode==="month" ? <select aria-label="Select month" value={month} onChange={e=>setMonth(e.target.value)} className="h-8 max-w-[138px] rounded-lg border border-slate-700 bg-white px-2 text-[10px] font-bold text-slate-800 outline-none focus:border-emerald-400">{monthOptions.map(v=><option key={v} value={v}>{new Intl.DateTimeFormat("en",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(v+"-01T00:00:00Z"))}</option>)}</select> : <div className="flex items-center gap-1"><input aria-label="Start date" type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)} className="h-8 w-[116px] rounded-lg border border-slate-700 bg-white px-1.5 text-[9px] text-slate-800 [color-scheme:light]"/><span className="text-[9px] text-slate-500">to</span><input aria-label="End date" type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)} className="h-8 w-[116px] rounded-lg border border-slate-700 bg-white px-1.5 text-[9px] text-slate-800 [color-scheme:light]"/></div>}
        </div>
      </div>
      <div className="mt-3 flex items-end gap-5">
        <div><div className="text-[8px] font-bold uppercase tracking-[.13em] text-slate-500">Sales</div><div className="mt-0.5 text-[22px] font-black leading-none tracking-tight text-slate-900 sm:text-[25px]">{money(totalSales)}</div></div>
        <div className="mb-0.5 h-7 w-px bg-slate-200"/>
        <div><div className="text-[8px] font-bold uppercase tracking-[.13em] text-slate-500">Confirmed Orders</div><div className="mt-0.5 text-[18px] font-extrabold leading-none text-[#087A50]">{enDigits(totalOrders)}</div></div>
        {isFetching&&<span className="mb-0.5 ml-auto text-[8px] font-semibold text-[#16885B]">Updating…</span>}
      </div>
      <div className="mt-2 h-[150px] w-full sm:h-[166px]">
        {error ? <div className="flex h-full items-center justify-center text-[10px] text-rose-300">গ্রাফের ডেটা লোড করা যায়নি</div> : <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{top:12,right:5,left:-20,bottom:0}}>
            <defs>
              <linearGradient id="trendBarMetal" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#B8F7D6"/><stop offset="22%" stopColor="#35D69A"/><stop offset="68%" stopColor="#0C9B68"/><stop offset="100%" stopColor="#075C43"/></linearGradient>
              <linearGradient id="trendLineGold" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stopColor="#A96F16"/><stop offset="38%" stopColor="#F2C45B"/><stop offset="62%" stopColor="#FFE9A0"/><stop offset="100%" stopColor="#B77B1E"/></linearGradient>
              <filter id="trendGoldGlow" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="2.2" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
            </defs>
            <CartesianGrid vertical={false} stroke="#DCE7E2" strokeDasharray="2 5"/>
            <XAxis dataKey="day" tick={{fontSize:8,fill:"#64748B"}} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={14} tickFormatter={compactDate}/>
            <YAxis yAxisId="orders" allowDecimals={false} tick={{fontSize:8,fill:"#64748B"}} tickLine={false} axisLine={false} width={28}/>
            <YAxis yAxisId="sales" orientation="right" hide domain={[0,"auto"]}/>
            <Tooltip cursor={{fill:"rgba(100,116,139,.08)"}} contentStyle={{background:"#FFFFFF",border:"1px solid #D7E5DE",borderRadius:10,color:"#0F172A",fontSize:10,boxShadow:"0 10px 30px rgba(15,23,42,.12)"}} labelStyle={{color:"#334155",fontWeight:800}} formatter={(value:any,name:any)=>[name==="Sales"?money(Number(value)):enDigits(Number(value)),name]}/>
            <Bar yAxisId="orders" dataKey="orders" name="Orders" fill="url(#trendBarMetal)" stroke="#D0FBE5" strokeOpacity={.9} strokeWidth={.5} radius={[2,2,0,0]} maxBarSize={13} isAnimationActive={false}/>
            <Line yAxisId="sales" type="linear" dataKey="sales" name="Sales" stroke="url(#trendLineGold)" strokeWidth={2.4} dot={false} activeDot={{r:4.5,fill:"#FFF2B8",stroke:"#B7791F",strokeWidth:2.2}} filter="url(#trendGoldGlow)" isAnimationActive={false}/>
          </ComposedChart>
        </ResponsiveContainer>}
      </div>
      <div className="mt-1 flex items-center justify-center gap-4 text-[8px] font-semibold text-slate-600"><span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-[2px] bg-gradient-to-r from-[#35D69A] to-[#087A50] shadow-[0_0_7px_rgba(16,168,107,.45)]"/>Orders</span><span className="inline-flex items-center gap-1.5"><i className="h-[2px] w-3 rounded-full bg-gradient-to-r from-[#B7791F] via-[#F2C45B] to-[#B7791F] shadow-[0_0_7px_rgba(183,121,31,.5)]"/>Sales</span></div>
    </div>
  </section>;
}

function Section({title,children,right}:{title:string;children:any;right?:any}){return <section className={`dashboard-section mb-4 overflow-hidden rounded-[22px] border border-slate-200/80 bg-white/95 shadow-[0_8px_30px_rgba(15,23,42,0.05)] transition-shadow duration-300 hover:shadow-[0_14px_38px_rgba(15,23,42,0.08)] ${title.includes("Employee Confirmation") ? "employee-performance-section" : ""}`}><div className="flex items-center justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-white to-slate-50/70 px-4 py-3.5 sm:px-5"><div className="flex min-w-0 items-center gap-2.5"><span className="h-5 w-1 rounded-full bg-slate-900"/><h2 className="truncate text-[13px] font-black tracking-tight text-slate-900">{title}</h2></div>{right}</div>{children}</section>}

function PipelineCard({data,title="Web Orders",accent="indigo"}:{data:any;title?:string;accent?:"indigo"|"violet"|"emerald"}){const [open,setOpen]=useState(false);const total=Number(data?.total??0),confirmed=Number(data?.confirmed??0),processing=Number(data?.processing??0),cancelled=Number(data?.cancelled??0),active=Number(data?.active??0);const indigo=accent==="indigo",emerald=accent==="emerald";const stats=[{label:"Confirmed",value:confirmed,icon:CheckCircle2,tone:"text-emerald-700 bg-emerald-50 border-emerald-100"},{label:"Processing",value:processing,icon:Clock3,tone:"text-amber-700 bg-amber-50 border-amber-100"},{label:"Cancelled",value:cancelled,icon:XCircle,tone:"text-rose-700 bg-rose-50 border-rose-100"}];return <div className="h-full min-w-0"><div onClick={()=>setOpen(v=>!v)} role="button" tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" ")setOpen(v=>!v)}} className={`group relative flex h-full min-h-[172px] min-w-0 cursor-pointer flex-col overflow-hidden rounded-[22px] border bg-white/95 p-4 shadow-[0_8px_30px_rgba(15,23,42,0.06)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_45px_rgba(15,23,42,0.12)] ${open?(indigo?"border-indigo-300 ring-4 ring-indigo-50":emerald?"border-emerald-300 ring-4 ring-emerald-50":"border-violet-300 ring-4 ring-violet-50"):(indigo?"border-indigo-100":emerald?"border-emerald-100":"border-violet-100")}`}><div className={`pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full blur-2xl transition-transform duration-700 group-hover:scale-150 ${indigo?"bg-indigo-100/50":emerald?"bg-emerald-100/50":"bg-violet-100/50"}`}/><div className="relative flex items-start justify-between gap-2"><div className="flex min-w-0 items-center gap-3"><div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-all duration-300 group-hover:scale-105 ${indigo?"bg-indigo-50":emerald?"bg-emerald-50":"bg-violet-50"}`}><ShoppingCart className={`h-5 w-5 ${indigo?"text-indigo-600":emerald?"text-emerald-600":"text-violet-600"}`}/></div><div className="min-w-0"><div className="text-[12px] font-bold text-slate-500">{title}</div><div className="mt-1 text-[30px] font-black leading-none tracking-tight text-slate-950">{enDigits(total)}</div><div className="mt-1 truncate text-[9px] font-medium text-slate-400">{title==="Incomplete Orders"?"Incomplete source · selected range":title==="Import Orders"?"Successfully imported today":"Real web orders · selected range"}</div>{title==="Incomplete Orders"&&active>0&&<div className="mt-1 text-[9px] font-bold text-violet-600">Active incomplete: {enDigits(active)}</div>}</div></div><div className="flex shrink-0 items-center gap-1"><span className={`rounded-full px-2 py-1 text-[8px] font-black tracking-wide ${open?(indigo?"bg-indigo-600":emerald?"bg-emerald-600":"bg-violet-600")+" text-white":"bg-slate-100 text-slate-500"}`}>{open?"CLOSE":"DETAILS"}</span><ChevronDown className={`h-5 w-5 text-slate-400 transition-transform duration-300 ${open?"rotate-180":""}`}/></div></div><div className={`grid transition-all duration-300 ease-out ${open?"mt-4 max-h-40 translate-y-0 opacity-100":"mt-0 max-h-0 translate-y-2 overflow-hidden opacity-0"}`}><div className="grid grid-cols-3 gap-2 border-t border-slate-100 pt-3">{stats.map(st=>{const Icon=st.icon;return <div key={st.label} className={`rounded-2xl border p-2.5 text-center ${st.tone}`}><Icon className="mx-auto h-4 w-4"/><div className="mt-1 text-lg font-black">{enDigits(st.value)}</div><div className="text-[8px] font-bold opacity-70">{st.label}</div></div>})}</div></div><div className={`relative mt-auto flex items-center justify-center gap-1 pt-3 text-[9px] font-semibold text-slate-400 transition-opacity ${open?"opacity-0":"opacity-100"}`}>Confirmed · Processing · Cancelled <ChevronDown className="h-3 w-3"/></div></div></div>}

function TodayVisitorsCard({today,processing}:{today:number;processing:number}){return <div className="h-full min-h-[156px] min-w-0 overflow-hidden rounded-[22px] border border-slate-200 bg-white p-2.5 shadow-[0_8px_30px_rgba(15,23,42,0.06)]"><div className="grid h-full min-w-0 grid-cols-2 gap-2"><div className="grid min-h-[132px] min-w-0 grid-rows-[auto_1fr_auto] justify-items-center rounded-[17px] border border-emerald-100 bg-emerald-50/90 px-2 py-3 text-center shadow-sm"><div className="flex flex-col items-center"><div className="mb-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-emerald-600 shadow-sm ring-1 ring-emerald-100"><Users className="h-5 w-5"/></div><div className="text-[10px] font-bold leading-tight text-emerald-800">Today Visitors</div></div><div className="flex items-center justify-center self-center text-[27px] font-black leading-none tracking-tight tabular-nums text-slate-950">{enDigits(today)}</div><div className="min-h-[22px] self-end text-[8px] leading-snug text-emerald-700/75">Unique visitors · Home & all landing pages</div></div><div className="grid min-h-[132px] min-w-0 grid-rows-[auto_1fr_auto] justify-items-center rounded-[17px] border border-indigo-100 bg-indigo-50/90 px-2 py-3 text-center shadow-sm"><div className="flex flex-col items-center"><div className="mb-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-indigo-600 shadow-sm ring-1 ring-indigo-100"><Clock3 className="h-5 w-5"/></div><div className="text-[10px] font-bold leading-tight text-indigo-800">Total Processing</div></div><div className="flex items-center justify-center self-center text-[27px] font-black leading-none tracking-tight tabular-nums text-slate-950">{enDigits(processing)}</div><div className="flex min-h-[22px] flex-col items-center justify-end gap-0.5 self-end"><div className="text-[8px] leading-snug text-indigo-700/75">Web Pending / Processing</div><div className="inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-[8px] font-bold text-indigo-700 ring-1 ring-indigo-100"><span className="h-1.5 w-1.5 rounded-full bg-indigo-500"/>LIVE</div></div></div></div></div>}
function IncompleteImportOrdersCard({incomplete,imported}:{incomplete:any;imported:any}){const [active,setActive]=useState<"incomplete"|"imported"|null>("incomplete");const items=[{key:"incomplete" as const,title:"Incomplete Order",data:incomplete,accent:"violet"},{key:"imported" as const,title:"Import Orders",data:imported,accent:"emerald"}];const selected=items.find(x=>x.key===active);const d=selected?.data??{};const stats=[{label:"Confirmed",value:Number(d.confirmed??0),icon:CheckCircle2,tone:"text-emerald-700 bg-emerald-50 border-emerald-100"},{label:"Processing",value:Number(d.processing??0),icon:Clock3,tone:"text-amber-700 bg-amber-50 border-amber-100"},{label:"Cancelled",value:Number(d.cancelled??0),icon:XCircle,tone:"text-rose-700 bg-rose-50 border-rose-100"}];return <div className="h-full min-w-0 overflow-hidden rounded-[22px] border border-slate-200 bg-white/95 p-2 shadow-[0_8px_30px_rgba(15,23,42,0.06)]"><div className="grid grid-cols-2 gap-1.5">{items.map(item=>{const chosen=active===item.key;const violet=item.accent==="violet";return <button key={item.key} type="button" onClick={()=>setActive(chosen?null:item.key)} aria-expanded={chosen} className={`relative flex min-h-[112px] min-w-0 flex-col rounded-[15px] border p-2 text-left transition-all duration-200 ${chosen?(violet?"border-violet-300 bg-violet-50/70 ring-1 ring-violet-100":"border-emerald-300 bg-emerald-50/70 ring-1 ring-emerald-100"):"border-slate-100 bg-slate-50/70 hover:border-slate-200 hover:bg-white"}`}><div className="flex items-center justify-between gap-0.5"><span className={`truncate text-[9px] font-bold ${violet?"text-violet-700":"text-emerald-700"}`}>{item.title}</span><ChevronDown className={`h-3 w-3 shrink-0 text-slate-400 transition-transform ${chosen?"rotate-180":""}`}/></div><div className="mt-3 text-[23px] font-black leading-none tracking-tight text-slate-950">{enDigits(Number(item.data?.total??0))}</div><div className="mt-auto pt-2 text-[7px] font-black tracking-wide text-slate-400">{chosen?"CLOSE DETAILS":"VIEW DETAILS"}</div></button>})}</div>{selected&&<div className="mt-2 border-t border-slate-100 pt-2"><div className="mb-1.5 truncate text-[9px] font-bold text-slate-500">{selected.title} · Details</div><div className="grid grid-cols-3 gap-1">{stats.map(st=>{const Icon=st.icon;return <div key={st.label} className={`min-w-0 rounded-lg border px-1 py-1.5 text-center ${st.tone}`}><Icon className="mx-auto h-3 w-3"/><div className="mt-0.5 text-sm font-black">{enDigits(st.value)}</div><div className="truncate text-[7px] font-bold opacity-70">{st.label}</div></div>})}</div></div>}</div>}
function ConfirmedSalesProfitCard({data}:{data:any}){const [open,setOpen]=useState(false);const p=data??{};const available=p.adSpendAvailable!==false;const gross=Number(p.grossSales||0),productCost=Number(p.productCost||0),adUsd=Number(p.adSpendUsd||0),adBdt=Number(p.adSpendBdt||0),courier=Number(p.courierCost||0),cancelAdjustment=Number(p.cancellationAdjustment||0),net=p.netProfit==null?null:Number(p.netProfit),margin=p.netProfitMargin==null?null:Number(p.netProfitMargin),rate=Number(p.dollarRate||0),orders=Number(p.confirmedOrders||0),courierPerOrder=Number(p.courierCostPerOrder||0),cancelRate=Number(p.cancelRate||0);const money=(v:number)=>taka(Math.round(v));return <div onClick={()=>setOpen(v=>!v)} role="button" tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" ")setOpen(v=>!v)}} className={`group relative min-w-0 cursor-pointer overflow-hidden rounded-[22px] border bg-white/95 p-4 shadow-[0_8px_30px_rgba(15,23,42,0.06)] transition-all duration-500 hover:-translate-y-1.5 hover:shadow-[0_18px_45px_rgba(15,23,42,0.12)] ${open?"border-emerald-300 ring-4 ring-emerald-50":"border-emerald-100"}`}><div className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-emerald-100/50 blur-2xl transition-transform duration-700 group-hover:scale-150"/><div className="relative flex min-h-[156px] flex-col"><div className="flex items-start justify-between gap-3"><div className="flex min-w-0 items-center gap-3"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50"><TrendingUp className="h-5 w-5 text-emerald-600"/></div><div className="min-w-0"><div className="text-[11px] font-bold text-slate-500">Confirmed Sales</div><div className="mt-0.5 text-[25px] font-black tracking-tight text-slate-950">{money(gross)}</div><div className="text-[9px] text-slate-400">Confirmed real orders · selected range</div></div></div><div className="flex shrink-0 items-center gap-1"><span className={`rounded-full px-2 py-1 text-[8px] font-black ${open?"bg-emerald-600 text-white":"bg-emerald-50 text-emerald-700"}`}>{open?"CLOSE":"DETAILS"}</span><ChevronDown className={`h-5 w-5 text-slate-400 transition-transform duration-500 ${open?"rotate-180":""}`}/></div></div><div className="mt-3 rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50 to-white p-3"><div className="flex items-center justify-between gap-2"><div><div className="text-[8px] font-black uppercase tracking-[0.12em] text-emerald-600">Real Net Profit</div><div className={`mt-0.5 text-xl font-black ${net!=null&&net>=0?"text-emerald-700":"text-rose-700"}`}>{net==null?<span className="inline-block animate-pulse tracking-[.18em] text-slate-400">···</span>:money(net)}</div></div><div className="text-right"><div className="text-[8px] text-slate-400">Margin</div><div className={`text-sm font-black ${net!=null&&net>=0?"text-emerald-700":"text-rose-700"}`}>{margin==null?<span className="inline-block animate-pulse tracking-[.18em] text-slate-400">···</span>:`${margin.toFixed(2)}%`}</div></div></div></div><div className={`grid transition-all duration-500 ${open?"mt-3 max-h-96 opacity-100":"max-h-0 overflow-hidden opacity-0"}`}><div className="space-y-2 border-t border-slate-100 pt-3 text-[9px]"><div className="flex justify-between"><span className="text-slate-500">Gross Sales</span><b>{money(gross)}</b></div><div className="flex justify-between text-rose-600"><span>Product Cost</span><b>− {money(productCost)}</b></div><div className="flex justify-between text-rose-600"><span>Meta Ads {available?`(${adUsd.toFixed(2)} × ৳${rate.toFixed(2)})`:""}</span><b>{available?`− ${money(adBdt)}`:<span className="animate-pulse tracking-[.18em] text-slate-400">···</span>}</b></div><div className="flex justify-between text-rose-600"><span>Courier ({enDigits(orders)} × ৳{courierPerOrder.toFixed(0)})</span><b>− {money(courier)}</b></div><div className="flex justify-between text-rose-600"><span>Cancellation Adjustment ({cancelRate.toFixed(1)}%)</span><b>− {money(cancelAdjustment)}</b></div><div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-[10px]"><b>Real Net Profit</b><b className={net!=null&&net>=0?"text-emerald-700":"text-rose-700"}>{net==null?<span className="animate-pulse tracking-[.18em]">···</span>:money(net)}</b></div></div></div></div></div>}

type EmployeeMetric = "web_confirm" | "incomplete_confirm" | "massage_confirm" | "web_cancel" | "incomplete_cancel" | "massage_cancel" | "live_processing";

function EmployeeMetricModal({ employee, metric, range, onClose }: { employee: any; metric: EmployeeMetric; range: DashboardRange; onClose: () => void }) {
  const fetchOrders = useServerFn(getEmployeeMetricOrders);
  const bulkUpdate = useServerFn(bulkUpdateEmployeeMetricOrders);
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const [nextStatus, setNextStatus] = useState<"web_pending" | "pending" | "rts" | "shipped" | "delivered" | "pending_return" | "returned" | "partial" | "cancelled" | "hold">("pending");
  const [saving, setSaving] = useState(false);
  const title = metric === "web_confirm" ? "Web Confirmed Orders" : metric === "incomplete_confirm" ? "Incomplete Confirmed Orders" : metric === "massage_confirm" ? "Massage Confirmed Orders" : metric === "web_cancel" ? "Web Cancelled Orders" : metric === "incomplete_cancel" ? "Incomplete Cancelled Orders" : metric === "massage_cancel" ? "Massage Cancelled Orders" : "Live Processing Orders";

  const { data: orders = [], isLoading, refetch } = useQuery({
    queryKey: ["employee-metric-orders", employee.user_id, metric, range.from, range.to],
    queryFn: () => fetchOrders({ data: { userId: employee.user_id, metric, from: range.from, to: range.to } }),
  });

  const allIds = orders.map((o: any) => String(o.id));
  const allSelected = allIds.length > 0 && selected.length === allIds.length;
  const toggleAll = () => setSelected(allSelected ? [] : allIds);
  const toggleOne = (id: string) => setSelected((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);

  const applyStatus = async () => {
    if (!selected.length) return;
    setSaving(true);
    try {
      await bulkUpdate({ data: { orderIds: selected, status: nextStatus } });
      toast.success(`${selected.length} টি অর্ডারের স্ট্যাটাস আপডেট হয়েছে`);
      setSelected([]);
      await refetch();
      qc.invalidateQueries({ queryKey: ["business-dashboard"] });
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
      qc.invalidateQueries({ queryKey: ["order-status-counts"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "স্ট্যাটাস আপডেট ব্যর্থ হয়েছে");
    } finally {
      setSaving(false);
    }
  };

  return <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/55 p-2 sm:p-4" onClick={onClose}>
    <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-[22px] border border-slate-200 bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-white to-slate-50 px-4 py-3.5 sm:px-5">
        <div className="min-w-0"><div className="text-sm font-black text-slate-900">{employee.name} · {title}</div><div className="mt-0.5 text-[9px] font-medium text-slate-400">{orders.length} টি অর্ডার · নির্বাচিত {selected.length} টি</div></div>
        <button onClick={onClose} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500 transition hover:bg-slate-200" aria-label="Close"><XCircle className="h-4 w-4"/></button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 sm:px-5">
        <label className="flex items-center gap-2 text-[10px] font-bold text-slate-600"><input type="checkbox" checked={allSelected} onChange={toggleAll} className="h-4 w-4 rounded border-slate-300" />সব সিলেক্ট</label>
        <div className="flex items-center gap-2">
          <select value={nextStatus} onChange={(e) => setNextStatus(e.target.value as typeof nextStatus)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[10px] font-bold text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-slate-200">
            <option value="pending">Pending</option><option value="rts">RTS (Ready to Ship)</option><option value="shipped">Shipped</option><option value="delivered">Delivered</option><option value="pending_return">Return Pending</option><option value="returned">Returned</option><option value="partial">Partial</option><option value="hold">Hold</option><option value="cancelled">Cancelled</option><option value="web_pending">Processing</option>
          </select>
          <button disabled={!selected.length || saving} onClick={() => void applyStatus()} className="rounded-lg bg-slate-900 px-3 py-2 text-[10px] font-black text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40">{saving ? "Updating..." : `Update ${selected.length || ""}`.trim()}</button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? <div className="p-10 text-center text-xs text-slate-400">অর্ডার লোড হচ্ছে...</div> : !orders.length ? <div className="p-10 text-center text-xs text-slate-400">এই সময়সীমায় কোনো অর্ডার পাওয়া যায়নি</div> :
          <div className="divide-y divide-slate-100">{orders.map((o: any) => <div key={o.id} className="flex items-center gap-2.5 px-4 py-2.5 transition-colors hover:bg-slate-50/80 sm:px-5">
            <input type="checkbox" checked={selected.includes(String(o.id))} onChange={() => toggleOne(String(o.id))} className="h-4 w-4 shrink-0 rounded border-slate-300" />
            <div className="min-w-0 flex-1"><div className="flex min-w-0 items-center gap-2"><span className="shrink-0 font-mono text-[10px] font-black text-slate-500">#{String(o.invoice_no ?? o.id).slice(0, 14).toUpperCase()}</span><span className="truncate text-[11px] font-bold text-slate-800">{o.customer_name || "—"}</span><span className="hidden shrink-0 text-[10px] text-slate-400 sm:inline">{o.customer_phone || "—"}</span></div></div>
            <div className="hidden shrink-0 text-right sm:block"><div className="text-[10px] font-black text-slate-700">{taka(Number(o.total ?? 0))}</div><div className="text-[8px] text-slate-400">{o.archived ? "Archived" : "Live"}</div></div>
            <span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-[8px] font-black text-slate-600">{statusLabel(o.status)}</span>
          </div>)}</div>}
      </div>
    </div>
  </div>;
}

function statusLabel(status: string) {
  const labels: Record<string, string> = { web_pending:"Processing", pending:"Pending", rts:"RTS", shipped:"Shipped", delivered:"Delivered", pending_return:"Return Pending", returned:"Returned", partial:"Partial", cancelled:"Cancelled", hold:"Hold", incomplete:"Incomplete" };
  return labels[status] ?? status;
}

export function PremiumDashboard(){const {isSuperAdmin,isAdmin,permissions,user,role}=useAuth();const can=(k:string)=>isSuperAdmin||isAdmin||(permissions as any)?.[k]!==false;const [employeeMetric,setEmployeeMetric]=useState<{employee:any;metric:EmployeeMetric}|null>(null);const fetchReport=useServerFn(getOptimizedDashboardReport);const fetchMetaProfit=useServerFn(getMetaProfitSnapshot);const fetchProcessing=useServerFn(getWebProcessingOrderCount);const fetchTodayImportedSummary=useServerFn(getTodayImportedOrderSummary);const fetchEmployeeLiveProcessing=useServerFn(getEmployeeLiveProcessingCounts);const qc=useQueryClient();const [preset,setPreset]=useState<DashboardPreset>("today");const [range,setRange]=useState<DashboardRange>(()=>getDashboardPresetRange("today")!);const [refreshing,setRefreshing]=useState(false);useEffect(()=>{try{const raw=window.localStorage.getItem("business-dashboard-filter-v1");if(!raw)return;const saved=JSON.parse(raw);if(saved?.preset&&saved?.range?.from&&saved?.range?.to){setPreset(saved.preset);setRange(saved.range)}}catch{}},[]);const [profitAccountKey,setProfitAccountKey]=useState<"meta_ad_account"|"meta_ad_account_2"|"all">("meta_ad_account");const [profitAccountReady,setProfitAccountReady]=useState(false);useEffect(()=>{try{const saved=window.localStorage.getItem("meta-ads-result-account");if(saved==="all"||saved==="meta_ad_account"||saved==="meta_ad_account_2")setProfitAccountKey(saved)}catch{}setProfitAccountReady(true)},[]);useEffect(()=>{if(!profitAccountReady)return;try{window.localStorage.setItem("meta-ads-result-account",profitAccountKey)}catch{}},[profitAccountKey,profitAccountReady]);const {data,isFetching,isFetchedAfterMount,refetch}=useQuery({queryKey:["business-dashboard",user?.id,range.from,range.to,profitAccountKey],queryFn:()=>fetchReport({data:{...range,accountKey:profitAccountKey}}),enabled:profitAccountReady,staleTime:15000,refetchOnMount:true,refetchOnWindowFocus:false});useEffect(()=>{if(!profitAccountReady)return;let timer:ReturnType<typeof setTimeout>|undefined;let active=true;const channel=supabase.channel("dashboard-order-live-refresh").on("postgres_changes",{event:"INSERT",schema:"public",table:"orders"},()=>{if(timer)clearTimeout(timer);timer=setTimeout(async()=>{try{const fresh=await fetchReport({data:{...range,accountKey:profitAccountKey,forceRefresh:true}});if(active)qc.setQueryData(["business-dashboard",user?.id,range.from,range.to,profitAccountKey],fresh)}catch{if(active)void refetch()}},350)}).subscribe();return()=>{active=false;if(timer)clearTimeout(timer);void supabase.removeChannel(channel)}},[profitAccountReady,range.from,range.to,profitAccountKey,user?.id,fetchReport,qc,refetch]);const {data:liveMetaProfit,isFetching:isMetaProfitFetching,isFetchedAfterMount:isMetaProfitFetchedAfterMount,refetch:refetchLiveMetaProfit}=useQuery({queryKey:["meta-profit-live",range.from,range.to,profitAccountKey],queryFn:()=>fetchMetaProfit({data:{from:range.from,to:range.to,accountKey:profitAccountKey}}),enabled:profitAccountReady,staleTime:30000,refetchOnMount:true,refetchOnWindowFocus:true,refetchInterval:120_000,refetchIntervalInBackground:false,retry:1,retryDelay:1500});const processingSnapshotKey=`dashboard-processing-v1:${user?.id??"unknown"}`;const {data:processingCount=0}=useQuery({queryKey:["live-web-processing",user?.id],queryFn:()=>fetchProcessing(),initialData:()=>readDashboardSessionSnapshot<number>(processingSnapshotKey)?.data,initialDataUpdatedAt:()=>readDashboardSessionSnapshot<number>(processingSnapshotKey)?.savedAt??0,staleTime:15000,refetchOnMount:true,refetchOnWindowFocus:false,refetchInterval:false,refetchIntervalInBackground:false});useEffect(()=>{writeDashboardSessionSnapshot(processingSnapshotKey,Number(processingCount))},[processingCount,processingSnapshotKey]);const importedSnapshotKey=`dashboard-imported-summary-v1:${user?.id??"unknown"}`;const {data:todayImportedSummary={total:0,confirmed:0,processing:0,cancelled:0},refetch:refetchTodayImportedSummary}=useQuery({queryKey:["today-imported-orders-summary",user?.id],queryFn:()=>fetchTodayImportedSummary(),initialData:()=>readDashboardSessionSnapshot<any>(importedSnapshotKey)?.data,initialDataUpdatedAt:()=>readDashboardSessionSnapshot<any>(importedSnapshotKey)?.savedAt??0,staleTime:30000,refetchOnMount:true,refetchOnWindowFocus:false,refetchInterval:120_000,refetchIntervalInBackground:false,retry:1});useEffect(()=>{writeDashboardSessionSnapshot(importedSnapshotKey,todayImportedSummary)},[importedSnapshotKey,todayImportedSummary]);const employeeSnapshotKey=`dashboard-employee-live-v1:${user?.id??"unknown"}`;const {data:employeeLiveProcessing=[],refetch:refetchEmployeeLiveProcessing}=useQuery({queryKey:["employee-live-processing",user?.id??"signed-in-user"],queryFn:()=>fetchEmployeeLiveProcessing(),enabled:!!user?.id,initialData:()=>readDashboardSessionSnapshot<any[]>(employeeSnapshotKey)?.data,initialDataUpdatedAt:()=>readDashboardSessionSnapshot<any[]>(employeeSnapshotKey)?.savedAt??0,staleTime:30000,gcTime:5*60_000,refetchOnMount:true,refetchOnWindowFocus:false,refetchInterval:120_000,refetchIntervalInBackground:false,retry:1});useEffect(()=>{writeDashboardSessionSnapshot(employeeSnapshotKey,employeeLiveProcessing)},[employeeSnapshotKey,employeeLiveProcessing]);const employeeLiveMap=new Map((employeeLiveProcessing as any[]).map((x:any)=>[String(x.user_id),Number(x.live_processing??0)]));
const r:any=data??{real:{revenue:0},profit:{grossSales:0,netProfit:0,productCost:0,adSpendUsd:0,adSpendBdt:0,dollarRate:122,confirmedOrders:0,courierCost:0,courierCostPerOrder:50,cancelRate:20,cancellationAdjustment:0,netProfitMargin:0},webOrders:{total:0,confirmed:0,processing:0,cancelled:0},incompleteOrders:{total:0,confirmed:0,processing:0,cancelled:0,active:0},daily:[],hourly:[],bestSelling:[],lowStock:[],stockSummary:{out:0,low:0,total:0},todayVisitors:0,todayImportedOrders:0,employeePerformance:[]}
const profitCardData = data && liveMetaProfit && isFetchedAfterMount && isMetaProfitFetchedAfterMount && !isFetching && !isMetaProfitFetching && !refreshing
  ? {
      ...r.profit,
      adSpendUsd: liveMetaProfit.adSpendUsd,
      adSpendBdt: liveMetaProfit.adSpendBdt,
      dollarRate: liveMetaProfit.dollarRate,
      adSpendAvailable: liveMetaProfit.available !== false,
      netProfit: liveMetaProfit.available !== false
        ? Number(r.profit?.grossSales || 0)
          - Number(r.profit?.productCost || 0)
          - Number(liveMetaProfit.adSpendBdt || 0)
          - Number(r.profit?.courierCost || 0)
          - Number(r.profit?.cancellationAdjustment || 0)
        : null,
      netProfitMargin: liveMetaProfit.available !== false && Number(r.profit?.grossSales || 0) > 0
        ? ((Number(r.profit?.grossSales || 0)
          - Number(r.profit?.productCost || 0)
          - Number(liveMetaProfit.adSpendBdt || 0)
          - Number(r.profit?.courierCost || 0)
          - Number(r.profit?.cancellationAdjustment || 0))
          / Number(r.profit.grossSales)) * 100
        : null,
      cached: liveMetaProfit.cached,
      error: liveMetaProfit.error,
    }
  : { ...r.profit, netProfit: null, netProfitMargin: null };
;const refresh=async()=>{setRefreshing(true);await Promise.all([refetch(),refetchLiveMetaProfit(),refetchEmployeeLiveProcessing(),refetchTodayImportedSummary(),qc.invalidateQueries({queryKey:["live-web-processing"]})]);setRefreshing(false)};const onFilterChange=(next:DashboardPreset,nextRange:DashboardRange|null)=>{if(!nextRange)return;setPreset(next);setRange(nextRange);try{window.localStorage.setItem("business-dashboard-filter-v1",JSON.stringify({preset:next,range:nextRange}))}catch{}};return <AdminLayout><div className="dashboard-premium-shell relative min-h-full overflow-x-hidden px-2 pb-10 sm:px-3"><style>{`
.dashboard-premium-shell{
  background:
    radial-gradient(900px 420px at 100% -5%,rgba(79,70,229,.12),transparent 62%),
    radial-gradient(760px 420px at -8% 42%,rgba(5,150,105,.09),transparent 62%),
    radial-gradient(620px 360px at 85% 82%,rgba(2,132,199,.07),transparent 62%),
    linear-gradient(180deg,#f8fafc 0%,#f1f5f9 100%);
  contain:paint;
}
.dashboard-premium-shell:before{
  content:"";position:absolute;inset:0;pointer-events:none;opacity:.32;
  background-image:radial-gradient(rgba(15,23,42,.09) .7px,transparent .7px);
  background-size:18px 18px;mask-image:linear-gradient(to bottom,black,transparent 72%);
}
.dashboard-premium-header{animation:dashboardHeaderIn .55s cubic-bezier(.2,.8,.2,1) both}
.dashboard-premium-header:after{
  content:"";position:absolute;left:8%;right:8%;bottom:-1px;height:1px;
  background:linear-gradient(90deg,transparent,rgba(16,185,129,.45),rgba(99,102,241,.45),transparent);
}
.dashboard-kpi-grid{position:relative;contain:layout paint}
.dashboard-kpi-grid>*{will-change:transform}
.dashboard-premium-shell .dashboard-section{contain:layout paint}
.dashboard-premium-shell .dashboard-section,
.dashboard-premium-shell .dashboard-kpi-grid>*>div{
  -webkit-backface-visibility:hidden;
  backface-visibility:hidden;
}
.dashboard-premium-shell .dashboard-section h2{letter-spacing:-.02em}
.dashboard-premium-shell .dashboard-section>div:first-child h2:after{
  content:"";display:block;width:28px;height:2px;margin-top:4px;border-radius:999px;
  background:linear-gradient(90deg,#4f46e5,#10b981);
  transform-origin:left;transform:scaleX(.55);transition:transform .35s ease;
}
.dashboard-premium-shell .dashboard-section:hover>div:first-child h2:after{transform:scaleX(1)}
.dashboard-kpi-grid>*{animation:dashboardCardIn .55s cubic-bezier(.2,.8,.2,1) both}
.dashboard-kpi-grid>*:nth-child(2){animation-delay:.04s}
.dashboard-kpi-grid>*:nth-child(3){animation-delay:.08s}
.dashboard-kpi-grid>*:nth-child(4){animation-delay:.12s}
.dashboard-kpi-grid>*:nth-child(5){animation-delay:.16s}
.dashboard-kpi-grid>*:nth-child(6){animation-delay:.20s}
.dashboard-content-grid>.dashboard-section{animation:dashboardCardIn .6s cubic-bezier(.2,.8,.2,1) both}
.dashboard-premium-shell .dashboard-section{
  border-color:rgba(226,232,240,.9);
  box-shadow:0 10px 32px rgba(15,23,42,.055),0 1px 2px rgba(15,23,42,.04);
}
.dashboard-premium-shell .dashboard-section>div:first-child{
  background:linear-gradient(105deg,rgba(255,255,255,.98),rgba(248,250,252,.82) 55%,rgba(239,246,255,.52));
}
.dashboard-premium-shell .dashboard-section>div:first-child span{
  background:linear-gradient(180deg,#0f172a,#6366f1,#10b981);
}
.dashboard-premium-shell .group:hover{transition-timing-function:cubic-bezier(.2,.8,.2,1)}
@keyframes dashboardCardIn{from{opacity:0;transform:translateY(10px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}
@keyframes dashboardHeaderIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:translateY(0)}}
@media(max-width:639px){
  .dashboard-kpi-grid{gap:10px}
  .dashboard-kpi-grid>*>div{border-radius:18px}
  .dashboard-premium-shell .dashboard-section{margin-bottom:12px}
  .dashboard-premium-header{box-shadow:0 8px 26px rgba(15,23,42,.07)}

  .dashboard-premium-shell{padding-bottom:5rem}
  .dashboard-premium-header{margin-left:0;margin-right:0;border-radius:18px}
  .dashboard-kpi-grid>*:first-child{grid-column:span 2}
  .dashboard-kpi-grid>*{min-width:0}
  .dashboard-premium-shell .dashboard-section{border-radius:18px}
  .dashboard-premium-shell .dashboard-section>div:first-child{padding-top:12px;padding-bottom:12px}
  .employee-performance-section .group{flex-wrap:wrap}
  .employee-performance-section .group>div:last-child{width:100%;margin-left:0;justify-content:flex-end;flex-wrap:wrap}
}
@media(prefers-reduced-motion:reduce){
  .dashboard-premium-header,.dashboard-kpi-grid>*,.dashboard-content-grid>.dashboard-section{animation:none!important}
  .dashboard-premium-shell *{scroll-behavior:auto!important;transition-duration:.01ms!important}
}
`}</style><div className="dashboard-premium-header sticky top-0 z-20 mb-5 flex flex-col gap-3 rounded-2xl border border-white/80 bg-white/75 px-2 py-3 shadow-[0_12px_40px_rgba(15,23,42,0.08)] backdrop-blur-2xl sm:flex-row sm:items-center sm:justify-between sm:px-3"><div className="flex min-w-0 items-center gap-3"><div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-950 shadow-lg"><span className="absolute h-3 w-3 animate-ping rounded-full bg-emerald-400 opacity-50"/><span className="relative h-2.5 w-2.5 rounded-full bg-emerald-400"/></div><div className="min-w-0"><div className="truncate text-base font-black tracking-tight text-slate-950">Business Command Center</div><div className="flex items-center gap-1.5 text-[9px] font-medium text-slate-400"><span className="animate-pulse">●</span> Live database analytics · Dhaka Time</div></div></div><div className="flex w-full items-center gap-2 sm:w-auto"><div className="min-w-0 flex-1 sm:flex-none"><DashboardTimeFilter value={preset} onChange={onFilterChange}/></div><button onClick={refresh} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 shadow-sm transition-all duration-300 hover:-translate-y-0.5 hover:border-slate-300 hover:text-slate-900 hover:shadow-md active:scale-95" aria-label="Refresh dashboard"><RefreshCw className={`h-4 w-4 ${refreshing||isFetching?"animate-spin":""}`}/></button></div></div><div className="dashboard-kpi-grid mb-6 grid grid-cols-2 gap-2.5 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3 xl:grid-cols-6">{can("dash_visitors")&&<TodayVisitorsCard today={r.todayVisitors} processing={Number(processingCount)}/>}{can("dash_web_orders")&&<PipelineCard data={r.webOrders} title="Web Orders" accent="indigo"/>}{can("dash_incomplete")&&<IncompleteImportOrdersCard incomplete={r.incompleteOrders} imported={todayImportedSummary}/>}{can("dash_confirmed_sales")&&<ConfirmedSalesProfitCard data={profitCardData}/> }{can("dash_stock_alerts")&&<StockAlertsCard summary={r.stockSummary}/>}{can("dash_ads")&&<MetaAdsResultCard range={range} accountKey={profitAccountKey} onAccountChange={setProfitAccountKey}/>}</div><div className="dashboard-content-grid grid gap-4 xl:grid-cols-2">{can("dash_top_selling")&&<BusinessPerformanceTrend/>}{can("dash_employee_perf")&&<Section title="Employee Confirmation Performance · All Sources"><div className="divide-y divide-slate-100">{r.employeePerformance.slice(0,10).map((x:any,i:number)=><div key={x.user_id||x.name} className="group flex items-center gap-3 px-4 py-3 transition-colors duration-200 hover:bg-slate-50/80 sm:px-5"><span className="text-xs font-black text-slate-400">#{i+1}</span><div className="flex-1 min-w-0"><div className="truncate text-xs font-bold text-slate-800">{x.name}</div></div><div className="shrink-0 flex items-center gap-1.5 text-right">{(isAdmin || isSuperAdmin) ? <><button onClick={() => setEmployeeMetric({ employee:x, metric:"web_confirm" })} className="rounded-lg px-2 py-1 transition hover:bg-emerald-50" title="View confirmed orders"><div className="text-lg font-black text-emerald-600">{enDigits(Number(x.web_confirmed ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">web confirm</div></button><button onClick={() => setEmployeeMetric({ employee:x, metric:"incomplete_confirm" })} className="rounded-lg px-2 py-1 transition hover:bg-cyan-50" title="View incomplete confirmed orders"><div className="text-sm font-black text-cyan-600">{enDigits(Number(x.incomplete_confirmed ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">incomplete confirm</div></button><button onClick={() => setEmployeeMetric({ employee:x, metric:"massage_confirm" })} className="rounded-lg px-2 py-1 transition hover:bg-amber-50" title="View massage confirmed orders"><div className="text-sm font-black text-amber-600">{enDigits(Number(x.massage_confirmed ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">massage confirm</div></button><div className="h-7 w-px bg-slate-200"/><button onClick={() => setEmployeeMetric({ employee:x, metric:"web_cancel" })} className="rounded-lg px-2 py-1 transition hover:bg-rose-50" title="View web cancelled orders"><div className="text-sm font-black text-rose-600">{enDigits(x.cancelled)}</div><div className="text-[8px] font-medium text-slate-400">web cancel</div></button><button onClick={() => setEmployeeMetric({ employee:x, metric:"incomplete_cancel" })} className="rounded-lg px-2 py-1 transition hover:bg-violet-50" title="View incomplete cancelled orders"><div className="text-sm font-black text-violet-600">{enDigits(Number(x.incomplete_cancelled ?? x.incompleteCancelled ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">incomplete cancel</div></button><button onClick={() => setEmployeeMetric({ employee:x, metric:"massage_cancel" })} className="rounded-lg px-2 py-1 transition hover:bg-amber-50" title="View massage cancelled orders"><div className="text-sm font-black text-amber-600">{enDigits(Number(x.massage_cancelled ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">massage cancel</div></button><button onClick={() => setEmployeeMetric({ employee:x, metric:"live_processing" })} className="rounded-lg px-2 py-1 transition hover:bg-sky-50" title="View live processing orders"><div className="text-sm font-black text-sky-600">{enDigits(Number(employeeLiveMap.get(String(x.user_id)) ?? x.live_processing ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">live processing</div></button></> : <><div className="rounded-lg px-2 py-1" aria-label="web confirm"><div className="text-lg font-black text-emerald-600">{enDigits(Number(x.web_confirmed ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">web confirm</div></div><div className="rounded-lg px-2 py-1" aria-label="incomplete confirm"><div className="text-sm font-black text-cyan-600">{enDigits(Number(x.incomplete_confirmed ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">incomplete confirm</div></div><div className="rounded-lg px-2 py-1" aria-label="massage confirm"><div className="text-sm font-black text-amber-600">{enDigits(Number(x.massage_confirmed ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">massage confirm</div></div><div className="h-7 w-px bg-slate-200"/><div className="rounded-lg px-2 py-1" aria-label="web cancel"><div className="text-sm font-black text-rose-600">{enDigits(x.cancelled)}</div><div className="text-[8px] font-medium text-slate-400">web cancel</div></div><div className="rounded-lg px-2 py-1" aria-label="incomplete cancel"><div className="text-sm font-black text-violet-600">{enDigits(Number(x.incomplete_cancelled ?? x.incompleteCancelled ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">incomplete cancel</div></div><div className="rounded-lg px-2 py-1" aria-label="massage cancel"><div className="text-sm font-black text-amber-600">{enDigits(Number(x.massage_cancelled ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">massage cancel</div></div><div className="rounded-lg px-2 py-1" aria-label="live processing"><div className="text-sm font-black text-sky-600">{enDigits(Number(employeeLiveMap.get(String(x.user_id)) ?? x.live_processing ?? 0))}</div><div className="text-[8px] font-medium text-slate-400">live processing</div></div></>}</div></div>)}{!r.employeePerformance.length&&<div className="p-8 text-center text-xs text-slate-400">No employee data</div>}</div></Section>}{can("dash_top_selling")&&<Section title="Top Selling Products · Real Orders"><div className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto">{r.bestSelling.slice(0,20).map((x:any,i:number)=><div key={x.product_name||x.name} className="group flex items-center gap-3 px-4 py-3 transition-colors duration-200 hover:bg-slate-50/80 sm:px-5"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-xs font-black text-indigo-600 ring-1 ring-indigo-100 transition-transform duration-300 group-hover:scale-105">{i+1}</span><div className="min-w-0 flex-1"><div className="truncate text-xs font-bold text-slate-800">{x.product_name||x.name}</div><div className="truncate text-[9px] text-slate-400">{x.landingPages?.length?`Landing: ${x.landingPages.map((p:any)=>p.title).join(", ")}:`:""}</div></div><div className="shrink-0 text-right"><div className="text-sm font-black text-slate-900">{enDigits(Number(x.order_count ?? x.units ?? 0))} orders</div><div className="text-[10px] font-medium text-slate-400">{enDigits(Number(x.units ?? 0))} pcs · {taka(x.revenue)}</div></div></div>)}{!r.bestSelling.length&&<div className="p-8 text-center text-xs text-slate-400">No real confirmed sales in this period</div>}</div></Section>}</div><div className="dashboard-content-grid grid gap-4 xl:grid-cols-[1.3fr_1fr]">{can("dash_hourly")&&<Section title="Hourly Real Web Order Activity"><div className="h-64 p-4 sm:h-72"><ResponsiveContainer width="100%" height="100%"><BarChart data={r.hourly}><CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#eef2f7"/><XAxis dataKey="label" tick={{fontSize:8}} axisLine={false} tickLine={false}/><YAxis allowDecimals={false} tick={{fontSize:8}} axisLine={false} tickLine={false}/><Tooltip cursor={{fill:"rgba(99,102,241,0.04)"}}/><Bar dataKey="orders" name="Orders" fill="#6366f1" radius={[6,6,0,0]} /></BarChart></ResponsiveContainer></div></Section>}</div></div>{employeeMetric&&<EmployeeMetricModal employee={employeeMetric.employee} metric={employeeMetric.metric} range={range} onClose={()=>setEmployeeMetric(null)}/>}</AdminLayout>;
}
