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
const { accessFromEnv, demoSignIn, tokenVerifier } = await import("./access/supabase.js");
OfficeRoom.liveKit = liveKitFromEnv();
const access = accessFromEnv();
OfficeRoom.access = access.config;
const { llmFromEnv } = await import("./llm/openai.js");
const llm = llmFromEnv();
OfficeRoom.meetings = access.sql ? { sql: access.sql, llm } : null;
const { embedderFromEnv } = await import("./ask/embed.js");
const { askHandler } = await import("./ask/http.js");
const embedder = embedderFromEnv();
const { coworker } = await import("./agent/http.js");
const ada = access.sql && access.supabase ? coworker({ sql: access.sql, llm, embedder }, tokenVerifier(access.supabase.url), access.supabase) : null;
const ask = access.sql && access.supabase ? askHandler({ sql: access.sql, llm, embedder }, tokenVerifier(access.supabase.url), access.sql) : null;
if (!access.supabase && !access.config.allowNameJoin) throw new Error("No sign-in configured: set SUPABASE_URL, SUPABASE_ANON_KEY and DATABASE_URL");

const gameServer = createServer({ origins, ai: llm.name === "fixture" ? "fixture" : "model", ask, coworker: ada, signIn: Boolean(access.supabase), demo: access.supabase ? demoSignIn(access.supabase) : null });
await gameServer.listen(port);
if (access.sql) {
  const { syncBrain } = await import("./brain/writer.js");
  void syncBrain(access.sql).catch(() => console.warn("[brain] could not update the brain"));
}
const signIn = access.supabase ? "Supabase" : "off";
console.log(`[server] office listening on :${port} (call media: ${OfficeRoom.liveKit ? "LiveKit" : "off"}; sign-in: ${signIn}; name joins: ${access.config.allowNameJoin ? "dev only" : "off"}; AI: ${llm.name}; search: ${embedder.model})`);

const shutdown = (): void => {
  void gameServer
    .gracefullyShutdown(false)
    .catch(() => undefined)
    .then(() => access.close())
    .finally(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
