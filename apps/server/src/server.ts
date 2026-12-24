import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import express from "express";
import { OfficeRoom } from "./room/office.room.js";

export type ServerOptions = {
  /** Origins allowed to call the HTTP API; the first is the fallback. */
  origins: string[];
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
        res.json({ ok: true });
      });
    },
  });
  gameServer.define("office", OfficeRoom);
  return gameServer;
}
