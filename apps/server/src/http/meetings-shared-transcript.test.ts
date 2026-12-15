import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { FIXTURE_TRANSCRIPTS, WORKSPACE_ID } from "@office/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildDeps, type Deps } from "../deps.js";
import { loadEnv } from "../env.js";
import type { LlmClient } from "../llm/types.js";
import { CallSessionRegistry, LIVE_DRAIN_TTL_MS } from "../calls/session.js";
import { SessionTranscriptStore, type SessionScope } from "../calls/sessionTranscript.js";
import type { OfficeRoom } from "../room/office.room.js";
import { registerRoom, unregisterRoom } from "../room/rooms.js";
import {
  LIVE_SESSION_EXPIRED_CODE,
  LIVE_TRANSCRIPT_INCOMPLETE_CODE,
  httpRoutes,
} from "./routes.js";

/**
 * V2-3B.2 shared-transcript HTTP behaviour: the bounded session store
 * behind the existing live save path. Two speakers' finals (appended
 * here exactly as the caption handler appends them — the handler and
 * reconnect path are proven against the real room in
 * `calls/transcript.test.ts`) save in server order when the OTHER
 * participant ends; an overflowed (incomplete) session is rejected
 * recoverable with the existing 409 and keeps its lines held under its
 * own session; fixture and paste paths are untouched.
 */

const MAYA = { Authorization: "Bearer dev:Maya" };
const ARJUN = { Authorization: "Bearer dev:Arjun" };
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
      return { summary: "summary", decisions: [], commitments: [], milestoneChanges: [], tasks: [] };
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
  headers: Record<string, string> = JSON_HEADERS,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}/meetings`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

interface SessionStub {
  registry: CallSessionRegistry;
  store: SessionTranscriptStore;
  scope(zoneId: string, sessionId: string): SessionScope;
  say(zoneId: string, sessionId: string, who: { userId: string; name: string }, text: string, serverTs: number): void;
}

/** A stub office room backed by the real registry + session store. */
function sessionRoom(
  now: () => number,
  limits?: { maxSegments: number; maxChars: number },
): SessionStub {
  const store = new SessionTranscriptStore(limits);
  const registry = new CallSessionRegistry(() => undefined, () => "", now, {
    store,
    workspaceId: () => WORKSPACE_ID,
  });
  const room = {
    state: { players: new Map() },
    broadcast: () => undefined,
    sessionIdForZone: (zoneId: string) => registry.ensure(zoneId).id,
    callSession: (zoneId: string) => registry.current(zoneId),
    callTranscript: (zoneId: string) =>
      registry.lookupWithTranscript(zoneId, registry.activeSession(zoneId)?.id ?? "")?.transcript ?? "",
    callSessionForKey: (zoneId: string, sessionId: string) =>
      registry.lookupWithTranscript(zoneId, sessionId),
    closeCallSession: (zoneId: string, sessionId: string) => registry.close(zoneId, sessionId),
  } as unknown as OfficeRoom;
  registerRoom(WORKSPACE_ID, room);
  rooms.push(room);
  const scope = (zoneId: string, sessionId: string): SessionScope => ({
    workspaceId: WORKSPACE_ID,
    zoneId,
    sessionId,
  });
  return {
    registry,
    store,
    scope,
    say(zoneId, sessionId, who, text, serverTs) {
      const result = store.append(scope(zoneId, sessionId), { ...who, text, clientTs: serverTs }, serverTs);
      expect(["appended", "overflow"]).toContain(result);
    },
  };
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

const MAYA_ID = { userId: "dev-maya", name: "Maya" };
const ARJUN_ID = { userId: "dev-arjun", name: "Arjun" };

describe("shared transcript: end by the other participant", () => {
  it("saves both speakers' finals in server order under the shared session", async () => {
    const stub = sessionRoom(() => 1_000_000);
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    const session = stub.registry.ensure("acme_room");

    // Maya speaks, Arjun answers, Maya speaks again after a rejoin —
    // all finals reached this server's session store in this order.
    stub.say("acme_room", session.id, MAYA_ID, "the deadline moves to 22 Nov", 10);
    stub.say("acme_room", session.id, ARJUN_ID, "confirmed for 22 Nov", 20);
    stub.say("acme_room", session.id, MAYA_ID, "I will notify Acme today", 30);

    const view = stub.store.view(stub.scope("acme_room", session.id))!;
    expect(view.segments.map((s) => [s.userId, s.serverSeq])).toEqual([
      ["dev-maya", 1],
      ["dev-arjun", 2],
      ["dev-maya", 3],
    ]);

    // Arjun (the other participant) ends with only his own local copy;
    // the server's complete session transcript is what saves.
    const ended = await postMeeting(
      base,
      { zoneId: "acme_room", transcript: "Arjun: confirmed for 22 Nov", idempotencyKey: session.id },
      { ...ARJUN, "Content-Type": "application/json" },
    );
    expect(ended.status).toBe(201);
    const complete =
      "Maya: the deadline moves to 22 Nov\nArjun: confirmed for 22 Nov\nMaya: I will notify Acme today";
    expect(seen).toEqual([complete]);
    expect(await savedTranscript(base, String(ended.body["meetingId"]))).toBe(complete);
    // Successful save releases the session's kept lines.
    expect(stub.store.view(stub.scope("acme_room", session.id))).toBeUndefined();
    expect(await meetingCount(deps)).toBe(1);
  });

  it("keeps sessions isolated by zone: a key posted to the wrong room saves nothing", async () => {
    const stub = sessionRoom(() => 1_000);
    const seen: string[] = [];
    const { base } = await boot(seen);
    const session = stub.registry.ensure("acme_room");
    stub.say("acme_room", session.id, MAYA_ID, "acme words", 10);

    const wrong = await postMeeting(base, {
      zoneId: "project_room",
      transcript: "Maya: acme words",
      idempotencyKey: session.id,
    });
    expect(wrong.status).toBe(409);
    expect(wrong.body["error"]).toBe(LIVE_SESSION_EXPIRED_CODE);
    expect(seen).toEqual([]);
    // Kept lines are untouched and still saveable in their own room.
    expect(stub.store.view(stub.scope("acme_room", session.id))?.transcript).toBe("Maya: acme words");
    const right = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: "Maya: partial client copy",
      idempotencyKey: session.id,
    });
    expect(right.status).toBe(201);
    expect(await savedTranscript(base, String(right.body["meetingId"]))).toBe("Maya: acme words");
  });
});

describe("shared transcript: overflow is explicit, never a silent partial save", () => {
  it("rejects an incomplete session recoverably, retains kept lines, and never attaches them to the successor", async () => {
    let now = 1_000_000;
    const stub = sessionRoom(() => now, { maxSegments: 2, maxChars: 100_000 });
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    const session = stub.registry.ensure("acme_room");
    stub.say("acme_room", session.id, MAYA_ID, "line one", 10);
    stub.say("acme_room", session.id, ARJUN_ID, "line two", 20);
    stub.say("acme_room", session.id, MAYA_ID, "line three overflows", 30);

    const body = { zoneId: "acme_room", transcript: "Maya: line one", idempotencyKey: session.id };
    const rejected = await postMeeting(base, body);
    expect(rejected.status).toBe(409);
    // V2-3B.2: overflow is the distinct incomplete error with safe counts.
    expect(rejected.body["error"]).toBe(LIVE_TRANSCRIPT_INCOMPLETE_CODE);
    expect(rejected.body["keptSegments"]).toBe(2);
    expect(rejected.body["overflowSegments"]).toBe(1);
    expect(rejected.body["gapSegments"]).toBe(0);
    expect(String(rejected.body["message"])).toContain("kept 2 segments");
    expect(seen).toEqual([]);
    expect(await meetingCount(deps)).toBe(0);

    // Kept lines remain held under their own session — not lost, not
    // consumed by the rejected end, and a repeat stays recoverable.
    expect(stub.store.view(stub.scope("acme_room", session.id))!.transcript).toBe(
      "Maya: line one\nArjun: line two",
    );
    expect(stub.store.view(stub.scope("acme_room", session.id))!.incomplete).toBe(true);
    const again = await postMeeting(base, body);
    expect(again.status).toBe(409);
    expect(await meetingCount(deps)).toBe(0);

    // Room reuse while the incomplete save is still pending: the
    // drained session stays immutable and incomplete, the successor
    // saves only its own words.
    stub.registry.rotate("acme_room");
    const successor = stub.registry.ensure("acme_room");
    stub.say("acme_room", successor.id, ARJUN_ID, "successor words", 40);
    const stillRejected = await postMeeting(base, body);
    expect(stillRejected.status).toBe(409);
    expect(seen).toEqual([]);
    // The successor's only speaker (Arjun) ends it as a participant.
    const saved = await postMeeting(
      base,
      {
        zoneId: "acme_room",
        transcript: "Arjun: successor words",
        idempotencyKey: successor.id,
      },
      { ...ARJUN, "Content-Type": "application/json" },
    );
    expect(saved.status).toBe(201);
    // Read back as the successor's participant (Maya is not one: 404).
    const successorRead = await fetch(`${base}/meetings/${String(saved.body["meetingId"])}`, {
      headers: ARJUN,
    });
    expect(successorRead.status).toBe(200);
    expect(((await successorRead.json()) as { transcript: string }).transcript).toBe(
      "Arjun: successor words",
    );
    // Maya (non-participant of the successor) sees no meetings; Arjun sees his one.
    expect(await meetingCount(deps)).toBe(0);
    const arjunClaims = await deps.auth.verify("dev:Arjun");
    expect((await deps.repo.meetings(arjunClaims)).length).toBe(1);

    // Release happens on expiry: past the drain TTL the evicted
    // session's kept lines are dropped, not held forever.
    now += LIVE_DRAIN_TTL_MS + 1;
    expect(stub.registry.lookupWithTranscript("acme_room", session.id)).toBeUndefined();
    expect(stub.store.view(stub.scope("acme_room", session.id))).toBeUndefined();
  });
});

describe("durable live end (V2-3B.2): named session end + participant checks", () => {
  it("ends via the named liveEnd variant using server finals, single-winner on retry", async () => {
    const stub = sessionRoom(() => 1_000_000);
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    const session = stub.registry.ensure("acme_room");
    stub.say("acme_room", session.id, MAYA_ID, "deadline moves to 22 Nov", 10);
    stub.say("acme_room", session.id, ARJUN_ID, "confirmed", 20);

    const ended = await postMeeting(
      base,
      { zoneId: "acme_room", liveEnd: { sessionId: session.id } },
      { ...ARJUN, "Content-Type": "application/json" },
    );
    expect(ended.status).toBe(201);
    expect(seen).toEqual(["Maya: deadline moves to 22 Nov\nArjun: confirmed"]);
    // Retry (any participant, named end again) replays the original meeting.
    const retry = await postMeeting(base, {
      zoneId: "acme_room",
      liveEnd: { sessionId: session.id },
    });
    expect(retry.status).toBe(200);
    expect(retry.body["meetingId"]).toBe(ended.body["meetingId"]);
    expect(await meetingCount(deps)).toBe(1);
  });

  it("refuses a named end from a same-workspace non-participant (403, nothing saved)", async () => {
    const stub = sessionRoom(() => 1_000_000);
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    const session = stub.registry.ensure("acme_room");
    stub.say("acme_room", session.id, MAYA_ID, "private words", 10);
    stub.say("acme_room", session.id, ARJUN_ID, "also private", 20);

    const outsider = await postMeeting(
      base,
      { zoneId: "acme_room", liveEnd: { sessionId: session.id } },
      { Authorization: "Bearer dev:Zed", "Content-Type": "application/json" },
    );
    expect(outsider.status).toBe(403);
    expect(outsider.body["error"]).toBe("live_session_forbidden");
    expect(seen).toEqual([]);
    expect(await meetingCount(deps)).toBe(0);
    // The session is untouched: a participant can still end it, and the
    // saved meeting is then invisible to the non-participant.
    const ended = await postMeeting(base, {
      zoneId: "acme_room",
      liveEnd: { sessionId: session.id },
    });
    expect(ended.status).toBe(201);
    const meetingId = String(ended.body["meetingId"]);
    const asOutsider = await fetch(`${base}/meetings/${meetingId}`, {
      headers: { Authorization: "Bearer dev:Zed" },
    });
    expect(asOutsider.status).toBe(404);
    const asParticipant = await fetch(`${base}/meetings/${meetingId}`, { headers: MAYA });
    expect(asParticipant.status).toBe(200);
  });

  it("answers an unknown named session as recoverable-expired, never a save", async () => {
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    const result = await postMeeting(base, {
      zoneId: "acme_room",
      liveEnd: { sessionId: "live:does-not-exist" },
    });
    expect(result.status).toBe(409);
    expect(result.body["error"]).toBe(LIVE_SESSION_EXPIRED_CODE);
    expect(seen).toEqual([]);
    expect(await meetingCount(deps)).toBe(0);
  });
});

describe("shared transcript: fixture and paste behaviour intact", () => {
  it("fixture posts and keyless pastes save exactly their own text", async () => {
    const stub = sessionRoom(() => 1_000);
    const seen: string[] = [];
    const { deps, base } = await boot(seen);
    // A live session with buffered finals must not supplant either path.
    const session = stub.registry.ensure("acme_room");
    stub.say("acme_room", session.id, MAYA_ID, "buffered live words", 10);

    const fixture = await postMeeting(base, { zoneId: "acme_room", fixture: "acme-sync" });
    expect(fixture.status).toBe(201);
    expect(await savedTranscript(base, String(fixture.body["meetingId"]))).toBe(
      FIXTURE_TRANSCRIPTS["acme-sync"],
    );

    const pasted = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: "Maya: pasted after explicit review",
    });
    expect(pasted.status).toBe(201);
    expect(await savedTranscript(base, String(pasted.body["meetingId"]))).toBe(
      "Maya: pasted after explicit review",
    );
    expect(await meetingCount(deps)).toBe(2);
    // The live session is untouched by both ordinary submissions.
    expect(stub.store.view(stub.scope("acme_room", session.id))?.transcript).toBe(
      "Maya: buffered live words",
    );
  });
});
