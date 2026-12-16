import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WORKSPACE_ID } from "@office/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildDeps, type Deps } from "../deps.js";
import { loadEnv } from "../env.js";
import type { LlmClient } from "../llm/types.js";
import { CallSessionRegistry } from "../calls/session.js";
import { SessionTranscriptStore, type SessionScope } from "../calls/sessionTranscript.js";
import type { LiveEndLookup, LiveTranscriptStore } from "../calls/liveTranscript.js";
import type { OfficeRoom } from "../room/office.room.js";
import { registerRoom, unregisterRoom } from "../room/rooms.js";
import { httpRoutes } from "./routes.js";

/**
 * V2-3B.3 automatic handoff at the HTTP layer: a live end drains final
 * segments that are still landing before the authoritative snapshot,
 * announces the ending to the zone, and concurrent duplicate ends
 * (simultaneous End from two participants, retry while extracting)
 * converge on ONE extraction and ONE saved meeting. Empty and
 * incomplete sessions keep their distinct no-save outcomes.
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

interface CountingLlm {
  seen: string[];
  calls: number;
  llm: LlmClient;
}

function countingLlm(delayMs = 0): CountingLlm {
  const seen: string[] = [];
  const counter = { calls: 0 };
  return {
    seen,
    get calls() {
      return counter.calls;
    },
    llm: {
      extractMeeting: async (transcript: string) => {
        counter.calls += 1;
        seen.push(transcript);
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        return { summary: "summary", decisions: [], commitments: [], milestoneChanges: [], tasks: [] };
      },
      answer: async () => ({ answer: "", sourceIds: [] }),
    },
  };
}

async function boot(
  counting: CountingLlm,
  liveEndDrain: { pollMs: number; maxMs: number; stablePolls: number } = {
    pollMs: 10,
    maxMs: 2000,
    stablePolls: 2,
  },
  liveEndConfirmWaitMs = 5000,
): Promise<{ deps: Deps; base: string }> {
  const deps = buildDeps(loadEnv({}));
  deps.llm = counting.llm;
  const app = express();
  app.use(express.json());
  httpRoutes(app, deps, { liveEndDrain, liveEndConfirmWaitMs });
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
  announcements: unknown[][];
  say(zoneId: string, sessionId: string, who: { userId: string; name: string }, text: string, serverTs: number): void;
}

/**
 * In-memory room stub (mirrors meetings-shared-transcript.test.ts) with
 * an announce recorder and a poll hook: when `onPoll` is set, it runs
 * on every `callSessionForKey` read after the first, so a test can land
 * a final deterministically mid-drain.
 */
type AttemptBehavior = "ready" | "unresolved" | "missing" | "silent" | "mixed" | null;

function sessionRoom(
  onPoll?: (poll: number) => void,
  attemptBehavior: AttemptBehavior = null,
): SessionStub {
  const store = new SessionTranscriptStore();
  const registry = new CallSessionRegistry(() => undefined, () => "", () => 1_000_000, {
    store,
    workspaceId: () => WORKSPACE_ID,
  });
  const announcements: unknown[][] = [];
  let polls = 0;
  const room = {
    state: { players: new Map() },
    broadcast: () => undefined,
    sessionIdForZone: (zoneId: string) => registry.ensure(zoneId).id,
    callSession: (zoneId: string) => registry.current(zoneId),
    callTranscript: (zoneId: string) =>
      registry.lookupWithTranscript(zoneId, registry.activeSession(zoneId)?.id ?? "")?.transcript ?? "",
    callSessionForKey: (zoneId: string, sessionId: string) => {
      polls += 1;
      if (polls > 1) onPoll?.(polls);
      return registry.lookupWithTranscript(zoneId, sessionId);
    },
    closeCallSession: (zoneId: string, sessionId: string) => registry.close(zoneId, sessionId),
    announceCallSession: (...args: unknown[]) => {
      announcements.push(args);
    },
    beginCallEndAttempt: () => {
      if (attemptBehavior === null) return null;
      const base = { ready: 0, unresolved: 0, missing: 0, unresolvedPending: 0, responded: true };
      const outcome =
        attemptBehavior === "ready" || attemptBehavior === "mixed"
          ? { ...base, ready: 1 }
          : attemptBehavior === "unresolved"
            ? { ...base, unresolved: 1, unresolvedPending: 2 }
            : attemptBehavior === "missing"
              ? { ...base, missing: 1 }
              : { ...base, responded: false, missing: 1 };
      return {
        attemptId: "attempt-stub",
        outcome: Promise.resolve(outcome),
        snapshotSize: 1,
        hasLegacy: attemptBehavior === "mixed",
      };
    },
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
    announcements,
    say(zoneId, sessionId, who, text, serverTs) {
      const result = store.append(scope(zoneId, sessionId), { ...who, text, clientTs: serverTs }, serverTs);
      expect(["appended", "overflow"]).toContain(result);
    },
  };
}

const MAYA_ID = { userId: "dev-maya", name: "Maya" };
const ARJUN_ID = { userId: "dev-arjun", name: "Arjun" };

describe("V2-3B.3 handoff: bounded drain before the snapshot", () => {
  it("includes a final that lands mid-drain and announces the ending once", async () => {
    const holder: { stub?: SessionStub; sessionId?: string } = {};
    const stub = sessionRoom((poll) => {
      // Deterministic mid-drain landing: the second poll has already
      // returned the one-line view; Arjun's final commits before the
      // third read, resetting the stability count.
      if (poll === 3) {
        holder.stub!.say("acme_room", holder.sessionId!, ARJUN_ID, "confirmed late final", 20);
      }
    });
    holder.stub = stub;
    const counting = countingLlm();
    const { base } = await boot(counting);
    const sessionId = stub.registry.ensure("acme_room").id;
    holder.sessionId = sessionId;
    stub.say("acme_room", sessionId, MAYA_ID, "the deadline moves", 10);

    const ended = await postMeeting(base, {
      zoneId: "acme_room",
      liveEnd: { sessionId },
    });
    expect(ended.status).toBe(201);
    expect(counting.seen).toEqual(["Maya: the deadline moves\nArjun: confirmed late final"]);
    expect(stub.announcements).toEqual([["acme_room", sessionId, "drained"]]);
  });

  it("empty named end saves nothing and runs no inference", async () => {
    const stub = sessionRoom();
    const counting = countingLlm();
    const { base } = await boot(counting);
    const sessionId = stub.registry.ensure("acme_room").id;
    const ended = await postMeeting(base, { zoneId: "acme_room", liveEnd: { sessionId } });
    expect(ended.status).toBe(400);
    expect(counting.calls).toBe(0);
    expect(counting.seen).toEqual([]);
    // Nothing to save: the ending is not announced, so the still-live
    // call is not fenced by a no-speech end.
    expect(stub.announcements).toEqual([]);
  });
});

describe("V2-3B.3 lead correction: never-stabilised drain is explicit incomplete", () => {
  it("durable path: counts still changing at the bound refuse recoverably, no inference", async () => {
    sessionRoom();
    const counting = countingLlm();
    const { deps, base } = await boot(counting, { pollMs: 10, maxMs: 45, stablePolls: 2 });
    const views = Array.from({ length: 24 }, (_, i) =>
      okView(
        Array.from({ length: i + 1 }, (_v, k) => `Maya: line ${k + 1}`).join("\n"),
        i + 1,
      ),
    );
    deps.liveTranscripts = fakeDurableStore(views);
    const ended = await postMeeting(base, {
      zoneId: "acme_room",
      liveEnd: { sessionId: "live:durable-unstable" },
    });
    expect(ended.status).toBe(409);
    expect(ended.body["error"]).toBe("live_transcript_incomplete");
    expect(counting.calls).toBe(0);
  });

  it("in-memory path: finals still landing at the bound refuse recoverably, no meeting", async () => {
    const holder: { stub?: SessionStub; sessionId?: string } = {};
    let seq = 0;
    const stub = sessionRoom((poll) => {
      if (poll > 1) {
        seq += 1;
        holder.stub!.say("acme_room", holder.sessionId!, MAYA_ID, `still arriving ${seq}`, 100 + seq);
      }
    });
    holder.stub = stub;
    const counting = countingLlm();
    const { deps, base } = await boot(counting, { pollMs: 10, maxMs: 55, stablePolls: 2 });
    const sessionId = stub.registry.ensure("acme_room").id;
    holder.sessionId = sessionId;
    stub.say("acme_room", sessionId, MAYA_ID, "first line", 10);

    const ended = await postMeeting(base, { zoneId: "acme_room", liveEnd: { sessionId } });
    expect(ended.status).toBe(409);
    expect(ended.body["error"]).toBe("live_transcript_incomplete");
    expect(counting.calls).toBe(0);
    const claims = await deps.auth.verify("dev:Maya");
    expect((await deps.repo.meetings(claims)).length).toBe(0);
  });
});

describe("V2-3B.3 completion: participant confirmation gates the save", () => {
  async function setupWithBehavior(behavior: AttemptBehavior) {
    const stub = sessionRoom(undefined, behavior);
    const counting = countingLlm();
    const { deps, base } = await boot(counting);
    const sessionId = stub.registry.ensure("acme_room").id;
    stub.say("acme_room", sessionId, MAYA_ID, "the deadline moves", 10);
    stub.say("acme_room", sessionId, ARJUN_ID, "confirmed for 22 Nov", 20);
    return { stub, counting, deps, base, sessionId };
  }

  it("all-ready saves the settled transcript", async () => {
    const { counting, base, sessionId } = await setupWithBehavior("ready");
    const ended = await postMeeting(base, { zoneId: "acme_room", liveEnd: { sessionId } });
    expect(ended.status).toBe(201);
    expect(counting.seen).toEqual(["Maya: the deadline moves\nArjun: confirmed for 22 Nov"]);
  });

  it("an unresolved reply refuses recoverably: no meeting, no inference", async () => {
    const { counting, deps, base, sessionId } = await setupWithBehavior("unresolved");
    const ended = await postMeeting(base, { zoneId: "acme_room", liveEnd: { sessionId } });
    expect(ended.status).toBe(409);
    expect(ended.body["error"]).toBe("live_transcript_incomplete");
    expect(String(ended.body["message"])).toContain("unconfirmed by participants");
    expect(counting.calls).toBe(0);
    const claims = await deps.auth.verify("dev:Maya");
    expect((await deps.repo.meetings(claims)).length).toBe(0);
  });

  it("a missing reply (responded otherwise) also refuses recoverably", async () => {
    const { counting, base, sessionId } = await setupWithBehavior("missing");
    const ended = await postMeeting(base, { zoneId: "acme_room", liveEnd: { sessionId } });
    expect(ended.status).toBe(409);
    expect(ended.body["error"]).toBe("live_transcript_incomplete");
    expect(counting.calls).toBe(0);
  });

  it("zero responses from a current client fail closed — silence never substitutes (lead correction)", async () => {
    const { counting, deps, base, sessionId } = await setupWithBehavior("silent");
    const ended = await postMeeting(base, { zoneId: "acme_room", liveEnd: { sessionId } });
    expect(ended.status).toBe(409);
    expect(ended.body["error"]).toBe("live_transcript_incomplete");
    expect(counting.calls).toBe(0);
    const claims = await deps.auth.verify("dev:Maya");
    expect((await deps.repo.meetings(claims)).length).toBe(0);
  });

  it("explicit legacy room (no attempt started) keeps the stability fallback", async () => {
    const { counting, base, sessionId } = await setupWithBehavior(null);
    const ended = await postMeeting(base, { zoneId: "acme_room", liveEnd: { sessionId } });
    expect(ended.status).toBe(201);
    expect(counting.seen).toEqual(["Maya: the deadline moves\nArjun: confirmed for 22 Nov"]);
  });

  it("mixed room: capable all-ready plus a legacy admitted peer still saves via the drain", async () => {
    const { counting, base, sessionId } = await setupWithBehavior("mixed");
    const ended = await postMeeting(base, { zoneId: "acme_room", liveEnd: { sessionId } });
    expect(ended.status).toBe(201);
    expect(counting.seen).toEqual(["Maya: the deadline moves\nArjun: confirmed for 22 Nov"]);
  });

  it("durable path: unresolved confirmation refuses recoverably too", async () => {
    sessionRoom(undefined, "unresolved");
    const counting = countingLlm();
    const { deps, base } = await boot(counting);
    deps.liveTranscripts = fakeDurableStore([okView("Maya: durable words", 1)]);
    const ended = await postMeeting(base, {
      zoneId: "acme_room",
      liveEnd: { sessionId: "live:durable-unresolved" },
    });
    expect(ended.status).toBe(409);
    expect(ended.body["error"]).toBe("live_transcript_incomplete");
    expect(counting.calls).toBe(0);
  });
});

describe("V2-3B.3 handoff: concurrent ends converge on one extraction", () => {
  it("two simultaneous ends extract once, save one meeting, and agree on the result", async () => {
    const stub = sessionRoom();
    const counting = countingLlm(150);
    const { deps, base } = await boot(counting);
    const sessionId = stub.registry.ensure("acme_room").id;
    stub.say("acme_room", sessionId, MAYA_ID, "the deadline moves to 22 Nov", 10);
    stub.say("acme_room", sessionId, ARJUN_ID, "confirmed for 22 Nov", 20);

    const body = { zoneId: "acme_room", liveEnd: { sessionId } };
    const [first, second] = await Promise.all([
      postMeeting(base, body),
      postMeeting(base, body, { ...ARJUN, "Content-Type": "application/json" }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    expect(String(second.body["meetingId"])).toBe(String(first.body["meetingId"]));
    expect(counting.calls).toBe(1);
    expect(counting.seen).toEqual(["Maya: the deadline moves to 22 Nov\nArjun: confirmed for 22 Nov"]);

    const claims = await deps.auth.verify("dev:Maya");
    expect((await deps.repo.meetings(claims)).length).toBe(1);

    // Sequential retry after the lost-response case: committed replay,
    // still no second extraction.
    const retry = await postMeeting(base, body);
    expect(retry.status).toBe(200);
    expect(String(retry.body["meetingId"])).toBe(String(first.body["meetingId"]));
    expect(counting.calls).toBe(1);
  });
});

/** Minimal durable-store fake: only the end-path surface routes use. */
function fakeDurableStore(views: LiveEndLookup[]): LiveTranscriptStore {
  let reads = 0;
  const store = {
    viewForEnd: async (): Promise<LiveEndLookup> => {
      const view = views[Math.min(reads, views.length - 1)]!;
      reads += 1;
      return view;
    },
    closeSession: async () => true,
    revokeSessionAdmissions: async () => undefined,
  } as unknown as LiveTranscriptStore;
  return store;
}

function okView(transcript: string, segmentCount: number): LiveEndLookup {
  return {
    kind: "ok",
    view: {
      transcript,
      incomplete: false,
      segmentCount,
      overflowCount: 0,
      gapCount: 0,
      participantUserIds: ["dev-maya", "dev-arjun"],
      state: "active",
    },
  };
}

describe("V2-3B.3 handoff: durable path drains the same way", () => {
  it("polls the durable view until stable and saves the settled transcript", async () => {
    const stub = sessionRoom();
    const counting = countingLlm();
    const { deps, base } = await boot(counting);
    deps.liveTranscripts = fakeDurableStore([
      okView("Maya: first line", 1),
      okView("Maya: first line", 1),
      okView("Maya: first line\nArjun: second line", 2),
      okView("Maya: first line\nArjun: second line", 2),
      okView("Maya: first line\nArjun: second line", 2),
    ]);
    stub.registry.ensure("acme_room");
    const ended = await postMeeting(base, {
      zoneId: "acme_room",
      liveEnd: { sessionId: "live:durable-1" },
    });
    expect(ended.status).toBe(201);
    expect(counting.seen).toEqual(["Maya: first line\nArjun: second line"]);
    // The room mirror was told the ending, then closed on save.
    expect(stub.announcements).toContainEqual(["acme_room", "live:durable-1", "drained"]);
  });

  it("durable empty view answers no-speech with no inference", async () => {
    sessionRoom();
    const counting = countingLlm();
    const { deps, base } = await boot(counting);
    deps.liveTranscripts = fakeDurableStore([okView("", 0)]);
    const ended = await postMeeting(base, {
      zoneId: "acme_room",
      liveEnd: { sessionId: "live:durable-empty" },
    });
    expect(ended.status).toBe(400);
    expect(counting.calls).toBe(0);
  });
});
