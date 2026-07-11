import { merchants, merchantUsers } from "@savdo/db";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppCtx } from "../../context";

const loginSchema = z.object({
  phone: z.string().min(9).max(20),
  password: z.string().min(4),
});

/**
 * Self-serve registration (M5). OTP seam: when an SMS gateway lands, verify a code
 * here before hashing the password — the request shape already carries phone as the
 * identity key. No OTP yet (business-track dependency).
 */
const registerSchema = z.object({
  phone: z.string().min(9).max(20),
  password: z.string().min(6).max(128),
  shopName: z.string().min(2).max(120),
  displayName: z.string().min(1).max(120).optional(),
});

const REGISTER_LIMIT_PER_HOUR = 10;

async function allowRegister(ctx: AppCtx, ip: string): Promise<boolean> {
  const key = `ratelimit:register:${ip}`;
  const n = await ctx.pub.incr(key);
  if (n === 1) await ctx.pub.expire(key, 3600);
  return n <= REGISTER_LIMIT_PER_HOUR;
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.post("/auth/login", async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_request" });

    const [user] = await ctx.db
      .select()
      .from(merchantUsers)
      .where(eq(merchantUsers.phone, parsed.data.phone));
    // uniform failure response — do not reveal whether the phone exists
    if (!user || !(await Bun.password.verify(parsed.data.password, user.passwordHash))) {
      return reply.code(401).send({ error: "invalid_credentials" });
    }

    const token = app.jwt.sign(
      { merchantId: user.merchantId, userId: user.id },
      { expiresIn: "30d" },
    );
    return {
      token,
      user: { id: user.id, displayName: user.displayName, merchantId: user.merchantId },
    };
  });

  app.post("/auth/register", async (req, reply) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_request" });

    const ip = req.ip || "unknown";
    if (!(await allowRegister(ctx, ip))) {
      return reply.code(429).send({ error: "rate_limited" });
    }

    const phone = parsed.data.phone.trim();
    const [existing] = await ctx.db
      .select({ id: merchantUsers.id })
      .from(merchantUsers)
      .where(eq(merchantUsers.phone, phone));
    if (existing) {
      return reply.code(409).send({ error: "phone_taken" });
    }

    const passwordHash = await Bun.password.hash(parsed.data.password);
    const displayName = parsed.data.displayName?.trim() || parsed.data.shopName.trim();

    const created = await ctx.db.transaction(async (tx) => {
      const [merchant] = await tx
        .insert(merchants)
        .values({
          name: parsed.data.shopName.trim(),
          phone,
          defaultLocale: "uz",
        })
        .returning();
      if (!merchant) throw new Error("merchant insert failed");

      const [user] = await tx
        .insert(merchantUsers)
        .values({
          merchantId: merchant.id,
          phone,
          displayName,
          role: "owner",
          passwordHash,
        })
        .returning();
      if (!user) throw new Error("user insert failed");
      return { merchant, user };
    });

    const token = app.jwt.sign(
      { merchantId: created.user.merchantId, userId: created.user.id },
      { expiresIn: "30d" },
    );
    return reply.code(201).send({
      token,
      user: {
        id: created.user.id,
        displayName: created.user.displayName,
        merchantId: created.user.merchantId,
      },
    });
  });
}
