import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import express from "express";
import { AgentRequest, AskRequest, DemoSessionRequest, IngestRequest, type DemoKey, type DemoSession } from "@office/shared";
import type { Coworker } from "./agent/http.js";
import { AskError, type AskHandler } from "./ask/http.js";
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
  /** Ask the office (M6). Absent: the route answers 503. */
  ask?: AskHandler | null;
  /** Ada (M8): agent, brief, document ingestion. Absent: those routes answer 503. */
  coworker?: Coworker | null;
};

/** The one Node process: the Colyseus office room plus a small HTTP API. Builds, never listens. */
export function createServer(options: ServerOptions): Server {
  const gameServer = new Server({
    transport: new WebSocketTransport(),
    express: (app) => {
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
      app.post("/ask", (req, res) => {
        if (!options.ask) return void res.status(503).json({ error: "asking needs the database" });
        const token = req.header("Authorization")?.match(/^Bearer (.+)$/)?.[1];
        if (!token) return void res.status(401).json({ error: "sign in to ask" });
        const parsed = AskRequest.safeParse(req.body);
        if (!parsed.success) return void res.status(400).json({ error: "ask a question of 2 to 300 characters" });
        options.ask(token, parsed.data.question).then(
          (answer) => res.json(answer),
          (e: unknown) => {
            if (e instanceof AskError) return void res.status(e.status).json({ error: e.message });
            console.warn("[ask] failed", e instanceof Error ? e.message : "unknown error");
            res.status(500).json({ error: "could not answer right now" });
          },
        );
      });
      const bearer = (req: express.Request) => req.header("Authorization")?.match(/^Bearer (.+)$/)?.[1];
      const reply = <T,>(res: express.Response, work: Promise<T>) => work.then(
        (out) => res.json(out),
        (e: unknown) => {
          if (e instanceof AskError) return void res.status(e.status).json({ error: e.message });
          console.warn("[ada] failed", e instanceof Error ? e.message : "unknown error");
          res.status(500).json({ error: "Ada could not do that right now" });
        },
      );
      app.post("/agent", (req, res) => {
        const token = bearer(req);
        if (!options.coworker) return void res.status(503).json({ error: "Ada needs the database" });
        if (!token) return void res.status(401).json({ error: "sign in first" });
        const parsed = AgentRequest.safeParse(req.body);
        if (!parsed.success) return void res.status(400).json({ error: "say something to Ada" });
        reply(res, options.coworker.agent(token, parsed.data));
      });
      app.get("/brief", (req, res) => {
        const token = bearer(req);
        if (!options.coworker) return void res.status(503).json({ error: "the brief needs the database" });
        if (!token) return void res.status(401).json({ error: "sign in first" });
        reply(res, options.coworker.brief(token));
      });
      app.post("/documents", (req, res) => {
        const token = bearer(req);
        if (!options.coworker) return void res.status(503).json({ error: "documents need the database" });
        if (!token) return void res.status(401).json({ error: "sign in first" });
        const parsed = IngestRequest.safeParse(req.body);
        if (!parsed.success) return void res.status(400).json({ error: "bad upload" });
        reply(res, options.coworker.ingest(token, parsed.data));
      });
      app.post("/auth/demo", (req, res) => {
        const parsed = DemoSessionRequest.safeParse(req.body);
        if (!options.demo) return void res.status(404).json({ error: "the demo is off on this server" });
        if (!parsed.success) return void res.status(400).json({ error: "pick a demo person" });
        options.demo(parsed.data.person).then(
          (session) => res.json(session),
          () => res.status(502).json({ error: "demo sign-in failed" }),
        );
      });
    },
  });
  gameServer.define("office", OfficeRoom);
  return gameServer;
}
