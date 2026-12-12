// AI-stage latency measurement against the *fixture* stack (V2-4A.1).
//
// Targets a running isolated bench server (constructed env: no LLM key, so
// deps.llm is the deterministic FixtureLlm; see apps/server/src/deps.ts).
// Zero provider calls are made. "Stages" here are the externally observable
// product stages by endpoint — health/auth, record reads, legacy Ask
// pipeline, V2 Ask pipeline (when V2_ENABLED=1 on that server), meeting
// extraction + save, idempotent replay short-circuit, pending query. The
// internal sub-stages of a pipeline (plan/retrieve/render) expose no timing
// on the wire without product instrumentation, so they are not claimed.
//
// Only counts/kinds/latencies are written to the artifact — no record text.
//
//   node scripts/v2-baseline/phase4/ai-fixture.mjs --base-url http://127.0.0.1:3467 \
//     --out artifacts/phase4/ai-fixture-standalone.json
import fs from "node:fs";
import path from "node:path";
import { summarise, countBy, round } from "./stats.mjs";

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const baseUrl = (args["base-url"] ?? "http://127.0.0.1:3467").replace(/\/$/, "");
const user = args.user ?? "bench-ai";
const outFile = args.out ?? "artifacts/phase4/ai-fixture.json";
const commit = args.commit ?? process.env.BENCH_COMMIT ?? "unknown";

// Seeded demo ids (packages/shared/src/demo/index.ts).
const PROJECT_ID = "ac0e0003-0003-4003-8003-000000000003";
const ACCOUNT_ID = "ac0e0001-0001-4001-8001-000000000001";

async function timed(fn) {
  const t0 = Date.now();
  const r = await fn();
  return { ...r, latencyMs: Date.now() - t0 };
}

async function request(method, urlPath, { body, asUser = user } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer dev:${asUser}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, bytes: text.length, json };
}

function group(name, rows, extra = {}) {
  return {
    group: name,
    n: rows.length,
    statuses: countBy(rows.map((r) => String(r.status))),
    latencyMs: summarise(rows.map((r) => r.latencyMs)),
    bytesTotal: rows.reduce((a, r) => a + r.bytes, 0),
    ...extra,
  };
}

async function seq(n, fn) {
  const rows = [];
  for (let i = 0; i < n; i += 1) rows.push(await timed(() => fn(i)));
  return rows;
}

const stamp = Date.now();
const groups = {};

// health (no auth) — transport/auth-floor baseline.
groups.health = group("health", await seq(Number(args["health-n"] ?? 10), () => request("GET", "/health", { asUser: "" })));

// Record reads.
groups.myDay = group("myDay", await seq(Number(args["day-n"] ?? 10), () => request("GET", "/me/day")));
groups.projectStatus = group(
  "projectStatus",
  await seq(Number(args["project-status-n"] ?? 10), () => request("GET", `/projects/${PROJECT_ID}/status`)),
);
groups.accountStatus = group(
  "accountStatus",
  await seq(5, () => request("GET", `/accounts/${ACCOUNT_ID}/status`)),
);

// Legacy Ask pipeline (FixtureLlm) — sequential, then one concurrent round
// with distinct users (mirrors distinct askers; per-user limiter is 300/min).
const ASK_Q = "What is the status of the Acme project?";
const askRows = await seq(Number(args["ask-n"] ?? 30), () => request("POST", "/ask", { body: { question: ASK_Q } }));
groups.askSequential = group("askSequential", askRows, {
  answerKinds: countBy(askRows.map((r) => String(r.json?.kind ?? r.json?.answerKind ?? "n/a"))),
});
const concurrentN = Number(args["ask-concurrent"] ?? 10);
const concRows = await Promise.all(
  Array.from({ length: concurrentN }, (_, i) =>
    timed(() => request("POST", "/ask", { body: { question: ASK_Q }, asUser: `bench-ai-c${i}` })),
  ),
);
groups.askConcurrent10 = group("askConcurrent10", concRows, {
  note: "10 parallel distinct users, one round; latencies include queueing on the single Node process",
});
const abstainRows = await seq(Number(args["abstain-n"] ?? 5), () =>
  request("POST", "/ask", { body: { question: "What is the CEO's revenue this quarter?" } }),
);
groups.askAbstain = group("askAbstain", abstainRows, {
  answerKinds: countBy(abstainRows.map((r) => String(r.json?.kind ?? r.json?.answerKind ?? "n/a"))),
});

// V2 Ask pipeline — only meaningful when the bench server has V2_ENABLED=1;
// a 503 v2_disabled is recorded as-is (not retried into a pass).
const v2Rows = await seq(Number(args["askv2-n"] ?? 15), () =>
  request("POST", "/ask/v2", { body: { question: ASK_Q } }),
);
groups.askV2 = group("askV2", v2Rows, {
  answerKinds: countBy(v2Rows.map((r) => String(r.json?.kind ?? r.json?.answerKind ?? "n/a"))),
  note: "503 rows mean V2_ENABLED was off on the measured server (see run-all server variants)",
});

// Meeting extraction through the deterministic fixture path.
const meetingRows = [];
const meetingKeys = [];
for (let i = 0; i < Number(args["meeting-n"] ?? 5); i += 1) {
  const key = `phase4-bench-fixture-${stamp}-${i}`;
  meetingKeys.push(key);
  meetingRows.push(
    await timed(() =>
      request("POST", "/meetings", {
        body: { zoneId: "acme_room", fixture: "acme-sync", idempotencyKey: key },
      }),
    ),
  );
}
groups.meetingFixture = group("meetingFixtureAcmeSync", meetingRows, {
  proposedChangesCounts: meetingRows.map((r) => (Array.isArray(r.json?.proposedChanges) ? r.json.proposedChanges.length : null)),
  note: "each row creates a meeting + proposals in the in-memory repo of the isolated server",
});
if (meetingKeys[0]) {
  const replay = await timed(() =>
    request("POST", "/meetings", {
      body: { zoneId: "acme_room", fixture: "acme-sync", idempotencyKey: meetingKeys[0] },
    }),
  );
  const first = meetingRows[0];
  groups.meetingReplay = group("meetingIdempotentReplay", [replay], {
    sameMeetingIdAsFirst: replay.json?.meetingId != null && replay.json.meetingId === first.json?.meetingId,
    note: "same idempotencyKey as the first fixture meeting: replay short-circuit before extraction",
  });
}
const TRANSCRIPT =
  "Maya: Please move the Acme go-live milestone to 22 November 2026.\nArjun: I will check the integration retries today.";
const transcriptRows = await seq(Number(args["transcript-n"] ?? 5), (i) =>
  request("POST", "/meetings", {
    body: {
      zoneId: "project_room",
      transcript: TRANSCRIPT,
      idempotencyKey: `phase4-bench-transcript-${stamp}-${i}`,
    },
  }),
);
groups.meetingTranscript = group("meetingArbitraryTranscriptFixtureLlm", transcriptRows, {
  proposedChangesCounts: transcriptRows.map((r) =>
    Array.isArray(r.json?.proposedChanges) ? r.json.proposedChanges.length : null,
  ),
  note: "fixture LLM on an arbitrary transcript (no key on the bench server); counts are fixture behaviour, not quality",
});
groups.pendingChanges = group(
  "pendingChanges",
  await seq(5, () => request("GET", "/proposed-changes?status=pending")),
);

const artifact = {
  kind: "phase4-ai-fixture",
  commit,
  measuredAtEpochMs: Date.now(),
  baseUrl,
  user,
  providerCalls: 0,
  note: "FixtureLlm stack (no LLM_API_KEY on the measured server); latencies are endpoint stage totals, internal pipeline sub-stages are not exposed on the wire",
  groups,
};
fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(artifact, null, 2));
console.log(
  `[ai-fixture] askSeq p50=${round(groups.askSequential.latencyMs.p50, 2)}ms ` +
    `askV2 p50=${round(groups.askV2.latencyMs.p50, 2)}ms meeting p50=${round(groups.meetingFixture.latencyMs.p50, 2)}ms -> ${outFile}`,
);
