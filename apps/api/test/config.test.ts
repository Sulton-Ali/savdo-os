import { describe, expect, test } from "bun:test";
import { isMockPayEnabled, loadConfig } from "../src/config";

const validKey = Buffer.alloc(32, 1).toString("base64");
const baseEnv = {
  NODE_ENV: "development",
  ENCRYPTION_KEY: validKey,
} as NodeJS.ProcessEnv;

describe("MOCKPAY_ENABLED gate", () => {
  test("defaults on outside production", () => {
    const config = loadConfig({ ...baseEnv });
    expect(isMockPayEnabled(config)).toBe(true);
  });

  test("defaults off in production", () => {
    const config = loadConfig({ ...baseEnv, NODE_ENV: "production" });
    expect(isMockPayEnabled(config)).toBe(false);
  });

  test("explicit true overrides production (staging case)", () => {
    const config = loadConfig({
      ...baseEnv,
      NODE_ENV: "production",
      MOCKPAY_ENABLED: "true",
    });
    expect(isMockPayEnabled(config)).toBe(true);
  });

  test("explicit false overrides development", () => {
    const config = loadConfig({ ...baseEnv, MOCKPAY_ENABLED: "false" });
    expect(isMockPayEnabled(config)).toBe(false);
  });
});
