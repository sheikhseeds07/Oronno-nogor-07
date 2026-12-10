import { createFileRoute } from "@tanstack/react-router";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Activity, ArrowDownToLine, Bot, Clock3, PhoneCall, ShieldCheck, Webhook } from "lucide-react";

export const Route = createFileRoute("/admin/ai-auto-call")({
  component: AiAutoCallPage,
});

function StepCard({ icon: Icon, title, description, step }: {
  icon: typeof PhoneCall;
  title: string;
  description: string;
  step: string;
}) {
  return (
    <div className="flex gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
        <Icon className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <div className="text-xs font-bold uppercase tracking-wide text-emerald-700">{step}</div>
        <h3 className="mt-1 font-bold text-slate-900">{title}</h3>
        <p className="mt-1 text-sm leading-6 text-slate-600">{description}</p>
      </div>
    </div>
  );
}

function AiAutoCallPage() {
  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-emerald-50/60 to-teal-50 p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-700 text-white shadow-lg shadow-emerald-900/15">
                <PhoneCall className="h-6 w-6" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-[.16em] text-emerald-800">Sheikh Seeds</p>
                <h1 className="text-xl font-black text-slate-950 sm:text-2xl">AI Auto Call System</h1>
                <p className="mt-1 text-sm text-slate-600">অর্ডার কনফার্মেশনের জন্য Crisal AI কল ইন্টিগ্রেশন</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800">
              <span className="h-2 w-2 rounded-full bg-amber-500" /> System OFF
            </span>
          </div>
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-white bg-white/90 p-3">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-800"><ShieldCheck className="h-4 w-4 text-emerald-700" /> API নিরাপত্তা</div>
              <p className="mt-1 text-xs leading-5 text-slate-500">API Token শুধু নিরাপদ Server-side Secret-এ রাখা হবে।</p>
            </div>
            <div className="rounded-xl border border-white bg-white/90 p-3">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-800"><Webhook className="h-4 w-4 text-emerald-700" /> Webhook Result</div>
              <p className="mt-1 text-xs leading-5 text-slate-500">Crisal-এর কলের ফলাফল যাচাই করে অর্ডার আপডেট হবে।</p>
            </div>
            <div className="rounded-xl border border-white bg-white/90 p-3">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-800"><Activity className="h-4 w-4 text-emerald-700" /> Order Protection</div>
              <p className="mt-1 text-xs leading-5 text-slate-500">বর্তমান Order ও Courier workflow অপরিবর্তিত থাকবে।</p>
            </div>
          </div>
        </div>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-extrabold text-slate-900">প্রাথমিক সেটআপ</h2>
              <p className="mt-1 text-sm text-slate-500">ধাপে ধাপে ইন্টিগ্রেশন সম্পন্ন হবে।</p>
            </div>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">ধাপ ১ / ৪</span>
          </div>
          <div className="mt-4 grid gap-3">
            <StepCard step="Step 01 · Current" icon={ShieldCheck} title="নিরাপদ API Configuration প্রস্তুত" description="প্রথমে API Token রাখার নিরাপদ Server-side ব্যবস্থা ও Connection Test তৈরি করা হবে।" />
            <StepCard step="Step 02" icon={Webhook} title="Crisal Webhook সংযোগ" description="কল শেষ হলে order_id ও post_call_status যাচাই করে ফলাফল গ্রহণ করা হবে।" />
            <StepCard step="Step 03" icon={Clock3} title="Call Schedule ও Retry" description="অর্ডারের কতক্ষণ পর কল হবে এবং কতবার চেষ্টা হবে—সেটি অ্যাডমিন নিয়ন্ত্রণ করবেন।" />
            <StepCard step="Step 04" icon={Bot} title="Order Confirmation Automation" description="শুধু AI নিশ্চিতভাবে কনফার্ম করলে অর্ডারটি Order List-এর Pending-এ যাবে এবং AI Confirmed পরিচিতি পাবে।" />
          </div>
        </section>

        <div className="flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
          <ArrowDownToLine className="mt-0.5 h-5 w-5 shrink-0" />
          <p><strong>এখনো কোনো কল চালু নেই।</strong> API Token সংযুক্ত হয়নি, অটো কল বন্ধ আছে এবং কোনো অর্ডার বা ডাটাবেজ পরিবর্তন করা হচ্ছে না। পরবর্তী ধাপে নিরাপদ API Connection তৈরি করা হবে।</p>
        </div>
      </div>
    </AdminLayout>
  );
}
