import { products, productVariants } from "@savdo/db";
import { newId, toTiyin } from "@savdo/shared";
import { and, asc, eq, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppCtx } from "../../context";
import { applyStockMovement, StockError } from "./stock";

/** Money in transport: tiyin as integer STRING (JSON has no bigint). */
const tiyinString = z.string().regex(/^\d+$/, "tiyin integer string expected");

const variantInput = z.object({
  sku: z.string().min(1).max(64),
  attrs: z.record(z.string()).default({}),
  price: tiyinString,
  initialQuantity: z.number().int().min(0).default(0),
});

const productInput = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  variants: z.array(variantInput).min(1),
});

const stockInput = z.object({
  type: z.enum(["received", "adjusted"]),
  quantity: z.number().int(),
  reason: z.string().max(200).optional(),
});

const idParam = z.object({ id: z.string().uuid() });

// drizzle wraps the PostgresError; the constraint name lives down the cause chain
function isSkuConflict(err: unknown): boolean {
  for (let e = err, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if (String(e).includes("product_variants_merchant_sku_uq")) return true;
  }
  return false;
}

const productPatch = z
  .object({
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).nullable().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, "empty patch");

const variantPatch = z
  .object({
    sku: z.string().min(1).max(64).optional(),
    attrs: z.record(z.string()).optional(),
    price: tiyinString.optional(),
    lowStockThreshold: z.number().int().min(0).max(100_000).optional(),
  })
  .refine((d) => Object.keys(d).length > 0, "empty patch");

const photoIndexParam = z.object({
  id: z.string().uuid(),
  index: z.coerce.number().int().min(0),
});

export function registerCatalogRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get("/products", { preHandler: [app.authenticate] }, async (req) => {
    const rows = await ctx.db
      .select({ product: products, variant: productVariants })
      .from(products)
      .leftJoin(
        productVariants,
        and(eq(productVariants.productId, products.id), eq(productVariants.status, "active")),
      )
      .where(and(eq(products.merchantId, req.auth.merchantId), eq(products.status, "active")))
      .orderBy(asc(products.createdAt), asc(productVariants.sku));

    const byId = new Map<string, Record<string, unknown> & { variants: unknown[] }>();
    for (const { product, variant } of rows) {
      let entry = byId.get(product.id);
      if (!entry) {
        entry = {
          id: product.id,
          title: product.title,
          description: product.description,
          photos: product.photos.map((key) => ctx.storage.publicUrl(key)),
          variants: [],
        };
        byId.set(product.id, entry);
      }
      if (variant) entry.variants.push(serializeVariant(variant));
    }
    return [...byId.values()];
  });

  app.post("/products", { preHandler: [app.authenticate] }, async (req, reply) => {
    const parsed = productInput.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_request", details: parsed.error.issues });
    }
    const { title, description, variants } = parsed.data;

    try {
      const created = await ctx.db.transaction(async (tx) => {
        const [product] = await tx
          .insert(products)
          .values({ merchantId: req.auth.merchantId, title, description: description ?? null })
          .returning();
        if (!product) throw new Error("product insert failed");

        const createdVariants = [];
        for (const v of variants) {
          const [variant] = await tx
            .insert(productVariants)
            .values({
              productId: product.id,
              merchantId: req.auth.merchantId,
              sku: v.sku,
              attrs: v.attrs,
              price: toTiyin(v.price),
            })
            .returning();
          if (!variant) throw new Error("variant insert failed");
          if (v.initialQuantity > 0) {
            await applyStockMovement(tx, {
              merchantId: req.auth.merchantId,
              variantId: variant.id,
              type: "received",
              quantity: v.initialQuantity,
              reason: "initial stock",
              actor: `user:${req.auth.userId}`,
            });
            variant.quantityOnHand = v.initialQuantity;
          }
          createdVariants.push(variant);
        }
        return { product, variants: createdVariants };
      });
      return reply.code(201).send({
        id: created.product.id,
        title: created.product.title,
        variants: created.variants.map(serializeVariant),
      });
    } catch (err) {
      if (isSkuConflict(err)) {
        return reply.code(409).send({ error: "sku_already_exists" });
      }
      throw err;
    }
  });

  app.post("/products/:id/photos", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_id" });

    const [product] = await ctx.db
      .select()
      .from(products)
      .where(and(eq(products.id, params.data.id), eq(products.merchantId, req.auth.merchantId)));
    if (!product) return reply.code(404).send({ error: "not_found" });

    // raw image body (content-type: image/*) — RN uploads via fetch with a blob body
    const contentType = req.headers["content-type"] ?? "application/octet-stream";
    if (!contentType.startsWith("image/")) {
      return reply.code(415).send({ error: "image_expected" });
    }
    const bytes = req.body as Buffer;
    if (!bytes || bytes.length === 0) return reply.code(400).send({ error: "empty_body" });
    if (bytes.length > 5 * 1024 * 1024) return reply.code(413).send({ error: "too_large" });

    const ext = contentType.split("/")[1]?.split(";")[0] ?? "jpg";
    const key = `products/${product.id}/${newId()}.${ext}`;
    await ctx.storage.put(key, new Uint8Array(bytes), contentType);

    await ctx.db
      .update(products)
      .set({ photos: [...product.photos, key] })
      .where(eq(products.id, product.id));
    return { url: ctx.storage.publicUrl(key) };
  });

  app.post("/variants/:id/stock", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = stockInput.safeParse(req.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({ error: "invalid_request" });
    }
    try {
      await ctx.db.transaction(async (tx) => {
        await applyStockMovement(tx, {
          merchantId: req.auth.merchantId,
          variantId: params.data.id,
          type: body.data.type,
          quantity: body.data.quantity,
          reason: body.data.reason ?? "manual",
          actor: `user:${req.auth.userId}`,
        });
      });
    } catch (err) {
      if (err instanceof StockError) return reply.code(422).send({ error: err.message });
      throw err;
    }
    const [variant] = await ctx.db
      .select()
      .from(productVariants)
      .where(eq(productVariants.id, params.data.id));
    return variant ? serializeVariant(variant) : { ok: true };
  });

  app.patch("/products/:id", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = productPatch.safeParse(req.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({ error: "invalid_request" });
    }
    const [product] = await ctx.db
      .select()
      .from(products)
      .where(
        and(
          eq(products.id, params.data.id),
          eq(products.merchantId, req.auth.merchantId),
          eq(products.status, "active"),
        ),
      );
    if (!product) return reply.code(404).send({ error: "not_found" });

    await ctx.db
      .update(products)
      .set({
        ...(body.data.title !== undefined ? { title: body.data.title } : {}),
        ...(body.data.description !== undefined ? { description: body.data.description } : {}),
      })
      .where(eq(products.id, product.id));
    return { ok: true };
  });

  // archive, not delete — order_items/stock_movements reference the variants
  app.delete("/products/:id", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_id" });

    const [product] = await ctx.db
      .select()
      .from(products)
      .where(and(eq(products.id, params.data.id), eq(products.merchantId, req.auth.merchantId)));
    if (!product) return reply.code(404).send({ error: "not_found" });
    if (product.status === "archived") return { ok: true };

    try {
      await ctx.db.transaction(async (tx) => {
        const activeVariants = await tx
          .select()
          .from(productVariants)
          .where(
            and(eq(productVariants.productId, product.id), eq(productVariants.status, "active")),
          )
          .for("update");
        if (activeVariants.some((v) => v.quantityReserved > 0)) {
          throw new StockError("has_reserved_stock");
        }
        await tx
          .update(productVariants)
          .set({ status: "archived" })
          .where(
            and(eq(productVariants.productId, product.id), eq(productVariants.status, "active")),
          );
        await tx.update(products).set({ status: "archived" }).where(eq(products.id, product.id));
      });
    } catch (err) {
      if (err instanceof StockError) return reply.code(409).send({ error: err.message });
      throw err;
    }
    return { ok: true };
  });

  app.patch("/variants/:id", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = variantPatch.safeParse(req.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({ error: "invalid_request" });
    }
    const [variant] = await ctx.db
      .select()
      .from(productVariants)
      .where(
        and(
          eq(productVariants.id, params.data.id),
          eq(productVariants.merchantId, req.auth.merchantId),
          eq(productVariants.status, "active"),
        ),
      );
    if (!variant) return reply.code(404).send({ error: "not_found" });

    try {
      const [updated] = await ctx.db
        .update(productVariants)
        .set({
          ...(body.data.sku !== undefined ? { sku: body.data.sku } : {}),
          ...(body.data.attrs !== undefined ? { attrs: body.data.attrs } : {}),
          ...(body.data.price !== undefined ? { price: toTiyin(body.data.price) } : {}),
          ...(body.data.lowStockThreshold !== undefined
            ? { lowStockThreshold: body.data.lowStockThreshold }
            : {}),
        })
        .where(eq(productVariants.id, variant.id))
        .returning();
      if (!updated) throw new Error("variant update failed");
      return serializeVariant(updated);
    } catch (err) {
      if (isSkuConflict(err)) {
        return reply.code(409).send({ error: "sku_already_exists" });
      }
      throw err;
    }
  });

  app.post("/products/:id/variants", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = variantInput.safeParse(req.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({ error: "invalid_request" });
    }
    const [product] = await ctx.db
      .select()
      .from(products)
      .where(
        and(
          eq(products.id, params.data.id),
          eq(products.merchantId, req.auth.merchantId),
          eq(products.status, "active"),
        ),
      );
    if (!product) return reply.code(404).send({ error: "not_found" });

    const v = body.data;
    try {
      const created = await ctx.db.transaction(async (tx) => {
        const [variant] = await tx
          .insert(productVariants)
          .values({
            productId: product.id,
            merchantId: req.auth.merchantId,
            sku: v.sku,
            attrs: v.attrs,
            price: toTiyin(v.price),
          })
          .returning();
        if (!variant) throw new Error("variant insert failed");
        if (v.initialQuantity > 0) {
          await applyStockMovement(tx, {
            merchantId: req.auth.merchantId,
            variantId: variant.id,
            type: "received",
            quantity: v.initialQuantity,
            reason: "initial stock",
            actor: `user:${req.auth.userId}`,
          });
          variant.quantityOnHand = v.initialQuantity;
        }
        return variant;
      });
      return reply.code(201).send(serializeVariant(created));
    } catch (err) {
      if (isSkuConflict(err)) {
        return reply.code(409).send({ error: "sku_already_exists" });
      }
      throw err;
    }
  });

  // archive, not delete — see DELETE /products/:id
  app.delete("/variants/:id", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_id" });

    const [variant] = await ctx.db
      .select()
      .from(productVariants)
      .where(
        and(
          eq(productVariants.id, params.data.id),
          eq(productVariants.merchantId, req.auth.merchantId),
        ),
      );
    if (!variant) return reply.code(404).send({ error: "not_found" });
    if (variant.status === "archived") return { ok: true };
    if (variant.quantityReserved > 0) {
      return reply.code(409).send({ error: "has_reserved_stock" });
    }

    const [sibling] = await ctx.db
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.productId, variant.productId),
          eq(productVariants.status, "active"),
          ne(productVariants.id, variant.id),
        ),
      )
      .limit(1);
    if (!sibling) return reply.code(409).send({ error: "last_active_variant" });

    await ctx.db
      .update(productVariants)
      .set({ status: "archived" })
      .where(eq(productVariants.id, variant.id));
    return { ok: true };
  });

  app.delete(
    "/products/:id/photos/:index",
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      const params = photoIndexParam.safeParse(req.params);
      if (!params.success) return reply.code(400).send({ error: "invalid_request" });

      const [product] = await ctx.db
        .select()
        .from(products)
        .where(
          and(
            eq(products.id, params.data.id),
            eq(products.merchantId, req.auth.merchantId),
            eq(products.status, "active"),
          ),
        );
      if (!product) return reply.code(404).send({ error: "not_found" });
      if (params.data.index >= product.photos.length) {
        return reply.code(400).send({ error: "invalid_index" });
      }

      // object-storage cleanup deliberately skipped (known issue in CHANGELOG)
      const photos = product.photos.filter((_, i) => i !== params.data.index);
      await ctx.db.update(products).set({ photos }).where(eq(products.id, product.id));
      return { ok: true, photos: photos.map((key) => ctx.storage.publicUrl(key)) };
    },
  );
}

export function serializeVariant(v: typeof productVariants.$inferSelect) {
  return {
    id: v.id,
    sku: v.sku,
    attrs: v.attrs,
    price: v.price.toString(),
    quantityOnHand: v.quantityOnHand,
    quantityReserved: v.quantityReserved,
    lowStockThreshold: v.lowStockThreshold,
    lowStock: v.lowStockThreshold > 0 && v.quantityOnHand <= v.lowStockThreshold,
  };
}
