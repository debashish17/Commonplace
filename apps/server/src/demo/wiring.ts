import express, { type Application } from "express";
import type { AuthVerifier } from "../auth/verify.js";
import type { Deps } from "../deps.js";
import { httpRoutes } from "../http/routes.js";
import { OfficeRoom } from "../room/office.room.js";
import { getRoom } from "../room/rooms.js";
import { DemoError, GuestDemos } from "./guests.js";

/**
 * Turns guest demos on for a server (user-flow step 4), unless `DEMO_GUESTS=0`: builds the
 * registry, lets the room verify guest tokens before the real verifier, keeps guest rooms
 * from writing chat or transcripts to the database, and returns the registry for
 * `createServer` to mount. The caller runs `sweep` on a timer.
 */
export function wireGuestDemos(deps: Deps, verifier: AuthVerifier = deps.auth): GuestDemos | undefined {
  if (deps.env.DEMO_GUESTS <= 0) return undefined;
  const guests = new GuestDemos(deps.env, {
    max: deps.env.DEMO_GUESTS,
    mountRoutes: (app, guestDeps) => {
      app.use(express.json());
      httpRoutes(app, guestDeps);
    },
    occupied: (workspaceId) => (getRoom(workspaceId)?.clients.length ?? 0) > 0,
    onEnd: (workspaceId) => void getRoom(workspaceId)?.disconnect().catch(() => undefined),
  });
  OfficeRoom.verifier = {
    verify: (token) => (token?.startsWith("demo.") ? guests.claims(token) : verifier.verify(token)),
  };
  OfficeRoom.ephemeral = GuestDemos.isGuestWorkspace;
  deps.guests = guests;
  return guests;
}

/** `POST /demo/sessions` and the guest router, mounted before the normal routes. */
export function mountGuestDemos(app: Application, guests: GuestDemos): void {
  app.post("/demo/sessions", (req, res) => {
    try {
      res.status(201).header("Cache-Control", "no-store").json(guests.start(req.ip ?? "unknown"));
    } catch (error) {
      if (error instanceof DemoError) {
        res.status(error.status).json({ error: error.code, message: error.message });
        return;
      }
      res.status(500).json({ error: "internal", message: "internal error" });
    }
  });
  app.use(guests.route);
}
