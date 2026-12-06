import { createServerFn } from "@tanstack/react-start";
import { assertPermission } from "@/lib/_admin-guard.server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/lib/personal-supabase/auth-middleware";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";

const Ids = z.object({ ids: z.array(z.string().uuid()).min(1).max(500), userId: z.string().uuid() });
const MemberId = z.object({ userId: z.string().uuid() });
const Members = z.object({ members: z.array(z.object({ user_id: z.string().uuid(), name: z.string().min(1), enabled: z.boolean(), position: z.number().int().min(0) })).max(100) });
const DistributionSettings = Members.extend({ enabled: z.boolean(), includeIncomplete: z.boolean() });

export const getOrderDistributionSnapshot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertPermission(context.userId, "order_division");

    // Read employees and configuration with the server role so every
    // authorized viewer (CEO or employee) receives the same complete list.
    const [{ data: employees, error: employeesError }, { data: memberRows, error: membersError }, { data: settingsRows, error: settingsError }, { data: roleRows, error: rolesError }] = await Promise.all([
      supabaseAdmin.from("employees").select("user_id,name").eq("is_active", true).not("user_id", "is", null).order("name"),
      supabaseAdmin.from("order_distribution_members").select("user_id,name,enabled,position").order("position", { ascending: true }),
      supabaseAdmin.from("site_settings").select("settings").order("updated_at", { ascending: true }),
      supabaseAdmin.from("user_roles").select("user_id,role").in("role", ["employee", "admin"]),
    ]);
    if (employeesError) throw new Error(employeesError.message);
    if (membersError) throw new Error(membersError.message);
    if (settingsError) throw new Error(settingsError.message);
    if (rolesError) throw new Error(rolesError.message);

    const assignableIds = new Set((roleRows ?? []).map((row) => row.user_id));
    const configured = new Map((memberRows ?? []).map((row) => [row.user_id, row]));
    const members = (employees ?? []).filter((employee) => employee.user_id && assignableIds.has(employee.user_id)).map((employee, index) => {
      const saved = configured.get(employee.user_id!);
      return {
        user_id: employee.user_id!,
        name: employee.name || saved?.name || "Employee",
        enabled: saved?.enabled === true,
        position: saved?.position ?? index,
      };
    }).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));

    const mergedSettings = (settingsRows ?? []).reduce(
      (merged, row) => ({ ...merged, ...((row.settings ?? {}) as Record<string, unknown>) }),
      {} as Record<string, unknown>,
    );
    return {
      members,
      enabled: mergedSettings.order_distribution_enabled === true,
      includeIncomplete: mergedSettings.order_distribution_include_incomplete !== false,
    };
  });

export const bulkAssignOrders = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(Ids.parse).handler(async ({ data, context }) => {
  await assertPermission(context.userId, "order_division");
  const { data: employee, error: employeeError } = await supabaseAdmin.from("employees").select("user_id").eq("user_id", data.userId).eq("is_active", true).maybeSingle();
  if (employeeError) throw new Error(employeeError.message);
  if (!employee?.user_id) throw new Error("Selected employee is not active");
  const { error } = await supabaseAdmin.from("orders").update({ assigned_to: data.userId, updated_at: new Date().toISOString() }).in("id", data.ids).eq("status", "web_pending");
  if (error) throw new Error(error.message);
  return { ok: true, count: data.ids.length };
});

export const getAssignedOrders = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(MemberId).handler(async ({ data, context }) => {
  await assertPermission(context.userId, "order_division");
  const { data: orders, error } = await supabaseAdmin
    .from("orders")
    .select("id,invoice_no,customer_name,customer_phone,total,status,created_at,assigned_to")
    .eq("assigned_to", data.userId)
    .eq("status", "web_pending")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return orders ?? [];
});

export const saveOrderDistributionMembers = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(Members.parse).handler(async ({ data, context }) => {
  await assertPermission(context.userId, "order_division");
  const { data: employees, error: employeesError } = await supabaseAdmin.from("employees").select("user_id,name").eq("is_active", true).not("user_id", "is", null);
  if (employeesError) throw new Error(employeesError.message);
  const allowed = new Set((employees ?? []).map(e => e.user_id).filter(Boolean));
  const now = new Date().toISOString();
  const activeMembers = data.members.filter((m) => allowed.has(m.user_id));
  if (activeMembers.length) {
    const { error } = await supabaseAdmin.from("order_distribution_members").upsert(
      activeMembers.map((m) => ({ ...m, updated_at: now })),
      { onConflict: "user_id" },
    );
    if (error) throw new Error(error.message);
    // Keep every employee row, including unchecked employees. The enabled flag
    // alone controls eligibility for the round-robin queue; saving a checkbox
    // must never remove an employee from the configuration table.
    const { data: savedRows, error: verifyError } = await supabaseAdmin
      .from("order_distribution_members")
      .select("user_id,enabled")
      .in("user_id", activeMembers.map((m) => m.user_id));
    if (verifyError) throw new Error(verifyError.message);
    const savedMap = new Map((savedRows ?? []).map((row) => [row.user_id, row.enabled]));
    for (const member of activeMembers) {
      if (savedMap.get(member.user_id) !== member.enabled) {
        throw new Error("Employee eligibility settings could not be verified. Please save again.");
      }
    }
  }
  return { ok: true };
});

export const saveOrderDistributionSettings = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(DistributionSettings.parse).handler(async ({ data, context }) => {
  await assertPermission(context.userId, "order_division");

  // site_settings can contain multiple rows. Merge them in the same order
  // used by the settings UI, then update the newest row without deleting data.
  const { data: currentRows, error: readError } = await supabaseAdmin
    .from("site_settings")
    .select("id,settings,updated_at")
    .order("updated_at", { ascending: true });
  if (readError) throw new Error(readError.message);

  const rows = currentRows ?? [];
  const mergedSettings = rows.reduce(
    (merged, row) => ({ ...merged, ...((row.settings ?? {}) as Record<string, unknown>) }),
    {} as Record<string, unknown>,
  );
  const settings = {
    ...mergedSettings,
    order_distribution_enabled: data.enabled,
    order_distribution_include_incomplete: data.includeIncomplete,
  };
  const now = new Date().toISOString();
  // The database assignment trigger reads site_settings with LIMIT 1.
  // Keep the master switch consistent across every settings row so the
  // employee who saves it gets the same behavior as the CEO panel.
  const result = rows.length
    ? await supabaseAdmin.from("site_settings").update({ settings: settings as never, updated_at: now }).not("id", "is", null)
    : await supabaseAdmin.from("site_settings").insert({ settings: settings as never, updated_at: now });
  if (result.error) throw new Error(result.error.message);

  const [{ data: employees, error: employeesError }, { data: roleRows, error: rolesError }] = await Promise.all([
    supabaseAdmin.from("employees").select("user_id").eq("is_active", true).not("user_id", "is", null),
    supabaseAdmin.from("user_roles").select("user_id,role").in("role", ["employee", "admin"]),
  ]);
  if (employeesError) throw new Error(employeesError.message);
  if (rolesError) throw new Error(rolesError.message);
  const assignableIds = new Set((roleRows ?? []).map((row) => row.user_id));
  const allowed = new Set((employees ?? []).map(e => e.user_id).filter((id): id is string => !!id && assignableIds.has(id)));
  const activeMembers = data.members.filter((member) => allowed.has(member.user_id));
  if (activeMembers.length) {
    const { error } = await supabaseAdmin.from("order_distribution_members").upsert(
      activeMembers.map((member) => ({ ...member, updated_at: now })),
      { onConflict: "user_id" },
    );
    if (error) throw new Error(error.message);
    // Keep every employee row, including unchecked employees. The enabled flag
    // alone controls eligibility for the round-robin queue; saving a checkbox
    // must never remove an employee from the configuration table.
    const { data: savedRows, error: verifyError } = await supabaseAdmin
      .from("order_distribution_members")
      .select("user_id,enabled")
      .in("user_id", activeMembers.map((member) => member.user_id));
    if (verifyError) throw new Error(verifyError.message);
    const savedMap = new Map((savedRows ?? []).map((row) => [row.user_id, row.enabled]));
    for (const member of activeMembers) {
      if (savedMap.get(member.user_id) !== member.enabled) {
        throw new Error("Employee eligibility settings could not be verified. Please save again.");
      }
    }
  }
  return { ok: true };
});

export const getOrderAssignmentCounts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(Members.pick({ members: true }))
  .handler(async ({ data, context }) => {
    await assertPermission(context.userId, "order_division");
    const memberIds = data.members.map((member) => member.user_id);
    const counts: Record<string, number> = Object.fromEntries(memberIds.map((id) => [id, 0]));
    if (!memberIds.length) return counts;

    // Exact per-employee counts avoid PostgREST row limits and exclude
    // legacy "pending" rows; the Order Division queue is specifically web_pending.
    const results = await Promise.all(memberIds.map(async (userId) => {
      const { count, error } = await supabaseAdmin
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("assigned_to", userId)
        .eq("status", "web_pending");
      if (error) throw new Error(error.message);
      return [userId, count ?? 0] as const;
    }));
    for (const [userId, count] of results) counts[userId] = count;
    return counts;
  });
