import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/lib/personal-supabase/auth-middleware";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { assertCanManageOrders } from "@/lib/_admin-guard.server";

const ItemSchema = z.object({
  product_name: z.string().min(1).max(500),
  price: z.number().min(0).max(10_000_000),
  quantity: z.number().int().min(1).max(1000),
});

const OrderSchema = z.object({
  order_ref: z.string().max(120).optional().nullable(),
  customer_name: z.string().min(1).max(255),
  customer_phone: z.string().min(3).max(40),
  customer_address: z.string().max(1000).optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
  total: z.number().min(0).max(10_000_000),
  items: z.array(ItemSchema).min(1).max(50),
});

export const previewImportOrders = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    phones: z.array(z.string().min(3).max(40)).min(1).max(500),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await assertCanManageOrders(context.userId);
    const phones = [...new Set(data.phones.map((p) => p.replace(/\D/g, "").slice(-11)).filter(Boolean))];
    if (!phones.length) return { previous: [] as Array<{
      id: string; invoice_no: string | null; customer_name: string; customer_phone: string;
      status: string; courier_status: string | null; total: number; created_at: string;
    }> };

    const { data: rows, error } = await supabaseAdmin
      .from("orders")
      .select("id,invoice_no,customer_name,customer_phone,status,courier_status,total,created_at")
      .in("customer_phone", phones)
      .order("created_at", { ascending: false })
      .limit(500);

    if (error) throw new Error(error.message);
    return {
      previous: (rows ?? []).map((r) => ({
        id: r.id,
        invoice_no: r.invoice_no ?? null,
        customer_name: r.customer_name,
        customer_phone: r.customer_phone,
        status: String(r.status),
        courier_status: r.courier_status ?? null,
        total: Number(r.total) || 0,
        created_at: r.created_at ?? new Date().toISOString(),
      })),
    };
  });

export const deleteImportPreviewOrders = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).parse(input))
  .handler(async ({ data, context }) => {
    await assertCanManageOrders(context.userId);
    const { error: itemError } = await supabaseAdmin.from("order_items").delete().in("order_id", data.ids);
    if (itemError) throw new Error(itemError.message);
    const { error } = await supabaseAdmin.from("orders").delete().in("id", data.ids);
    if (error) throw new Error(error.message);
    return { deleted: data.ids.length };
  });

export const importOrdersFromFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ orders: z.array(OrderSchema).min(1).max(500) }).parse(input))
  .handler(async ({ data, context }) => {
    await assertCanManageOrders(context.userId);

    // Match product names to real products so imported orders carry product links.
    const { data: products, error: productLookupError } = await supabaseAdmin
      .from("products")
      .select("id,name,price,sale_price");
    if (productLookupError) throw new Error("সাইটের প্রোডাক্ট তালিকা লোড করা যায়নি; তাই কোনো অর্ডার ইমপোর্ট করা হয়নি। " + productLookupError.message);
    const productList = products ?? [];
    if (!productList.length) throw new Error("সাইটে কোনো প্রোডাক্ট পাওয়া যায়নি; তাই কোনো অর্ডার ইমপোর্ট করা হয়নি।");
    const normalizeProductName = (value: string) => value
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    const compactProductName = (value: string) => normalizeProductName(value).replace(/\s+/g, "");
    const findProduct = (rawName: string) => {
      const target = normalizeProductName(rawName);
      if (!target) return undefined;

      // 24 + 24 free combo title variants always map to the same catalog product.
      const is48SeedCombo =
        (/(?:48|৪৮)/.test(rawName) || /(?:24|২৪)[^0-9০-৯]*(?:24|২৪)/.test(rawName)) &&
        /(?:combo|কম্বো|প্রকার|seed|বীজ|free|ফ্রি)/i.test(rawName);
      if (is48SeedCombo) {
        const combo = productList.find((p) => p.id === "4e66b185-981a-4a9d-b23f-23ec18a77c21");
        if (combo) return combo;
      }

      const candidates = productList
        .map((product) => ({ product, name: normalizeProductName(product.name ?? "") }))
        .filter((entry) => entry.name);
      const exact = candidates.find((entry) => entry.name === target);
      if (exact) return exact.product;

      const compactTarget = compactProductName(rawName);
      const compactMatches = candidates.filter((entry) => compactProductName(entry.name) === compactTarget);
      if (compactMatches.length === 1) return compactMatches[0].product;

      // Match complete word sequences, including product names followed by
      // pack/quantity text. Ambiguous catalog matches are never guessed.
      const targetTokens = [...new Set(target.split(" ").filter(Boolean))];
      const containsSequence = (words: string[], sequence: string[]) =>
        sequence.length > 0 && words.some((_, start) =>
          sequence.every((word, offset) => words[start + offset] === word),
        );
      let bestScore = 0;
      let bestProduct: (typeof productList)[number] | undefined;
      let ambiguous = false;
      for (const entry of candidates) {
        const candidateTokens = [...new Set(entry.name.split(" ").filter(Boolean))];
        let score = 0;
        if (containsSequence(targetTokens, candidateTokens) && candidateTokens.some((token) => token.length >= 3)) {
          score = 800 + candidateTokens.length * 10;
        } else if (containsSequence(candidateTokens, targetTokens) && targetTokens.length >= 1 &&
                   targetTokens.every((token) => token.length >= 4)) {
          score = 500 + targetTokens.length * 10;
        } else {
          const overlap = candidateTokens.filter((token) => targetTokens.includes(token)).length;
          const smallerTokenCount = Math.min(candidateTokens.length, targetTokens.length);
          const largerTokenCount = Math.max(candidateTokens.length, targetTokens.length);
          if (overlap >= 2 && overlap === smallerTokenCount) {
            score = 600 + overlap * 10 - (largerTokenCount - smallerTokenCount);
          } else if (overlap >= 2 && overlap / largerTokenCount >= 0.8) {
            score = 400 + Math.round((overlap / largerTokenCount) * 100);
          }
        }
        if (score > bestScore) {
          bestScore = score;
          bestProduct = entry.product;
          ambiguous = false;
        } else if (score > 0 && score === bestScore && entry.product.id !== bestProduct?.id) {
          ambiguous = true;
        }
      }
      return ambiguous ? undefined : bestProduct;
    };

    let skipped = 0;
    const errors: string[] = [];

    // --- Duplicate refs: ONE query for all refs (Worker subrequest limit) ---
    const refs = data.orders.map((o) => o.order_ref?.trim() || null).filter(Boolean) as string[];
    const existingRefs = new Set<string>();
    if (refs.length) {
      const orFilter = refs
        .map((r) => `notes.ilike.%${r.replace(/[,()]/g, "")}%`)
        .join(",");
      const { data: dups } = await supabaseAdmin.from("orders").select("notes").or(orFilter);
      for (const row of dups ?? []) {
        const notes = String(row.notes ?? "");
        for (const r of refs) if (notes.includes(r)) existingRefs.add(r);
      }
    }

    // --- Build all rows in memory ---
    const prepared: Array<{
      name: string;
      order: {
        customer_name: string;
        customer_phone: string;
        customer_address: string | null;
        notes: string | null;
        subtotal: number;
        delivery_fee: number;
        discount: number;
        total: number;
        source: "web";
        status: "web_pending";
        payment_method: "cod";
      };
      items: Array<{
        product_id: string | null;
        product_name: string;
        price: number;
        quantity: number;
        subtotal: number;
      }>;
    }> = [];


    const unresolvedProductNames = new Set<string>();

    for (const o of data.orders) {
      const ref = o.order_ref?.trim() || null;
      if (ref && existingRefs.has(ref)) { skipped++; continue; }

      const items = o.items.map((it) => {
        const p = findProduct(it.product_name);
        if (!p) unresolvedProductNames.add(it.product_name);
        const price = it.price > 0 ? it.price : Number(p?.sale_price ?? p?.price ?? 0);
        return {
          product_id: p?.id ?? null,
          product_name: p?.name ?? it.product_name,
          price,
          quantity: it.quantity,
          subtotal: price * it.quantity,
        };
      });

      const subtotal = items.reduce((s, it) => s + it.subtotal, 0);
      const total = o.total > 0 ? o.total : subtotal;
      const deliveryFee = Math.max(0, total - subtotal);
      const notes = [o.notes?.trim() || null, ref ? `Ref: ${ref}` : null].filter(Boolean).join(" | ") || null;

      prepared.push({
        name: o.customer_name,
        items,
        order: {
          customer_name: o.customer_name,
          customer_phone: o.customer_phone,
          customer_address: o.customer_address ?? null,
          notes,
          subtotal,
          delivery_fee: deliveryFee,
          discount: 0,
          total,
          source: "web",
          status: "web_pending",
          payment_method: "cod",
          originated_from_import: true,
        },
      });
    }

    if (unresolvedProductNames.size) {
      const names = [...unresolvedProductNames].slice(0, 10).join("、");
      throw new Error(
        `সাইটের প্রোডাক্টের সঙ্গে ${unresolvedProductNames.size} ধরনের নাম মেলেনি (${names})। কোনো অর্ডার ইমপোর্ট করা হয়নি, যাতে ছবি ছাড়া অর্ডার তৈরি না হয়।`,
      );
    }

    type PrevOrder = {
      id: string;
      invoice_no: string | null;
      customer_name: string;
      customer_phone: string;
      status: string;
      courier_status: string | null;
      total: number;
      created_at: string;
    };

    if (!prepared.length) return { imported: 0, skipped, errors, previous: [] as PrevOrder[] };

    // --- Bulk insert orders + items in a few chunked requests ---
    const CHUNK = 100;
    let imported = 0;
    const createdIds: string[] = [];
    for (let i = 0; i < prepared.length; i += CHUNK) {
      const chunk = prepared.slice(i, i + CHUNK);
      // Imported orders stay in processing without an invoice. The normal Create Order flow
      // will move them to pending; the database invoice trigger assigns the invoice then.
      const rows = chunk.map((p) => ({ ...p.order }));
      const { data: created, error } = await supabaseAdmin.from("orders").insert(rows).select("id");
      if (error || !created || created.length !== chunk.length) {
        errors.push(`${chunk[0]?.name ?? "অর্ডার"}: ${error?.message ?? "তৈরি হয়নি"}`);
        continue;
      }
      const itemRows = chunk.flatMap((p, idx) =>
        p.items.map((it) => ({ ...it, order_id: created[idx].id })),
      );
      const { error: itemErr } = await supabaseAdmin.from("order_items").insert(itemRows);
      if (itemErr) {
        await supabaseAdmin.from("orders").delete().in("id", created.map((c) => c.id));
        errors.push(`${chunk[0]?.name ?? "অর্ডার"}: ${itemErr.message}`);
        continue;
      }
      const { error: ledgerError } = await (supabaseAdmin as any)
        .from("order_import_events")
        .insert(created.map((order) => ({ order_id: order.id })));
      if (ledgerError) {
        await supabaseAdmin.from("order_items").delete().in("order_id", created.map((c) => c.id));
        await supabaseAdmin.from("orders").delete().in("id", created.map((c) => c.id));
        errors.push(`${chunk[0]?.name ?? "অর্ডার"}: Import count সংরক্ষণ হয়নি — ${ledgerError.message}`);
        continue;
      }
      imported += chunk.length;
      createdIds.push(...created.map((c) => c.id));
    }

    // --- Earlier orders from the same phone numbers (one query) ---
    let previous: PrevOrder[] = [];
    const phones = [...new Set(prepared.map((p) => p.order.customer_phone))];
    if (phones.length) {
      const { data: prevRows } = await supabaseAdmin
        .from("orders")
        .select("id,invoice_no,customer_name,customer_phone,status,courier_status,total,created_at")
        .in("customer_phone", phones)
        .order("created_at", { ascending: false })
        .limit(300);
      const newSet = new Set(createdIds);
      previous = (prevRows ?? [])
        .filter((r) => !newSet.has(r.id))
        .map((r) => ({
          id: r.id,
          invoice_no: r.invoice_no ?? null,
          customer_name: r.customer_name,
          customer_phone: r.customer_phone,
          status: String(r.status),
          courier_status: r.courier_status ?? null,
          total: Number(r.total) || 0,
          created_at: r.created_at ?? new Date().toISOString(),
        }));
    }

    return { imported, skipped, errors, previous };
  });


