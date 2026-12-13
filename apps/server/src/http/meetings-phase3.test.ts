import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  ACME_SYNC_TRANSCRIPT,
  DEMO_MILESTONE,
  DEMO_PROJECT,
  WORKSPACE_ID,
  spanMatchesTranscript,
  type MeetingProcessResult,
  type ProposedChange,
} from "@office/shared";
import { afterEach, describe, expect, it } from "vitest";
import type { Deps } from "../deps.js";
import { buildDeps } from "../deps.js";
import { loadEnv } from "../env.js";
import type { LlmClient } from "../llm/types.js";
import type { OfficeRoom } from "../room/office.room.js";
import { registerRoom, unregisterRoom } from "../room/rooms.js";
import { httpRoutes } from "./routes.js";

const MAYA = { Authorization: "Bearer dev:Maya" };
const JSON_HEADERS = { ...MAYA, "Content-Type": "application/json" };

const servers: Server[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

async function boot(
  mutate?: (deps: Deps) => void,
  env: NodeJS.ProcessEnv = {},
): Promise<{ deps: Deps; base: string }> {
  const deps = buildDeps(loadEnv(env));
  mutate?.(deps);
  const app = express();
  app.use(express.json());
  httpRoutes(app, deps);
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  return { deps, base: `http://127.0.0.1:${port}` };
}

async function postMeeting(base: string, body: unknown): Promise<{ status: number; body: MeetingProcessResult }> {
  const res = await fetch(`${base}/meetings`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as MeetingProcessResult };
}

describe("http meetings Phase 3", () => {
  it("replays the same idempotency key instead of multiplying proposals, without suppressing independent meetings", async () => {
    const { base } = await boot();
    const first = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "attempt-replay-1",
    });
    expect(first.status).toBe(201);
    expect(first.body.proposedChanges).toHaveLength(4);

    const replay = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "attempt-replay-1",
    });
    expect(replay.status).toBe(200);
    expect(replay.body.meetingId).toBe(first.body.meetingId);
    expect(replay.body.proposedChanges.map((c) => c.id).sort()).toEqual(
      first.body.proposedChanges.map((c) => c.id).sort(),
    );

    const independent = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "attempt-replay-2",
    });
    expect(independent.status).toBe(201);
    expect(independent.body.meetingId).not.toBe(first.body.meetingId);
    expect(independent.body.proposedChanges).toHaveLength(4);
  });

  it("concurrent keyed submissions single-winner: one meeting, one proposal set, original ids returned to both", async () => {
    const { base } = await boot();
    const body = { zoneId: "acme_room", fixture: "acme-sync", idempotencyKey: "attempt-concurrent-1" };
    const [a, b] = await Promise.all([postMeeting(base, body), postMeeting(base, body)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.meetingId).toBe(b.body.meetingId);
    expect(a.body.proposedChanges.map((c) => c.id).sort()).toEqual(
      b.body.proposedChanges.map((c) => c.id).sort(),
    );

    const pending = (await (
      await fetch(`${base}/proposed-changes?status=pending&meetingId=${a.body.meetingId}`, { headers: MAYA })
    ).json()) as { changes: unknown[] };
    expect(pending.changes).toHaveLength(4);
  });

  it("turns a pasted transcript into evidence-backed pending changes that approval applies", async () => {
    const transcript = "Arjun: I'll write up the status page idea by 2026-12-05.";
    const scripted: LlmClient = {
      extractMeeting: async () => ({
        summary: "Status page idea noted.",
        decisions: [],
        tasks: [{
          title: "Write up the status page idea",
          ownerName: "Arjun",
          dueDate: "2026-12-05",
          action: "create",
          kind: "suggestion",
          evidence: [{ quote: "I'll write up the status page idea by 2026-12-05." }],
        }],
        commitments: [],
        milestoneChanges: [],
      }),
      answer: async () => ({ answer: "", sourceIds: [] }),
    };
    const { base } = await boot((deps) => {
      deps.llm = scripted;
    });

    const created = await postMeeting(base, {
      zoneId: "acme_room",
      transcript,
      idempotencyKey: "paste-1",
    });
    expect(created.status).toBe(201);
    expect(created.body.proposedChanges).toHaveLength(1);
    const change = created.body.proposedChanges[0];
    expect(change.kind).toBe("suggestion");
    expect(change.evidence).toHaveLength(1);
    expect(spanMatchesTranscript(transcript, change.evidence![0])).toBe(true);
    expect(change.evidence![0].speaker).toBe("Arjun");

    const approved = await fetch(`${base}/proposed-changes/${change.id}/approve`, {
      method: "POST",
      headers: MAYA,
    });
    expect(approved.status).toBe(200);

    const project = (await (
      await fetch(`${base}/projects/${DEMO_PROJECT.id}/status`, { headers: MAYA })
    ).json()) as { tasks: Array<{ title: string; ownerId: string | null }> };
    expect(
      project.tasks.some((t) => t.title === "Write up the status page idea" && t.ownerId === "arjun"),
    ).toBe(true);
  });

  it("refuses approval of a conflicting proposal over HTTP and leaves the record unchanged", async () => {
    const { deps, base } = await boot();
    const claims = await deps.auth.verify("dev:Maya");
    const meeting = await deps.repo.createMeeting(claims, {
      zoneId: "acme_room",
      transcript: "Maya: Move go-live to 22 November 2026. Arjun: Move go-live to 29 November 2026.",
      summary: "Conflict.",
      decisions: [],
    });
    const conflicted: ProposedChange = {
      id: "00000000-0000-4000-8000-0000000000c1",
      type: "milestone_date",
      status: "pending",
      targetId: DEMO_MILESTONE.id,
      before: { targetDate: "2026-11-15" },
      after: { targetDate: "2026-11-22" },
      needsReview: true,
      sourceMeetingId: meeting.id,
      kind: "decision",
      unresolvedFields: ["conflict"],
      conflictsWith: ["00000000-0000-4000-8000-0000000000c2"],
    };
    const otherSide: ProposedChange = {
      ...conflicted,
      id: "00000000-0000-4000-8000-0000000000c2",
      after: { targetDate: "2026-11-29" },
      conflictsWith: [conflicted.id],
    };
    await deps.repo.saveChanges(claims, [conflicted, otherSide]);

    const res = await fetch(`${base}/proposed-changes/${conflicted.id}/approve`, {
      method: "POST",
      headers: MAYA,
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; blockers: string[] };
    expect(body.error).toBe("approval_blocked");
    expect(body.blockers.join(" ")).toContain("conflicts");

    const project = (await (
      await fetch(`${base}/projects/${DEMO_PROJECT.id}/status`, { headers: MAYA })
    ).json()) as { milestones: Array<{ id: string; targetDate: string }> };
    expect(project.milestones.find((m) => m.id === DEMO_MILESTONE.id)?.targetDate).toBe("2026-11-15");
  });

  // Phase 4 meeting-links repair: ordinary submissions persist exactly the
  // validated project link (room context or existing-target project); the
  // memory store Ask reads links through carries them, with no fuzz.
  async function linksFor(deps: Deps, meetingId: string) {
    if (!deps.memory) throw new Error("memory store must be wired");
    const claims = await deps.auth.verify("dev:Maya");
    return deps.memory.linksForMeeting(claims, meetingId);
  }

  // Phase 4 live-end fix: a stub office room carrying one logical call
  // session and its server-buffered finals, registered like calls.test.ts.
  function liveStub(initialId: string, initialBuffer: string) {
    let sessionId = initialId;
    let buffered = initialBuffer;
    let state: "active" | "closed" = "active";
    // Rotated-out sessions keep their closing snapshot by id, like the
    // real registry, so a held post landing after room reuse still finds it.
    const drained = new Map<string, string>();
    const room = {
      state: { players: new Map() },
      broadcast: () => undefined,
      sessionIdForZone: () => sessionId,
      callSession: (zoneId: string) => ({ id: sessionId, zoneId, state }),
      callTranscript: () => buffered,
      callSessionForKey: (zoneId: string, id: string) => {
        if (id === sessionId) {
          return { session: { id, zoneId, state }, transcript: buffered };
        }
        const snapshot = drained.get(id);
        return snapshot === undefined
          ? undefined
          : { session: { id, zoneId, state: "closed" as const }, transcript: snapshot };
      },
      closeCallSession: (_zoneId: string, id: string) => {
        if (id === sessionId) {
          state = "closed";
          return true;
        }
        return drained.delete(id);
      },
    } as unknown as OfficeRoom;
    return {
      room,
      setSession(id: string, buffer: string): void {
        if (state === "active") drained.set(sessionId, buffered);
        sessionId = id;
        buffered = buffer;
        state = "active";
      },
      /** Rotate the current session out, keeping its snapshot by id. */
      drain(): void {
        drained.set(sessionId, buffered);
        state = "closed";
      },
      closed: () => state === "closed",
    };
  }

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

  async function savedTranscript(base: string, meetingId: string): Promise<string> {
    const res = await fetch(`${base}/meetings/${meetingId}`, { headers: MAYA });
    expect(res.status).toBe(200);
    return ((await res.json()) as { transcript: string }).transcript;
  }

  it("links a fixture meeting in the account room via its targets' project, once, across replay and for an independent meeting", async () => {
    const { deps, base } = await boot(undefined, { V2_ENABLED: "1" });
    const first = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "links-target-1",
    });
    expect(first.status).toBe(201);
    expect(await linksFor(deps, first.body.meetingId)).toEqual([
      {
        workspaceId: WORKSPACE_ID,
        meetingId: first.body.meetingId,
        entityKind: "project",
        entityId: DEMO_PROJECT.id,
        confidence: "explicit",
        source: "record-link",
      },
    ]);

    const replay = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "links-target-1",
    });
    expect(replay.body.meetingId).toBe(first.body.meetingId);
    expect(await linksFor(deps, first.body.meetingId)).toHaveLength(1);

    const independent = await postMeeting(base, {
      zoneId: "acme_room",
      fixture: "acme-sync",
      idempotencyKey: "links-target-2",
    });
    expect(independent.status).toBe(201);
    expect(independent.body.meetingId).not.toBe(first.body.meetingId);
    expect(await linksFor(deps, independent.body.meetingId)).toHaveLength(1);
  });

  it("links an arbitrary transcript submitted in the project room via validated room context", async () => {
    const { deps, base } = await boot(undefined, { V2_ENABLED: "1" });
    const created = await postMeeting(base, {
      zoneId: "project_room",
      transcript: "Maya: The Acme Payments Integration work is blocked on the vendor slot.",
      idempotencyKey: "links-room-1",
    });
    expect(created.status).toBe(201);
    expect(await linksFor(deps, created.body.meetingId)).toEqual([
      {
        workspaceId: WORKSPACE_ID,
        meetingId: created.body.meetingId,
        entityKind: "project",
        entityId: DEMO_PROJECT.id,
        confidence: "explicit",
        source: "validated-context",
      },
    ]);
  });

  it("does not treat a new task's proposed home as evidence for a general meeting", async () => {
    const quote = "Review the invoice totals.";
    const { deps, base } = await boot((d) => {
      d.llm = {
        extractMeeting: async () => ({
          summary: quote, decisions: [], commitments: [], milestoneChanges: [],
          tasks: [{ action: "create", title: "Review the invoice totals", evidence: [{ quote }] }],
        }),
        answer: async () => ({ answer: "", sourceIds: [] }),
      };
    }, { V2_ENABLED: "1" });
    const result = await postMeeting(base, { zoneId: "meeting_a", transcript: "Maya: " + quote });
    expect(result.status).toBe(201);
    expect(result.body.proposedChanges[0]).toMatchObject({
      type: "task_create", after: { projectId: DEMO_PROJECT.id }, needsReview: true,
    });
    expect(await linksFor(deps, result.body.meetingId)).toEqual([]);
  });

  it("keeps unresolved contexts unlinked: no fuzzy transcript match, no account-room expansion", async () => {
    const { deps, base } = await boot(undefined, { V2_ENABLED: "1" });
    const unzoned = await postMeeting(base, {
      zoneId: "meeting_a",
      transcript: "Maya: The Acme Payments Integration work is blocked on the vendor slot.",
      idempotencyKey: "links-unresolved-1",
    });
    expect(unzoned.status).toBe(201);
    expect(await linksFor(deps, unzoned.body.meetingId)).toEqual([]);

    const accountRoom = await postMeeting(base, {
      zoneId: "acme_room",
      transcript: "Arjun: The Acme Payments Integration work is blocked on the vendor slot.",
      idempotencyKey: "links-unresolved-2",
    });
    expect(accountRoom.status).toBe(201);
    expect(await linksFor(deps, accountRoom.body.meetingId)).toEqual([]);
  });

  it("concurrent same-key submissions produce exactly one link on the winner", async () => {
    const { deps, base } = await boot(undefined, { V2_ENABLED: "1" });
    const body = { zoneId: "project_room", fixture: "acme-sync", idempotencyKey: "links-concurrent-1" };
    const [a, b] = await Promise.all([postMeeting(base, body), postMeeting(base, body)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.meetingId).toBe(b.body.meetingId);
    expect(await linksFor(deps, a.body.meetingId)).toHaveLength(1);

    // Workspace isolation: another workspace's claims see no links.
    const foreign = await deps.memory!.linksForMeeting(
      { userId: "maya", name: "Maya", workspaceId: "another-workspace" },
      a.body.meetingId,
    );
    expect(foreign).toEqual([]);
  });

  it("live end: complete server finals win over a partial client transcript and close the session", async () => {
    const complete = "Maya: the deadline moves to 22 Nov\nArjun: confirmed";
    const stub = liveStub("session-live-1", complete);
    registerRoom(WORKSPACE_ID, stub.room);
    try {
      const seen: string[] = [];
      const { base } = await boot((d) => {
        d.llm = summaryLlm(seen);
      });
      const result = await postMeeting(base, {
        zoneId: "acme_room",
        transcript: "Arjun: confirmed",
        idempotencyKey: "session-live-1",
      });
      expect(result.status).toBe(201);
      expect(seen).toEqual([complete]);
      expect(await savedTranscript(base, result.body.meetingId)).toBe(complete);
      expect(stub.closed()).toBe(true);
    } finally {
      unregisterRoom(WORKSPACE_ID, stub.room);
    }
  });

  it("live end: two participants ending concurrently save exactly one meeting with the complete transcript", async () => {
    const complete = "Maya: the deadline moves to 22 Nov\nArjun: confirmed";
    const stub = liveStub("session-live-2", complete);
    registerRoom(WORKSPACE_ID, stub.room);
    try {
      const seen: string[] = [];
      const { base } = await boot((d) => {
        d.llm = summaryLlm(seen);
      });
      const [a, b] = await Promise.all([
        postMeeting(base, {
          zoneId: "acme_room",
          transcript: "Arjun: confirmed",
          idempotencyKey: "session-live-2",
        }),
        postMeeting(base, {
          zoneId: "acme_room",
          transcript: complete,
          idempotencyKey: "session-live-2",
        }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(a.body.meetingId).toBe(b.body.meetingId);
      expect(a.body.proposedChanges).toEqual(b.body.proposedChanges);
      expect(await savedTranscript(base, a.body.meetingId)).toBe(complete);
      expect(stub.closed()).toBe(true);
    } finally {
      unregisterRoom(WORKSPACE_ID, stub.room);
    }
  });

  it("live end: a later independent meeting in the same zone with identical words gets a different key and meeting", async () => {
    const words = "Maya: see you at the board review\nArjun: confirmed";
    const stub = liveStub("session-live-3a", words);
    registerRoom(WORKSPACE_ID, stub.room);
    try {
      const seen: string[] = [];
      const { base } = await boot((d) => {
        d.llm = summaryLlm(seen);
      });
      const first = await postMeeting(base, {
        zoneId: "acme_room",
        transcript: words,
        idempotencyKey: "session-live-3a",
      });
      expect(first.status).toBe(201);
      // The room emptied / session rotated: a new logical meeting, same words.
      stub.setSession("session-live-3b", "");
      const second = await postMeeting(base, {
        zoneId: "acme_room",
        transcript: words,
        idempotencyKey: "session-live-3b",
      });
      expect(second.status).toBe(201);
      expect(second.body.meetingId).not.toBe(first.body.meetingId);
      expect(await savedTranscript(base, second.body.meetingId)).toBe(words);
      expect(seen).toEqual([words, words]);
    } finally {
      unregisterRoom(WORKSPACE_ID, stub.room);
    }
  });

  it("live end: a stale session key saves the client transcript as-is and does not close the current session", async () => {
    const stub = liveStub("session-current", "Maya: buffered finals from the current session");
    registerRoom(WORKSPACE_ID, stub.room);
    try {
      const { base } = await boot((d) => {
        d.llm = summaryLlm([]);
      });
      const result = await postMeeting(base, {
        zoneId: "acme_room",
        transcript: "Maya: posted after a restart",
        idempotencyKey: "session-before-restart",
      });
      expect(result.status).toBe(201);
      expect(await savedTranscript(base, result.body.meetingId)).toBe("Maya: posted after a restart");
      expect(stub.closed()).toBe(false);
    } finally {
      unregisterRoom(WORKSPACE_ID, stub.room);
    }
  });

  it("live end: a matching session with an empty server buffer saves the client transcript and closes", async () => {
    const stub = liveStub("session-live-5", "");
    registerRoom(WORKSPACE_ID, stub.room);
    try {
      const { base } = await boot((d) => {
        d.llm = summaryLlm([]);
      });
      const result = await postMeeting(base, {
        zoneId: "acme_room",
        transcript: "Maya: only the client heard this",
        idempotencyKey: "session-live-5",
      });
      expect(result.status).toBe(201);
      expect(await savedTranscript(base, result.body.meetingId)).toBe(
        "Maya: only the client heard this",
      );
      expect(stub.closed()).toBe(true);
    } finally {
      unregisterRoom(WORKSPACE_ID, stub.room);
    }
  });

  it("live end: the exact Acme fixture transcript is never supplanted by buffered finals", async () => {
    const stub = liveStub("session-live-6", "Maya: unrelated buffered finals");
    registerRoom(WORKSPACE_ID, stub.room);
    try {
      const { base } = await boot();
      const result = await postMeeting(base, {
        zoneId: "acme_room",
        fixture: "acme-sync",
        idempotencyKey: "session-live-6",
      });
      expect(result.status).toBe(201);
      expect(result.body.proposedChanges).toHaveLength(4);
      expect(await savedTranscript(base, result.body.meetingId)).toBe(ACME_SYNC_TRANSCRIPT);
    } finally {
      unregisterRoom(WORKSPACE_ID, stub.room);
    }
  });

  it("live end: a held post landing after room reuse still saves the closing snapshot, not its partial text", async () => {
    const complete = "Maya: the deadline moves to 22 Nov\nArjun: confirmed";
    const stub = liveStub("session-drain-1", complete);
    registerRoom(WORKSPACE_ID, stub.room);
    try {
      const seen: string[] = [];
      const { base } = await boot((d) => {
        d.llm = summaryLlm(seen);
      });
      // The zone emptied (rotation) and the room was reused by a new
      // session before the held last-out post finally lands.
      stub.drain();
      stub.setSession("session-drain-2", "Maya: fresh words for the next meeting");
      const held = await postMeeting(base, {
        zoneId: "acme_room",
        transcript: "Arjun: confirmed",
        idempotencyKey: "session-drain-1",
      });
      expect(held.status).toBe(201);
      expect(await savedTranscript(base, held.body.meetingId)).toBe(complete);
      expect(seen).toEqual([complete]);
      // The snapshot was consumed by that save: replaying the held post
      // returns the same meeting instead of saving again.
      const replay = await postMeeting(base, {
        zoneId: "acme_room",
        transcript: "Arjun: confirmed",
        idempotencyKey: "session-drain-1",
      });
      expect(replay.status).toBe(200);
      expect(replay.body.meetingId).toBe(held.body.meetingId);
      // And the successor session saves only its own words.
      const next = await postMeeting(base, {
        zoneId: "acme_room",
        transcript: "Maya: fresh words for the next meeting",
        idempotencyKey: "session-drain-2",
      });
      expect(next.status).toBe(201);
      expect(next.body.meetingId).not.toBe(held.body.meetingId);
      expect(await savedTranscript(base, next.body.meetingId)).toBe(
        "Maya: fresh words for the next meeting",
      );
    } finally {
      unregisterRoom(WORKSPACE_ID, stub.room);
    }
  });

  it("live end: a zero-finals participant triggers the save from buffered finals via the session-only sentinel", async () => {
    const complete = "Maya: the deadline moves to 22 Nov\nArjun: confirmed";
    const stub = liveStub("session-sentinel-1", complete);
    registerRoom(WORKSPACE_ID, stub.room);
    try {
      const { base } = await boot((d) => {
        d.llm = summaryLlm([]);
      });
      const result = await postMeeting(base, {
        zoneId: "acme_room",
        transcript: "\u200b",
        idempotencyKey: "session-sentinel-1",
      });
      expect(result.status).toBe(201);
      expect(await savedTranscript(base, result.body.meetingId)).toBe(complete);
      expect(stub.closed()).toBe(true);
    } finally {
      unregisterRoom(WORKSPACE_ID, stub.room);
    }
  });

  it("live end: the sentinel with no buffered finals is no-speech and saves nothing", async () => {
    const stub = liveStub("session-sentinel-2", "");
    registerRoom(WORKSPACE_ID, stub.room);
    try {
      const { base } = await boot((d) => {
        d.llm = summaryLlm([]);
      });
      const body = { zoneId: "acme_room", transcript: "\u200b", idempotencyKey: "session-sentinel-2" };
      const first = await postMeeting(base, body);
      expect(first.status).toBe(400);
      // Nothing was saved under the key: a repeat is again no-speech, not a replay.
      const again = await postMeeting(base, body);
      expect(again.status).toBe(400);
    } finally {
      unregisterRoom(WORKSPACE_ID, stub.room);
    }
  });
});
