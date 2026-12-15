import { randomUUID } from "node:crypto";
import type { AuthClaims } from "@office/shared";
import postgres, { type Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { localSupabase } from "./local.js";
import { createPostgresRepo, type PostgresRepo } from "./postgres.js";
import { PostgresLiveTranscriptStore } from "./liveTranscript.js";
import { LIVE_DRAIN_TTL_MS } from "../calls/session.js";
import { createPostgresMemoryStore } from "../memory/postgres.js";
import { LIVE_SESSION_DRAFT_TTL_MS } from "../calls/liveTranscript.js";

vi.setConfig({ testTimeout: 30_000 });

/** Null when no database is reachable: the suite skips instead of failing. */
async function probeDatabase(): Promise<string | null> {
  let databaseUrl: string;
  try {
    databaseUrl = localSupabase().databaseUrl;
  } catch {
    return null;
  }
  const sql = postgres(databaseUrl, { connect_timeout: 5, max: 1 });
  try {
    await sql`SELECT 1`;
    return databaseUrl;
  } catch {
    return null;
  } finally {
    await sql.end();
  }
}

const DATABASE_URL = await probeDatabase();

describe.runIf(DATABASE_URL === null)("PostgresLiveTranscriptStore (skipped)", () => {
  it("needs a disposable Postgres database (`DATABASE_URL`)", () => {
    console.warn("[db] skipping durable transcript suite: no database reachable");
  });
});

describe.runIf(DATABASE_URL !== null)("PostgresLiveTranscriptStore (V2-3B.2)", () => {
  let repo: PostgresRepo;
  let admin: Sql;
  let store: PostgresLiveTranscriptStore;
  const workspaceId = `live-${randomUUID()}`;
  const mayaId = randomUUID();
  const arjunId = randomUUID();
  const zedId = randomUUID();
  const MAYA: AuthClaims = { userId: mayaId, name: "Maya", workspaceId };
  const ARJUN: AuthClaims = { userId: arjunId, name: "Arjun", workspaceId };
  const ZED: AuthClaims = { userId: zedId, name: "Zed", workspaceId };

  const seg = (over: Partial<Parameters<PostgresLiveTranscriptStore["appendFinal"]>[1]> = {}) => ({
    zoneId: "acme_room",
    sessionId: "",
    segmentId: "seg-1",
    trackId: "track-maya",
    clientSeq: 1,
    text: "deadline moves",
    clientTs: 10,
    ...over,
  });

  beforeAll(async () => {
    repo = createPostgresRepo(DATABASE_URL!);
    admin = postgres(DATABASE_URL!, { max: 2 });
    store = new PostgresLiveTranscriptStore(repo);
    await admin`INSERT INTO workspaces (id, name) VALUES (${workspaceId}, 'live test')`;
    for (const userId of [mayaId, arjunId, zedId]) {
      await admin`
        INSERT INTO memberships (workspace_id, user_id, role)
        VALUES (${workspaceId}, ${userId}, 'member')
      `;
    }
  });

  afterAll(async () => {
    if (admin) {
      await admin`DELETE FROM workspaces WHERE id = ${workspaceId}`.catch(() => undefined);
      await admin.end();
    }
    await repo?.close().catch(() => undefined);
  });

  it("adopts one active session per zone for every participant and commits ordered finals", async () => {
    const mine = await store.ensureSession(MAYA, "acme_room", { admitParticipant: true });
    const theirs = await store.ensureSession(ARJUN, "acme_room", { admitParticipant: true });
    expect(theirs.sessionId).toBe(mine.sessionId);
    expect(mine.sessionId.startsWith("live:")).toBe(true);

    const one = await store.appendFinal(MAYA, seg({ sessionId: mine.sessionId }), 1_000);
    expect(one).toMatchObject({ status: "stored", serverSeq: 1 });
    const two = await store.appendFinal(
      ARJUN,
      seg({ sessionId: mine.sessionId, segmentId: "seg-a1", trackId: "track-arjun", clientSeq: 1, text: "confirmed" }),
      1_010,
    );
    expect(two).toMatchObject({ status: "stored", serverSeq: 2 });

    const view = await store.viewForEnd(ARJUN, "acme_room", mine.sessionId);
    expect(view.kind).toBe("ok");
    if (view.kind === "ok") {
      expect(view.view.transcript).toBe("Maya: deadline moves\nArjun: confirmed");
      expect(view.view.participantUserIds.sort()).toEqual([arjunId, mayaId].sort());
      expect(view.view.incomplete).toBe(false);
    }
    // Same-workspace non-participant: forbidden, and no transcript leaks.
    expect((await store.viewForEnd(ZED, "acme_room", mine.sessionId)).kind).toBe("forbidden");
    expect(
      (await store.viewForEnd(MAYA, "acme_room", `live:${randomUUID()}`)).kind,
    ).toBe("unknown");

    // Knowing the session id never admits a stranger: appends and track
    // binds reject until explicit admission binds this connection.
    const forged = await store.appendFinal(
      ZED,
      seg({ sessionId: mine.sessionId, segmentId: "seg-zed", trackId: "track-zed", text: "forged" }),
      1_030,
    );
    expect(forged).toMatchObject({ status: "rejected", reason: "not_participant" });
    expect(
      await store.bindTrack(ZED, { zoneId: "acme_room", sessionId: mine.sessionId, trackId: "track-zed" }, 1_031),
    ).toEqual({ ok: false, reason: "not_participant" });
    const admitted = await store.admit(ZED, {
      zoneId: "acme_room", sessionId: mine.sessionId, connectionId: "conn-zed-1",
    });
    expect(admitted.ok).toBe(true);
    expect(await store.isAdmitted(ZED, {
      zoneId: "acme_room", sessionId: mine.sessionId, connectionId: "conn-zed-1",
    })).toBe(true);
    // Participant history now exists (saved-record reads), and revoking
    // the admission ends live delivery without erasing that history.
    expect((await store.viewForEnd(ZED, "acme_room", mine.sessionId)).kind).toBe("ok");
    await store.revokeAdmission(ZED, {
      zoneId: "acme_room", sessionId: mine.sessionId, connectionId: "conn-zed-1",
    });
    expect(await store.isAdmitted(ZED, {
      zoneId: "acme_room", sessionId: mine.sessionId, connectionId: "conn-zed-1",
    })).toBe(false);
    expect((await store.viewForEnd(ZED, "acme_room", mine.sessionId)).kind).toBe("ok");
  });

  it("token-style ensure (no admitParticipant) mints without binding history (lead correction)", async () => {
    const session = await store.ensureSession(ZED, "token_room", { admitParticipant: false });
    expect(session.sessionId.startsWith("live:")).toBe(true);
    // No participant row, no admission: history reads and appends deny.
    expect((await store.viewForEnd(ZED, "token_room", session.sessionId)).kind).toBe("forbidden");
    const rows = await admin`
      SELECT 1 FROM meeting_session_participants
      WHERE workspace_id = ${workspaceId} AND session_id = ${session.sessionId} AND user_id = ${zedId}
    `;
    expect(rows).toHaveLength(0);
    const denied = await store.appendFinal(
      ZED,
      seg({ zoneId: "token_room", sessionId: session.sessionId, segmentId: "seg-tok", trackId: "track-zed", text: "token only" }),
      1_500,
    );
    expect(denied).toMatchObject({ status: "rejected", reason: "not_participant" });
    // Explicit admission afterwards grants history + live rights at once.
    const admitted = await store.admit(ZED, {
      zoneId: "token_room", sessionId: session.sessionId, connectionId: "conn-zed-token",
    });
    expect(admitted.ok).toBe(true);
    expect((await store.viewForEnd(ZED, "token_room", session.sessionId)).kind).toBe("ok");
  });

  it("deduplicates exact retries, repeats genuinely, and rejects conflicting reuse", async () => {
    const session = await store.ensureSession(MAYA, "project_room", { admitParticipant: true });
    await store.ensureSession(ARJUN, "project_room", { admitParticipant: true });
    const base = seg({ zoneId: "project_room", sessionId: session.sessionId });
    expect((await store.appendFinal(MAYA, base, 2_000)).status).toBe("stored");
    const retry = await store.appendFinal(MAYA, { ...base }, 2_010);
    expect(retry).toMatchObject({ status: "duplicate", serverSeq: 1 });
    // Concurrent identical retries: exactly one stored row survives.
    const burst = await Promise.all(
      Array.from({ length: 5 }, () =>
        store.appendFinal(MAYA, seg({ zoneId: "project_room", sessionId: session.sessionId, segmentId: "seg-burst", trackId: "track-maya", clientSeq: 2, text: "burst" }), 2_020),
      ),
    );
    expect(burst.filter((o) => o.status === "stored")).toHaveLength(1);
    expect(burst.filter((o) => o.status === "duplicate")).toHaveLength(4);
    // Conflicts: same segment different words; same seq different segment;
    // another user on Maya's track.
    expect(
      (await store.appendFinal(MAYA, { ...base, text: "tampered" }, 2_030)).status,
    ).toBe("conflict");
    expect(
      (await store.appendFinal(MAYA, seg({ zoneId: "project_room", sessionId: session.sessionId, segmentId: "seg-x", clientSeq: 1, text: "seq reuse" }), 2_040)).status,
    ).toBe("conflict");
    expect(
      (await store.appendFinal(ARJUN, seg({ zoneId: "project_room", sessionId: session.sessionId, segmentId: "seg-y", clientSeq: 9, text: "hijack" }), 2_050)).status,
    ).toBe("conflict");
    // Genuine repeat (new segment, next seq) stores as its own row.
    const repeat = await store.appendFinal(
      MAYA,
      seg({ zoneId: "project_room", sessionId: session.sessionId, segmentId: "seg-3", clientSeq: 3 }),
      2_060,
    );
    expect(repeat.status).toBe("stored");
    const view = await store.viewForEnd(MAYA, "project_room", session.sessionId);
    expect(view.kind).toBe("ok");
    if (view.kind === "ok") {
      expect(view.view.segmentCount).toBe(3);
      expect(view.view.transcript).toBe(
        "Maya: deadline moves\nMaya: burst\nMaya: deadline moves",
      );
    }
  });

  it("flags gaps, binds tracks for interims, and refuses stale sessions", async () => {
    const session = await store.ensureSession(MAYA, "meeting_a", { admitParticipant: true });
    await store.ensureSession(ARJUN, "meeting_a", { admitParticipant: true });
    const at = (seq: number) =>
      seg({ zoneId: "meeting_a", sessionId: session.sessionId, segmentId: `seg-${seq}`, clientSeq: seq, text: `line ${seq}` });
    await store.appendFinal(MAYA, at(1), 3_000);
    const gapped = await store.appendFinal(MAYA, at(3), 3_020);
    expect(gapped).toMatchObject({ status: "stored", gap: true, incomplete: true });
    let view = await store.viewForEnd(MAYA, "meeting_a", session.sessionId);
    expect(view.kind === "ok" && view.view.gapCount).toBe(1);
    await store.appendFinal(MAYA, at(2), 3_010);
    view = await store.viewForEnd(MAYA, "meeting_a", session.sessionId);
    expect(view.kind === "ok" && view.view.gapCount).toBe(0);
    expect(view.kind === "ok" && view.view.incomplete).toBe(false);

    // Interim binding: Arjun's track binds; Maya cannot claim it after.
    expect(
      (await store.bindTrack(ARJUN, { zoneId: "meeting_a", sessionId: session.sessionId, trackId: "track-arjun" }, 3_030)).ok,
    ).toBe(true);
    expect(
      await store.bindTrack(MAYA, { zoneId: "meeting_a", sessionId: session.sessionId, trackId: "track-arjun" }, 3_031),
    ).toEqual({ ok: false, reason: "track_conflict" });

    // Wrong zone is rejected before anything is stored.
    const wrong = await store.appendFinal(
      MAYA,
      seg({ zoneId: "acme_room", sessionId: session.sessionId, segmentId: "seg-z", clientSeq: 4 }),
      3_040,
    );
    expect(wrong).toMatchObject({ status: "rejected", reason: "zone_mismatch" });
  });

  it("bounds overflow with safe counts and still acks stored duplicates", async () => {
    const small = new PostgresLiveTranscriptStore(repo, { maxSegments: 2, maxChars: 100_000 });
    const session = await small.ensureSession(MAYA, "customer_room", { admitParticipant: true });
    const at = (seq: number, text: string) =>
      seg({ zoneId: "customer_room", sessionId: session.sessionId, segmentId: `seg-${seq}`, clientSeq: seq, text });
    expect((await small.appendFinal(MAYA, at(1, "one"), 4_000)).status).toBe("stored");
    expect((await small.appendFinal(MAYA, at(2, "two"), 4_010)).status).toBe("stored");
    const over = await small.appendFinal(MAYA, at(3, "three"), 4_020);
    expect(over).toMatchObject({
      status: "overflow",
      incomplete: true,
      keptSegments: 2,
      overflowSegments: 1,
    });
    // Exact retry of a kept segment still duplicates, never overflows.
    expect((await small.appendFinal(MAYA, at(1, "one"), 4_030)).status).toBe("duplicate");
    const view = await small.viewForEnd(MAYA, "customer_room", session.sessionId);
    expect(view.kind === "ok" && view.view.overflowCount).toBe(1);
    expect(view.kind === "ok" && view.view.incomplete).toBe(true);
  });

  it("reopens a drained session for its participant after drain, and expires abandoned drafts", async () => {
    const session = await store.ensureSession(MAYA, "library_room", { admitParticipant: true });
    await store.appendFinal(
      MAYA,
      seg({ zoneId: "library_room", sessionId: session.sessionId, segmentId: "seg-1", text: "before drain" }),
      5_000,
    );
    expect(await store.drainSession(MAYA, "library_room", session.sessionId)).toBe(true);
    // Finals during drain are refused; a participant re-entering reopens.
    const duringDrain = await store.appendFinal(
      MAYA,
      seg({ zoneId: "library_room", sessionId: session.sessionId, segmentId: "seg-2", clientSeq: 2, text: "during drain" }),
      5_010,
    );
    expect(duringDrain.status).toBe("rejected");
    const reopened = await store.ensureSession(MAYA, "library_room");
    expect(reopened.sessionId).toBe(session.sessionId);
    expect(reopened.state).toBe("active");

    // Abandoned active draft: backdate activity, sweep deletes its segments.
    const abandoned = await store.ensureSession(MAYA, "team_a_room", { admitParticipant: true });
    await store.appendFinal(
      MAYA,
      seg({ zoneId: "team_a_room", sessionId: abandoned.sessionId, segmentId: "seg-1", text: "abandoned words" }),
      5_020,
    );
    await admin`
      UPDATE meeting_sessions SET last_activity_at = ${Date.now() - LIVE_SESSION_DRAFT_TTL_MS - 1}
      WHERE workspace_id = ${workspaceId} AND session_id = ${abandoned.sessionId}
    `;
    const expiredCount = await store.sweepExpired(workspaceId);
    expect(expiredCount).toBeGreaterThanOrEqual(1);
    const rows = await admin`
      SELECT state, segment_count FROM meeting_sessions
      WHERE workspace_id = ${workspaceId} AND session_id = ${abandoned.sessionId}
    `;
    expect(rows[0]).toMatchObject({ state: "expired", segment_count: 0 });
    const segRows = await admin`
      SELECT 1 FROM meeting_transcript_segments
      WHERE workspace_id = ${workspaceId} AND session_id = ${abandoned.sessionId}
    `;
    expect(segRows).toHaveLength(0);
    void LIVE_DRAIN_TTL_MS;
  });

  it("closes under its meeting and cascades with meeting deletion", async () => {
    const session = await store.ensureSession(MAYA, "ops_room", { admitParticipant: true });
    await store.appendFinal(
      MAYA,
      seg({ zoneId: "ops_room", sessionId: session.sessionId, segmentId: "seg-1", text: "to be saved" }),
      6_000,
    );
    const meetingId = randomUUID();
    await admin`
      INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions, live_session_id)
      VALUES (${meetingId}, ${workspaceId}, 'ops_room', ${Date.now()}, 'Maya: to be saved', 's', '[]', ${session.sessionId})
    `;
    expect(await store.closeSession(MAYA, "ops_room", session.sessionId, meetingId)).toBe(true);
    // Idempotent re-close for the same meeting; late finals refused.
    expect(await store.closeSession(MAYA, "ops_room", session.sessionId, meetingId)).toBe(true);
    expect(
      (await store.appendFinal(MAYA, seg({ zoneId: "ops_room", sessionId: session.sessionId, segmentId: "seg-2", clientSeq: 2, text: "late" }), 6_010)).status,
    ).toBe("rejected");
    // Participant-only meeting read through the repo.
    expect(await repo.meeting(ZED, meetingId)).toBeNull();
    expect((await repo.meeting(MAYA, meetingId))?.id).toBe(meetingId);

    // Ongoing membership is required too: revoking Maya's membership
    // hides the live meeting even though her participant row remains.
    await admin`DELETE FROM memberships WHERE workspace_id = ${workspaceId} AND user_id = ${mayaId}`;
    expect(await repo.meeting(MAYA, meetingId)).toBeNull();
    expect((await store.viewForEnd(MAYA, "ops_room", session.sessionId)).kind).toBe("forbidden");
    await admin`
      INSERT INTO memberships (workspace_id, user_id, role)
      VALUES (${workspaceId}, ${mayaId}, 'member')
    `;
    expect((await repo.meeting(MAYA, meetingId))?.id).toBe(meetingId);

    // Proposal evidence quotes follow the same participant rule.
    const changeId = randomUUID();
    await admin`
      INSERT INTO proposed_changes
        (id, workspace_id, meeting_id, type, target_table, target_id, before, after, status, needs_review)
      VALUES (${changeId}, ${workspaceId}, ${meetingId}, 'task_create', 'tasks', NULL, NULL,
        '{"title":"x","evidence":[{"quote":"secret excerpt","start":0,"end":6}]}'::jsonb, 'pending', FALSE)
    `;
    expect((await repo.changes(ZED, { meetingId })).map((c) => c.id)).not.toContain(changeId);
    expect((await repo.changes(MAYA, { meetingId })).map((c) => c.id)).toContain(changeId);

    // Derived evidence exists pre-deletion (as the indexing worker writes it).
    await admin`
      INSERT INTO evidence_documents
        (id, workspace_id, source_type, source_id, revision, authority, text, speaker,
         start_offset, end_offset, occurred_at, content_hash, deleted)
      VALUES (${`${meetingId}:0`}, ${workspaceId}, 'meeting', ${meetingId}, 1, 'statement',
        'to be saved', 'Maya', 6, 17, ${Date.now()}, 'hash-1', FALSE)
    `;
    const preDocs = await admin`
      SELECT count(*)::int AS n FROM evidence_documents WHERE source_id = ${meetingId}
    `;
    expect(preDocs[0].n).toBe(1);

    await admin`DELETE FROM meetings WHERE id = ${meetingId}`;

    // Atomic purge: derived text gone, indexing fence tombstoned.
    const purged = await admin`
      SELECT count(*)::int AS n FROM evidence_documents WHERE source_id = ${meetingId}
    `;
    expect(purged[0].n).toBe(0);
    const fence = await admin`
      SELECT deleted FROM indexing_sources
      WHERE workspace_id = ${workspaceId} AND source_id = ${meetingId}
    `;
    expect(fence[0]?.["deleted"]).toBe(true);
    // A late worker publish cannot resurrect the purged source.
    const memory = createPostgresMemoryStore(repo);
    await memory.upsertDocuments(MAYA, [{
      id: `${meetingId}:0`,
      workspaceId,
      sourceType: "meeting",
      sourceId: meetingId,
      revision: 2,
      authority: "statement",
      text: "resurrected words",
      speaker: "Maya",
      startOffset: 0,
      endOffset: 17,
      occurredAt: Date.now(),
      contentHash: "hash-2",
    }]);
    const afterResurrect = await admin`
      SELECT count(*)::int AS n FROM evidence_documents WHERE source_id = ${meetingId}
    `;
    expect(afterResurrect[0].n).toBe(0);
    const gone = await admin`
      SELECT 1 FROM meeting_sessions WHERE workspace_id = ${workspaceId} AND session_id = ${session.sessionId}
    `;
    expect(gone).toHaveLength(0);
    const segGone = await admin`
      SELECT 1 FROM meeting_transcript_segments WHERE workspace_id = ${workspaceId} AND session_id = ${session.sessionId}
    `;
    expect(segGone).toHaveLength(0);
  });
});
