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

    // The normal server client carries the employee's JWT and therefore remains
    // subject to employee RLS. Use a narrowly scoped SECURITY DEFINER RPC that
    // validates auth.uid() + order_division permission and returns the shared roster.
    const { data, error } = await supabaseAdmin.rpc("get_order_distribution_snapshot" as never);
    if (error) throw new Error(error.message);
    return data as { members: Array<{ user_id: string; name: string; enabled: boolean; position: number }>; enabled: boolean; includeIncomplete: boolean };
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
  // Employee JWTs are intentionally RLS-scoped. A permission-checked RPC performs
  // the shared write atomically without allowing employees to bypass RLS elsewhere.
  const { data: result, error } = await supabaseAdmin.rpc("save_order_distribution_settings" as never, {
    p_members: data.members as never,
    p_enabled: data.enabled,
    p_include_incomplete: data.includeIncomplete,
  } as never);
  if (error) throw new Error(error.message);
  return result as { ok: boolean };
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
