import cors from "@fastify/cors";
import formbody from "@fastify/formbody";
import jwt from "@fastify/jwt";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import type { AppCtx } from "./context";
import { registerAuthRoutes } from "./modules/auth/routes";
import { registerCatalogRoutes } from "./modules/catalog/routes";
import { registerInboxRoutes } from "./modules/inbox/routes";
import { registerOrderRoutes } from "./modules/orders/routes";
import { registerPaymentRoutes } from "./modules/payments/routes";
import { registerWebhookRoutes } from "./routes/webhooks";
import { registerWsGateway } from "./ws/gateway";

export interface AuthClaims {
  merchantId: string;
  userId: string;
}

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    auth: AuthClaims;
  }
}

export async function buildApp(ctx: AppCtx): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: "info" } });

  await app.register(cors, { origin: true });
  await app.register(formbody); // mock-checkout form posts
  await app.register(jwt, { secret: ctx.config.JWT_SECRET });
  await app.register(websocket);

  app.decorate("authenticate", async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const claims = await req.jwtVerify<AuthClaims>();
      req.auth = { merchantId: claims.merchantId, userId: claims.userId };
    } catch {
      await reply.code(401).send({ error: "unauthorized" });
    }
  });

  // raw buffer parser for photo uploads (POST /products/:id/photos with image/* body)
  app.addContentTypeParser(/^image\//, { parseAs: "buffer" }, (_req, body, done) => {
    done(null, body);
  });

  app.get("/health", async () => ({ ok: true, service: "savdoos-api" }));

  registerAuthRoutes(app, ctx);
  registerInboxRoutes(app, ctx);
  registerCatalogRoutes(app, ctx);
  registerOrderRoutes(app, ctx);
  registerPaymentRoutes(app, ctx);
  registerWebhookRoutes(app, ctx);
  registerWsGateway(app, ctx);

  return app;
}
