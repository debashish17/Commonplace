// Run from the repo root with Node 22. Keep dev auth and demo data on loopback.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseEnv } from "node:util";
import { URL, fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const root = new URL("../", import.meta.url);
const serverRequire = createRequire(new URL("apps/server/package.json", root));
const webRequire = createRequire(new URL("apps/web/package.json", root));
const config = parseEnv(readFileSync(new URL(".env.local", root), "utf8"));
for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"]) {
  if (!config[key]) throw new Error("Missing " + key);
}
const { register } = await import(pathToFileURL(serverRequire.resolve("tsx/esm/api")).href);
register();
const { loadEnv } = await import("../apps/server/src/env.ts");
const { buildDeps } = await import("../apps/server/src/deps.ts");
const { OfficeRoom } = await import("../apps/server/src/room/office.room.ts");
const { createServer } = await import("../apps/server/src/server.ts");
const host = "127.0.0.1";
const env = loadEnv({
  PORT: "2594", AUTH_MODE: "dev", V2_ENABLED: "1", WS_PING_RELAXED: "1",
  ALLOWED_ORIGINS: "http://127.0.0.1:5194",
  LIVEKIT_URL: config.LIVEKIT_URL,
  LIVEKIT_API_KEY: config.LIVEKIT_API_KEY,
  LIVEKIT_API_SECRET: config.LIVEKIT_API_SECRET,
  LLM_MODEL: "muse-ember-1.1",
  LLM_API_KEY: config.LLM_MODEL === "muse-ember-1.1" ? config.LLM_API_KEY : "",
});
const deps = buildDeps(env);
OfficeRoom.verifier = deps.auth;
OfficeRoom.chatPersist = deps.chat;
const api = createServer(deps);
await api.listen(env.PORT, host);
process.env.VITE_SERVER_URL = "http://127.0.0.1:2594";
process.env.VITE_API = "http";
const { createServer: createVite } = await import(pathToFileURL(webRequire.resolve("vite")).href);
const web = await createVite({
  root: fileURLToPath(new URL("apps/web/", root)),
  server: { host, port: 5194, strictPort: true, open: false },
});
await web.listen();
web.printUrls();
