// Shared server-side authorization helpers for staff/admin server functions.
// Always import from a server-only path; never imported by client code.
//
// Authorization model: the CEO (super_admin) has unrestricted access. Admin and
// Employee accounts only get the modules the CEO ticked in
// Employees → Permissions (public.employee_permissions).
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";

const AUTHZ_CACHE_TTL_MS = 5_000;
type PermissionMap = Record<string, boolean>;
type CachedAuthz = {
  expiresAt: number;
  isStaff: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  permissions: PermissionMap;
};
const authzCache = new Map<string, CachedAuthz>();

async function loadAuthz(userId: string): Promise<CachedAuthz> {
  const cached = authzCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached;
  if (cached) authzCache.delete(userId);

  // Use the authenticated user id supplied by the server middleware explicitly.
  // Calling get_my_staff_access() through the service-role client makes auth.uid()
  // NULL, which incorrectly rejects legitimate staff permission checks.
  const [{ data: roleRows, error: roleError }, { data: permissionRow, error: permissionError }] = await Promise.all([
    supabaseAdmin.from("user_roles").select("role").eq("user_id", userId),
    supabaseAdmin.from("employee_permissions").select("*").eq("user_id", userId).maybeSingle(),
  ]);
  if (roleError) throw new Error(roleError.message);
  if (permissionError) throw new Error(permissionError.message);

  const role = (roleRows ?? []).map((row) => row.role as string).sort((a, b) => {
    const priority: Record<string, number> = { super_admin: 1, admin: 2, employee: 3 };
    return (priority[a] ?? 4) - (priority[b] ?? 4);
  })[0] ?? null;
  const isSuperAdmin = role === "super_admin";
  const isAdmin = isSuperAdmin || role === "admin";
  const isStaff = isAdmin || role === "employee";
  const legacyPermissions = permissionRow && typeof permissionRow === "object" ? permissionRow as PermissionMap : {};
  const dynamicPermissions = permissionRow?.permissions_json && typeof permissionRow.permissions_json === "object" ? permissionRow.permissions_json as PermissionMap : {};
  const permissions: PermissionMap = { ...legacyPermissions, ...dynamicPermissions };

  const value = {
    expiresAt: Date.now() + AUTHZ_CACHE_TTL_MS,
    isStaff,
    isAdmin,
    isSuperAdmin,
    permissions,
  };
  // Cache only successful staff authorization contexts. Unknown/unauthorized
  // users are re-checked on every request, so this optimization never turns a
  // failed authorization into a cached allow.
  if (isStaff) authzCache.set(userId, value);
  return value;
}
export function clearAuthzCache(userId?: string) {
  if (userId) authzCache.delete(userId);
  else authzCache.clear();
}

export async function getStaffAccess(userId: string): Promise<CachedAuthz> {
  const authz = await loadAuthz(userId);
  if (!authz.isStaff) throw new Error("Unauthorized");
  return authz;
}

/** Allows an administrator, or a staff member with the requested permission. */
export async function assertAdminOrPermission(userId: string, module: string): Promise<void> {
  const authz = await loadAuthz(userId);
  if (authz.isAdmin || (authz.isStaff && authz.permissions[module] === true)) return;
  throw new Error("Unauthorized");
}

export async function assertIsStaff(userId: string): Promise<void> {
  const authz = await loadAuthz(userId);
  if (authz.isStaff) return;
  throw new Error("Unauthorized");
}

/** Allows the CEO, or any staff member the CEO granted at least one of the modules. */
export async function assertPermission(userId: string, ...modules: string[]): Promise<void> {
  const authz = await loadAuthz(userId);
  if (!authz.isStaff) throw new Error("Unauthorized");
  if (authz.isSuperAdmin) return;
  if (modules.some((m) => authz.permissions[m] === true)) return;
  throw new Error("Unauthorized");
}

export async function assertCanManageOrders(userId: string): Promise<void> {
  await assertPermission(userId, "orders");
}

export async function assertIsAdmin(userId: string): Promise<void> {
  const authz = await loadAuthz(userId);
  if (authz.isAdmin) return;
  throw new Error("Unauthorized");
}

export async function assertIsSuperAdmin(userId: string): Promise<void> {
  const authz = await loadAuthz(userId);
  if (authz.isSuperAdmin) return;
  throw new Error("Unauthorized");
}
