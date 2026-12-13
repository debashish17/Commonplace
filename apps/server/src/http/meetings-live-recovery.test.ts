import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { WORKSPACE_ID } from "@office/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildDeps, type Deps } from "../deps.js";
import { loadEnv } from "../env.js";
import type { LlmClient } from "../llm/types.js";
import { CallSessionRegistry, LIVE_DRAIN_TTL_MS, isLiveSessionKey } from "../calls/session.js";
import type { OfficeRoom } from "../room/office.room.js";
import { registerRoom, unregisterRoom } from "../room/rooms.js";
import { LIVE_SESSION_EXPIRED_CODE, httpRoutes } from "./routes.js";

/**
 * Phase 4A.3 live-recovery regression (separate from
 * `meetings-phase3.test.ts`, whose assertions this file does not touch):
 * a newly minted live key (`live:` prefix) whose session this server no
 * longer knows — restart, expiry/eviction, mismatched room — or whose
 * known session buffered no authoritative finals must be rejected
 * recoverable (409 `live_session_expired`) with no meeting created and
 * no inference run. Committed keys (prefixed or legacy plain) still
 * replay the original result first, and ordinary pasted submissions
 * are unaffected.
 */

const MAYA = { Authorization: "Bearer dev:Maya" };
const JSON_HEADERS = { ...MAYA, "Content-Type": "application/json" };

const servers: Server[] = [];
const rooms: OfficeRoom[] = [];
afterEach(async () => {
  while (rooms.length > 0) unregisterRoom(WORKSPACE_ID, rooms.pop()!);
  while (servers.length > 0) {
    const server = servers.pop()!;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

function summaryLlm(seen: string[]): LlmClient {
  return {
    extractMeeting: async (transcript: string) => {
      seen.push(transcript);
      return {
        summary: "summary",
        decisions: [],
        commitments: [],
        milestoneChanges: [],
        tasks: [],
      };
    },
    answer: async () => ({ answer: "", sourceIds: [] }),
  };
}

async function boot(seen: string[]): Promise<{ deps: Deps; base: string }> {
  const deps = buildDeps(loadEnv({}));
  deps.llm = summaryLlm(seen);
  const app = express();
  app.use(express.json());
  httpRoutes(app, deps);
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  return { deps, base: `http://127.0.0.1:${port}` };
}

async function postMeeting(
  base: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}/meetings`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** A stub office room backed by the real session registry. */
function sessionRoom(now: () => number, buffered: () => string) {
  const registry = new CallSessionRegistry(
    () => undefined,
    (zoneId) => (zoneId === "acme_room" ? buffered() : ""),
    now,
  );
  const room = {
    state: { players: new Map() },
    broadcast: () => undefined,
    sessionIdForZone: (zoneId: string) => registry.ensure(zoneId).id,
    callSession: (zoneId: string) => registry.current(zoneId),
    callTranscript: (zoneId: string) => (zoneId === "acme_room" ? buffered() : ""),
    callSessionForKey: (zoneId: string, sessionId: string) =>
      registry.lookupWithTranscript(zoneId, sessionId),
    closeCallSession: (zoneId: string, sessionId: string) =>
      registry.close(zoneId, sessionId),
  } as unknown as OfficeRoom;
  registerRoom(WORKSPACE_ID, room);
  rooms.push(room);
  return { room, registry };
}

async function meetingCount(deps: Deps): Promise<number> {
  const claims = await deps.auth.verify("dev:Maya");
  return (await deps.repo.meetings(claims)).length;
}

async function savedTranscript(base: string, meetingId: string): Promise<string> {
  const res = await fetch(`${base}/meetings/${meetingId}`, { headers: MAYA });
  expect(res.status).toBe(200);
  return ((await res.json()) as { transcript: string }).transcript;
}

const COMPLETE = "Maya: the deadline moves to 22 Nov\nArjun: confirmed";
const PARTIAL = "Arjun: confirmed";

describe("live recovery: expired unsaved sessions", () => {
  it("mints prefixed live keys", () => {
    const { registry } = sessionRoom(
      () => 1_000,
      () => COMPLETE,
    );
    const session = registry.ensure("acme_room");
    expect(isLiveSessionKey(session.id)).toBe(true);
    expect(session.id.startsWith("live:")).toBe(true);
    expect(session.id.length).toBeLessThanOrEqual(120);
  });

  it("rejects an expired (TTL-evicted) unsaved live key: no meeting, no inference", async () => {
    let now = 1_000_000;
    const { registry } = sessionRoom(
      () => now,
      () => COMPLETE,
    );
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    const session = registry.ensure("acme_room");
    registry.rotate("acme_room");
    // The closing snapshot served the held post inside the window; past
    // the TTL it is evicted, so the unsaved session is unknown again.
    now += LIVE_DRAIN_TTL_MS + 1;
    const result = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: PARTIAL,
      idempotencyKey: session.id,
    });
    expect(result.status).toBe(409);
    expect(result.body["error"]).toBe(LIVE_SESSION_EXPIRED_CODE);
    expect(String(result.body["message"])).toContain("not saved");
    expect(seen).toEqual([]);
    expect(await meetingCount(deps)).toBe(0);
    // Nothing was saved under the key: a repeat is again recoverable,
    // not a replay and not a silent save.
    const again = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: PARTIAL,
      idempotencyKey: session.id,
    });
    expect(again.status).toBe(409);
    expect(seen).toEqual([]);
    expect(await meetingCount(deps)).toBe(0);
  });

  it("rejects an unknown live key with no capable room (the restart case)", async () => {
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    const result = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: PARTIAL,
      idempotencyKey: `live:${randomUUID()}`,
    });
    expect(result.status).toBe(409);
    expect(result.body["error"]).toBe(LIVE_SESSION_EXPIRED_CODE);
    expect(seen).toEqual([]);
    expect(await meetingCount(deps)).toBe(0);
  });

  it("rejects a live key posted to the wrong room, then still saves it in its own room", async () => {
    const { registry } = sessionRoom(
      () => 1_000,
      () => COMPLETE,
    );
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    const session = registry.ensure("acme_room");
    const wrong = await postMeeting(base, {
      zoneId: "project_room",
      transcript: PARTIAL,
      idempotencyKey: session.id,
    });
    expect(wrong.status).toBe(409);
    expect(seen).toEqual([]);
    expect(await meetingCount(deps)).toBe(0);
    // The mismatched attempt created nothing and did not consume the
    // session: the right room still saves the authoritative finals.
    const right = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: PARTIAL,
      idempotencyKey: session.id,
    });
    expect(right.status).toBe(201);
    expect(seen).toEqual([COMPLETE]);
    expect(await savedTranscript(base, String(right.body["meetingId"]))).toBe(COMPLETE);
  });

  it("rejects a known live session with no authoritative finals and real client text", async () => {
    const { registry } = sessionRoom(
      () => 1_000,
      () => "",
    );
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    const session = registry.ensure("acme_room");
    const result = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: "Maya: only the client heard this",
      idempotencyKey: session.id,
    });
    expect(result.status).toBe(409);
    expect(result.body["error"]).toBe(LIVE_SESSION_EXPIRED_CODE);
    expect(seen).toEqual([]);
    expect(await meetingCount(deps)).toBe(0);
    // The session-only sentinel on the same empty finals stays the
    // no-speech case (400), creating nothing either.
    const sentinel = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: "\u200b",
      idempotencyKey: session.id,
    });
    expect(sentinel.status).toBe(400);
    expect(sentinel.body["message"]).toBe("no speech was captured");
    expect(seen).toEqual([]);
    expect(await meetingCount(deps)).toBe(0);
  });
});

describe("live recovery: saved replays and ordinary submissions", () => {
  it("a committed live key returns the original result first — same key, any text or room, after restart", async () => {
    const { room, registry } = sessionRoom(
      () => 1_000,
      () => COMPLETE,
    );
    const seen: string[] = [];
    const { base } = await boot(seen);
    const session = registry.ensure("acme_room");
    const first = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: PARTIAL,
      idempotencyKey: session.id,
    });
    expect(first.status).toBe(201);
    expect(await savedTranscript(base, String(first.body["meetingId"]))).toBe(COMPLETE);

    const replay = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: "Arjun: something else entirely",
      idempotencyKey: session.id,
    });
    expect(replay.status).toBe(200);
    expect(replay.body["meetingId"]).toBe(first.body["meetingId"]);
    expect(seen).toEqual([COMPLETE]);

    // Restart: the in-memory session is gone, but the committed key
    // still replays the original meeting instead of expiring.
    unregisterRoom(WORKSPACE_ID, room);
    rooms.pop();
    const afterRestart = await postMeeting(base, {
      zoneId: "project_room",
      transcript: PARTIAL,
      idempotencyKey: session.id,
    });
    expect(afterRestart.status).toBe(200);
    expect(afterRestart.body["meetingId"]).toBe(first.body["meetingId"]);
    expect(seen).toEqual([COMPLETE]);
  });

  it("concurrent ends with one live key still single-winner exactly one meeting", async () => {
    const { registry } = sessionRoom(
      () => 1_000,
      () => COMPLETE,
    );
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    const session = registry.ensure("acme_room");
    const body = {
      zoneId: "acme_room",
      transcript: PARTIAL,
      idempotencyKey: session.id,
    };
    const [a, b] = await Promise.all([postMeeting(base, body), postMeeting(base, body)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body["meetingId"]).toBe(b.body["meetingId"]);
    expect(await savedTranscript(base, String(a.body["meetingId"]))).toBe(COMPLETE);
    expect(await meetingCount(deps)).toBe(1);
  });

  it("legacy plain saved keys still replay, and ordinary submissions still save", async () => {
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    // A key saved before the live prefix existed replays as before.
    const legacy = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: "Maya: saved with a plain key",
      idempotencyKey: "attempt-legacy-1",
    });
    expect(legacy.status).toBe(201);
    const legacyReplay = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: "Maya: saved with a plain key",
      idempotencyKey: "attempt-legacy-1",
    });
    expect(legacyReplay.status).toBe(200);
    expect(legacyReplay.body["meetingId"]).toBe(legacy.body["meetingId"]);

    // Keyless pasted submissions (the explicit-review route a recovered
    // transcript takes) are ordinary saves, as are unknown plain keys.
    const keyless = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: "Maya: pasted after review",
    });
    expect(keyless.status).toBe(201);
    const plain = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: "Maya: ordinary keyed submission",
      idempotencyKey: randomUUID(),
    });
    expect(plain.status).toBe(201);
    expect(await meetingCount(deps)).toBe(3);
  });
});
