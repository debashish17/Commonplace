/**
 * Integrated verification for V2-3B.3 automatic meeting handoff (not
 * product code).
 *
 * Drives the REAL built server over the real office-room socket
 * transport and HTTP API against a disposable Postgres database:
 *
 * phase `main` (server A):
 *  - two admitted participants speak the Acme fixture lines in
 *    `acme_room`; Arjun disconnects; Maya ends by the named live end
 *    while Arjun's last final is still in flight — the bounded server
 *    drain must include it, and BOTH participants receive the
 *    `drained` announcement while processing;
 *  - two simultaneous named ends (plus a retry) converge on exactly
 *    one saved meeting and one proposal set (second session);
 *  - an empty named end answers no-speech and saves nothing;
 *  - a gapped (incomplete) session answers the distinct 409 with safe
 *    counts and saves nothing;
 *  - the saved meeting's milestone proposal is approved and a task
 *    proposal rejected through the real API by a participant; a
 *    workspace outsider is denied the meeting, its proposals, and the
 *    end itself.
 *
 * The orchestrator then restarts the server process on the same DB.
 *
 * phase `restart` (server B):
 *  - the gapped participant rejoins, fills the missing sequence, and
 *    ends successfully — recovery across disconnect + restart with no
 *    duplicate meeting (SQL count), and a retry of the first meeting's
 *    end replays the original result.
 *
 * Speech is synthetic scoped segments over the socket (the public
 * fixture lines); extraction is the deterministic FixtureLlm; no
 * LiveKit media, no provider calls. Track ids are browser-style
 * synthetic ids (consistency bindings only, as in 3B.2).
 *
 * Canonical copy lives here; to rerun (sandbox-only): build the
 * server, create+seed a disposable DB (see the phase report), copy
 * this file into `apps/server/` (its `./src/...` imports resolve
 * there), then:
 *   PORT=<port> DATABASE_URL=<disposable> pnpm exec tsx verify-handoff.mts main
 *   # restart the server process here (same env/DB)
 *   PORT=<port> DATABASE_URL=<disposable> pnpm exec tsx verify-handoff.mts restart
 */
import { writeFileSync, readFileSync } from "node:fs";
import { Client } from "@colyseus/sdk";
import {
  FIXTURE_TRANSCRIPTS,
  PROTOCOL_VERSION,
  WORKSPACE_ID,
  ZONES,
  OFFICE_WALK,
  zoneAt,
} from "@office/shared";
import postgres from "postgres";

const PORT = process.env.PORT ?? "2599";
const BASE = `http://127.0.0.1:${PORT}`;
const STATE = process.env.STATE_FILE ?? "/tmp/3b3-state.json";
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
    if (Date.now() > start + timeoutMs) throw new Error(`timeout waiting for ${label}`);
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
  /** Segment ids sent but not yet acked (script-level flush tracking). */
  unacked: Set<string>;
  /** Confirmation behaviour: ready (after acks), forced unresolved, or withhold (never reply). */
  confirmMode: "ready" | "unresolved" | "withhold";
  confirmPending: number;
  /** Send a bogus-attempt confirm first (stale-reply proof). */
  staleFirst: boolean;
  endRequests: Record<string, unknown>[];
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
  const member: Member = {
    name,
    room: room as Member["room"],
    announcements: [],
    acks: [],
    captions: [],
    unacked: new Set(),
    confirmMode: "ready",
    confirmPending: 1,
    staleFirst: false,
    endRequests: [],
  };
  room.onMessage("call_session", (m: unknown) => member.announcements.push(m as Record<string, unknown>));
  room.onMessage("caption_ack", (m: unknown) => {
    const ack = m as Record<string, unknown>;
    member.acks.push(ack);
    if (typeof ack["segmentId"] === "string") member.unacked.delete(ack["segmentId"]);
  });
  room.onMessage("caption", (m: unknown) => member.captions.push(m as Record<string, unknown>));
  // Participant confirmation (completion contract): ready only after
  // every sent final is acked; unresolved when forced by the scenario.
  room.onMessage("call_end_request", (m: unknown) => {
    const req = m as { zoneId: string; sessionId: string; attemptId: string };
    member.endRequests.push(req as unknown as Record<string, unknown>);
    void (async () => {
      if (member.staleFirst) {
        room.send("call_end_confirm", { ...req, attemptId: `${req.attemptId}-bogus`, status: "ready", pendingCount: 0 });
      }
      if (member.confirmMode === "withhold") return;
      if (member.confirmMode === "unresolved") {
        room.send("call_end_confirm", { ...req, status: "unresolved", pendingCount: member.confirmPending });
        return;
      }
      try {
        await waitFor(() => member.unacked.size === 0, `${member.name} confirm flush`, 4000);
        room.send("call_end_confirm", { ...req, status: "ready", pendingCount: 0 });
      } catch {
        room.send("call_end_confirm", { ...req, status: "unresolved", pendingCount: member.unacked.size });
      }
    })();
  });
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
  } else {
    await sleep(300);
  }
}

function scoped(
  member: Member,
  input: { sessionId: string; segmentId: string; trackId: string; clientSeq: number; text: string; final?: boolean },
): void {
  if (input.final ?? true) member.unacked.add(input.segmentId);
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

async function admit(member: Member, zoneId: string, sessionId: string): Promise<void> {
  const before = member.announcements.filter((a) => a["sessionId"] === sessionId && a["state"] === "active").length;
  member.room.send("call_admit", { zoneId, sessionId, endConfirm: true });
  await waitFor(
    () => member.announcements.filter((a) => a["sessionId"] === sessionId && a["state"] === "active").length > before,
    `${member.name} admission confirmation`,
  );
}

async function http(
  name: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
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

async function sessionFor(member: Member): Promise<string> {
  await waitFor(() => member.announcements.some((a) => a["state"] === "active"), `${member.name} session announcement`);
  return String(member.announcements.find((a) => a["state"] === "active")!["sessionId"]);
}

/** Teleport into a callable zone and return ITS session id (fresh announcement only). */
async function enterZone(member: Member, zoneId: string): Promise<string> {
  const before = member.announcements.length;
  const point = zonePoint(zoneId);
  await teleport(member, point.x, point.z, zoneId);
  await waitFor(
    () => member.announcements.slice(before).some((a) => a["zoneId"] === zoneId && a["state"] === "active"),
    `${member.name} session announcement for ${zoneId}`,
  );
  return String(
    member.announcements.slice(before).find((a) => a["zoneId"] === zoneId && a["state"] === "active")!["sessionId"],
  );
}

async function speakAndAck(
  member: Member,
  sessionId: string,
  segmentId: string,
  trackId: string,
  clientSeq: number,
  text: string,
): Promise<void> {
  scoped(member, { sessionId, segmentId, trackId, clientSeq, text });
  await waitAck(member, (a) => a["segmentId"] === segmentId && a["status"] === "stored", `stored ${segmentId}`);
}

async function main(): Promise<void> {
  const maya = await join("Maya");
  const arjun = await join("Arjun");
  const point = zonePoint("acme_room");
  const mayaSessionPromise = enterZone(maya, "acme_room");
  const arjunSessionPromise = enterZone(arjun, "acme_room");
  const started = Date.now();
  const sessionId = await mayaSessionPromise;
  check("both participants announced the same session", (await arjunSessionPromise) === sessionId);
  await admit(maya, "acme_room", sessionId);
  await admit(arjun, "acme_room", sessionId);

  // Lines 1-4 commit normally; line 5 is still in flight when Maya ends.
  await speakAndAck(maya, sessionId, "m-1", "track-maya", 1, FIXTURE_LINES[0].text);
  await speakAndAck(arjun, sessionId, "a-1", "track-arjun", 1, FIXTURE_LINES[1].text);
  await speakAndAck(maya, sessionId, "m-2", "track-maya", 2, FIXTURE_LINES[2].text);
  await speakAndAck(arjun, sessionId, "a-2", "track-arjun", 2, FIXTURE_LINES[3].text);
  check("lines 1-4 committed before the end", true);

  // Arjun disconnects abruptly (socket drop without leaving the call).
  await arjun.room.leave();
  await sleep(300);

  // Maya sends line 5 (still unacked) and ends immediately: her
  // confirmation waits for the ack, so the final lands in the snapshot.
  scoped(maya, { sessionId, segmentId: "m-3", trackId: "track-maya", clientSeq: 3, text: FIXTURE_LINES[4].text });
  const endPromise = http("Maya", "POST", "/meetings", {
    zoneId: "acme_room",
    liveEnd: { sessionId },
  });
  const ended = await endPromise;
  const drainingMs = Date.now() - started;
  check("named end saved (201)", ended.status === 201, `status=${ended.status} ${JSON.stringify(ended.body).slice(0, 200)}`);
  const meetingId = String(ended.body["meetingId"]);
  check("drained announcement reached the ending participant", maya.announcements.some((a) => a["sessionId"] === sessionId && a["state"] === "drained"));
  check("closed announcement reached the ending participant", maya.announcements.some((a) => a["sessionId"] === sessionId && a["state"] === "closed"));

  const saved = await http("Maya", "GET", `/meetings/${meetingId}`);
  const transcript = String((saved.body as { transcript?: string })["transcript"] ?? "");
  check(
    "saved transcript is the exact fixture incl. the in-flight final",
    transcript === FIXTURE_TRANSCRIPTS["acme-sync"],
    `lines=${transcript.split("\n").length}`,
  );
  const proposals = (ended.body["proposedChanges"] as Record<string, unknown>[] | undefined) ?? [];
  check("one proposal set from fixture extraction", proposals.length === 4, `count=${proposals.length}`);

  // Human review through the real API: reject the create-task, approve
  // the milestone move. Rejection must leave records untouched.
  const milestone = proposals.find((p) => p["type"] === "milestone_date");
  const taskCreate = proposals.find((p) => p["type"] === "task_create");
  check("milestone + task proposals present", Boolean(milestone && taskCreate));
  const statusBefore = await http("Maya", "GET", "/projects/ac0e0003-0003-4003-8003-000000000003/status");
  const beforeText = JSON.stringify(statusBefore.body);
  check("milestone still 2026-11-15 before decisions", beforeText.includes("2026-11-15"), beforeText.slice(0, 160));

  const rejected = await http("Maya", "POST", `/proposed-changes/${String(taskCreate!["id"])}/reject`, {});
  check("suggestion/task rejected by participant", rejected.status === 200, `status=${rejected.status}`);
  const stillBefore = await http("Maya", "GET", "/projects/ac0e0003-0003-4003-8003-000000000003/status");
  check("record unchanged after rejection", JSON.stringify(stillBefore.body).includes("2026-11-15"));

  const approved = await http("Maya", "POST", `/proposed-changes/${String(milestone!["id"])}/approve`, {});
  check("milestone approved by participant", approved.status === 200, `status=${approved.status}`);
  const statusAfter = await http("Arjun", "GET", "/projects/ac0e0003-0003-4003-8003-000000000003/status");
  check(
    "second participant sees the fresh approved value",
    JSON.stringify(statusAfter.body).includes("2026-11-22"),
    JSON.stringify(statusAfter.body).slice(0, 160),
  );

  // Outsider (workspace member, never admitted): denied everywhere.
  const zed = await join("Zed");
  await teleport(zed, point.x, point.z, "acme_room");
  await sleep(300);
  const zedMeeting = await http("Zed", "GET", `/meetings/${meetingId}`);
  check("outsider cannot read the live meeting", zedMeeting.status === 404, `status=${zedMeeting.status}`);
  const zedEnd = await http("Zed", "POST", "/meetings", { zoneId: "acme_room", liveEnd: { sessionId } });
  check("outsider named end forbidden or replay-denied (never a new save)", zedEnd.status !== 201, `status=${zedEnd.status}`);
  await zed.room.leave();

  // Second session in meeting_a: simultaneous ends converge.
  const maya2 = maya;
  const session2 = await enterZone(maya2, "meeting_a");
  await admit(maya2, "meeting_a", session2);
  await speakAndAck(maya2, session2, "s2-1", "track-maya", 1, "converge on one meeting please");
  const [endA, endB] = await Promise.all([
    http("Maya", "POST", "/meetings", { zoneId: "meeting_a", liveEnd: { sessionId: session2 } }),
    http("Maya", "POST", "/meetings", { zoneId: "meeting_a", liveEnd: { sessionId: session2 } }),
  ]);
  check(
    "simultaneous ends converge on one meeting id",
    String(endA.body["meetingId"]) === String(endB.body["meetingId"]) && [200, 201].includes(endA.status) && [200, 201].includes(endB.status),
    `a=${endA.status} b=${endB.status}`,
  );
  const retry = await http("Maya", "POST", "/meetings", { zoneId: "meeting_a", liveEnd: { sessionId: session2 } });
  check("retry replays the original meeting", retry.status === 200 && String(retry.body["meetingId"]) === String(endA.body["meetingId"]));
  const count2 = await sql`SELECT count(*)::int AS n FROM meetings WHERE live_session_id = ${session2}`;
  check("exactly one saved meeting for the simultaneous-end session", count2[0].n === 1, `n=${count2[0].n}`);

  // Empty session: no speech, no meeting. (Admit first so Maya is a
  // participant of the still-empty session, not a forbidden outsider.)
  const session3 = await enterZone(maya2, "project_room");
  await admit(maya2, "project_room", session3);
  const empty = await http("Maya", "POST", "/meetings", { zoneId: "project_room", liveEnd: { sessionId: session3 } });
  check("empty named end answers no-speech and saves nothing", empty.status === 400, `status=${empty.status}`);
  const count3 = await sql`SELECT count(*)::int AS n FROM meetings WHERE live_session_id = ${session3}`;
  check("no meeting row for the empty session", count3[0].n === 0);

  // Gapped session: seq 1 and 3 land; the end must refuse recoverably.
  // (Deliberately left gapped for the restart phase to complete.)
  await speakAndAck(maya2, session3, "g-1", "track-maya", 1, "gap session first line");
  await speakAndAck(maya2, session3, "g-3", "track-maya", 3, "gap session third line");
  const gapped = await http("Maya", "POST", "/meetings", { zoneId: "project_room", liveEnd: { sessionId: session3 } });
  check(
    "gapped end refuses with distinct incomplete code",
    gapped.status === 409 && String(gapped.body["error"]) === "live_transcript_incomplete",
    `status=${gapped.status} body=${JSON.stringify(gapped.body).slice(0, 200)}`,
  );
  const countG = await sql`SELECT count(*)::int AS n FROM meetings WHERE live_session_id = ${session3}`;
  check("no meeting saved for the incomplete capture", countG[0].n === 0);

  // Peer delayed final during the drain (lead correction): Arjun's
  // last line is sent AFTER Maya's end POST begins and AFTER he
  // receives the drained announcement; the bounded server drain must
  // still include it (client-side retention/flush is unit-proven;
  // here the raw socket send proves the server snapshot timing).
  const arjun2 = await join("Arjun");
  const session4 = await enterZone(maya2, "boardroom");
  const arjunSession4 = await enterZone(arjun2, "boardroom");
  check("peer delayed-final session is shared", arjunSession4 === session4);
  await admit(maya2, "boardroom", session4);
  await admit(arjun2, "boardroom", session4);
  await speakAndAck(maya2, session4, "d-1", "track-maya", 1, "boardroom first line");
  await speakAndAck(arjun2, session4, "d-a1", "track-arjun", 1, "boardroom second line");
  // Arjun's last line is sent (unacked) just before Maya ends; his
  // confirmation waits for its ack during the server attempt.
  scoped(arjun2, {
    sessionId: session4,
    segmentId: "d-a2",
    trackId: "track-arjun",
    clientSeq: 2,
    text: "boardroom delayed peer line",
  });
  const endPromise4 = http("Maya", "POST", "/meetings", {
    zoneId: "boardroom",
    liveEnd: { sessionId: session4 },
  });
  await waitFor(
    () => arjun2.announcements.some((a) => a["sessionId"] === session4 && a["state"] === "drained"),
    "arjun drained announcement",
  );
  check("non-ending peer received the drained announcement", true);
  const ended4 = await endPromise4;
  check("peer delayed-final end saved (201)", ended4.status === 201, `status=${ended4.status}`);
  const saved4 = await http("Maya", "GET", `/meetings/${String(ended4.body["meetingId"])}`);
  const transcript4 = String((saved4.body as { transcript?: string })["transcript"] ?? "");
  check(
    "delayed peer final landed inside the drain snapshot",
    transcript4 ===
      "Maya: boardroom first line\nArjun: boardroom second line\nArjun: boardroom delayed peer line",
    transcript4.slice(0, 200),
  );
  await arjun2.room.leave();

  // Dropped last caption (completion): Arjun's final fixture line
  // never arrives during the first attempt and he confirms
  // unresolved (after a bogus-attempt stale reply the server must
  // ignore). No meeting or proposals may be produced. Then he
  // recovers: the line is sent, acked, and the retry with the same
  // session key saves the exact fixture exactly once.
  const arjun3 = await join("Arjun");
  const session5 = await enterZone(maya2, "meeting_b");
  const arjunSession5 = await enterZone(arjun3, "meeting_b");
  check("dropped-final session is shared", arjunSession5 === session5);
  await admit(maya2, "meeting_b", session5);
  await admit(arjun3, "meeting_b", session5);
  await speakAndAck(maya2, session5, "f-m1", "track-maya", 1, FIXTURE_LINES[0].text);
  await speakAndAck(arjun3, session5, "f-a1", "track-arjun", 1, FIXTURE_LINES[1].text);
  await speakAndAck(maya2, session5, "f-m2", "track-maya", 2, FIXTURE_LINES[2].text);
  await speakAndAck(arjun3, session5, "f-a2", "track-arjun", 2, FIXTURE_LINES[3].text);
  arjun3.confirmMode = "unresolved";
  arjun3.confirmPending = 1;
  arjun3.staleFirst = true;
  const refused = await http("Maya", "POST", "/meetings", {
    zoneId: "meeting_b",
    liveEnd: { sessionId: session5 },
  });
  check(
    "unresolved peer confirmation refuses the save (409 incomplete, no partial meeting)",
    refused.status === 409 && String(refused.body["error"]) === "live_transcript_incomplete",
    `status=${refused.status} body=${JSON.stringify(refused.body).slice(0, 200)}`,
  );
  const count5a = await sql`SELECT count(*)::int AS n FROM meetings WHERE live_session_id = ${session5}`;
  check("no meeting produced while unresolved (stale reply ignored)", count5a[0].n === 0, `n=${count5a[0].n}`);

  arjun3.confirmMode = "ready";
  arjun3.staleFirst = false;
  await speakAndAck(maya2, session5, "f-m3", "track-maya", 3, FIXTURE_LINES[4].text);
  const saved5 = await http("Maya", "POST", "/meetings", {
    zoneId: "meeting_b",
    liveEnd: { sessionId: session5 },
  });
  check("retry after recovery saves (201, same session key)", saved5.status === 201, `status=${saved5.status}`);
  const saved5Meeting = await http("Maya", "GET", `/meetings/${String(saved5.body["meetingId"])}`);
  const transcript5 = String((saved5Meeting.body as { transcript?: string })["transcript"] ?? "");
  check(
    "recovered transcript is the exact fixture, final line exactly once",
    transcript5 === FIXTURE_TRANSCRIPTS["acme-sync"] &&
      transcript5.split(FIXTURE_LINES[4].text).length - 1 === 1,
    `lines=${transcript5.split("\n").length}`,
  );
  const count5b = await sql`SELECT count(*)::int AS n FROM meetings WHERE live_session_id = ${session5}`;
  check("exactly one meeting for the recovered session", count5b[0].n === 1);
  await arjun3.room.leave();

  // Zero-response current client (fail-closed correction): Arjun is
  // admitted+capable but never replies to the end request. Silence
  // must not substitute for confirmation — no meeting is saved.
  // Switching him to ready and retrying on the same session key saves.
  const arjun4 = await join("Arjun");
  const session6 = await enterZone(maya2, "focus_1");
  const arjunSession6 = await enterZone(arjun4, "focus_1");
  check("zero-response session is shared", arjunSession6 === session6);
  await admit(maya2, "focus_1", session6);
  await admit(arjun4, "focus_1", session6);
  await speakAndAck(maya2, session6, "z-m1", "track-maya", 1, "zero response first line");
  arjun4.confirmMode = "withhold";
  const refused6 = await http("Maya", "POST", "/meetings", {
    zoneId: "focus_1",
    liveEnd: { sessionId: session6 },
  });
  check(
    "zero valid confirmations after timeout fail closed (409, no save)",
    refused6.status === 409 && String(refused6.body["error"]) === "live_transcript_incomplete",
    `status=${refused6.status} body=${JSON.stringify(refused6.body).slice(0, 200)}`,
  );
  const count6a = await sql`SELECT count(*)::int AS n FROM meetings WHERE live_session_id = ${session6}`;
  check("no meeting produced on zero responses", count6a[0].n === 0);
  arjun4.confirmMode = "ready";
  const saved6 = await http("Maya", "POST", "/meetings", {
    zoneId: "focus_1",
    liveEnd: { sessionId: session6 },
  });
  check("fresh-attempt retry after zero responses saves (201)", saved6.status === 201, `status=${saved6.status}`);
  const count6b = await sql`SELECT count(*)::int AS n FROM meetings WHERE live_session_id = ${session6}`;
  check("exactly one meeting for the zero-response session", count6b[0].n === 1);
  check(
    "every admitted connection was actually asked",
    maya2.endRequests.some((r) => r["sessionId"] === session6) &&
      arjun4.endRequests.some((r) => r["sessionId"] === session6),
  );
  await arjun4.room.leave();

  writeFileSync(STATE, JSON.stringify({ sessionId, meetingId, session2, session3, drainingMs }));
  await maya2.room.leave();
  await sleep(500);
  console.log(JSON.stringify({ phase: "main", sessionId, meetingId, session2, session3, drainingMs, checks }, null, 2));
  await sql.end().catch(() => undefined);
  process.exit(checks.some((c) => !c.pass) ? 1 : 0);
}

async function restart(): Promise<void> {
  const state = JSON.parse(readFileSync(STATE, "utf8")) as {
    sessionId: string; meetingId: string; session3: string;
  };
  const maya = await join("Maya");
  const point = zonePoint("project_room");
  await teleport(maya, point.x, point.z, "project_room");
  await waitFor(
    () => maya.announcements.some((a) => a["sessionId"] === state.session3 && a["state"] === "active"),
    "maya reannounced for the gapped session after restart",
  );
  check("gapped session reopened after restart with the same id", true);
  await admit(maya, "project_room", state.session3);
  // Fill the missing sequence 2; the gap recomputes clear.
  await speakAndAck(maya, state.session3, "g-2", "track-maya", 2, "gap session second line");
  const ended = await http("Maya", "POST", "/meetings", {
    zoneId: "project_room",
    liveEnd: { sessionId: state.session3 },
  });
  check("completed-after-restart end saves (201)", ended.status === 201, `status=${ended.status} ${JSON.stringify(ended.body).slice(0, 160)}`);
  const meetingId = String(ended.body["meetingId"]);
  const saved = await http("Maya", "GET", `/meetings/${meetingId}`);
  const transcript = String((saved.body as { transcript?: string })["transcript"] ?? "");
  check(
    "recovered transcript has all three lines in server (arrival) order",
    transcript ===
      "Maya: gap session first line\nMaya: gap session third line\nMaya: gap session second line",
    transcript.slice(0, 200),
  );
  const countG = await sql`SELECT count(*)::int AS n FROM meetings WHERE live_session_id = ${state.session3}`;
  check("exactly one meeting for the recovered session", countG[0].n === 1);

  // Replay of the FIRST meeting's end after restart returns the original.
  const replay = await http("Maya", "POST", "/meetings", {
    zoneId: "acme_room",
    liveEnd: { sessionId: state.sessionId },
  });
  check(
    "restart retry of the first end replays the original meeting",
    replay.status === 200 && String(replay.body["meetingId"]) === state.meetingId,
    `status=${replay.status}`,
  );

  await maya.room.leave();
  console.log(JSON.stringify({ phase: "restart", checks }, null, 2));
  await sql.end().catch(() => undefined);
  process.exit(checks.some((c) => !c.pass) ? 1 : 0);
}

const phase = process.argv[2] ?? "main";
if (phase === "main") void main();
else if (phase === "restart") void restart();
else {
  console.error(`unknown phase ${phase}`);
  process.exit(2);
}
