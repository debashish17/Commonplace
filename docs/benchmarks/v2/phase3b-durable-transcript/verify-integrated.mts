/**
 * Integrated verification for V2-3B.2 durable transcripts (not product code).
 *
 * Drives the REAL built server process over the real office-room socket
 * transport and HTTP API against a disposable Postgres database:
 * two authenticated users speak scoped finals in a callable room, the
 * server process is restarted (Postgres retained), a participant returns
 * and reopens the same session, the other participant ends it by the
 * named live end, and the saved fixture meeting is inspected/approved.
 * Also covers duplicate retry, identity conflict, room reuse with stale
 * packets, restricted reads (same-workspace non-participant), abandoned
 * draft expiry cleanup, evidence RLS, and meeting-deletion cascade.
 *
 * To rerun (sandbox-only): build the server, create+seed a disposable
 * DB (see the report), then from `apps/server` (with `@colyseus/sdk`
 * resolvable, e.g. symlinked from the web workspace):
 *   PORT=<server port> DATABASE_URL=<disposable> \
 *     pnpm exec tsx verify-integrated.mts phase1
 *   # restart the server process here (same env/DB)
 *   PORT=<server port> DATABASE_URL=<disposable> \
 *     pnpm exec tsx verify-integrated.mts phase2
 * Speech is synthetic: the public Acme fixture lines sent as scoped
 * segments, extracted by the deterministic FixtureLlm (no provider).
 * No LiveKit media is involved (calls off); track ids are the synthetic
 * MediaStreamTrack-style ids a browser would supply.
 */
import { writeFileSync, readFileSync } from "node:fs";
import { Client } from "@colyseus/sdk";
import {
  FIXTURE_TRANSCRIPTS,
  PROTOCOL_VERSION,
  WORKSPACE_ID,
  WORLD,
  ZONES,
  OFFICE_WALK,
  zoneAt,
} from "@office/shared";
import postgres from "postgres";
import { createPostgresRepo } from "./src/db/postgres.js";
import { createPostgresMemoryStore } from "./src/memory/postgres.js";

const PORT = process.env.PORT ?? "2599";
const BASE = `http://127.0.0.1:${PORT}`;
const STATE = process.env.STATE_FILE ?? "/tmp/3b2-state.json";
const MAYA_UUID = "11111111-1111-4111-8111-111111111111";
const ZED_UUID = "dev-zed"; // DevAuth legacy id for non-demo names; seeded as a workspace member (see report).
const LOOK = {
  body: "casual", top: "#f2f2ef", accent: "#f2f2ef", bottom: "#34495e",
  shoes: "#24262a", height: 1.68,
} as const;

const checks: { name: string; pass: boolean; detail?: string }[] = [];
function check(name: string, pass: boolean, detail?: string): void {
  checks.push({ name, pass, ...(detail ? { detail } : {}) });
  if (!pass) console.error(`FAIL ${name} ${detail ?? ""}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, label: string, timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${label}`);
    await sleep(50);
  }
}

function zonePoint(zoneId: string): { x: number; z: number } {
  const zone = ZONES.find((z) => z.id === zoneId)!;
  const cx = zone.x + zone.w / 2;
  const cz = zone.z + zone.d / 2;
  for (let r = 0; r <= 6; r += 0.25) {
    for (let k = 0; k < 24; k += 1) {
      const a = (k / 24) * Math.PI * 2;
      const p = { x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r };
      if (OFFICE_WALK.isWalkable(p.x, p.z) && zoneAt(p.x, p.z)?.id === zoneId) return p;
    }
  }
  throw new Error(`no walkable point in ${zoneId}`);
}

interface Member {
  name: string;
  room: InstanceType<Client["joinOrCreate"]> extends Promise<infer R> ? R : never;
  announcements: Record<string, unknown>[];
  acks: Record<string, unknown>[];
  captions: Record<string, unknown>[];
}

async function join(name: string): Promise<Member> {
  const client = new Client(BASE);
  client.auth.token = `dev:${name}`;
  const room = await client.joinOrCreate("office", {
    protocol: PROTOCOL_VERSION,
    displayName: name,
    workspaceId: WORKSPACE_ID,
    look: { ...LOOK },
  });
  const member: Member = { name, room: room as Member["room"], announcements: [], acks: [], captions: [] };
  room.onMessage("call_session", (m: unknown) => member.announcements.push(m as Record<string, unknown>));
  room.onMessage("caption_ack", (m: unknown) => member.acks.push(m as Record<string, unknown>));
  room.onMessage("caption", (m: unknown) => member.captions.push(m as Record<string, unknown>));
  return member;
}

async function teleport(member: Member, x: number, z: number, zoneId?: string): Promise<void> {
  member.room.send("teleport_admin", { x, z });
  if (zoneId) {
    await waitFor(
      () => (member.room.state as unknown as { players?: Map<string, { zoneId: string }> })
        .players?.get(member.room.sessionId)?.zoneId === zoneId,
      `${member.name} in ${zoneId}`,
    );
    void zoneId;
  } else {
    await sleep(300);
  }
}

function scoped(
  member: Member,
  input: { sessionId: string; segmentId: string; trackId: string; clientSeq: number; text: string; final?: boolean },
): void {
  member.room.send("caption_send", {
    text: input.text,
    final: input.final ?? true,
    ts: Date.now(),
    sessionId: input.sessionId,
    segmentId: input.segmentId,
    trackId: input.trackId,
    clientSeq: input.clientSeq,
  });
}

async function waitAck(
  member: Member,
  pred: (a: Record<string, unknown>) => boolean,
  label: string,
): Promise<Record<string, unknown>> {
  await waitFor(() => member.acks.some(pred), `${member.name} ack ${label}`);
  return member.acks.find(pred)!;
}

/** Explicit call admission for this connection; the server confirms with an active announcement to this client. */
async function admit(member: Member, zoneId: string, sessionId: string): Promise<void> {
  const before = member.announcements.filter((a) => a["sessionId"] === sessionId && a["state"] === "active").length;
  member.room.send("call_admit", { zoneId, sessionId });
  await waitFor(
    () => member.announcements.filter((a) => a["sessionId"] === sessionId && a["state"] === "active").length > before,
    `${member.name} admission confirmation`,
  );
}

function leaveCall(member: Member, zoneId: string, sessionId: string): void {
  member.room.send("call_leave", { zoneId, sessionId });
}

async function http(name: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer dev:${name}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { json = { raw: text.slice(0, 80) }; }
  return { status: res.status, body: json };
}

const FIXTURE_LINES = FIXTURE_TRANSCRIPTS["acme-sync"].split("\n").map((line) => {
  const idx = line.indexOf(": ");
  return { name: line.slice(0, idx), text: line.slice(idx + 2) };
});

const sql = postgres(process.env.DATABASE_URL ?? "", { max: 2 });

async function phase1(): Promise<void> {
  const maya = await join("Maya");
  const arjun = await join("Arjun");
  const point = zonePoint("acme_room");
  await teleport(maya, point.x, point.z, "acme_room");
  await teleport(arjun, point.x, point.z, "acme_room");
  await waitFor(() => maya.announcements.some((a) => a["state"] === "active"), "maya announcement");
  await waitFor(() => arjun.announcements.some((a) => a["state"] === "active"), "arjun announcement");
  const sessionId = String(maya.announcements.find((a) => a["state"] === "active")!["sessionId"]);
  check("same session announced to both participants", arjun.announcements.some((a) => a["sessionId"] === sessionId));
  // Movement/announcement alone grants nothing: explicit admission next.
  await admit(maya, "acme_room", sessionId);
  await admit(arjun, "acme_room", sessionId);

  scoped(maya, { sessionId, segmentId: "m-1", trackId: "track-maya", clientSeq: 1, text: FIXTURE_LINES[0].text, final: false });
  scoped(maya, { sessionId, segmentId: "m-1", trackId: "track-maya", clientSeq: 1, text: FIXTURE_LINES[0].text });
  const ack1 = await waitAck(maya, (a) => a["segmentId"] === "m-1" && a["status"] === "stored", "stored m-1");
  check("line1 stored serverSeq 1", ack1["serverSeq"] === 1);
  scoped(arjun, { sessionId, segmentId: "a-1", trackId: "track-arjun", clientSeq: 1, text: FIXTURE_LINES[1].text });
  const ack2 = await waitAck(arjun, (a) => a["status"] === "stored", "stored a-1");
  check("line2 stored serverSeq 2", ack2["serverSeq"] === 2);

  // Exact retry: duplicate ack, no second row (verified in SQL below).
  scoped(maya, { sessionId, segmentId: "m-1", trackId: "track-maya", clientSeq: 1, text: FIXTURE_LINES[0].text });
  await waitAck(maya, (a) => a["segmentId"] === "m-1" && a["status"] === "duplicate", "duplicate m-1");
  check("duplicate retry acked", true);
  // Conflicting reuse: rejected, never stored.
  scoped(maya, { sessionId, segmentId: "m-1", trackId: "track-maya", clientSeq: 1, text: "tampered words" });
  await waitAck(maya, (a) => a["status"] === "conflict", "conflict m-1");
  check("conflicting reuse rejected", true);

  await sleep(400);
  const segRows = await sql`
    SELECT count(*)::int AS n FROM meeting_transcript_segments
    WHERE session_id = ${sessionId}
  `;
  check("draft segments committed pre-restart (2, retry deduped)", segRows[0].n === 2, `n=${segRows[0].n}`);
  const evidence = await sql`
    SELECT count(*)::int AS n FROM evidence_documents WHERE source_type = 'meeting'
  `;
  check("no indexing of unapproved draft speech", evidence[0].n === 0, `documents=${evidence[0].n}`);

  writeFileSync(STATE, JSON.stringify({ sessionId }));
  await maya.room.leave();
  await arjun.room.leave();
  await sleep(1_000); // let the drain commit before the orchestrator kills the process
  console.log(JSON.stringify({ phase: "phase1", sessionId, checks }, null, 2));
  await sql.end().catch(() => undefined);
  process.exit(checks.some((c) => !c.pass) ? 1 : 0);
}

async function phase2(): Promise<void> {
  const state = JSON.parse(readFileSync(STATE, "utf8")) as { sessionId: string };
  const sessionId = state.sessionId;
  const maya = await join("Maya");
  const arjun = await join("Arjun");
  const point = zonePoint("acme_room");
  await teleport(maya, point.x, point.z, "acme_room");
  await teleport(arjun, point.x, point.z, "acme_room");
  await waitFor(
    () => maya.announcements.some((a) => a["sessionId"] === sessionId && a["state"] === "active"),
    "maya reopened announcement",
  );
  check("session reopened after restart with the same id", true);
  await waitFor(
    () => arjun.announcements.some((a) => a["sessionId"] === sessionId && a["state"] === "active"),
    "arjun reopened announcement",
  );
  // Genuine participants explicitly admit on their new connections.
  await admit(maya, "acme_room", sessionId);
  await admit(arjun, "acme_room", sessionId);
  // Bystander: same zone, knows the session id, never admits (declines).
  const zed = await join("Zed");
  await teleport(zed, point.x, point.z, "acme_room");
  await waitFor(
    () => zed.announcements.some((a) => a["sessionId"] === sessionId && a["state"] === "active"),
    "zed knows session id from announcement",
  );

  scoped(maya, { sessionId, segmentId: "m-2", trackId: "track-maya", clientSeq: 2, text: FIXTURE_LINES[2].text });
  await waitAck(maya, (a) => a["segmentId"] === "m-2" && a["status"] === "stored", "stored m-2");
  check("declined bystander receives no live captions", zed.captions.length === 0, `zedCaptions=${zed.captions.length}`);
  // Forged send with the known session id but no admission: rejected, never stored.
  scoped(zed, { sessionId, segmentId: "z-1", trackId: "track-zed", clientSeq: 1, text: "forged bystander words" });
  const forgedAck = await waitAck(zed, (a) => a["segmentId"] === "z-1", "forged ack");
  check(
    "bystander forged scoped send rejected without admission",
    forgedAck["status"] === "rejected",
    `status=${String(forgedAck["status"])} reason=${String(forgedAck["reason"])}`,
  );
  scoped(arjun, { sessionId, segmentId: "a-2", trackId: "track-arjun", clientSeq: 2, text: FIXTURE_LINES[3].text });
  const ackA2 = await waitAck(arjun, (a) => a["segmentId"] === "a-2" && a["status"] === "stored", "stored a-2");
  check("forged send stored nothing (next serverSeq is 4)", ackA2["serverSeq"] === 4, `serverSeq=${String(ackA2["serverSeq"])}`);

  // Leave stops live delivery; re-admission restores it (history kept).
  const arjunCaptionsBefore = arjun.captions.length;
  leaveCall(arjun, "acme_room", sessionId);
  await sleep(300);
  scoped(maya, { sessionId, segmentId: "m-3", trackId: "track-maya", clientSeq: 3, text: FIXTURE_LINES[4].text.slice(0, 24), final: false });
  await sleep(700);
  check("after call_leave no live delivery to the leaver", arjun.captions.length === arjunCaptionsBefore);
  await admit(arjun, "acme_room", sessionId);
  scoped(maya, { sessionId, segmentId: "m-3", trackId: "track-maya", clientSeq: 3, text: FIXTURE_LINES[4].text.slice(0, 48), final: false });
  await waitFor(
    () => arjun.captions.some((c) => c["segmentId"] === "m-3"),
    "arjun receives interim after re-admission",
  );
  check("re-admission restores live delivery", true);
  scoped(maya, { sessionId, segmentId: "m-3", trackId: "track-maya", clientSeq: 3, text: FIXTURE_LINES[4].text });
  const last = await waitAck(maya, (a) => a["segmentId"] === "m-3" && a["status"] === "stored", "stored m-3");
  check("pre-restart + post-restart speech in one ordered session", last["serverSeq"] === 5, `serverSeq=${String(last["serverSeq"])}`);

  // The other participant ends by the named live end.
  const ended = await http("Arjun", "POST", "/meetings", { zoneId: "acme_room", liveEnd: { sessionId } });
  check("named live end by second participant saves (201)", ended.status === 201, `status=${ended.status}`);
  const meetingId = String(ended.body["meetingId"] ?? "");
  const proposals = (ended.body["proposedChanges"] as Record<string, unknown>[]) ?? [];
  check("fixture extraction produced proposals", proposals.length >= 1, `count=${proposals.length}`);

  const got = await http("Maya", "GET", `/meetings/${meetingId}`);
  check(
    "saved transcript is the exact ordered fixture transcript",
    got.status === 200 && got.body["transcript"] === FIXTURE_TRANSCRIPTS["acme-sync"],
  );

  const milestone = proposals.find((p) => p["type"] === "milestone_date");
  if (milestone) {
    const approved = await http("Maya", "POST", `/proposed-changes/${String(milestone["id"])}/approve`);
    check("participant approves milestone proposal", approved.status === 200, `status=${approved.status}`);
    const rows = await sql`
      SELECT target_date FROM milestones WHERE id = 'ac0e0004-0004-4004-8004-000000000004'
    `;
    check("approved date applied (2026-11-22)", rows[0]?.["target_date"] === "2026-11-22", `date=${String(rows[0]?.["target_date"])}`);
  } else {
    check("milestone proposal present to approve", false);
  }

  const zedRead = await http("Zed", "GET", `/meetings/${meetingId}`);
  check("same-workspace non-participant cannot read saved live meeting (404)", zedRead.status === 404, `status=${zedRead.status}`);
  const zedChanges = await http("Zed", "GET", `/proposed-changes?meetingId=${meetingId}`);
  const mayaChanges = await http("Maya", "GET", `/proposed-changes?meetingId=${meetingId}`);
  check(
    "proposal evidence quotes participant-only (zed 0, maya >0)",
    zedChanges.status === 200 && ((zedChanges.body["changes"] as unknown[]) ?? []).length === 0 &&
      ((mayaChanges.body["changes"] as unknown[]) ?? []).length > 0,
    `zed=${String(((zedChanges.body["changes"] as unknown[]) ?? []).length)} maya=${String(((mayaChanges.body["changes"] as unknown[]) ?? []).length)}`,
  );
  const retry = await http("Arjun", "POST", "/meetings", { zoneId: "acme_room", liveEnd: { sessionId } });
  check("live-end retry replays original meeting (200, same id)", retry.status === 200 && retry.body["meetingId"] === meetingId);
  const zedEnd = await http("Zed", "POST", "/meetings", { zoneId: "acme_room", liveEnd: { sessionId } });
  check("non-participant named end refused without leak (403)", zedEnd.status === 403, `status=${zedEnd.status} error=${String(zedEnd.body["error"])}`);
  await waitFor(
    () => maya.announcements.some((a) => a["sessionId"] === sessionId && a["state"] === "closed"),
    "closed announcement",
  );
  check("closed announcement reached remaining participant", true);

  // Room reuse: leave + re-enter mints a successor; old packets stay fenced.
  await teleport(maya, WORLD.spawn.x, WORLD.spawn.z);
  await sleep(600);
  await teleport(maya, point.x, point.z, "acme_room");
  await waitFor(
    () => maya.announcements.some((a) => a["state"] === "active" && a["sessionId"] !== sessionId),
    "successor announcement",
  );
  const successorId = String(
    maya.announcements.filter((a) => a["state"] === "active").at(-1)!["sessionId"],
  );
  check("successor session differs after close (room reuse)", successorId !== sessionId);
  scoped(maya, { sessionId, segmentId: "m-old", trackId: "track-maya", clientSeq: 9, text: "stale packet" });
  const staleAck = await waitAck(maya, (a) => a["segmentId"] === "m-old", "stale ack");
  check("stale-session packet rejected after reuse", staleAck["status"] === "rejected", `status=${String(staleAck["status"])} reason=${String(staleAck["reason"])}`);
  await admit(maya, "acme_room", successorId);
  scoped(maya, { sessionId: successorId, segmentId: "s-1", trackId: "track-maya", clientSeq: 1, text: "successor words" });
  await waitAck(maya, (a) => a["segmentId"] === "s-1" && a["status"] === "stored", "stored successor");
  const ended2 = await http("Maya", "POST", "/meetings", { zoneId: "acme_room", liveEnd: { sessionId: successorId } });
  check("successor meeting saves (201)", ended2.status === 201, `status=${ended2.status}`);
  const meeting2Id = String(ended2.body["meetingId"] ?? "");
  const got2 = await http("Maya", "GET", `/meetings/${meeting2Id}`);
  check("successor transcript contains only its own words", got2.body["transcript"] === "Maya: successor words");
  check("bystander received no captions for the whole meeting", zed.captions.length === 0, `zedCaptions=${zed.captions.length}`);

  // Abandoned draft expiry: backdate, then a zone entry sweeps it.
  const projPoint = zonePoint("project_room");
  await teleport(maya, projPoint.x, projPoint.z, "project_room");
  await waitFor(() => maya.announcements.some((a) => a["zoneId"] === "project_room" && a["state"] === "active"), "project announcement");
  const abandonedId = String(
    maya.announcements.filter((a) => a["zoneId"] === "project_room" && a["state"] === "active").at(-1)!["sessionId"],
  );
  await admit(maya, "project_room", abandonedId);
  scoped(maya, { sessionId: abandonedId, segmentId: "x-1", trackId: "track-maya", clientSeq: 1, text: "abandoned draft words" });
  await waitAck(maya, (a) => a["segmentId"] === "x-1" && a["status"] === "stored", "stored abandoned");
  await sql`
    UPDATE meeting_sessions SET last_activity_at = ${Date.now() - 25 * 60 * 60_000}
    WHERE session_id = ${abandonedId}
  `;
  await teleport(arjun, projPoint.x, projPoint.z, "project_room");
  await waitFor(
    () => arjun.announcements.some((a) => a["zoneId"] === "project_room" && a["state"] === "active"),
    "arjun project announcement",
  );
  await sleep(800);
  const abandonedRows = await sql`
    SELECT state, segment_count FROM meeting_sessions WHERE session_id = ${abandonedId}
  `;
  const abandonedSegs = await sql`
    SELECT count(*)::int AS n FROM meeting_transcript_segments WHERE session_id = ${abandonedId}
  `;
  check(
    "abandoned draft expired and segments deleted on sweep",
    abandonedRows[0]?.["state"] === "expired" && abandonedSegs[0].n === 0,
    `state=${String(abandonedRows[0]?.["state"])} segs=${abandonedSegs[0].n}`,
  );

  // Evidence indexing (poller) + participant RLS on derived documents.
  let evidenceCount = 0;
  for (let i = 0; i < 30 && evidenceCount === 0; i += 1) {
    const rows = await sql`
      SELECT count(*)::int AS n FROM evidence_documents
      WHERE source_type = 'meeting' AND source_id::text = ${meetingId} AND deleted = FALSE
    `;
    evidenceCount = rows[0].n;
    if (evidenceCount === 0) await sleep(1_000);
  }
  check("saved meeting indexed after end (poller)", evidenceCount > 0, `documents=${evidenceCount}`);
  const rls = await sql.begin(async (tx) => {
    await tx`SET LOCAL ROLE authenticated`;
    await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: ZED_UUID })}, true)`;
    const zed = await tx`
      SELECT count(*)::int AS n FROM evidence_documents
      WHERE source_type = 'meeting' AND source_id::text = ${meetingId} AND deleted = FALSE
    `;
    await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: MAYA_UUID })}, true)`;
    const mayaDocs = await tx`
      SELECT count(*)::int AS n FROM evidence_documents
      WHERE source_type = 'meeting' AND source_id::text = ${meetingId} AND deleted = FALSE
    `;
    return { zed: zed[0].n, maya: mayaDocs[0].n };
  });
  check("evidence RLS: non-participant sees 0, participant sees docs", rls.zed === 0 && rls.maya > 0, `zed=${rls.zed} maya=${rls.maya}`);

  // Ongoing membership is required as well as participation: revoking
  // Maya's membership hides even her own successor meeting; restoring
  // it brings the participant read back.
  await sql`DELETE FROM memberships WHERE workspace_id = ${WORKSPACE_ID} AND user_id = ${MAYA_UUID}`;
  const revoked = await http("Maya", "GET", `/meetings/${meeting2Id}`);
  check("membership revoked: participant read denied (404)", revoked.status === 404, `status=${revoked.status}`);
  await sql`
    INSERT INTO memberships (workspace_id, user_id, role)
    VALUES (${WORKSPACE_ID}, ${MAYA_UUID}, 'member')
  `;
  const restored = await http("Maya", "GET", `/meetings/${meeting2Id}`);
  check("membership restored: participant read returns (200)", restored.status === 200);

  // Deletion cascade: deleting the meeting removes session + segments,
  // purges derived evidence atomically, and fences re-indexing.
  await sql`DELETE FROM meetings WHERE id = ${meetingId}`;
  const goneSessions = await sql`SELECT count(*)::int AS n FROM meeting_sessions WHERE session_id = ${sessionId}`;
  const goneSegs = await sql`SELECT count(*)::int AS n FROM meeting_transcript_segments WHERE session_id = ${sessionId}`;
  check("meeting deletion cascades live rows", goneSessions[0].n === 0 && goneSegs[0].n === 0);
  const rawDocs = await sql`
    SELECT count(*)::int AS n FROM evidence_documents
    WHERE source_type = 'meeting' AND source_id::text = ${meetingId}
  `;
  check("derived evidence purged on deletion (raw rows gone)", rawDocs[0].n === 0, `rows=${rawDocs[0].n}`);
  const fence = await sql`
    SELECT deleted FROM indexing_sources
    WHERE workspace_id = ${WORKSPACE_ID} AND source_id = ${meetingId}
  `;
  check("indexing fence tombstoned on deletion", fence[0]?.["deleted"] === true);
  const afterDeleteRls = await sql.begin(async (tx) => {
    const read = async (sub: string) => {
      await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub })}, true)`;
      const rows = await tx`
        SELECT count(*)::int AS n FROM evidence_documents
        WHERE source_type = 'meeting' AND source_id::text = ${meetingId}
      `;
      const fts = await tx`
        SELECT count(*)::int AS n FROM evidence_documents
        WHERE deleted = FALSE AND tsv @@ plainto_tsquery('english', 'go-live')
          AND source_type = 'meeting' AND source_id::text = ${meetingId}
      `;
      return { rows: rows[0].n, fts: fts[0].n };
    };
    await tx`SET LOCAL ROLE authenticated`;
    const maya = await read(MAYA_UUID);
    const zed = await read(ZED_UUID);
    return { maya, zed };
  });
  check(
    "after deletion both participant and non-participant see zero raw/FTS evidence",
    afterDeleteRls.maya.rows === 0 && afterDeleteRls.maya.fts === 0 &&
      afterDeleteRls.zed.rows === 0 && afterDeleteRls.zed.fts === 0,
    `maya=${JSON.stringify(afterDeleteRls.maya)} zed=${JSON.stringify(afterDeleteRls.zed)}`,
  );

  // A late worker publish cannot resurrect the deleted source (fence).
  const repo2 = createPostgresRepo(process.env.DATABASE_URL ?? "");
  try {
    const memory = createPostgresMemoryStore(repo2);
    await memory.upsertDocuments(
      { userId: MAYA_UUID, name: "Maya", workspaceId: WORKSPACE_ID },
      [{
        id: `${meetingId}:0`,
        workspaceId: WORKSPACE_ID,
        sourceType: "meeting",
        sourceId: meetingId,
        revision: 2,
        authority: "statement",
        text: "resurrected go-live words",
        speaker: "Maya",
        startOffset: 0,
        endOffset: 25,
        occurredAt: Date.now(),
        contentHash: "resurrect-1",
      }],
    );
  } finally {
    await repo2.close().catch(() => undefined);
  }
  const afterResurrect = await sql`
    SELECT count(*)::int AS n FROM evidence_documents
    WHERE source_type = 'meeting' AND source_id::text = ${meetingId}
  `;
  check("late indexing publish cannot resurrect deleted evidence", afterResurrect[0].n === 0, `rows=${afterResurrect[0].n}`);

  // Successor intact: row, transcript read, segments, and its own evidence.
  const survivor = await sql`SELECT count(*)::int AS n FROM meetings WHERE id = ${meeting2Id}`;
  const survivorSegs = await sql`
    SELECT count(*)::int AS n FROM meeting_transcript_segments WHERE session_id = ${successorId}
  `;
  const got2After = await http("Maya", "GET", `/meetings/${meeting2Id}`);
  check(
    "successor meeting unaffected by deletion",
    survivor[0].n === 1 && survivorSegs[0].n >= 1 && got2After.status === 200 &&
      got2After.body["transcript"] === "Maya: successor words",
  );
  let successorDocs = 0;
  for (let i = 0; i < 15 && successorDocs === 0; i += 1) {
    const rows = await sql`
      SELECT count(*)::int AS n FROM evidence_documents
      WHERE source_type = 'meeting' AND source_id::text = ${meeting2Id} AND deleted = FALSE
    `;
    successorDocs = rows[0].n;
    if (successorDocs === 0) await sleep(1_000);
  }
  check("successor evidence indexed and intact", successorDocs > 0, `documents=${successorDocs}`);

  await maya.room.leave().catch(() => undefined);
  await arjun.room.leave().catch(() => undefined);
  console.log(JSON.stringify({ phase: "phase2", sessionId, successorId, meetingId, meeting2Id, checks }, null, 2));
  await sql.end().catch(() => undefined);
  process.exit(checks.some((c) => !c.pass) ? 1 : 0);
}

const phase = process.argv[2];
try {
  if (phase === "phase1") await phase1();
  else if (phase === "phase2") await phase2();
  else throw new Error(`unknown phase ${String(phase)}`);
} finally {
  await sql.end().catch(() => undefined);
}
