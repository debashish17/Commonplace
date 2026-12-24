import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "./server.js";

// Settings from the repo root's .env.local (never committed). Values are never printed.
const envFile = fileURLToPath(new URL("../../../.env.local", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const port = Number(process.env.PORT ?? 2567);
const webPort = Number(process.env.WEB_PORT ?? 5173);
const origins = (process.env.ALLOWED_ORIGINS || `http://localhost:${webPort}`)
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const { OfficeRoom } = await import("./room/office.room.js");
const { liveKitFromEnv } = await import("./calls/livekit.js");
OfficeRoom.liveKit = liveKitFromEnv();

const gameServer = createServer({ origins });
await gameServer.listen(port);
console.log(`[server] office listening on :${port} (call media: ${OfficeRoom.liveKit ? "LiveKit" : "off"})`);

const shutdown = (): void => {
  void gameServer
    .gracefullyShutdown(false)
    .catch(() => undefined)
    .finally(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
