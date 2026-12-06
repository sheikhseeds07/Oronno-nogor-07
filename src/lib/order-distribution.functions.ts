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
  const { data: result, error } = await supabaseAdmin.rpc("bulk_reassign_order_division_orders" as never, {
    p_order_ids: data.ids as never,
    p_target_user_id: data.userId,
  } as never);
  if (error) throw new Error(error.message);
  return result as { ok: boolean; count: number };
});

export const getAssignedOrders = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(MemberId.parse).handler(async ({ data, context }) => {
  await assertPermission(context.userId, "order_division");
  const { data: orders, error } = await supabaseAdmin.rpc("get_order_division_assigned_orders" as never, {
    p_user_id: data.userId,
  } as never);
  if (error) throw new Error(error.message);
  return (orders ?? []) as Array<{ id: string; invoice_no?: string | null; customer_name?: string | null; customer_phone?: string | null; total?: number | null; status: string; created_at: string; assigned_to: string }>;
});

export const saveOrderDistributionMembers = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(Members.parse).handler(async ({ data, context }) => {
  await assertPermission(context.userId, "order_division");
  const { data: snapshot, error: snapshotError } = await supabaseAdmin.rpc("get_order_distribution_snapshot" as never);
  if (snapshotError) throw new Error(snapshotError.message);
  const current = snapshot as { members: Array<{ user_id: string; name: string; enabled: boolean; position: number }> };
  const merged = current.members.map((member) => {
    const incoming = data.members.find((item) => item.user_id === member.user_id);
    return incoming ? { ...member, ...incoming } : member;
  });
  const { error } = await supabaseAdmin.rpc("save_order_distribution_settings" as never, {
    p_members: merged as never,
    p_enabled: true,
    p_include_incomplete: true,
  } as never);
  if (error) throw new Error(error.message);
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
    if (!memberIds.length) return {};
    const { data: counts, error } = await supabaseAdmin.rpc("get_order_assignment_counts" as never, {
      p_user_ids: memberIds as never,
    } as never);
    if (error) throw new Error(error.message);
    return counts as Record<string, number>;
  });
