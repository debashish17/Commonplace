import { matchMaker, Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import express from "express";
import { AgentRequest, AskRequest, DemoSessionRequest, IngestRequest, SummaryRequest, type DemoKey, type DemoSession } from "@office/shared";
import type { OfficeApi } from "./agent/http.js";
import { AskError } from "./ask/http.js";
import { faultOf } from "./ask/pipeline.js";
import { RateLimit } from "./limits.js";
import { OfficeRoom } from "./room/office.room.js";

export type ServerOptions = {
  /** Origins allowed to call the HTTP API; the first is the fallback. */
  origins: string[];
  /** "Try the demo" (M3): signs in as a seeded demo person. Absent: the button is hidden. */
  demo?: ((key: DemoKey) => Promise<DemoSession>) | null;
  /** Whether this server checks Supabase sign-ins (the web shows its sign-in screen). */
  signIn?: boolean;
  /** Which AI answers: the offline fixture or a model (never which one, or any key). Tests check it. */
  ai?: "fixture" | "model";
  /** What signed-in people may ask over HTTP (agent/http.ts). Absent: those routes answer 503. */
  api?: OfficeApi | null;
  /** How many proxies stand in front, so that limits count visitors and not the proxy. */
  proxies?: number;
};

type Parsed<T> = { success: true; data: T } | { success: false };

/** The one Node process: the Colyseus office room plus a small HTTP API. Builds, never listens. */
export function createServer(options: ServerOptions): Server {
  const demoSignIns = new RateLimit(10, 60_000);

  const gameServer = new Server({
    transport: new WebSocketTransport(),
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
      app.get("/health", (_req, res) => {
        res.json({ ok: true, ai: options.ai ?? "fixture" });
      });
      app.get("/auth/config", (_req, res) => {
        res.json({ signIn: Boolean(options.signIn), demo: Boolean(options.demo) });
      });

      /** A route for signed-in people: their token, a checked body, and errors said plainly. */
      const route = <T,>(method: "get" | "post", path: string, parse: (body: unknown) => Parsed<T>, wrong: string, run: (api: OfficeApi, token: string, body: T) => Promise<unknown>) => {
        app[method](path, (req, res) => {
          const token = req.header("Authorization")?.match(/^Bearer (.+)$/)?.[1];
          if (!options.api) return void res.status(503).json({ error: "this needs the database" });
          if (!token) return void res.status(401).json({ error: "sign in first" });
          const parsed = parse(req.body);
          if (!parsed.success) return void res.status(400).json({ error: wrong });
          run(options.api, token, parsed.data).then(
            (out) => res.json(out),
            (e: unknown) => {
              if (e instanceof AskError) return void res.status(e.status).json({ error: e.message });
              console.warn(`[http] ${path} failed:`, faultOf(e));
              res.status(500).json({ error: "that did not work right now: try again" });
            },
          );
        });
      };
      const nothing = (): Parsed<null> => ({ success: true, data: null });
      route("post", "/ask", (b) => AskRequest.safeParse(b), "ask a question of 2 to 300 characters", (api, token, b) => api.ask(token, b.question, b.about));
      route("post", "/agent", (b) => AgentRequest.safeParse(b), "say something to Ada", (api, token, b) => api.agent(token, b));
      route("get", "/brief", nothing, "", (api, token) => api.brief(token));
      route("post", "/summary", (b) => SummaryRequest.safeParse(b), "which page?", (api, token, b) => api.summary(token, b.page));
      route("post", "/documents", (b) => IngestRequest.safeParse(b), "bad upload", (api, token, b) => api.ingest(token, b));
      route("get", "/usage", nothing, "", (api, token) => api.usage(token));

      app.post("/auth/demo", (req, res) => {
        const parsed = DemoSessionRequest.safeParse(req.body);
        if (!options.demo) return void res.status(404).json({ error: "the demo is off on this server" });
        if (!parsed.success) return void res.status(400).json({ error: "pick a demo person" });
        if (!demoSignIns.allow(req.ip ?? "")) return void res.status(429).json({ error: "too many tries: wait a minute" });
        options.demo(parsed.data.person).then(
          (session) => res.json(session),
          () => res.status(502).json({ error: "demo sign-in failed" }),
        );
      });
    },
  });
  return defineOffice(gameServer);
}

/** One room for each office. A browser joins its own office's or comes back to it, and opens no others. */
export function defineOffice(gameServer: Server): Server {
  gameServer.define("office", OfficeRoom).filterBy(["office"]);
  matchMaker.controller.exposedMethods = ["joinOrCreate", "reconnect"];
  return gameServer;
}
