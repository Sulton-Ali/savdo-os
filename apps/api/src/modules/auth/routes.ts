import { merchantUsers } from "@savdo/db";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppCtx } from "../../context";

const loginSchema = z.object({
  phone: z.string().min(9),
  password: z.string().min(4),
});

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
}
