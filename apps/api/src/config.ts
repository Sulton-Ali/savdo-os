import { z } from "zod";
import { resolveEncryptionKey } from "./crypto/credentials";

/** .env schema — validated at boot; the process refuses to start on invalid config. */
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().url().default("postgres://savdo:savdo_local@localhost:5433/savdoos"),
  REDIS_URL: z.string().url().default("redis://localhost:6380"),
  API_PORT: z.coerce.number().int().default(3100),
  API_HOST: z.string().default("0.0.0.0"),
  JWT_SECRET: z.string().min(16).default("local-dev-jwt-secret-CHANGE-IN-PROD"),
  S3_ENDPOINT: z.string().url().default("http://localhost:9100"),
  S3_ACCESS_KEY: z.string().default("savdo"),
  S3_SECRET_KEY: z.string().default("savdo_local_minio"),
  S3_BUCKET: z.string().default("savdoos-media"),
  S3_PUBLIC_URL: z.string().url().default("http://localhost:9100/savdoos-media"),
  TELEGRAM_API_BASE: z.string().url().default("http://localhost:3010"),
  TELEGRAM_WEBHOOK_SECRET: z.string().min(8).default("local-dev-telegram-secret"),
  // Mode B platform bot — empty locally unless testing pairing against the mock
  PLATFORM_TELEGRAM_BOT_TOKEN: z.string().default(""),
  PLATFORM_TELEGRAM_WEBHOOK_SECRET: z.string().default(""),
  // base64 → 32 bytes; required in production (see resolveEncryptionKey)
  ENCRYPTION_KEY: z.string().optional(),
  MOCKPAY_SIGNING_SECRET: z.string().min(8).default("local-dev-mockpay-secret"),
  // Explicit MockPay gate: staging runs NODE_ENV=production but still needs mock payments
  // until a real provider ships. Unset → preserves the old NODE_ENV !== "production" rule.
  MOCKPAY_ENABLED: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  PUBLIC_API_URL: z.string().url().default("http://localhost:3100"),
});

export type Config = z.infer<typeof envSchema> & {
  /** Resolved 32-byte AES key for credentials at rest. */
  encryptionKey: Buffer;
};

/** MockPay gate: explicit MOCKPAY_ENABLED wins; otherwise disabled only in production. */
export function isMockPayEnabled(config: Config): boolean {
  return config.MOCKPAY_ENABLED ?? config.NODE_ENV !== "production";
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  const data = parsed.data;
  let encryptionKey: Buffer;
  try {
    encryptionKey = resolveEncryptionKey(data.ENCRYPTION_KEY, data.NODE_ENV);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
  return { ...data, encryptionKey };
}
