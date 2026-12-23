import { createServer } from "./server.js";

const port = Number(process.env.PORT ?? 2567);
const webPort = Number(process.env.WEB_PORT ?? 5173);
const origins = (process.env.ALLOWED_ORIGINS || `http://localhost:${webPort}`)
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const gameServer = createServer({ origins });
await gameServer.listen(port);
console.log(`[server] office listening on :${port}`);

const shutdown = (): void => {
  void gameServer
    .gracefullyShutdown(false)
    .catch(() => undefined)
    .finally(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
