import { buildDeps } from "./deps.js";
import { loadEnv } from "./env.js";
import { startIndexingPoller } from "./indexing/poller.js";
import { OfficeRoom } from "./room/office.room.js";
import { createServer } from "./server.js";

try {
  const env = loadEnv();
  const deps = buildDeps(env);
  OfficeRoom.verifier = deps.auth;
  OfficeRoom.chatPersist = deps.chat;
  const gameServer = createServer(deps);
  await gameServer.listen(env.PORT);
  // Durable indexing: bounded in-process worker, only under the V2 flag
  // with Postgres. Approvals enqueue jobs transactionally either way.
  const poller = deps.v2Enabled ? startIndexingPoller(deps) : undefined;
  console.log(`[server] office listening on :${env.PORT} (auth=${env.AUTH_MODE})`);
  const shutdown = (): void => {
    poller?.stop();
    void gameServer.gracefullyShutdown(false).catch(() => undefined).finally(() => process.exit(0));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
} catch (err) {
  // loadEnv names variables, never values, so this is safe to print.
  console.error(`[server] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
