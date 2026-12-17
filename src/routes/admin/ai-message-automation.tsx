import { createFileRoute } from "@tanstack/react-router";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Facebook, MessageCircle, GraduationCap, ShoppingBag, Sparkles } from "lucide-react";

export const Route = createFileRoute("/admin/ai-message-automation")({ component: AiMessageAutomationPage });

function AiMessageAutomationPage() {
  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-4">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-sky-100 p-3 text-sky-700"><MessageCircle className="h-6 w-6" /></div>
            <div>
              <h1 className="text-lg font-extrabold text-slate-900">AI Message Automation</h1>
              <p className="text-sm text-slate-500">Facebook মেসেজ, কমেন্ট ও অর্ডার এক জায়গায় পরিচালনা করুন।</p>
            </div>
            <span className="ml-auto rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700">প্রস্তুতির ধাপ</span>
          </div>
        </section>
        <section className="grid gap-3 sm:grid-cols-2">
          {[
            { title: "Facebook Page Connect", detail: "নির্বাচিত Facebook Page সংযুক্ত করার ব্যবস্থা", icon: Facebook },
            { title: "Messages & Comments", detail: "ইনবক্স, কমেন্ট এবং রিপ্লাই স্ট্যাটাস", icon: MessageCircle },
            { title: "AI Training", detail: "ওয়েবসাইটের প্রোডাক্ট ও ব্যবসার তথ্য থেকে AI-কে শেখানো", icon: GraduationCap },
            { title: "Message Orders", detail: "কথোপকথন থেকে অর্ডার তৈরি ও Web Orders-এ পাঠানো", icon: ShoppingBag },
          ].map(({ title, detail, icon: Icon }) => (
            <article key={title} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-2 flex items-center gap-2 text-slate-800"><Icon className="h-5 w-5 text-sky-700" /><h2 className="font-bold">{title}</h2></div>
              <p className="text-sm leading-6 text-slate-500">{detail}</p>
            </article>
          ))}
        </section>
        <div className="rounded-xl border border-sky-100 bg-sky-50 px-4 py-3 text-sm leading-6 text-sky-900">
          এখনো কোনো Facebook Page সংযুক্ত বা AI রিপ্লাই চালু করা হয়নি। পরবর্তী ধাপে Facebook OAuth, নিরাপদ token storage, webhook ও Gemini Free API আলাদাভাবে পরীক্ষা করে যুক্ত করা হবে। এই প্রাথমিক পেজ কোনো মেসেজ, কমেন্ট বা অর্ডারে পরিবর্তন করে না।
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400"><Sparkles className="h-4 w-4" /> AI automation বর্তমানে নিষ্ক্রিয়।</div>
      </div>
    </AdminLayout>
  );
}
