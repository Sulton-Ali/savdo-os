import type { FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import { type AppCtx, eventsChannel } from "../context";

/**
 * Realtime gateway: one WS per app session. Events flow workers → Redis pub/sub →
 * here → socket (ARCHITECTURE.md §5). Auth via ?token=<jwt> since RN WebSocket
 * cannot set Authorization headers reliably.
 */
export function registerWsGateway(app: FastifyInstance, ctx: AppCtx): void {
  app.get("/ws", { websocket: true }, (socket, req) => {
    const token = (req.query as Record<string, string | undefined>).token;
    let auth: { merchantId: string; userId: string };
    try {
      auth = app.jwt.verify<{ merchantId: string; userId: string }>(token ?? "");
    } catch {
      socket.close(4401, "unauthorized");
      return;
    }

    const sub = new Redis(ctx.config.REDIS_URL);
    void sub.subscribe(eventsChannel(auth.merchantId));
    sub.on("message", (_channel, message) => {
      socket.send(message);
    });

    socket.on("close", () => {
      void sub.quit();
    });
  });
}
