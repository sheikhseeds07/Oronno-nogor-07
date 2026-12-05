import { createFileRoute } from "@tanstack/react-router";
import { Headset } from "lucide-react";
import { AdminLayout } from "@/components/admin/AdminLayout";

export const Route = createFileRoute("/admin/customer-care")({
  component: CustomerCarePage,
});

function CustomerCarePage() {
  return (
    <AdminLayout>
      <section className="mx-auto max-w-5xl space-y-4">
        <div className="flex items-center gap-3 rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
            <Headset className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">Customer Care</h1>
            <p className="mt-1 text-sm text-slate-500">কাস্টমার কেয়ার বিভাগ। অভিযোগ ব্যবস্থাপনা ও কাস্টমার কেয়ার পেজ পরবর্তী ধাপে যুক্ত করা হবে।</p>
          </div>
        </div>
      </section>
    </AdminLayout>
  );
}
