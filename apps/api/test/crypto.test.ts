import { describe, expect, test } from "bun:test";
import {
  decryptCredential,
  encryptCredential,
  resolveEncryptionKey,
  timingSafeEqualString,
} from "../src/crypto/credentials";

describe("credential encryption", () => {
  const key = resolveEncryptionKey(undefined, "test");

  test("round-trips a bot token", () => {
    const token = "123456:ABC-DEF_secret-token";
    const blob = encryptCredential(token, key);
    expect(blob.startsWith("v1.")).toBe(true);
    expect(decryptCredential(blob, key)).toBe(token);
  });

  test("different IVs each encrypt", () => {
    const a = encryptCredential("same", key);
    const b = encryptCredential("same", key);
    expect(a).not.toBe(b);
  });

  test("rejects wrong key", () => {
    const blob = encryptCredential("tok", key);
    const other = Buffer.alloc(32, 7);
    expect(() => decryptCredential(blob, other)).toThrow();
  });

  test("production requires ENCRYPTION_KEY", () => {
    expect(() => resolveEncryptionKey(undefined, "production")).toThrow(/ENCRYPTION_KEY/);
  });

  test("ENCRYPTION_KEY must decode to 32 bytes", () => {
    expect(() =>
      resolveEncryptionKey(Buffer.from("short").toString("base64"), "development"),
    ).toThrow(/32 bytes/);
  });
});

describe("timingSafeEqualString", () => {
  test("equal strings", () => {
    expect(timingSafeEqualString("abc", "abc")).toBe(true);
  });
  test("unequal strings", () => {
    expect(timingSafeEqualString("abc", "abd")).toBe(false);
    expect(timingSafeEqualString("abc", "ab")).toBe(false);
  });
});
