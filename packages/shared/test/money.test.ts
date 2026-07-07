import { describe, expect, test } from "bun:test";
import {
  formatUZS,
  MoneyError,
  multiplyQty,
  sumTiyin,
  tiyinToUzsString,
  toTiyin,
  uzsToTiyin,
} from "../src/money";

describe("uzsToTiyin", () => {
  test("whole UZS", () => {
    expect(uzsToTiyin(1000)).toBe(100_000n);
    expect(uzsToTiyin("250000")).toBe(25_000_000n);
  });
  test("fractional UZS (tiyin)", () => {
    expect(uzsToTiyin("10.5")).toBe(1050n);
    expect(uzsToTiyin("10.55")).toBe(1055n);
  });
  test("negative", () => {
    expect(uzsToTiyin("-3.25")).toBe(-325n);
  });
  test("rejects floats with >2 decimals and garbage", () => {
    expect(() => uzsToTiyin("10.555")).toThrow(MoneyError);
    expect(() => uzsToTiyin("abc")).toThrow(MoneyError);
    expect(() => uzsToTiyin("1e5")).toThrow(MoneyError);
  });
});

describe("tiyinToUzsString / formatUZS", () => {
  test("round-trips", () => {
    expect(tiyinToUzsString(uzsToTiyin("125000.50"))).toBe("125000.50");
    expect(tiyinToUzsString(100_000n)).toBe("1000");
  });
  test("grouped display", () => {
    expect(formatUZS(125_000_000n)).toBe("1 250 000 UZS");
    expect(formatUZS(1055n)).toBe("10.55 UZS");
    expect(formatUZS(-325n)).toBe("-3.25 UZS");
  });
});

describe("arithmetic", () => {
  test("multiplyQty", () => {
    expect(multiplyQty(15_000_00n, 3)).toBe(45_000_00n);
    expect(() => multiplyQty(100n, 1.5)).toThrow(MoneyError);
    expect(() => multiplyQty(100n, -1)).toThrow(MoneyError);
  });
  test("sumTiyin", () => {
    expect(sumTiyin([100n, 200n, 300n])).toBe(600n);
    expect(sumTiyin([])).toBe(0n);
  });
});

describe("toTiyin strict parsing", () => {
  test("accepts bigint, safe int, integer string", () => {
    expect(toTiyin(42n)).toBe(42n);
    expect(toTiyin(42)).toBe(42n);
    expect(toTiyin("42")).toBe(42n);
  });
  test("rejects floats and non-integer strings", () => {
    expect(() => toTiyin(4.2)).toThrow(MoneyError);
    expect(() => toTiyin("4.2")).toThrow(MoneyError);
    expect(() => toTiyin(Number.MAX_SAFE_INTEGER + 1)).toThrow(MoneyError);
  });
});
