import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/lib/personal-supabase/auth-middleware";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";

async function requireActiveEmployee(userId: string) {
  const db = supabaseAdmin as any;
  const [{ data: role, error: roleError }, { data: employee, error: employeeError }] = await Promise.all([
    db.from("user_roles").select("role").eq("user_id", userId).maybeSingle(),
    db.from("employees").select("user_id,name").eq("user_id", userId).eq("is_active", true).maybeSingle(),
  ]);
  if (roleError) throw new Error(roleError.message);
  if (employeeError) throw new Error(employeeError.message);
  if (role?.role !== "employee" || !employee) throw new Error("শুধু সক্রিয় এমপ্লয়িরা অর্ডার রিকোয়েস্ট করতে পারবেন");
  return employee;
}

export const getEmployeeOrderRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const current = await requireActiveEmployee(context.userId);
    const db = supabaseAdmin as any;
    const [{ data: employees, error: employeesError }, { data: employeeRoles, error: rolesError }, { data: requests, error: requestsError }, { data: assigned, error: assignedError }] = await Promise.all([
      db.from("employees").select("user_id,name").eq("is_active", true).not("user_id", "is", null).order("name"),
      db.from("user_roles").select("user_id").eq("role", "employee"),
      db.from("employee_order_requests").select("id,requester_id,recipient_id,requested_count,status,order_ids,created_at,responded_at").or("requester_id.eq." + context.userId + ",recipient_id.eq." + context.userId).order("created_at", { ascending: false }).limit(100),
      db.from("orders").select("assigned_to").eq("status", "web_pending").not("assigned_to", "is", null),
    ]);
    if (employeesError) throw new Error(employeesError.message);
    if (rolesError) throw new Error(rolesError.message);
    if (requestsError) throw new Error(requestsError.message);
    if (assignedError) throw new Error(assignedError.message);

    const employeeRoleIds = new Set((employeeRoles ?? []).map((row: any) => String(row.user_id)));
    const activeEmployees = (employees ?? []).filter((employee: any) => employeeRoleIds.has(String(employee.user_id)));
    const counts = new Map<string, number>();
    for (const order of assigned ?? []) {
      const id = String(order.assigned_to);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const names = new Map(activeEmployees.map((e: any) => [String(e.user_id), String(e.name ?? "Employee")]));
    return {
      currentAvailable: counts.get(context.userId) ?? 0,
      employees: activeEmployees
        .filter((e: any) => String(e.user_id) !== context.userId)
        .map((e: any) => ({ userId: String(e.user_id), name: String(e.name ?? "Employee"), availableOrders: counts.get(String(e.user_id)) ?? 0 })),
      requests: (requests ?? []).map((request: any) => ({
        ...request,
        requesterName: names.get(String(request.requester_id)) ?? "Employee",
        recipientName: names.get(String(request.recipient_id)) ?? "Employee",
        transferredCount: Array.isArray(request.order_ids) ? request.order_ids.length : 0,
        direction: String(request.requester_id) === context.userId ? "outgoing" : "incoming",
      })),
      employeeName: String(current.name ?? "Employee"),
    };
  });

export const createEmployeeOrderRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    recipientId: z.string().uuid(),
    requestedCount: z.number().int().min(1).max(200),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await requireActiveEmployee(context.userId);
    if (data.recipientId === context.userId) throw new Error("নিজের কাছে রিকোয়েস্ট পাঠানো যাবে না");
    const db = supabaseAdmin as any;
    const [{ data: recipient, error: recipientError }, { data: recipientRole, error: recipientRoleError }] = await Promise.all([
      db.from("employees").select("user_id").eq("user_id", data.recipientId).eq("is_active", true).maybeSingle(),
      db.from("user_roles").select("role").eq("user_id", data.recipientId).maybeSingle(),
    ]);
    if (recipientError) throw new Error(recipientError.message);
    if (recipientRoleError) throw new Error(recipientRoleError.message);
    if (!recipient || recipientRole?.role !== "employee") throw new Error("নির্বাচিত এমপ্লয়ি সক্রিয় নেই");
    const { data: request, error } = await db.from("employee_order_requests").insert({
      requester_id: context.userId,
      recipient_id: data.recipientId,
      requested_count: data.requestedCount,
    }).select("id").single();
    if (error) throw new Error(error.message);
    return { ok: true, id: request.id };
  });

export const respondEmployeeOrderRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: z.string().uuid(), accept: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    await requireActiveEmployee(context.userId);
    const db = supabaseAdmin as any;
    if (data.accept) {
      const { data: transferred, error } = await db.rpc("accept_employee_order_request", {
        p_request_id: data.requestId,
        p_recipient_id: context.userId,
      });
      if (error) throw new Error(error.message);
      return { ok: true, transferred: Number(transferred ?? 0) };
    }
    const { data: updated, error } = await db.from("employee_order_requests")
      .update({ status: "rejected", responded_at: new Date().toISOString() })
      .eq("id", data.requestId)
      .eq("recipient_id", context.userId)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!updated) throw new Error("এই রিকোয়েস্টটি আর Pending নেই");
    return { ok: true, transferred: 0 };
  });
