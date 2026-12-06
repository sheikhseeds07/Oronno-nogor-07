import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/lib/personal-supabase/auth-middleware";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";

export const getEmployeeOrderRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { data, error } = await (supabaseAdmin as any).rpc("employee_order_request_dashboard");
    if (error) throw new Error(error.message);
    return {
      currentAvailable: Number(data?.currentAvailable ?? 0),
      employees: Array.isArray(data?.employees) ? data.employees : [],
      requests: Array.isArray(data?.requests) ? data.requests : [],
      pendingOrders: Array.isArray(data?.pendingOrders) ? data.pendingOrders : [],
    };
  });

export const createEmployeeOrderRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    recipientId: z.string().uuid(),
    requestedCount: z.number().int().min(1).max(200),
  }).parse(input))
  .handler(async ({ data }) => {
    const { data: id, error } = await (supabaseAdmin as any).rpc("create_employee_order_request", {
      p_recipient_id: data.recipientId,
      p_requested_count: data.requestedCount,
    });
    if (error) throw new Error(error.message);
    return { ok: true, id: String(id) };
  });

export const respondEmployeeOrderRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    requestId: z.string().uuid(),
    accept: z.boolean(),
    orderIds: z.array(z.string().uuid()).max(200).default([]),
  }).parse(input))
  .handler(async ({ data }) => {
    const { data: transferred, error } = await (supabaseAdmin as any).rpc("respond_employee_order_request", {
      p_request_id: data.requestId,
      p_accept: data.accept,
      p_order_ids: data.orderIds,
    });
    if (error) throw new Error(error.message);
    return { ok: true, transferred: Number(transferred ?? 0) };
  });
