import { describe, expect, test } from "bun:test";
import {
  assertTransition,
  canTransition,
  IllegalOrderTransitionError,
  ORDER_STATUSES,
  type OrderStatus,
  TERMINAL_STATUSES,
} from "../src/order-status";

describe("order state machine", () => {
  test("happy path: draft → awaiting_payment → paid → dispatched → delivered", () => {
    const path: OrderStatus[] = ["draft", "awaiting_payment", "paid", "dispatched", "delivered"];
    for (let i = 0; i < path.length - 1; i++) {
      const from = path[i] as OrderStatus;
      const to = path[i + 1] as OrderStatus;
      expect(assertTransition(from, to)).toBe(to);
    }
  });

  test("invoice cancelled: awaiting_payment → draft", () => {
    expect(canTransition("awaiting_payment", "draft")).toBe(true);
  });

  test("illegal jumps throw", () => {
    expect(() => assertTransition("draft", "paid")).toThrow(IllegalOrderTransitionError);
    expect(() => assertTransition("draft", "delivered")).toThrow(IllegalOrderTransitionError);
    expect(() => assertTransition("paid", "awaiting_payment")).toThrow(IllegalOrderTransitionError);
  });

  test("terminal statuses allow nothing", () => {
    for (const terminal of TERMINAL_STATUSES) {
      for (const to of ORDER_STATUSES) {
        expect(canTransition(terminal, to)).toBe(false);
      }
    }
  });

  test("self-transitions are illegal", () => {
    for (const s of ORDER_STATUSES) {
      expect(canTransition(s, s)).toBe(false);
    }
  });
});
