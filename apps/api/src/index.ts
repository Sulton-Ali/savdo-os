import { buildApp } from "./app";
import { loadConfig } from "./config";
import { createContext } from "./context";
import { startWorkers } from "./workers";

const config = loadConfig();
const ctx = createContext(config);
const app = await buildApp(ctx);
const workers = startWorkers(ctx);

await app.listen({ port: config.API_PORT, host: config.API_HOST });
console.log(`SavdoOS API listening on :${config.API_PORT}`);

async function shutdown() {
  await Promise.allSettled([
    app.close(),
    ...workers.map((w) => w.close()),
    ctx.queues.telegramIngest.close(),
    ctx.queues.outbound.close(),
  ]);
  await Promise.allSettled([ctx.pub.quit(), ctx.closeDb()]);
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
