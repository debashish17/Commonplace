import { existsSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

// Settings from the repo root's .env.local (never committed). Values are never printed. The
// modules that read them are imported after this.
const envFile = fileURLToPath(new URL("../../../.env.local", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { createServer } = await import("./server.js");
const { visitorNotes } = await import("./notes.js");
const { operatorDesk } = await import("./operator.js");
const { OfficeRoom } = await import("./room/office.room.js");
const { liveKitFromEnv } = await import("./calls/livekit.js");
const { accessFromEnv, demoSignIn, nameOwner, personLookup, tokenVerifier } = await import("./access/supabase.js");
const { homeOffice, isDemo } = await import("./access/offices.js");
const { DemoCopies } = await import("./demo/copies.js");
const { demoDoor } = await import("./demo/door.js");
const { databaseChat } = await import("./chat/store.js");
const { officeZone } = await import("./clock.js");
const { llmFromEnv } = await import("./llm/openai.js");
const { isFixture } = await import("./llm/llm.js");
const { AiMeter } = await import("./llm/usage.js");
const { embedderFromEnv } = await import("./ask/embed.js");
const { faultOf, refreshSearch } = await import("./ask/pipeline.js");
const { officeApi } = await import("./agent/http.js");
const { Drafts } = await import("./meetings/drafts.js");
const { processMeeting } = await import("./meetings/pipeline.js");
const { MeetingQueue } = await import("./meetings/queue.js");

/** `pnpm dev` passes --dev; everything else is treated as a server other people can reach. */
const dev = process.argv.includes("--dev");
const port = Number(process.env.PORT ?? 2567);
const webPort = Number(process.env.WEB_PORT ?? 5173);
const origins = (process.env.ALLOWED_ORIGINS || `http://localhost:${webPort}`)
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const access = accessFromEnv(process.env, dev);
if (!access.supabase && !access.config.allowNameJoin) throw new Error("No sign-in configured: set SUPABASE_URL, SUPABASE_ANON_KEY and DATABASE_URL");
const { sql, supabase } = access;
const owner = sql ? await nameOwner(sql, process.env.OWNER_EMAIL).catch((e: unknown) => {
  if (!dev) throw e;
  console.warn("[access] the database does not answer:", faultOf(e));
}) : "owned";
const home = sql ? await homeOffice(sql).catch((e: unknown) => {
  if (!dev) throw e;
  return undefined;
}) : undefined;
if (owner === "nobody" && !dev) {
  throw new Error("This office has no owner yet, and the first visitor would become it: set OWNER_EMAIL to the address of the person who will own it");
}

// The secret behind every demo account: with it, a visitor could make the password of another's.
const secret = supabase?.demoPassword;
if (secret && !dev && secret.length < 16) throw new Error("DEMO_PASSWORD is the secret behind the demo's accounts: use at least 16 random characters, or leave it out to switch the demo off");
const copies = sql && secret ? new DemoCopies(sql, secret) : null;

const llm = llmFromEnv();
const embedder = embedderFromEnv();
const meter = new AiMeter(sql, llm);
const drafts = sql ? new Drafts(sql) : null;
const meetings = sql
  ? new MeetingQueue(async (rec, last) => {
      const office = { id: rec.office, demo: await isDemo(sql, rec.office) };
      return (await meter.use(null, "meeting", (model) => processMeeting(rec, { sql, llm: model }, undefined, last), (r) => r.by, office)).out;
    }, drafts)
  : null;
OfficeRoom.liveKit = liveKitFromEnv();
OfficeRoom.access = { ...access.config, home };
OfficeRoom.services = { sql, chat: sql ? (office) => databaseChat(sql, office) : null, meetings, journal: drafts, copies };

const gameServer = createServer({
  origins,
  ai: isFixture(llm) ? "fixture" : "model",
  api: sql && supabase ? officeApi({ sql, embedder }, meter, tokenVerifier(supabase.url), supabase, (office) => OfficeRoom.recordsChanged(office)) : null,
  signIn: Boolean(supabase),
  demo: copies && access.config.verify ? demoDoor(copies, access.config.verify, (office) => OfficeRoom.hereIn(office)) : null,
  people: supabase && dev ? demoSignIn(supabase) : null,
  notes: sql && supabase ? visitorNotes(sql, tokenVerifier(supabase.url)) : null,
  operator: sql && supabase ? { desk: operatorDesk(sql), verify: tokenVerifier(supabase.url) } : null,
  database: sql ? () => sql`select 1` : null,
  proxies: Number(process.env.TRUST_PROXY ?? 0) || 0,
  connector: sql && supabase ? {
    sql, embedder, verify: tokenVerifier(supabase.url), person: personLookup(sql), supabaseUrl: supabase.url, publicUrl: process.env.PUBLIC_SERVER_URL || undefined,
    whosIn: (office) => OfficeRoom.whosIn(office),
    callLive: (office, callId) => OfficeRoom.callLive(office, callId),
    post: (office, from, channel, text, via) => OfficeRoom.postFor(office, from, channel, text, via),
    changed: (office) => OfficeRoom.recordsChanged(office),
  } : null,
});

// Meetings a crash or a restart cut off, before a new call can start.
const unfinished = (await meetings?.recover().catch((e: unknown) => console.warn("[meetings] could not look for unfinished meetings:", faultOf(e)))) ?? 0;
if (unfinished) console.log(`[meetings] writing the notes of ${unfinished} meeting${unfinished === 1 ? "" : "s"} the last stop cut off`);

await gameServer.listen(port);
if (sql) {
  if (home) void refreshSearch({ sql, embedder }, home);
  // The database says when somebody's role, team or rooms change; the timer covers a missed word.
  sql.listen("office_access", () => OfficeRoom.accessChanged()).catch(() => console.warn("[access] changes to people reach the office within a minute, not at once"));
  setInterval(() => OfficeRoom.accessChanged(), 60_000).unref();
}
if (copies) {
  const sweep = () => void copies.sweep().catch((e: unknown) => console.warn("[demo] could not clear away the demos that ended:", faultOf(e)));
  sweep();
  setInterval(sweep, 60_000).unref();
}
console.log(`[server] office listening on :${port} (call media: ${OfficeRoom.liveKit ? "LiveKit" : "off"}; sign-in: ${supabase ? "Supabase" : "off"}; name joins: ${access.config.allowNameJoin ? "on, for development" : "off"}; demo: ${copies ? "on" : "off"}; AI: ${llm.name}; search: ${embedder.model}; time zone: ${officeZone()})`);

let stopping = false;
const shutdown = (): void => {
  if (stopping) return;
  stopping = true;
  void gameServer
    .gracefullyShutdown(false)
    .catch(() => undefined)
    // Notes being written get a moment; what is not done by then is in the database for next time.
    .then(() => Promise.race([meetings?.close(), wait(8_000)]))
    .then(() => access.close())
    .finally(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
