import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SiteLayout } from "@/components/layout/SiteLayout";
import { supabase } from "@/lib/personal-supabase/client";
import { toast } from "sonner";
import { MechanicalLogin } from "@/components/login/MechanicalLogin";

export const Route = createFileRoute("/login")({ component: Login, head: () => ({ meta: [{ title: "এডমিন লগইন — Sheikh Seeds" }, { name: "description", content: "Sheikh Seeds এডমিন ও কর্মীদের নিরাপদ প্রবেশ।" }, { property: "og:title", content: "এডমিন লগইন — Sheikh Seeds" }, { property: "og:description", content: "Sheikh Seeds এডমিন ও কর্মীদের নিরাপদ প্রবেশ।" }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }, { name: "robots", content: "noindex, nofollow" }] }) });

function Login() {
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  // A saved, valid staff session should never be asked to log in again just
  // because the user opened the saved /login shortcut. Verify it with the
  // server before leaving this page; never trust cached role data for routing.
  useEffect(() => {
    let active = true;
    let redirecting = false;

    const redirectIfAlreadySignedIn = async (session: { user?: { id: string } } | null) => {
      if (!active || redirecting || !session?.user?.id) return;
      redirecting = true;
      try {
        const { data: access, error } = await supabase.rpc("get_my_staff_access");
        if (!active) return;
        if (error) {
          redirecting = false;
          return;
        }
        const role = access && typeof access === "object"
          ? (access as Record<string, unknown>).role
          : null;
        await navigate({ to: role === "super_admin" || role === "admin" || role === "employee" ? "/admin" : "/" });
      } catch {
        redirecting = false;
      }
    };

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        void redirectIfAlreadySignedIn(session);
      }
    });

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!error) void redirectIfAlreadySignedIn(data.session);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [navigate]);

  const goAfterLogin = async (uid?: string) => {
    if (!uid) return navigate({ to: "/" });
    const { data: access, error } = await supabase.rpc("get_my_staff_access");
    const role = !error && access && typeof access === "object"
      ? (access as Record<string, unknown>).role
      : null;
    navigate({ to: role === "super_admin" || role === "admin" || role === "employee" ? "/admin" : "/" });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const trimmedEmail = email.trim();
      const { data, error } = await supabase.auth.signInWithPassword({ email: trimmedEmail, password });
      if (error) throw error;
      toast.success("লগইন সফল");
      await goAfterLogin(data.user?.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "লগইন ব্যর্থ");
    } finally {
      setLoading(false);
    }
  };

  return (
    <SiteLayout>
      <MechanicalLogin email={email} password={password} loading={loading} onEmailChange={setEmail} onPasswordChange={setPassword} onSubmit={submit} />
    </SiteLayout>
  );
}
