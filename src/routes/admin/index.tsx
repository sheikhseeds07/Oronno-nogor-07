import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { useAuth } from "@/lib/auth";
import { PremiumDashboard } from "@/components/admin/PremiumDashboard";

export const Route = createFileRoute("/admin/")({
  head: () => ({
    links: [{ rel: "manifest", href: "/admin.webmanifest" }],
  }),
  component: DashboardGate,
});

function DashboardGate() {
  return <DashboardOrRedirect />;
}

function DashboardOrRedirect() {
  const { user, isAdmin: isAdminRole, permissions, loading } = useAuth();
  const isAdmin = isAdminRole || permissions.dashboard;
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && user && !isAdmin) {
      navigate({ to: "/admin/employees/$userId", params: { userId: user.id }, replace: true });
    }
  }, [loading, user, isAdmin, navigate]);

  // Keep the auth bootstrap state separate from the redirect state.
  // This prevents the "রিডিরেক্ট হচ্ছে..." message from flashing on every refresh
  // before the current user's permissions have finished loading.
  if (loading) {
    return <AdminLayout>
      <div className="flex min-h-[45vh] flex-col items-center justify-center gap-3 px-5 py-12 text-center" role="status" aria-live="polite">
        <span className="h-8 w-8 animate-spin rounded-full border-[3px] border-emerald-200 border-t-emerald-700" />
        <p className="text-sm font-semibold text-slate-700">ড্যাশবোর্ড প্রস্তুত হচ্ছে…</p>
        <p className="max-w-sm text-xs text-slate-500">অ্যাকাউন্টের অনুমতি যাচাই করা হচ্ছে। একটু অপেক্ষা করুন।</p>
      </div>
    </AdminLayout>;
  }

  if (user && !isAdmin) {
    // Redirect is already in progress; keep the page visually blank so the
    // temporary redirect state never flashes during refresh/navigation.
    return <AdminLayout><div className="p-8" aria-hidden="true" /></AdminLayout>;
  }

  return <PremiumDashboard />;
}
