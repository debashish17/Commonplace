import { matchMaker, Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import express, { type Response } from "express";
import { AgentRequest, AskRequest, CHAT_MAX, DemoFriendsRequest, DemoJoinRequest, DemoSessionRequest, IngestRequest, SummaryRequest, VisitorNote, SiteEvent, OperatorNewOffice, OperatorDeleteOffice, OperatorNoteDone, type AuthConfig, type MyRequest, type DemoKey, type DemoSession } from "@office/shared";
import type { OfficeApi } from "./agent/http.js";
import { AskError } from "./ask/http.js";
import { faultOf } from "./ask/pipeline.js";
import { connectorRoutes, type ConnectorOptions } from "./connector/http.js";
import type { DemoDoor } from "./demo/door.js";
import { RateLimit } from "./limits.js";
import { OperatorRefusal, type OperatorDesk } from "./operator.js";
import { OfficeRoom } from "./room/office.room.js";

export type ServerOptions = {
  /** Origins allowed to call the HTTP API; the first is the fallback. */
  origins: string[];
  /** The public demo: a copy of the demo office for each visitor. Absent: it is not offered. */
  demo?: DemoDoor | null;
  /** Development (M3): signs in as one of the four people seeded into the team's own office. */
  people?: ((key: DemoKey) => Promise<DemoSession>) | null;
  /** Whether this server checks Supabase sign-ins (the web shows its sign-in screen). */
  signIn?: boolean;
  /** Which AI answers: the offline fixture or a model (never which one, or any key). Tests check it. */
  ai?: "fixture" | "model";
  /** What signed-in people may ask over HTTP (agent/http.ts). Absent: those routes answer 503. */
  api?: OfficeApi | null;
  /** M12: Commonplace as a connector in Claude and ChatGPT, at /mcp. Absent: not offered. */
  connector?: ConnectorOptions | null;
  /**
   * What visitors send the developer (POST /notes), and a signed-in person's own request for an
   * office (GET /notes/mine). `who` reads a sign-in: its person and their address. Absent: 503.
   */
  notes?: {
    keep: (note: VisitorNote, from: { personId: string } | null) => Promise<void>;
    mine: (personId: string) => Promise<MyRequest>;
    who: (token: string) => Promise<{ personId: string; email: string } | null>;
  } | null;
  /** The operator's page (/operator) and the site's counts (POST /events). `verify` reads a sign-in. Absent: 503. */
  operator?: { desk: OperatorDesk; verify: (token: string) => Promise<{ userId: string; clientId?: string }> } | null;
  /** Whether the database answers, for /health and /ready. Absent: there is none to ask. */
  database?: (() => Promise<unknown>) | null;
  /** How many proxies stand in front, so that limits count visitors and not the proxy. */
  proxies?: number;
};

type Parsed<T> = { success: true; data: T } | { success: false };
type Check<T> = (body: unknown) => Parsed<T>;
const nothing: Check<null> = () => ({ success: true, data: null });

/** Send what the work gives, or say plainly what went wrong (and `broke` hears of it). */
function answer(res: Response, path: string, work: Promise<unknown>, broke: (path: string, fault: string) => void): void {
  work.then(
    (out) => res.json(out),
    (e: unknown) => {
      if (e instanceof AskError) return void res.status(e.status).json({ error: e.message });
      console.warn(`[http] ${path} failed:`, faultOf(e));
      broke(path, faultOf(e));
      res.status(500).json({ error: "that did not work right now: try again" });
    },
  );
}

/**
 * The socket every browser talks over. The library's own limit is 4 KB a message, and anything over
 * it closes the connection: the longest chat message (CHAT_MAX characters, up to 3 bytes each in
 * Hindi or Chinese) is 6 KB, so that limit cut people off mid-sentence. Room for it, and still a limit.
 */
export const MAX_MESSAGE_BYTES = Math.max(16 * 1024, CHAT_MAX * 3 + 1024);
export const officeTransport = (): WebSocketTransport => new WebSocketTransport({ maxPayload: MAX_MESSAGE_BYTES });

const CHECK_EVERY = 10_000, CHECK_WAIT = 3_000;
/** Asks the database whether it is there, at most every ten seconds however often it is called. */
export function databaseCheck(ask: () => Promise<unknown>, now: () => number = Date.now): () => Promise<boolean> {
  let asked = -Infinity;
  let answer: Promise<boolean> = Promise.resolve(true);
  return () => {
    if (now() - asked < CHECK_EVERY) return answer;
    asked = now();
    let timer: NodeJS.Timeout;
    const late = new Promise<boolean>((done) => { timer = setTimeout(() => done(false), CHECK_WAIT); });
    answer = Promise.race([Promise.resolve().then(ask).then(() => true, () => false), late]).finally(() => clearTimeout(timer));
    return answer;
  };
}

/** The one Node process: the Colyseus office room plus a small HTTP API. Builds, never listens. */
export function createServer(options: ServerOptions): Server {
  const demoSignIns = new RateLimit(10, 60_000);
  const demoStarts = new RateLimit(5, 10 * 60_000);
  const demoVisits = new RateLimit(30, 60_000);
  const notesSent = new RateLimit(5, 15 * 60_000);
  const eventsSeen = new RateLimit(120, 60_000);
  const databaseUp = options.database ? databaseCheck(options.database) : null;
  const broke = (path: string, fault: string) => void options.operator?.desk.count("error", path, `server: ${fault}`.slice(0, 60)).catch(() => undefined);

  const gameServer = new Server({
    transport: officeTransport(),
    express: (app) => {
      app.set("trust proxy", options.proxies ?? 0);
      app.use(express.json());
      app.use((req, res, next) => {
        const origin = req.header("Origin");
        const allowed = origin && options.origins.includes(origin) ? origin : options.origins[0];
        res.header("Access-Control-Allow-Origin", allowed ?? "*");
        res.header("Vary", "Origin");
        next();
      });
      // Whether this process is up. Always 200 while it is: Fly sends nobody to a server that fails
      // this, and people in the office can still walk and talk while the database is away.
      app.get("/health", async (_req, res) => {
        res.json({ ok: true, ai: options.ai ?? "fixture", ...(databaseUp && { database: (await databaseUp()) ? "ok" : "down" }) });
      });
      // Whether everything it needs is there: for whoever watches the site (.github/workflows/watch.yml).
      app.get("/ready", async (_req, res) => {
        const ready = databaseUp ? await databaseUp() : true;
        res.status(ready ? 200 : 503).json({ ready });
      });
      app.get("/auth/config", (_req, res) => {
        const config: AuthConfig = { signIn: Boolean(options.signIn), demo: Boolean(options.demo), people: Boolean(options.people) };
        res.json(config);
      });

      /** A route for signed-in people: their token, a checked body, and errors said plainly. */
      const route = <T,>(method: "get" | "post", path: string, parse: Check<T>, wrong: string, run: (api: OfficeApi, token: string, body: T) => Promise<unknown>) => {
        app[method](path, (req, res) => {
          const token = tokenOf(req.header("Authorization"));
          if (!options.api) return void res.status(503).json({ error: "this needs the database" });
          if (!token) return void res.status(401).json({ error: "sign in first" });
          const parsed = parse(req.body);
          if (!parsed.success) return void res.status(400).json({ error: wrong });
          answer(res, path, run(options.api, token, parsed.data), broke);
        });
      };
      route("post", "/ask", (b) => AskRequest.safeParse(b), "ask a question of 2 to 300 characters", (api, token, b) => api.ask(token, b.question, b.about));
      route("post", "/agent", (b) => AgentRequest.safeParse(b), "say something to Ada", (api, token, b) => api.agent(token, b));
      route("get", "/brief", nothing, "", (api, token) => api.brief(token));
      route("post", "/summary", (b) => SummaryRequest.safeParse(b), "which page?", (api, token, b) => api.summary(token, b.page));
      route("post", "/documents", (b) => IngestRequest.safeParse(b), "bad upload", (api, token, b) => api.ingest(token, b));
      route("get", "/usage", nothing, "", (api, token) => api.usage(token));

      /** The demo's own routes: most are for visitors who are nobody yet, so the limits count addresses. */
      const visit = <T,>(method: "get" | "post", path: string, parse: Check<T>, wrong: string, limit: RateLimit, run: (door: DemoDoor, body: T, token: string) => Promise<unknown>) => {
        app[method](path, (req, res) => {
          if (!options.demo) return void res.status(404).json({ error: "the demo is off on this server" });
          const parsed = parse(req.body);
          if (!parsed.success) return void res.status(400).json({ error: wrong });
          if (!limit.allow(req.ip ?? "")) return void res.status(429).json({ error: "that is a lot at once: wait a few minutes and try again" });
          answer(res, path, run(options.demo, parsed.data, tokenOf(req.header("Authorization")) ?? ""), broke);
        });
      };
      visit("post", "/demo", nothing, "", demoStarts, (door) => door.start().then((started) => { void options.operator?.desk.count("demo").catch(() => undefined); return started; }));
      visit("get", "/demo", nothing, "", demoVisits, (door, _, token) => door.mine(token));
      visit("post", "/demo/as", (b) => DemoSessionRequest.safeParse(b), "pick a demo person", demoVisits, (door, b, token) => door.as(token, b.person));
      visit("post", "/demo/friends", (b) => DemoFriendsRequest.safeParse(b), "that is not a link to a demo", demoVisits, (door, b) => door.friends(b.code));
      visit("post", "/demo/join", (b) => DemoJoinRequest.safeParse(b), "that is not a link to a demo", demoVisits, (door, b) => door.join(b.code, b.person));

      app.post("/auth/demo", (req, res) => {
        const parsed = DemoSessionRequest.safeParse(req.body);
        if (!options.people) return void res.status(404).json({ error: "the demo people are not on this server" });
        if (!parsed.success) return void res.status(400).json({ error: "pick a demo person" });
        if (!demoSignIns.allow(req.ip ?? "")) return void res.status(429).json({ error: "too many tries: wait a minute" });
        options.people(parsed.data.person).then(
          (session) => res.json(session),
          () => res.status(502).json({ error: "demo sign-in failed" }),
        );
      });

      // Request access, feedback, a message to the developer: from anybody, signed in or not, a few at a time.
      app.post("/notes", async (req, res) => {
        if (!options.notes) return void res.status(503).json({ error: "this needs the database" });
        const notes = options.notes;
        const token = tokenOf(req.header("Authorization"));
        // Signed in: the address is the one they signed in with, whatever the form said.
        const from = token ? await notes.who(token).catch(() => null) : null;
        if (token && !from) return void res.status(401).json({ error: "sign in again" });
        const body = from && req.body && typeof req.body === "object" ? { ...req.body, email: from.email } : req.body;
        const parsed = VisitorNote.safeParse(body);
        if (!parsed.success) {
          const first = parsed.error.issues[0];
          return void res.status(400).json({ error: first?.code === "custom" ? `it needs ${first.message}` : "that could not be sent: check the email address and the length" });
        }
        if (!notesSent.allow(req.ip ?? "")) return void res.status(429).json({ error: "that is a lot at once: wait a few minutes and try again" });
        notes.keep(parsed.data, from && { personId: from.personId }).then(() => {
          if (parsed.data.kind === "access") void options.operator?.desk.count("request").catch(() => undefined);
          res.json({ ok: true });
        }, () => res.status(502).json({ error: "that did not go through right now: try again" }));
      });
      app.get("/notes/mine", async (req, res) => {
        if (!options.notes) return void res.status(503).json({ error: "this needs the database" });
        const token = tokenOf(req.header("Authorization"));
        const from = token ? await options.notes.who(token).catch(() => null) : null;
        if (!from) return void res.status(401).json({ error: "sign in first" });
        answer(res, "/notes/mine", options.notes.mine(from.personId), broke);
      });

      // How the site is used: a page says it was visited, or a button clicked. One more for that day; nothing about who.
      app.post("/events", (req, res) => {
        if (!options.operator) return void res.status(204).end();
        const parsed = SiteEvent.safeParse(req.body);
        if (!parsed.success) return void res.status(400).json({ error: "not an event" });
        if (!eventsSeen.allow(req.ip ?? "")) return void res.status(429).json({ error: "that is a lot at once" });
        options.operator.desk.seen(parsed.data).then(() => res.status(204).end(), () => res.status(204).end());
      });

      /** The operator's own routes: the owner of the first office, and nobody else. */
      const operating = <T,>(method: "get" | "post", path: string, parse: Check<T>, wrong: string, run: (desk: OperatorDesk, body: T) => Promise<unknown>) => {
        app[method](path, async (req, res) => {
          const op = options.operator;
          if (!op) return void res.status(503).json({ error: "this needs the database" });
          const token = tokenOf(req.header("Authorization"));
          const signed = token ? await op.verify(token).catch(() => null) : null;
          if (!signed || signed.clientId) return void res.status(401).json({ error: "sign in first" });
          if (!(await op.desk.isOperator(signed.userId).catch(() => false))) return void res.status(403).json({ error: "this page is for the person who runs this Commonplace" });
          const parsed = parse(req.body);
          if (!parsed.success) return void res.status(400).json({ error: wrong });
          run(op.desk, parsed.data).then(
            (out) => res.json(out ?? { ok: true }),
            (e: unknown) => res.status(e instanceof OperatorRefusal || (e instanceof Error && /already|called|not an email|1 to 60/.test(e.message)) ? 400 : 500)
              .json({ error: e instanceof Error && !(e as { code?: string }).code ? e.message : "that did not work right now: try again" }),
          );
        });
      };
      operating("get", "/operator", nothing, "", (desk) => desk.view());
      operating("post", "/operator/offices", (b) => OperatorNewOffice.safeParse(b), "a name and an email address", (desk, b) => desk.makeOffice(b.name, b.email));
      operating("post", "/operator/offices/delete", (b) => OperatorDeleteOffice.safeParse(b), "which office?", (desk, b) => desk.deleteOffice(b.id, b.name).then(() => ({ ok: true })));
      operating("post", "/operator/notes", (b) => OperatorNoteDone.safeParse(b), "which note?", (desk, b) => desk.noteDone(b.id, b.done).then(() => ({ ok: true })));

      if (options.connector) connectorRoutes(app, options.connector);

      // A body that is not JSON, or too big: say so in a line, as every other answer does, and not
      // with Express's own page (which, outside production, shows the stack and the file paths).
      app.use((e: { status?: number; type?: string }, _req: express.Request, res: Response, next: express.NextFunction) => {
        if (res.headersSent) return next(e);
        const status = e.status && e.status >= 400 && e.status < 500 ? e.status : 500;
        res.status(status).json({ error: status === 413 ? "that is too big to send" : status < 500 ? "that request could not be read" : "that did not work right now: try again" });
      });
    },
  });
  return defineOffice(gameServer);
}

const tokenOf = (header: string | undefined): string | undefined => header?.match(/^Bearer (.+)$/)?.[1];

/** One room for each office. A browser joins its own office's or comes back to it, and opens no others. */
export function defineOffice(gameServer: Server): Server {
  gameServer.define("office", OfficeRoom).filterBy(["office"]);
  matchMaker.controller.exposedMethods = ["joinOrCreate", "reconnect"];
  return gameServer;
}
