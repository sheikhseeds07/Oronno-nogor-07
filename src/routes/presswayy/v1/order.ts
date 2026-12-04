import { createFileRoute } from "@tanstack/react-router";
import { logger } from "@/lib/logger";
import { presswayyInboundVerify } from "@/lib/presswayy.functions";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { allocateInvoiceNo } from "@/lib/invoice-no.server";
import { pushPresswayyCompletedOrder } from "@/lib/presswayy-order.functions";

type InboundItem = {
  product_id: string;
  variation_id?: string | null;
  quantity: number;
  price: number;
  name: string;
  sku?: string | null;
};

function normalizePhone(value: unknown): string {
  let phone = String(value ?? "").replace(/[^0-9]/g, "");
  if (phone.startsWith("8801") && phone.length === 13) phone = phone.slice(2);
  if (phone.length === 10 && phone.startsWith("1")) phone = "0" + phone;
  if (!/^01[3-9][0-9]{8}$/.test(phone)) throw new Error("A valid Bangladesh mobile number is required");
  return phone;
}

function parseOrder(raw: string) {
  const payload = JSON.parse(raw) as {
    reference?: string;
    line_items?: InboundItem[];
    shipping_total?: number | string | null;
    expected_total?: number | string;
    customer?: { name?: string; phone?: string; address?: string | null; email?: string | null };
    note?: string | null;
    status?: string;
  };
  if (!payload || typeof payload !== "object") throw new Error("Invalid order payload");
  const reference = String(payload.reference ?? "").trim();
  if (!reference || reference.length > 180) throw new Error("A valid Presswayy reference is required");
  if (!Array.isArray(payload.line_items) || payload.line_items.length < 1 || payload.line_items.length > 100) {
    throw new Error("Order must contain between 1 and 100 line items");
  }
  const customerName = String(payload.customer?.name ?? "").trim();
  if (!customerName || customerName.length > 255) throw new Error("Customer name is required");
  const customerPhone = normalizePhone(payload.customer?.phone);
  const address = String(payload.customer?.address ?? "").trim();
  if (address.length > 1000) throw new Error("Customer address is too long");

  const items = payload.line_items.map((item) => {
    if (item.variation_id != null && String(item.variation_id).trim() !== "") {
      throw new Error("Product variations are not supported by this store order model");
    }
    const productId = String(item.product_id ?? "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(productId)) {
      throw new Error("Invalid product_id in Presswayy order");
    }
    const quantity = Number(item.quantity);
    const price = Number(item.price);
    const name = String(item.name ?? "").trim();
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000 || !Number.isFinite(price) || price < 0 || price > 10_000_000 || !name || name.length > 500) {
      throw new Error("Invalid line item values");
    }
    return { product_id: productId, product_name: name, quantity, price, subtotal: Number((price * quantity).toFixed(2)), is_freebie: false, sku: item.sku ?? null };
  });
  const subtotal = Number(items.reduce((sum, item) => sum + item.subtotal, 0).toFixed(2));
  const deliveryFee = payload.shipping_total == null ? 0 : Number(payload.shipping_total);
  const expectedTotal = Number(payload.expected_total);
  if (!Number.isFinite(deliveryFee) || deliveryFee < 0 || deliveryFee > 100_000 || !Number.isFinite(expectedTotal) || expectedTotal < 0) {
    throw new Error("Invalid shipping_total or expected_total");
  }
  if (Math.abs(expectedTotal - (subtotal + deliveryFee)) > 0.02) {
    throw new Error("Order total does not match line items plus shipping");
  }
  return {
    reference,
    customer_name: customerName,
    customer_phone: customerPhone,
    customer_address: address || null,
    notes: [String(payload.note ?? "").trim(), `Ref: ${reference}`, "Presswayy AI order"].filter(Boolean).join("\n").slice(0, 2000),
    subtotal,
    delivery_fee: deliveryFee,
    discount: 0,
    total: expectedTotal,
    items,
  };
}

async function pushExistingOrderAsCompleted(orderId: string) {
  const { data: existing, error } = await supabaseAdmin
    .from("orders")
    .select("id,invoice_no,customer_name,customer_phone,customer_address,subtotal,delivery_fee,total,order_items(product_id,product_name,quantity,price)")
    .eq("id", orderId)
    .single();
  if (error || !existing) throw new Error(error?.message ?? "Existing Presswayy order not found");
  const items = ((existing as any).order_items ?? []).map((item: any) => ({
    product_id: String(item.product_id ?? ""),
    product_name: String(item.product_name ?? ""),
    quantity: Number(item.quantity ?? 0),
    price: Number(item.price ?? 0),
  }));
  if (!items.length || items.some((item: any) => !item.product_id)) throw new Error("Existing Presswayy order has no valid items");
  await pushPresswayyCompletedOrder({
    id: existing.id,
    invoice_no: existing.invoice_no,
    customer_name: existing.customer_name,
    customer_phone: existing.customer_phone,
    customer_address: existing.customer_address,
    subtotal: Number(existing.subtotal),
    delivery_fee: Number(existing.delivery_fee),
    total: Number(existing.total),
    items,
  });
}

export const Route = createFileRoute("/presswayy/v1/order")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await presswayyInboundVerify(request);
        if (!auth.ok) return new Response("Unauthorized", { status: auth.status });
        try {
          const incoming = parseOrder(auth.raw);
          const { data: existing, error: lookupError } = await supabaseAdmin
            .from("orders")
            .select("id,invoice_no")
            .eq("presswayy_reference", incoming.reference)
            .maybeSingle();
          if (lookupError) throw new Error(lookupError.message);
          if (existing) {
            try {
              await pushExistingOrderAsCompleted(existing.id);
            } catch (error) {
              logger.error("[presswayy/order-upsert-retry]", error);
              return Response.json({ error: "Order exists; Presswayy completion update will be retried" }, { status: 503 });
            }
            return Response.json({ order_id: existing.id, order_number: existing.invoice_no ?? existing.id });
          }

          const { data: products, error: productError } = await supabaseAdmin
            .from("products")
            .select("id,name,sku,is_active")
            .in("id", incoming.items.map((item) => item.product_id));
          if (productError) throw new Error(productError.message);
          const productMap = new Map((products ?? []).map((product) => [String(product.id), product]));
          for (const item of incoming.items) {
            const product = productMap.get(item.product_id);
            if (!product || product.is_active === false) throw new Error(`Product not available in store: ${item.product_id}`);
          }

          const invoiceNo = await allocateInvoiceNo();
          const { data: order, error: orderError } = await supabaseAdmin
            .from("orders")
            .insert({
              invoice_no: invoiceNo,
              presswayy_reference: incoming.reference,
              customer_name: incoming.customer_name,
              customer_phone: incoming.customer_phone,
              customer_address: incoming.customer_address,
              notes: incoming.notes,
              subtotal: incoming.subtotal,
              delivery_fee: incoming.delivery_fee,
              discount: 0,
              total: incoming.total,
              source: "manual",
              marketing_source: "manual_order",
              status: "pending",
              payment_method: "cod",
              originated_from_import: true,
            })
            .select("id,invoice_no")
            .single();
          if (orderError || !order) {
            if (orderError?.code === "23505") {
              const { data: duplicate } = await supabaseAdmin.from("orders").select("id,invoice_no").eq("presswayy_reference", incoming.reference).maybeSingle();
              if (duplicate) {
                try { await pushExistingOrderAsCompleted(duplicate.id); }
                catch (pushError) {
                  logger.error("[presswayy/order-upsert-retry]", pushError);
                  return Response.json({ error: "Order exists; Presswayy completion update will be retried" }, { status: 503 });
                }
                return Response.json({ order_id: duplicate.id, order_number: duplicate.invoice_no ?? duplicate.id });
              }
            }
            throw new Error(orderError?.message ?? "Could not create order");
          }

          const itemRows = incoming.items.map((item) => ({
            order_id: order.id,
            product_id: item.product_id,
            product_name: item.product_name,
            quantity: item.quantity,
            price: item.price,
            subtotal: item.subtotal,
            is_freebie: false,
          }));
          const { error: itemError } = await supabaseAdmin.from("order_items").insert(itemRows);
          if (itemError) {
            await supabaseAdmin.from("orders").delete().eq("id", order.id);
            throw new Error(itemError.message);
          }

          const pushItems = incoming.items.map((item) => {
            const product = productMap.get(item.product_id);
            return { product_id: item.product_id, product_name: item.product_name, quantity: item.quantity, price: item.price, sku: product?.sku ?? null };
          });
          try {
            await pushPresswayyCompletedOrder({
              id: order.id,
              invoice_no: order.invoice_no,
              customer_name: incoming.customer_name,
              customer_phone: incoming.customer_phone,
              customer_address: incoming.customer_address,
              subtotal: incoming.subtotal,
              delivery_fee: incoming.delivery_fee,
              total: incoming.total,
              items: pushItems,
            });
          } catch (error) {
            // Ask Presswayy to retry. The unique reference makes that retry safe;
            // the duplicate path above re-attempts the completion update.
            logger.error("[presswayy/order-upsert]", error);
            return Response.json({ error: "Order created; Presswayy completion update will be retried" }, { status: 503 });
          }
          return Response.json({ order_id: order.id, order_number: order.invoice_no ?? order.id });
        } catch (error) {
          logger.error("[presswayy/order]", error);
          return Response.json({ error: error instanceof Error ? error.message : "Order creation failed" }, { status: 400 });
        }
      },
    },
  },
});
