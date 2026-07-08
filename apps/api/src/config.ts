import { z } from "zod";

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
  MOCKPAY_SIGNING_SECRET: z.string().min(8).default("local-dev-mockpay-secret"),
  PUBLIC_API_URL: z.string().url().default("http://localhost:3100"),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  return parsed.data;
}
