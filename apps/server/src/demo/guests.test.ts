import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { DemoSession, demoToken, MeetingProcessResult, OfficeRecords, WORKSPACE_ID } from "@office/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildDeps } from "../deps.js";
import { loadEnv } from "../env.js";
import { httpRoutes } from "../http/routes.js";
import { StubBus } from "../room/bus.js";
import { OfficeRoom } from "../room/office.room.js";
import { GuestDemos } from "./guests.js";
import { mountGuestDemos, wireGuestDemos } from "./wiring.js";

const servers: Server[] = [];
const savedVerifier = OfficeRoom.verifier;
const savedEphemeral = OfficeRoom.ephemeral;
afterEach(async () => {
  OfficeRoom.verifier = savedVerifier;
  OfficeRoom.ephemeral = savedEphemeral;
  while (servers.length > 0) {
    const server = servers.pop()!;
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

/** The real server's HTTP side (dev auth, in-memory) with guest demos mounted as in production. */
async function boot(env: Record<string, string> = {}) {
  const deps = buildDeps(loadEnv(env));
  deps.bus = new StubBus();
  const guests = wireGuestDemos(deps);
  const app = express();
  app.use(express.json());
  if (guests) mountGuestDemos(app, guests);
  httpRoutes(app, deps);
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, token: string | null, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json().catch(() => null)) as Record<string, unknown> };
  };
  const start = async () => DemoSession.parse((await call("POST", "/demo/sessions", null)).json);
  return { call, start, guests: guests!, deps };
}

describe("guest demos", () => {
  it("give each visitor a private demo office that never touches the real workspace", async () => {
    const { call, start } = await boot();
    const session = await start();
    expect(session.workspaceId).toMatch(/^demo-/);
    expect(session.people.map((p) => p.key)).toEqual(["maya", "arjun"]);
    const maya = demoToken(session.secret, "maya");
    const arjun = demoToken(session.secret, "arjun");

    const me = await call("GET", "/me", maya);
    expect(me.json).toMatchObject({ userId: "dev-maya", displayName: "Maya", workspace: { id: session.workspaceId } });
    expect(OfficeRecords.parse((await call("GET", "/records", maya)).json).accounts.map((a) => a.name)).toEqual(["Acme Corp"]);

    // The demo script: process the Acme meeting as Maya, approve as Arjun.
    const processed = MeetingProcessResult.parse(
      (await call("POST", "/meetings", maya, { zoneId: "acme_room", fixture: "acme-sync" })).json,
    );
    expect(processed.proposedChanges).toHaveLength(4);
    const first = processed.proposedChanges[0]!;
    expect((await call("POST", `/proposed-changes/${first.id}/approve`, arjun)).status).toBe(200);

    // The real workspace saw none of it.
    const real = await call("GET", "/proposed-changes?status=pending", "dev:Maya");
    expect(real.json["changes"]).toEqual([]);
    expect((await call("GET", `/meetings/${processed.meetingId}`, "dev:Maya")).status).toBe(404);
  });

  it("keep guests apart and refuse accounts and unknown people", async () => {
    const { call, start } = await boot();
    const a = await start();
    const b = await start();
    const processed = MeetingProcessResult.parse(
      (await call("POST", "/meetings", demoToken(a.secret, "maya"), { zoneId: "acme_room", fixture: "acme-sync" })).json,
    );
    expect((await call("GET", "/proposed-changes?status=pending", demoToken(b.secret, "maya"))).json["changes"]).toEqual([]);
    expect((await call("GET", `/meetings/${processed.meetingId}`, demoToken(b.secret, "maya"))).status).toBe(404);
    expect((await call("POST", "/workspaces", demoToken(a.secret, "maya"), { displayName: "X", organisationName: "Y" })).status).toBe(403);
    expect((await call("GET", "/records", demoToken(a.secret, "zoe"))).status).toBe(401);
  });

  it("answer an unknown or ended demo with 401 demo_expired, never the real office", async () => {
    let now = 1_000_000;
    const { call, guests } = await boot();
    (guests as unknown as { now: () => number }).now = () => now;
    const session = guests.start("10.0.0.1");
    const token = demoToken(session.secret, "maya");
    expect((await call("GET", "/records", token)).status).toBe(200);
    now += 61 * 60_000;
    const ended = await call("GET", "/records", token);
    expect(ended).toMatchObject({ status: 401, json: { error: "demo_expired" } });
    expect((await call("GET", "/records", demoToken("x".repeat(43), "maya"))).status).toBe(401);
    expect(guests.size).toBe(0);
  });

  it("cap concurrent copies and starts per address, and can be turned off", async () => {
    const capped = await boot({ DEMO_GUESTS: "2" });
    await capped.start();
    await capped.start();
    expect(await capped.call("POST", "/demo/sessions", null)).toMatchObject({ status: 503, json: { error: "demo_full" } });

    const { guests } = await boot();
    for (let i = 0; i < 5; i++) guests.start("10.0.0.9");
    expect(() => guests.start("10.0.0.9")).toThrow(/Too many demos/);
    expect(guests.start("10.0.0.10").workspaceId).toMatch(/^demo-/);

    const off = await boot({ DEMO_GUESTS: "0" });
    expect(off.guests).toBeUndefined();
    expect((await off.call("POST", "/demo/sessions", null)).status).toBe(404);
  });

  it("end idle copies unless someone is still in their room", async () => {
    let now = 0;
    const ended: string[] = [];
    let occupied = "";
    const guests = new GuestDemos(loadEnv({}), {
      max: 5,
      now: () => now,
      occupied: (id) => id === occupied,
      onEnd: (id) => ended.push(id),
      mountRoutes: () => undefined,
    });
    const busy = guests.start("a");
    const quiet = guests.start("b");
    occupied = busy.workspaceId;
    now = 21 * 60_000;
    guests.sweep();
    expect(ended).toEqual([quiet.workspaceId]);
    expect(guests.size).toBe(1);
  });

  it("let the room verify guest tokens and keep guest rooms out of the database", async () => {
    const { start } = await boot();
    const session = await start();
    const claims = await OfficeRoom.verifier!.verify(demoToken(session.secret, "arjun"));
    expect(claims).toEqual({ userId: "dev-arjun", name: "Arjun", workspaceId: session.workspaceId });
    expect((await OfficeRoom.verifier!.verify("dev:Maya")).workspaceId).toBe(WORKSPACE_ID);
    expect(OfficeRoom.ephemeral(session.workspaceId)).toBe(true);
    expect(OfficeRoom.ephemeral(WORKSPACE_ID)).toBe(false);
  });
});
