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

  // Do not put a second loading screen in front of the dashboard.
  // AdminLayout owns the unauthenticated bootstrap gate; a verified cached
  // role is rendered immediately while the access RPC refreshes in background.
  if (!loading && user && !isAdmin) {
    // Redirect is already in progress; keep the page visually blank so the
    // temporary redirect state never flashes during refresh/navigation.
    return <AdminLayout><div className="p-8" aria-hidden="true" /></AdminLayout>;
  }

  return <PremiumDashboard />;
}
