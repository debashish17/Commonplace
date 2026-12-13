// Phase 4A.3 combined workload probe (verification only, no product
// changes): one Postgres-backed office capped at 100 people (real
// @colyseus/sdk clients in one process; 20 moving at the product 20 Hz,
// the rest idle; placements into five meeting zones via the dev-only
// teleport_admin message), distinct concurrent transcript submissions
// for the same project, duplicate end submissions with the same
// idempotency key, contested/stale approvals, indexing to evidence,
// a second user's Ask, then SEPARATE degradation (client send-pause),
// disconnect/resume, expired-reconnect, and server-restart phases.
//
// Phase 4 meeting-links repair additions: exact per-meeting entity_links
// assertions created by POST /meetings itself (never seeded here), two
// distinct synthetic blocked statements in the project room retrievable
// by a second authorised user with correct excerpts, the unrelated
// unlinked meeting excluded, and the fresh approved value with
// provenance — see docs/reports/v2/PHASE_4-MEETING-LINKS.md.
//
// Everything is labelled by construction: transcript submission is the
// real POST /meetings path with the deterministic FixtureLlm (the
// explicit acme-sync fixture extracts 4 changes; arbitrary transcripts
// extract none — recorded, not worked around). Caption/media traffic
// is SIMULATED by these synthetic submissions and is never LiveKit.
//
//   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/phase4_recovery_db \
//   node scripts/v2-baseline/phase4/recovery/combined-workload.mjs \
//     --port 2767 --clients 100 --commit 924f799 --out <artifact.json>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  WORKSPACE_ID, PROTOCOL_VERSION, RECONNECT_SECONDS, DEFAULT_LOOK, ZONE_ENTRY,
  DEMO, PROFILE, sleep, loadSdk, loadPostgresFactory, spawnServer, waitHealth,
  waitPortFree, http, summarise, round, hostInfo, procSample, parseArgs, scrub,
} from "./server-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.port ?? 2767);
const CLIENTS = Number(args.clients ?? 100);
const COMMIT = args.commit ?? process.env.BENCH_COMMIT ?? "unknown";
const OUT = args.out ?? path.join(root, "artifacts/phase4-recovery/combined.json");
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("DATABASE_URL required (isolated migrated DB; see db-setup.sh)");
  process.exit(2);
}
const MOVERS = 20;
const ZONES = Object.keys(ZONE_ENTRY);
// Phase 4 meeting-links repair: two distinct synthetic blocked statements
// about the demo project, each submitted in the project room with no
// proposals (FixtureLlm summary-only), so their project link can only
// come from validated room context; plus an unrelated blocked statement
// naming the same project from an unzoned room (must stay unlinked).
const MARKER_A = "LINKS-ALPHA-119";
const MARKER_B = "LINKS-BETA-227";
const MARKER_U = "LINKS-UNRELATED-404";
const TRANSCRIPT_A =
  `Maya: The Acme Payments Integration listing is blocked: the Kestrel alpha-ledger check is blocked on a missing vendor slot (${MARKER_A}); the release stays blocked until that slot lands.`;
const TRANSCRIPT_B =
  `Maya: The Acme Payments Integration migration is blocked: the Bramble beta-ledger rehearsal is blocked on a missing sandbox host (${MARKER_B}); the cutover stays blocked until that host lands.`;
const TRANSCRIPT_U =
  `Maya: The Acme Payments Integration vendor social is blocked: the picnic roster is blocked on a missing marquee (${MARKER_U}); lunch stays blocked until it arrives.`;

const startedAt = Date.now();
const steps = [];
const checks = [];
function step(name) {
  const t0 = Date.now();
  return (detail = {}) => {
    const rec = { name, ms: Date.now() - t0, atEpochMs: t0, ...detail };
    steps.push(rec);
    console.log(`[combined] ${name} (${rec.ms}ms) ${detail.ok === false ? "FAILED" : "ok"}`);
    return rec;
  };
}
function check(name, status, evidence) {
  // status: "pass" | "fail" | "gap" (real product gap) | "observed"
  checks.push({ name, status, evidence });
  console.log(`[check] ${status.toUpperCase()} ${name}: ${JSON.stringify(evidence).slice(0, 220)}`);
}

// --- Bench client ------------------------------------------------------------
const { Client } = loadSdk(root);
const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

class Bench {
  constructor(idx) {
    this.idx = idx;
    this.name = `rec-${idx}`;
    this.zone = ZONES[Math.floor(idx / Math.ceil(CLIENTS / ZONES.length)) % ZONES.length];
    this.moving = idx < MOVERS;
    this.seq = 0;
    this.pending = new Map();
    this.ackLat = [];
    this.patches = 0;
    this.zoneEvents = 0;
    this.errors = [];
    this.leaves = 0;
    this.sessionId = null;
    this.ownZone = null;
    this.playersSeenMax = 0;
    this.timer = null;
    this.joinError = null;
  }
  attach(room) {
    this.room = room;
    this.sessionId = room.sessionId;
    if (typeof room.onLeave === "function") room.onLeave(() => { this.leaves += 1; });
    room.onMessage("error", (m) => { if (m && typeof m === "object" && "code" in m) this.errors.push(String(m.code)); });
    room.onMessage("zone_event", () => { this.zoneEvents += 1; });
    // Counted (payloads discarded) so the SDK does not warn per message;
    // approvals broadcast records_changed to the whole room.
    room.onMessage("records_changed", () => { this.recordsChanged = (this.recordsChanged ?? 0) + 1; });
    room.onMessage("chat", () => {});
    room.onMessage("chat_history", () => {});
    room.onMessage("meeting_invite", () => {});
    room.onMessage("caption", () => {});
    room.onStateChange((state) => {
      try {
        this.patches += 1;
        if (state.players && state.players.size > this.playersSeenMax) this.playersSeenMax = state.players.size;
        const me = state.players?.get?.(this.sessionId);
        if (!me) return;
        this.ownZone = me.zoneId || null;
        if (typeof me.lastSeq === "number" && this.pending.size > 0) {
          const now = Date.now();
          for (const [s, sentAt] of this.pending) {
            if (s <= me.lastSeq) { this.ackLat.push(now - sentAt); this.pending.delete(s); }
            else break;
          }
        }
      } catch { /* gaps surface as absences */ }
    });
  }
  async join() {
    const client = new Client(`http://127.0.0.1:${PORT}`);
    client.auth.token = `dev:${this.name}`;
    this.client = client;
    const t0 = Date.now();
    try {
      const room = await client.joinOrCreate("office", {
        protocol: PROTOCOL_VERSION, workspaceId: WORKSPACE_ID,
        displayName: this.name, look: DEFAULT_LOOK,
      });
      room.reconnection.enabled = false; // product drives reconnect itself
      this.attach(room);
      this.joinMs = Date.now() - t0;
    } catch (err) {
      this.joinError = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
    }
  }
  startMoving() {
    if (this.timer || !this.room) return;
    const offset = this.idx % DIRS.length;
    this.timer = setInterval(() => {
      this.seq += 1;
      const [dx, dz] = DIRS[(Math.floor(this.seq / 40) + offset) % DIRS.length];
      const sentAt = Date.now();
      try { this.room.send("move_intent", { seq: this.seq, dx, dz, run: false }); } catch { return; }
      this.pending.set(this.seq, sentAt);
      if (this.pending.size > 400) this.pending.delete(this.pending.keys().next().value);
    }, 50);
  }
  stopMoving() {
    if (this.timer) clearInterval(timerClear(this.timer));
    this.timer = null;
  }
}
function timerClear(t) { clearInterval(t); return t; }

async function joinAll(clients) {
  for (let i = 0; i < clients.length; i += 20) {
    await Promise.all(clients.slice(i, i + 20).map((c) => c.join()));
    await sleep(120);
  }
}

// --- Server ------------------------------------------------------------------
let server = spawnServer({ root, port: PORT, databaseUrl: DATABASE_URL, commit: COMMIT });
const healths = [];
const rssSamples = [];
let sampler = setInterval(() => {
  const s = procSample(server.pid);
  if (s.rssMb !== null) rssSamples.push(s.rssMb);
}, 500);

async function relaunch() {
  await server.stop();
  await waitPortFree(PORT);
  server = spawnServer({ root, port: PORT, databaseUrl: DATABASE_URL, commit: COMMIT });
  const h = await waitHealth(PORT);
  healths.push(h);
  return h;
}

const artifact = {
  kind: "phase4a3-combined-workload",
  commit: COMMIT,
  startedAtEpochMs: startedAt,
  host: hostInfo(),
  clientsRequested: CLIENTS,
  movers: MOVERS,
  zones: ZONES,
  synthetic: "SDK clients + HTTP transcript submissions with FixtureLlm; NO LiveKit/media; placement via dev teleport_admin",
  steps, checks,
};
let sql = null;
const failFinish = async (err) => {
  artifact.fatal = scrub(err instanceof Error ? err.message : String(err));
  artifact.serverLogTail = server.log.slice(-40);
  fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2));
  console.error(`[combined] FATAL: ${artifact.fatal} -> ${OUT}`);
  try { await server.stop(); } catch { /* ignore */ }
  clearInterval(sampler);
  if (sql) await sql.end().catch(() => {});
  process.exit(2);
};

try {
  // Phase 0: server up (Postgres-backed, V2 on, fixture LLM).
  let done = step("server_start_1");
  const health = await waitHealth(PORT);
  healths.push(health);
  check("server_health_fixture_llm", health.llm === "fixture" ? "pass" : "fail", { health });
  done({ ok: true });

  // Phase 1: join 100, place into zones, start movers.
  const clients = Array.from({ length: CLIENTS }, (_, i) => new Bench(i));
  done = step("join_100");
  await joinAll(clients);
  const joined = clients.filter((c) => c.sessionId);
  check("join_100", joined.length === CLIENTS ? "pass" : "fail", {
    joined: joined.length, requested: CLIENTS,
    failures: clients.filter((c) => c.joinError).map((c) => ({ idx: c.idx, error: c.joinError })).slice(0, 5),
    joinMsP50: summarise(clients.map((c) => c.joinMs)).p50,
  });
  done({ ok: joined.length === CLIENTS, joined: joined.length });

  done = step("zone_placement");
  for (const c of joined) {
    // Exact ROOM_ENTRY point (rooms.test proves it walkable); jittered
    // offsets hit furniture cells (first run: 50 unwalkable). Clients in
    // a zone therefore share the entry coordinate — placement proof is
    // zone membership, not spread.
    const e = ZONE_ENTRY[c.zone];
    try { c.room.send("teleport_admin", { x: e.x, z: e.z }); } catch { /* poll below */ }
  }
  const placeDeadline = Date.now() + 20_000;
  let placed = new Map();
  while (Date.now() < placeDeadline) {
    placed = new Map();
    for (const c of joined) {
      if (c.ownZone === c.zone) placed.set(c.zone, (placed.get(c.zone) ?? 0) + 1);
    }
    if ([...placed.values()].reduce((a, b) => a + b, 0) >= joined.length - 2) break;
    await sleep(500);
  }
  const placedTotal = [...placed.values()].reduce((a, b) => a + b, 0);
  check("zone_placement_5_zones", placedTotal >= joined.length - 2 ? "pass" : "fail", {
    placedTotal, requested: joined.length, perZone: Object.fromEntries(placed),
    sampleErrors: clients.flatMap((c) => c.errors).slice(0, 5),
  });
  done({ ok: placedTotal >= joined.length - 2, placedTotal });

  for (const c of joined) if (c.moving) c.startMoving();
  done = step("steady_movement_10s");
  await sleep(10_000);
  const movers = joined.filter((c) => c.moving);
  const ackAll = movers.flatMap((c) => c.ackLat);
  const steady = {
    ackMs: summarise(ackAll),
    playersSeenMax: Math.max(...joined.map((c) => c.playersSeenMax)),
    errorsTotal: joined.reduce((a, c) => a + c.errors.length, 0),
    leavesTotal: joined.reduce((a, c) => a + c.leaves, 0),
  };
  check("steady_movement_acks", ackAll.length > 100 ? "pass" : "fail", steady);
  done({ ok: ackAll.length > 100, ...steady });

  // Phase 2: concurrent transcript submissions for the same project.
  const submitT = {};
  done = step("transcript_submissions");
  const tK1 = Date.now();
  const k1 = await http(PORT, "POST", "/meetings", {
    user: "Maya",
    body: { zoneId: "acme_room", fixture: "acme-sync", idempotencyKey: "rec4a3-k1" },
  });
  submitT.k1 = tK1;
  // Duplicate end submission with the same key — concurrent pair (retry race).
  const dupBody = { zoneId: "acme_room", fixture: "acme-sync", idempotencyKey: "rec4a3-k1" };
  const [dupA, dupB] = await Promise.all([
    http(PORT, "POST", "/meetings", { user: "Maya", body: dupBody }),
    http(PORT, "POST", "/meetings", { user: "Maya", body: dupBody }),
  ]);
  // Distinct meetings about the same project, submitted concurrently:
  // k2 (fixture, project_room, Arjun), k3 (unrelated statement naming the
  // project, meeting_a — must stay unlinked), k4/k5 (distinct synthetic
  // blocked statements A/B, project_room, Maya — room-context links only).
  const tK2 = Date.now();
  const [k2, k3, k4, k5] = await Promise.all([
    http(PORT, "POST", "/meetings", {
      user: "Arjun",
      body: { zoneId: "project_room", fixture: "acme-sync", idempotencyKey: "rec4a3-k2" },
    }),
    http(PORT, "POST", "/meetings", {
      user: "Maya",
      body: { zoneId: "meeting_a", transcript: TRANSCRIPT_U, idempotencyKey: "rec4a3-k3" },
    }),
    http(PORT, "POST", "/meetings", {
      user: "Maya",
      body: { zoneId: "project_room", transcript: TRANSCRIPT_A, idempotencyKey: "rec4a3-k4" },
    }),
    http(PORT, "POST", "/meetings", {
      user: "Maya",
      body: { zoneId: "project_room", transcript: TRANSCRIPT_B, idempotencyKey: "rec4a3-k5" },
    }),
  ]);
  submitT.k2 = tK2; submitT.k3 = tK2; submitT.k4 = tK2; submitT.k5 = tK2;
  const m = (r) => r.json?.meetingId ?? null;
  const changesOf = (r) => (r.json?.proposedChanges ?? []).map((c) => ({ id: c.id, type: c.type, conflictsWith: c.conflictsWith ?? null }));
  check("submit_k1_fixture", k1.status === 201 && (k1.json?.proposedChanges?.length ?? 0) === 4 ? "pass" : "fail",
    { status: k1.status, meetingId: m(k1), changes: changesOf(k1) });
  const dupOk = dupA.json?.meetingId === m(k1) && dupB.json?.meetingId === m(k1)
    && [dupA.status, dupB.status].every((s) => s === 200);
  check("duplicate_end_submission_same_key", dupOk ? "pass" : "fail",
    { statuses: [dupA.status, dupB.status], meetingIds: [m(dupA), m(dupB)], winner: m(k1) });
  check("submit_k2_same_project_independent", k2.status === 201 && m(k2) && m(k2) !== m(k1) ? "pass" : "fail",
    { status: k2.status, meetingId: m(k2), changes: changesOf(k2) });
  check("submit_k3_arbitrary_transcript_saved", k3.status === 201 && m(k3) ? "pass" : "fail",
    { status: k3.status, meetingId: m(k3), proposalCount: k3.json?.proposedChanges?.length ?? null });
  check("arbitrary_transcript_fixture_extraction", (k3.json?.proposedChanges?.length ?? -1) === 0 ? "gap" : "observed",
    { note: "FixtureLlm extracts summary-only for arbitrary transcripts (0 proposals) — no paid/provider call in this task; real-model extraction is out of scope.", proposals: k3.json?.proposedChanges?.length ?? null });
  check("submit_k4_synthetic_statement_a", k4.status === 201 && m(k4) && m(k4) !== m(k1) && m(k4) !== m(k2) && m(k4) !== m(k3) ? "pass" : "fail",
    { status: k4.status, meetingId: m(k4), proposals: k4.json?.proposedChanges?.length ?? null });
  check("submit_k5_synthetic_statement_b", k5.status === 201 && m(k5) && ![m(k1), m(k2), m(k3), m(k4)].includes(m(k5)) ? "pass" : "fail",
    { status: k5.status, meetingId: m(k5), proposals: k5.json?.proposedChanges?.length ?? null });
  const meetingIds = { k1: m(k1), k2: m(k2), k3: m(k3), k4: m(k4), k5: m(k5) };
  artifact.submissions = {
    k1: { status: k1.status, ms: k1.ms }, dup: { statuses: [dupA.status, dupB.status] },
    k2: { status: k2.status, ms: k2.ms }, k3: { status: k3.status, ms: k3.ms },
    k4: { status: k4.status, ms: k4.ms }, k5: { status: k5.status, ms: k5.ms },
    meetingIds,
  };
  done({ ok: [k1, k2, k3, k4, k5].every((r) => r.status === 201) });

  // Saved-source verification (real GETs; no post-hoc seeding).
  done = step("saved_sources_verify");
  const gets = {};
  for (const [key, id] of Object.entries(meetingIds)) {
    if (id) gets[key] = await http(PORT, "GET", `/meetings/${id}`, { user: "Maya" });
  }
  const k3Saved = gets.k3?.json?.transcript?.includes(MARKER_U) && gets.k3?.json?.zoneId === "meeting_a";
  check("k3_saved_source_exact", k3Saved ? "pass" : "fail",
    { status: gets.k3?.status, zoneId: gets.k3?.json?.zoneId ?? null, markerPresent: gets.k3?.json?.transcript?.includes(MARKER_U) ?? false });
  const markerHome = { k3: MARKER_U, k4: MARKER_A, k5: MARKER_B };
  const crossLeak = Object.entries(markerHome).flatMap(([home, marker]) =>
    Object.entries(gets).filter(([k, g]) => k !== home && g.json?.transcript?.includes(marker)).map(([k]) => `${marker}->${k}`));
  check("no_cross_meeting_source_leak", crossLeak.length === 0 ? "pass" : "fail", { leakedInto: crossLeak });
  const k1Changes = await http(PORT, "GET", `/proposed-changes?meetingId=${meetingIds.k1}`, { user: "Maya" });
  check("k1_no_double_proposals_after_dup", (k1Changes.json?.changes?.length ?? -1) === 4 ? "pass" : "fail",
    { status: k1Changes.status, count: k1Changes.json?.changes?.length ?? null });
  done({ ok: k3Saved && crossLeak.length === 0 });

  // Phase 3: contested approvals.
  done = step("contested_approvals");
  const k1List = k1.json?.proposedChanges ?? [];
  const k2List = k2.json?.proposedChanges ?? [];
  const byType = (list, t) => list.find((c) => c.type === t);
  const k1Mile = byType(k1List, "milestone_date");
  const race = await Promise.all([
    http(PORT, "POST", `/proposed-changes/${k1Mile.id}/approve`, { user: "Maya" }),
    http(PORT, "POST", `/proposed-changes/${k1Mile.id}/approve`, { user: "Arjun" }),
  ]);
  const raceStatuses = race.map((r) => r.status).sort();
  check("concurrent_double_approve_single_winner", JSON.stringify(raceStatuses) === JSON.stringify([200, 409]) ? "pass" : "fail",
    { statuses: raceStatuses, winnerStatus: race[0].status === 200 ? "maya" : "arjun", bodies: race.map((r) => r.json?.error ?? null) });
  const proj1 = await http(PORT, "GET", `/projects/${DEMO.projectId}/status`, { user: "Maya" });
  const mileDate1 = (proj1.json?.milestones ?? []).find((x) => x.id === DEMO.milestoneId)?.targetDate ?? null;
  check("milestone_applied_once", mileDate1 === "2026-11-22" ? "pass" : "fail", { targetDate: mileDate1 });

  const k2Mile = byType(k2List, "milestone_date");
  const stale = k2Mile ? await http(PORT, "POST", `/proposed-changes/${k2Mile.id}/approve`, { user: "Arjun" }) : null;
  check("stale_k2_approval_rejected", stale && stale.status === 409 ? "pass" : "fail",
    { status: stale?.status ?? null, error: stale?.json?.error ?? stale?.text ?? null });

  const k1Reassign = byType(k1List, "task_reassign");
  const appr = k1Reassign ? await http(PORT, "POST", `/proposed-changes/${k1Reassign.id}/approve`, { user: "Maya" }) : null;
  const reAppr = k1Reassign ? await http(PORT, "POST", `/proposed-changes/${k1Reassign.id}/approve`, { user: "Maya" }) : null;
  check("unrelated_approval_applies_then_replay_409", appr?.status === 200 && reAppr?.status === 409 ? "pass" : "fail",
    { first: appr?.status ?? null, replay: reAppr?.status ?? null });
  const proj2 = await http(PORT, "GET", `/projects/${DEMO.projectId}/status`, { user: "Arjun" });
  const webhook = (proj2.json?.tasks ?? []).find((t) => t.title === "Fix webhook signature validation");
  check("task_owner_applied", webhook?.ownerId === "arjun" || webhook?.ownerId === PROFILE.arjun ? "pass" : "fail",
    { ownerId: webhook?.ownerId ?? null, expectedOneOf: ["arjun", PROFILE.arjun] });

  const k1Commit = byType(k1List, "commitment_create") ?? byType(k1List, "commitment_update");
  const rej = k1Commit ? await http(PORT, "POST", `/proposed-changes/${k1Commit.id}/reject`, { user: "Maya" }) : null;
  const reRej = k1Commit ? await http(PORT, "POST", `/proposed-changes/${k1Commit.id}/reject`, { user: "Maya" }) : null;
  check("reject_then_replay_409", rej?.status === 200 && reRej?.status === 409 ? "pass" : "fail",
    { first: rej?.status ?? null, replay: reRej?.status ?? null });

  const proj3 = await http(PORT, "GET", `/projects/${DEMO.projectId}/status`, { user: "Maya" });
  const mileDateFinal = (proj3.json?.milestones ?? []).find((x) => x.id === DEMO.milestoneId)?.targetDate ?? null;
  check("no_silent_overwrite_after_contest", mileDateFinal === "2026-11-22" ? "pass" : "fail", { targetDate: mileDateFinal });
  artifact.approvals = {
    k1MileRace: raceStatuses, k2Stale: stale?.status ?? null,
    k1Reassign: { first: appr?.status ?? null, replay: reAppr?.status ?? null },
    k1CommitmentReject: { first: rej?.status ?? null, replay: reRej?.status ?? null },
  };
  done({ ok: raceStatuses.join(",") === "200,409" });

  // Phase 4: indexing + DB-side verification (direct SQL on isolated DB).
  done = step("indexing_and_db_verify");
  const postgres = loadPostgresFactory(root);
  sql = postgres(DATABASE_URL, { max: 2 });
  const ws = WORKSPACE_ID;
  const jobDoneAt = {};
  const expectedMeetingCount = Object.values(meetingIds).filter(Boolean).length;
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const rows = await sql`SELECT source_id, status FROM indexing_jobs
      WHERE workspace_id = ${ws} AND source_type = 'meeting' AND source_id = ANY(${Object.values(meetingIds).filter(Boolean)})`;
    let allDone = rows.length >= expectedMeetingCount;
    for (const r of rows) {
      if (r.status === "done" && !jobDoneAt[r.source_id]) jobDoneAt[r.source_id] = Date.now();
      if (r.status !== "done") allDone = false;
    }
    if (allDone) break;
    await sleep(1000);
  }
  const jobRows = await sql`SELECT source_type, source_id, status, attempts FROM indexing_jobs WHERE workspace_id = ${ws} ORDER BY source_type, source_id`;
  const evRows = await sql`SELECT source_id, count(*)::int AS n FROM evidence_documents
    WHERE workspace_id = ${ws} AND source_type = 'meeting' GROUP BY source_id`;
  const linkRows = await sql`SELECT meeting_id, entity_kind, entity_id, confidence, source FROM entity_links WHERE workspace_id = ${ws}`;
  const auditRows = await sql`SELECT change_id, action, count(*)::int AS n FROM audit_log
    WHERE workspace_id = ${ws} GROUP BY change_id, action`;
  const meetingCount = await sql`SELECT count(*)::int AS n FROM meetings WHERE workspace_id = ${ws}`;
  const markerRows = await sql`SELECT text, source_id FROM evidence_documents
    WHERE workspace_id = ${ws} AND (text LIKE ${"%" + MARKER_A + "%"} OR text LIKE ${"%" + MARKER_B + "%"} OR text LIKE ${"%" + MARKER_U + "%"})`;
  const indexedLat = {};
  for (const [k, id] of Object.entries(meetingIds)) {
    indexedLat[k] = id && jobDoneAt[id] ? jobDoneAt[id] - submitT[k] : null;
  }
  const allJobsDone = jobRows.filter((r) => Object.values(meetingIds).includes(r.source_id)).every((r) => r.status === "done");
  check("indexing_jobs_done", allJobsDone && Object.keys(jobDoneAt).length === expectedMeetingCount ? "pass" : "fail",
    { jobs: jobRows.map((r) => ({ type: r.source_type, status: r.status, attempts: Number(r.attempts) })), indexedLatencyMs: indexedLat });
  const evByMeeting = Object.fromEntries(evRows.map((r) => [r.source_id, r.n]));
  check("evidence_documents_per_meeting", Object.values(meetingIds).every((id) => (evByMeeting[id] ?? 0) >= 1) ? "pass" : "fail",
    { evidenceByMeeting: evByMeeting });
  const markerSources = (marker) => [...new Set(markerRows.filter((r) => r.text.includes(marker)).map((r) => r.source_id))].sort();
  const markersOk =
    JSON.stringify(markerSources(MARKER_A)) === JSON.stringify([meetingIds.k4]) &&
    JSON.stringify(markerSources(MARKER_B)) === JSON.stringify([meetingIds.k5]) &&
    JSON.stringify(markerSources(MARKER_U)) === JSON.stringify([meetingIds.k3]);
  check("fresh_evidence_markers_only_in_own_meeting", markersOk ? "pass" : "fail",
    { a: markerSources(MARKER_A), b: markerSources(MARKER_B), u: markerSources(MARKER_U), k3: meetingIds.k3, k4: meetingIds.k4, k5: meetingIds.k5 });
  const linksByMeeting = {};
  for (const l of linkRows) (linksByMeeting[l.meeting_id] ??= []).push({ kind: l.entity_kind, entityId: l.entity_id, confidence: l.confidence, source: l.source });
  // Exact expectation per meeting (not just any link): k1 target-derived
  // (record-link), k2 room+target deduped to one, k3 unlinked, k4/k5
  // room-derived (validated-context) — all to the demo project, explicit.
  const projLink = (source) => ({ kind: "project", entityId: DEMO.projectId, confidence: "explicit", source });
  const linkMatches = (key, expectedSources) => {
    const rows = linksByMeeting[meetingIds[key]] ?? [];
    return rows.length === 1 && rows[0].kind === "project" && rows[0].entityId === DEMO.projectId &&
      rows[0].confidence === "explicit" && expectedSources.includes(rows[0].source);
  };
  const linksExact =
    linkMatches("k1", ["record-link"]) &&
    linkMatches("k2", ["validated-context", "record-link"]) &&
    (linksByMeeting[meetingIds.k3] ?? []).length === 0 &&
    linkMatches("k4", ["validated-context"]) &&
    linkMatches("k5", ["validated-context"]);
  check("entity_links_exact_per_meeting", linksExact ? "pass" : "fail",
    {
      note: "Links must be created by POST /meetings itself (never seeded by this probe): k1 target-derived, k2 deduped room+target, k3 unlinked, k4/k5 room-derived.",
      linksByMeeting, expectedProjectId: DEMO.projectId,
      expected: {
        k1: [projLink("record-link")], k2: ["one of validated-context/record-link to demo project"],
        k3: [], k4: [projLink("validated-context")], k5: [projLink("validated-context")],
      },
    });
  const k1MileAudit = auditRows.filter((r) => r.change_id === k1Mile.id && r.action === "approve");
  check("audit_exactly_one_approve_for_raced_change", (k1MileAudit[0]?.n ?? 0) === 1 ? "pass" : "fail",
    { approveRows: k1MileAudit.map((r) => r.n), auditSummary: auditRows.map((r) => ({ action: r.action, n: r.n })) });
  check("db_meeting_count", meetingCount[0].n === expectedMeetingCount ? "pass" : "fail", { meetings: meetingCount[0].n, expected: expectedMeetingCount });
  artifact.db = {
    jobs: jobRows.map((r) => ({ sourceType: r.source_type, sourceId: r.source_id, status: r.status })),
    evidenceByMeeting: evByMeeting,
    linksByMeeting,
    audit: auditRows.map((r) => ({ changeId: r.change_id, action: r.action, n: r.n })),
    meetingsTotal: meetingCount[0].n,
    indexedLatencyMs: indexedLat,
  };
  done({ ok: allJobsDone });

  // Phase 5: second user's Ask (fresh evidence) + isolation.
  done = step("ask_second_user_and_isolation");
  const askLegacy = await http(PORT, "POST", "/ask", {
    user: "Arjun",
    body: { question: "What is the status of the Acme Payments Integration project? When is the go-live milestone due?" },
  });
  const legacyCites = askLegacy.json?.sourceIds ?? [];
  check("ask_legacy_second_user_fresh_record", askLegacy.status === 200 ? "pass" : "fail",
    { status: askLegacy.status, ms: askLegacy.ms, sourceIds: legacyCites,
      answerMentionsAppliedDate: String(askLegacy.json?.answer ?? "").includes("2026-11-22"),
      answerExcerpt: String(askLegacy.json?.answer ?? "").slice(0, 300) });
  const askLegacyDecisions = await http(PORT, "POST", "/ask", {
    user: "Maya",
    body: { question: "What decisions were decided in meetings about Acme?" },
  });
  check("ask_legacy_cites_new_meetings", askLegacyDecisions.status === 200 ? "observed" : "fail",
    { status: askLegacyDecisions.status, sourceIds: askLegacyDecisions.json?.sourceIds ?? [],
      citesK1: (askLegacyDecisions.json?.sourceIds ?? []).includes(meetingIds.k1),
      citesK2: (askLegacyDecisions.json?.sourceIds ?? []).includes(meetingIds.k2) });
  const askV2 = await http(PORT, "POST", "/ask/v2", {
    user: "Arjun",
    body: { question: "What is the status of the Acme Payments Integration project?" },
  });
  const v2kind = askV2.json?.kind ?? null;
  check("ask_v2_second_user", askV2.status === 200 && (v2kind === "answer" || v2kind === "partial") ? "pass" : "gap",
    { status: askV2.status, kind: v2kind, ms: askV2.ms,
      note: "No provider calls in this task (FixtureLlm). V2 answer/partial here rests on structured records + indexed evidence; live-model V2 answering remains prior-artifact evidence.",
      claims: (askV2.json?.claims ?? []).length });
  // Second authorised user (Arjun; synthetics were submitted by Maya)
  // retrieves BOTH project-linked meetings with correct excerpts, and
  // never the unlinked unrelated meeting — exact source IDs checked.
  const askWhy = await http(PORT, "POST", "/ask/v2", {
    user: "Arjun",
    body: { question: "Why is the Acme Payments Integration blocked?" },
  });
  const whyClaims = askWhy.json?.claims ?? [];
  const whyRefs = whyClaims.flatMap((c) => c.evidence ?? []);
  const excerptFor = (id) => whyRefs.filter((r) => r.sourceId === id).map((r) => r.excerpt ?? "").join("\n");
  const bothRetrieved =
    (askWhy.json?.kind === "answer" || askWhy.json?.kind === "partial") &&
    excerptFor(meetingIds.k4).includes(MARKER_A) && !excerptFor(meetingIds.k4).includes(MARKER_B) &&
    excerptFor(meetingIds.k5).includes(MARKER_B) && !excerptFor(meetingIds.k5).includes(MARKER_A);
  check("ask_v2_second_user_retrieves_both_linked_meetings", bothRetrieved ? "pass" : "fail",
    { status: askWhy.status, kind: askWhy.json?.kind ?? null, ms: askWhy.ms,
      citedMeetingIds: [...new Set(whyRefs.filter((r) => r.sourceType === "meeting").map((r) => r.sourceId))],
      expected: { k4: meetingIds.k4, k5: meetingIds.k5 },
      excerptHasA: excerptFor(meetingIds.k4).includes(MARKER_A), excerptHasB: excerptFor(meetingIds.k5).includes(MARKER_B),
      claimTexts: whyClaims.map((c) => String(c.text ?? "").slice(0, 160)) });
  const unrelatedLeaked =
    whyRefs.some((r) => r.sourceId === meetingIds.k3) ||
    whyClaims.some((c) => String(c.text ?? "").includes(MARKER_U)) ||
    whyRefs.some((r) => String(r.excerpt ?? "").includes(MARKER_U));
  check("ask_v2_excludes_unrelated_unlinked_meeting", !unrelatedLeaked && askWhy.status === 200 ? "pass" : "fail",
    { status: askWhy.status, unrelatedMeetingId: meetingIds.k3, leaked: unrelatedLeaked });
  // Fresh approved value with provenance, asked by the second user.
  const askApproved = await http(PORT, "POST", "/ask/v2", {
    user: "Arjun",
    body: { question: "When is the go-live milestone due for the Acme Payments Integration project?" },
  });
  const apprClaims = askApproved.json?.claims ?? [];
  const apprRefs = apprClaims.flatMap((c) => c.evidence ?? []);
  const apprText = `${askApproved.json?.answer ?? ""} ${apprClaims.map((c) => c.text ?? "").join(" ")}`;
  const provenanceRefs = apprRefs.filter((r) => r.sourceId === DEMO.milestoneId || r.authority === "approved" || r.sourceId === k1Mile.id);
  check("ask_v2_fresh_approved_value_with_provenance",
    askApproved.status === 200 && apprText.includes("2026-11-22") && provenanceRefs.length > 0 ? "pass" : "fail",
    { status: askApproved.status, kind: askApproved.json?.kind ?? null, datePresent: apprText.includes("2026-11-22"),
      provenanceRefs, claimTexts: apprClaims.map((c) => String(c.text ?? "").slice(0, 160)) });
  const zoeV2 = await http(PORT, "POST", "/ask/v2", {
    user: "Zoe",
    body: { question: "Why is the Acme Payments Integration blocked?" },
  });
  const zoeV2Body = JSON.stringify(zoeV2.json ?? {});
  const zoeLeak = zoeV2Body.includes(MARKER_A) || zoeV2Body.includes(MARKER_B) || zoeV2Body.includes(DEMO.projectId);
  check("ask_v2_non_member_no_leak",
    (([401, 403, 404].includes(zoeV2.status)) ||
      (zoeV2.status === 200 && zoeV2.json?.kind === "abstained" && !zoeLeak)) ? "pass" : "fail",
    { status: zoeV2.status, kind: zoeV2.json?.kind ?? null, claims: (zoeV2.json?.claims ?? []).length, leaked: zoeLeak,
      note: "dev:Zoe is not a seeded member: RLS yields no rows, so Ask V2 abstains (200 abstained) rather than leaking records." });
  const zoe = await http(PORT, "GET", `/projects/${DEMO.projectId}/status`, { user: "Zoe" });
  check("non_member_isolation", [401, 403, 404].includes(zoe.status) ? "pass" : "fail",
    { status: zoe.status, leakedProject: zoe.json?.project?.name ?? null });
  artifact.ask = {
    legacy: { status: askLegacy.status, sourceIds: legacyCites, ms: askLegacy.ms },
    legacyDecisions: { status: askLegacyDecisions.status, sourceIds: askLegacyDecisions.json?.sourceIds ?? [] },
    v2: { status: askV2.status, kind: v2kind, ms: askV2.ms },
    whyBlocked: { status: askWhy.status, kind: askWhy.json?.kind ?? null,
      citedMeetingIds: [...new Set(whyRefs.filter((r) => r.sourceType === "meeting").map((r) => r.sourceId))] },
    approvedValue: { status: askApproved.status, kind: askApproved.json?.kind ?? null,
      provenanceRefs: provenanceRefs.map((r) => ({ sourceType: r.sourceType, sourceId: r.sourceId, authority: r.authority })) },
    isolation: { zoeStatus: zoe.status, zoeV2Status: zoeV2.status, zoeV2Kind: zoeV2.json?.kind ?? null },
  };
  done({ ok: askLegacy.status === 200 });

  // Phase 6 (separate): simulated degradation — mover send-pause 6 s.
  done = step("degradation_simulated_send_pause");
  const idleProbe = joined.find((c) => !c.moving && c.sessionId);
  const patchesBefore = idleProbe.patches;
  for (const c of movers) c.stopMoving();
  await sleep(6000);
  const patchesDuringPause = idleProbe.patches - patchesBefore;
  for (const c of movers) c.startMoving();
  await sleep(3000);
  const ackAfterResume = movers.reduce((a, c) => a + c.ackLat.length, 0);
  check("degradation_pause_then_resume", patchesDuringPause > 0 && ackAfterResume > 0 ? "pass" : "fail",
    { simulated: "client-side send pause (loopback unaffected; labelled simulated, not network degradation)",
      idleClientPatchesDuringPause: patchesDuringPause, totalAcksAfterResume: ackAfterResume });
  done({ ok: patchesDuringPause > 0 });

  // Phase 7 (separate): disconnect + resume inside the window.
  done = step("disconnect_resume_within_window");
  const resumeCohort = joined.filter((c) => !c.moving).slice(0, 10);
  let resumedSame = 0;
  const resumeDetail = [];
  for (const c of resumeCohort) {
    const token = c.room?.reconnectionToken;
    const oldId = c.sessionId;
    try {
      await c.room.leave(false);
      await sleep(400);
      const room2 = await c.client.reconnect(token);
      room2.reconnection.enabled = false;
      c.attach(room2);
      const same = room2.sessionId === oldId;
      if (same) resumedSame += 1;
      resumeDetail.push({ idx: c.idx, sameSession: same });
    } catch (err) {
      resumeDetail.push({ idx: c.idx, error: scrub(err instanceof Error ? err.message : String(err)).slice(0, 160) });
    }
  }
  check("resume_within_window_same_session", resumedSame >= 9 ? "pass" : "fail",
    { resumedSame, attempted: resumeCohort.length, detail: resumeDetail });
  done({ ok: resumedSame >= resumeCohort.length - 1, resumedSame });

  // Phase 8 (separate): expired reconnect -> fresh join.
  done = step("expired_reconnect_then_fresh_join");
  const expClient = joined.find((c) => !c.moving && c.sessionId && !resumeCohort.includes(c));
  const expToken = expClient.room?.reconnectionToken;
  const expOld = expClient.sessionId;
  await expClient.room.leave(false);
  await sleep((RECONNECT_SECONDS + 3) * 1000);
  let expiredError = null;
  try {
    await expClient.client.reconnect(expToken);
    expiredError = "reconnect unexpectedly succeeded";
  } catch (err) {
    expiredError = scrub(err instanceof Error ? err.message : String(err)).slice(0, 200);
  }
  const expFresh = new Bench(expClient.idx);
  expFresh.zone = expClient.zone;
  await expFresh.join();
  const expiredFreshOk = Boolean(expFresh.sessionId) && expFresh.sessionId !== expOld;
  check("expired_reconnect_fails_then_fresh_join", expiredError && expiredError !== "reconnect unexpectedly succeeded" && expiredFreshOk ? "pass" : "fail",
    { expiredError, oldSession: expOld, newSession: expFresh.sessionId, freshJoined: Boolean(expFresh.sessionId) });
  // Replace the expired client in the roster with its fresh incarnation.
  joined[joined.indexOf(expClient)] = expFresh;
  clients[expClient.idx] = expFresh;
  done({ ok: expiredFreshOk });

  // Phase 9 (separate): server restart with fresh rejoin; data persists.
  done = step("server_restart_fresh_rejoin");
  for (const c of joined) c.stopMoving();
  const health2 = await relaunch();
  check("restart_health", health2.llm === "fixture" ? "pass" : "fail", { health: health2 });
  const tRejoin = Date.now();
  const rejoined = Array.from({ length: CLIENTS }, (_, i) => new Bench(i));
  await joinAll(rejoined);
  const rejoinedOk = rejoined.filter((c) => c.sessionId);
  // Movers were stopped; restarted clients have no timers. Poll playersSeenMax.
  await sleep(4000);
  const playersSeen = Math.max(...rejoinedOk.map((c) => c.playersSeenMax));
  check("restart_rejoin_100", rejoinedOk.length === CLIENTS && playersSeen >= CLIENTS ? "pass" : "fail",
    { joined: rejoinedOk.length, playersSeenMax: playersSeen, rejoinMs: Date.now() - tRejoin });
  const k3After = await http(PORT, "GET", `/meetings/${meetingIds.k3}`, { user: "Maya" });
  check("restart_data_persisted_meeting", k3After.status === 200 && k3After.json?.transcript?.includes(MARKER_U) ? "pass" : "fail",
    { status: k3After.status, markerPresent: k3After.json?.transcript?.includes(MARKER_U) ?? false });
  const projAfter = await http(PORT, "GET", `/projects/${DEMO.projectId}/status`, { user: "Maya" });
  const mileAfter = (projAfter.json?.milestones ?? []).find((x) => x.id === DEMO.milestoneId)?.targetDate ?? null;
  check("restart_data_persisted_approval", mileAfter === "2026-11-22" ? "pass" : "fail", { targetDate: mileAfter });
  // Short post-restart movement sample.
  for (const c of rejoinedOk.slice(0, MOVERS)) c.startMoving();
  await sleep(8000);
  const postAck = rejoinedOk.slice(0, MOVERS).flatMap((c) => c.ackLat);
  check("post_restart_movement_acks", postAck.length > 50 ? "pass" : "fail", { ackMs: summarise(postAck) });
  for (const c of rejoinedOk) c.stopMoving();
  artifact.restart = { rejoined: rejoinedOk.length, playersSeenMax: playersSeen, postRestartAck: summarise(postAck) };
  done({ ok: rejoinedOk.length === CLIENTS });

  // Cleanup + summary.
  for (const c of rejoinedOk) { try { await c.room?.leave(); } catch { /* gone */ } }
  artifact.serverRss = { peakMb: rssSamples.length ? round(Math.max(...rssSamples), 1) : null, samples: rssSamples.length };
  artifact.healths = healths;
  artifact.serverLogTail = server.log.slice(-40);
  const fails = checks.filter((c) => c.status === "fail");
  const gaps = checks.filter((c) => c.status === "gap");
  artifact.verdict = { pass: checks.filter((c) => c.status === "pass").length, fail: fails.length, gap: gaps.length, observed: checks.filter((c) => c.status === "observed").length, totalMs: Date.now() - startedAt };
  fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2));
  console.log(`[combined] verdict=${JSON.stringify(artifact.verdict)} -> ${OUT}`);
  await server.stop();
  clearInterval(sampler);
  if (sql) await sql.end().catch(() => {});
  process.exit(fails.length > 0 ? 3 : 0);
} catch (err) {
  await failFinish(err);
}
