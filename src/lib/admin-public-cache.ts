import { supabase } from "@/lib/personal-supabase/client";

/** Refresh versioned R2 snapshots after an admin changes canonical product data. */
export async function refreshPublicLandingCache(): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("লগইন সেশন পাওয়া যায়নি");
  const response = await fetch("/api/admin/cache/refresh-public", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  const result = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) throw new Error(result?.error || "পাবলিক পেজের ক্যাশ আপডেট হয়নি");
}

/** Publish the latest merged public site settings to the versioned R2 pointer. */
export async function publishPublicSettingsCache(): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("লগইন সেশন পাওয়া যায়নি");
  const response = await fetch("/api/admin/cache/site-settings", { method: "POST", headers: { Authorization: `Bearer ${session.access_token}` } });
  const result = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) throw new Error(result?.error || "সাইট সেটিংসের ক্যাশ আপডেট হয়নি");
}
