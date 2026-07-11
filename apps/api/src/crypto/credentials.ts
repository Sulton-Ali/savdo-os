import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * AES-256-GCM credential encryption (ADR-007). Ciphertext format:
 *   `v1.<iv_b64url>.<tag_b64url>.<ciphertext_b64url>`
 * Key is 32 raw bytes (from base64 `ENCRYPTION_KEY`).
 */

const DEV_FALLBACK_KEY = Buffer.from("local-dev-encryption-key!!32byte"); // exactly 32 bytes

export function resolveEncryptionKey(envKey: string | undefined, nodeEnv: string): Buffer {
  if (envKey && envKey.length > 0) {
    const key = Buffer.from(envKey, "base64");
    if (key.length !== 32) {
      throw new Error("ENCRYPTION_KEY must be base64 that decodes to exactly 32 bytes");
    }
    return key;
  }
  if (nodeEnv === "production") {
    throw new Error("ENCRYPTION_KEY is required in production");
  }
  return DEV_FALLBACK_KEY;
}

export function encryptCredential(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${b64url(iv)}.${b64url(tag)}.${b64url(encrypted)}`;
}

export function decryptCredential(blob: string, key: Buffer): string {
  const parts = blob.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("unsupported credential ciphertext format");
  }
  const [, ivB, tagB, dataB] = parts as [string, string, string, string];
  const iv = b64urlDecode(ivB);
  const tag = b64urlDecode(tagB);
  const data = b64urlDecode(dataB);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

/** Constant-time string compare; unequal lengths are not equal (no length leak via crypto). */
export function timingSafeEqualString(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function b64urlDecode(s: string): Buffer {
  return Buffer.from(s, "base64url");
}

/** Random per-channel Telegram webhook secret_token (Telegram allows 1–256 chars). */
export function randomWebhookSecret(): string {
  return randomBytes(24).toString("base64url");
}

/** Short pairing code for Mode B deep links (URL-safe, ~8 chars). */
export function randomPairingCode(): string {
  return randomBytes(6).toString("base64url");
}
