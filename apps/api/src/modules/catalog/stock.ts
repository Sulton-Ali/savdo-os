import { productVariants, stockMovements } from "@savdo/db";
import { and, eq } from "drizzle-orm";

/**
 * The stock ledger (DATA-MODEL.md): every quantity change is an append-only
 * stock_movements row; the materialized quantity columns on product_variants are
 * updated HERE, in the same transaction — never anywhere else.
 *
 * Movement semantics (quantity is always positive except `adjusted`, which is signed):
 *   received  → on_hand += qty
 *   reserved  → on_hand -= qty, reserved += qty   (draft order holds stock)
 *   released  → on_hand += qty, reserved -= qty   (cancel / expiry)
 *   sold      → reserved -= qty                    (payment confirmed)
 *   adjusted  → on_hand += qty (signed)            (manual correction)
 */

export type StockMovementInput = {
  merchantId: string;
  variantId: string;
  type: "received" | "reserved" | "released" | "sold" | "adjusted";
  quantity: number;
  orderId?: string;
  reason?: string;
  actor?: string;
};

export class StockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StockError";
  }
}

// drizzle transaction type is structural; any Db-compatible executor works
type Tx = Parameters<Parameters<import("@savdo/db").Db["transaction"]>[0]>[0];

export async function applyStockMovement(tx: Tx, input: StockMovementInput): Promise<void> {
  if (!Number.isInteger(input.quantity)) throw new StockError("quantity must be an integer");
  if (input.type !== "adjusted" && input.quantity <= 0) {
    throw new StockError(`${input.type} movements require a positive quantity`);
  }

  // lock the variant row — concurrent reservations must serialize
  const [variant] = await tx
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.id, input.variantId),
        eq(productVariants.merchantId, input.merchantId),
      ),
    )
    .for("update");
  if (!variant) throw new StockError("variant not found");

  let onHand = variant.quantityOnHand;
  let reserved = variant.quantityReserved;
  switch (input.type) {
    case "received":
      onHand += input.quantity;
      break;
    case "reserved":
      onHand -= input.quantity;
      reserved += input.quantity;
      break;
    case "released":
      onHand += input.quantity;
      reserved -= input.quantity;
      break;
    case "sold":
      reserved -= input.quantity;
      break;
    case "adjusted":
      onHand += input.quantity;
      break;
  }
  if (onHand < 0) throw new StockError(`insufficient stock for ${variant.sku}`);
  if (reserved < 0) throw new StockError(`reservation underflow for ${variant.sku}`);

  await tx.insert(stockMovements).values({
    merchantId: input.merchantId,
    variantId: input.variantId,
    type: input.type,
    quantity: input.quantity,
    orderId: input.orderId ?? null,
    reason: input.reason ?? null,
    actor: input.actor ?? null,
  });
  await tx
    .update(productVariants)
    .set({ quantityOnHand: onHand, quantityReserved: reserved })
    .where(eq(productVariants.id, input.variantId));
}
