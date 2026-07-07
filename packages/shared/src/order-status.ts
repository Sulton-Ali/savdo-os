/**
 * Order lifecycle state machine (ARCHITECTURE.md §4.3: state machines, not booleans).
 * Transitions are validated here, centrally; every performed transition must also
 * write an order_events audit row (enforced by the orders module, tested by QA).
 */

export const ORDER_STATUSES = [
  "draft",
  "awaiting_payment",
  "paid",
  "dispatched",
  "delivered",
  "cancelled",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  draft: ["awaiting_payment", "cancelled"],
  // back to draft when an invoice is cancelled/expired before payment
  awaiting_payment: ["paid", "draft", "cancelled"],
  // paid → cancelled is the manual refund path (refunds recorded as status only in v1)
  paid: ["dispatched", "cancelled"],
  dispatched: ["delivered", "cancelled"],
  delivered: [],
  cancelled: [],
};

export type OrderActor = "seller" | "system" | `webhook:${string}`;

export class IllegalOrderTransitionError extends Error {
  constructor(
    public readonly from: OrderStatus,
    public readonly to: OrderStatus,
  ) {
    super(`Illegal order transition: ${from} → ${to}`);
    this.name = "IllegalOrderTransitionError";
  }
}

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Validates and returns the target status; throws IllegalOrderTransitionError otherwise. */
export function assertTransition(from: OrderStatus, to: OrderStatus): OrderStatus {
  if (!canTransition(from, to)) throw new IllegalOrderTransitionError(from, to);
  return to;
}

/** Statuses in which stock is held as `reserved` for the order. */
export const RESERVING_STATUSES: readonly OrderStatus[] = ["draft", "awaiting_payment"];

/** Terminal statuses — no further transitions possible. */
export const TERMINAL_STATUSES: readonly OrderStatus[] = ["delivered", "cancelled"];
