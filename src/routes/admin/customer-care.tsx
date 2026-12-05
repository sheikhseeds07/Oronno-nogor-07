import { createFileRoute } from "@tanstack/react-router";
import { ClipboardList, Headset, PanelsTopLeft } from "lucide-react";
import { AdminLayout } from "@/components/admin/AdminLayout";

export const Route = createFileRoute("/admin/customer-care")({
  component: CustomerCarePage,
});

function CustomerCarePage() {
  return (
    <AdminLayout>
      <section className="mx-auto max-w-5xl space-y-5">
        <div className="flex items-center gap-3 rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
            <Headset className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">Customer Care</h1>
            <p className="mt-1 text-sm text-slate-500">কাস্টমার কেয়ারের অভিযোগ ও পাবলিক পেজ পরিচালনার বিভাগ।</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex min-h-40 items-start gap-4 rounded-2xl border border-amber-100 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
              <ClipboardList className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">অভিযোগ</h2>
              <p className="mt-1 text-sm leading-6 text-slate-500">কাস্টমারদের জমা দেওয়া অভিযোগ দেখা ও সমাধান ব্যবস্থাপনার বিভাগ।</p>
            </div>
          </div>

          <div className="flex min-h-40 items-start gap-4 rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <PanelsTopLeft className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">ল্যান্ডিং পেজ</h2>
              <p className="mt-1 text-sm leading-6 text-slate-500">কাস্টমার কেয়ারের তথ্য, অডিও/ভিডিও এবং নতুন বীজ কেনা বা অভিযোগের লিংকসহ পেজ পরিচালনার বিভাগ।</p>
            </div>
          </div>
        </div>
      </section>
    </AdminLayout>
  );
}
