// V2-3B live validation — LOCAL signer watcher (owner machine ONLY).
//
// Polls the sandbox exchange dir for `session.json` (written by live-run.mjs
// after real admission fetches returned the server-issued live: session id
// for the zone). On first sight it mints two short-lived (300s) LiveKit
// grants — one per synthetic identity, restricted to ONE unique private
// test room, metadata = the admitted live: session id — uploads
// `grants.json` into the sandbox exchange dir, deletes the local copy, and
// exits. This is the only script in the validation topology besides the
// bridge agent that may read LiveKit credentials, and only from the local
// repo-root .env.local. The hosted-guard allowance check runs BEFORE any
// credential read; long-lived secrets are never printed or transferred.
//
// Modes:
//   --live  real signer (requires COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT
//           in this process env, set by the launcher; guard denies otherwise)
//   --dry   fake grants for plumbing tests (no credential read, no guard)
//
// Usage (owner machine):
//   $env:COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT="12.4"
//   node scripts/v2-baseline/phase3b/validation/signer-watch.mjs --live
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(join(here, "..", "..", "..", ".."));
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const SBX = arg("--sandbox-id", "sbx_001m8gx71gkcpwdnhzr24mn3ezg");
const REMOTE_EXCHANGE = "/home/agent/workspace/Commonplace-liveval/validation-exchange";
const HELP = "/home/agent/workspace/liveval-help.sh";
const live = process.argv.includes("--live");
const dry = process.argv.includes("--dry");
if (live === dry) {
  console.error("[signer-watch] exactly one of --live / --dry is required");
  process.exit(2);
}
const maxMinutes = Number(arg("--max-minutes", "12")) || 12;
const ttlSec = 300;
const outPath = resolve(
  arg("--out", join(repoRoot, "docs", "benchmarks", "v2", "phase3b-validation", live ? "signer-watch-live.json" : "signer-watch-dry.json")),
);
const t0 = Date.now();
const log = (m) => console.error(`[signer-watch ${Date.now() - t0}ms] ${m}`);
const result = { startedAt: new Date().toISOString(), mode: live ? "live" : "dry", classification: "incomplete" };

function sbx(args) {
  return spawnSync("sbx", args, { encoding: "utf8", shell: true, timeout: 120000 });
}
function remoteList() {
  const r = sbx(["--cloud", "exec", SBX, "--", "bash", HELP, "markers-list"]);
  return `${r.stdout ?? ""}${r.stderr ?? ""}`;
}
function download(remote, local) {
  const r = sbx(["--cloud", "cp", `${SBX}:${remote}`, local]);
  return r.status === 0 && existsSync(local);
}
function upload(local, remote) {
  const r = sbx(["--cloud", "cp", local, `${SBX}:${remote}`]);
  return r.status === 0;
}

// Guard BEFORE any credential access (live mode only).
let guardFacts = null;
let guardMod = null;
if (live) {
  guardMod = await import(pathToFileURL(join(here, "..", "spoken", "hosted-guard.mjs")).href);
  guardFacts = guardMod.assertHostedRunAllowed({
    script: "signer-watch.mjs",
    participants: ["maya", "arjun"],
    plannedMaxMinutesPerParticipant: ttlSec / 60,
  });
  result.guard = {
    allowanceMinutesPerParticipant: guardFacts.allowanceMinutesPerParticipant,
    cumulativeBefore: guardFacts.cumulativeMinutesPerParticipant,
    plannedMaxMinutesPerParticipant: ttlSec / 60,
  };
  log(`guard ok allowance=${guardFacts.allowanceMinutesPerParticipant} cumulative=${JSON.stringify(guardFacts.cumulativeMinutesPerParticipant)}`);
}

/**
 * Persistent ONE-USE reservation (live mode, before minting): appends a
 * reserved entry for the full planned maximum (5 min/participant) to the
 * SAME local ledger the guard reads, synchronously persisted BEFORE any
 * credential is read for minting. Crash handling: if the process dies
 * after this write, the reservation stands at 5 — cumulative reaches the
 * 12.4 cap and any later guard check refuses, so the allowance can never
 * be spent twice. Reconciliation after the run edits THIS entry in place
 * to the actual connected minutes (no second entry, no double count).
 * A second reservation for the same runId is refused.
 */
function reserveOneUse(runId) {
  const planned = ttlSec / 60;
  const ledger = guardMod.readLedger();
  const cumulative = guardMod.cumulativeMinutesPerParticipant(ledger);
  const prior = ledger.entries.find((e) => e.reservation && e.reservation.runId === runId);
  if (prior) throw new Error(`refusing: one-use reservation already exists for run ${runId}`);
  for (const p of ["maya", "arjun"]) {
    const used = cumulative[p] ?? 0;
    if (used + planned > guardFacts.allowanceMinutesPerParticipant) {
      throw new Error(`refusing reservation: cumulative ${used} + planned ${planned} exceeds allowance ${guardFacts.allowanceMinutesPerParticipant} for ${p}`);
    }
  }
  const entry = {
    runId,
    script: "signer-watch.mjs#reservation",
    recordedAt: new Date().toISOString(),
    connectedMinutesPerParticipant: { maya: planned, arjun: planned },
    reservation: {
      status: "reserved",
      runId,
      plannedMaxMinutesPerParticipant: planned,
      reservedAt: new Date().toISOString(),
      allowanceMinutesPerParticipant: guardFacts.allowanceMinutesPerParticipant,
      note: "One-use reservation consumed at mint time. Reconciled in place to actual connected minutes after the run; a crash leaves this entry at the full planned maximum (fail-closed, never double-spent).",
    },
  };
  ledger.entries.push(entry);
  const path = guardMod.ledgerPath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(ledger, null, 2)}\n`);
  result.reservation = { runId, plannedMaxMinutesPerParticipant: planned, ledgerPath: path, status: "reserved" };
  log(`one-use reservation persisted runId=${runId} planned=${planned}min/participant`);
  return entry;
}

async function mintGrants(marker) {
  const runId = String(marker.runId ?? "liveval").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 20) || "liveval";
  const room = `liveval-3b-${runId}`;
  if (dry) {
    return {
      room,
      url: "https://dry.invalid",
      sessionId: marker.sessionId,
      runId,
      ttlSec,
      expiresAt: new Date(Date.now() + ttlSec * 1000).toISOString(),
      participants: {
        maya: { identity: `maya-${runId}`, name: "Maya", token: "dry-maya-token" },
        arjun: { identity: `arjun-${runId}`, name: "Arjun", token: "dry-arjun-token" },
      },
    };
  }
  const { parseEnv } = await import("node:util");
  const config = parseEnv(readFileSync(join(repoRoot, ".env.local"), "utf8"));
  for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"]) {
    if (!config[key]) throw new Error(`missing ${key} in .env.local`);
  }
  const serverRequire = createRequire(join(repoRoot, "apps", "server", "package.json"));
  const sdk = await import(pathToFileURL(serverRequire.resolve("livekit-server-sdk")).href);
  const host = config.LIVEKIT_URL.replace(/^wss:/, "https:").replace(/^ws:/, "http:");
  const svc = new sdk.RoomServiceClient(host, config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET);
  const rooms = await svc.listRooms();
  result.existingRoomsBefore = Array.isArray(rooms) ? rooms.length : null;
  log(`room list ok existingRooms=${result.existingRoomsBefore}`);
  async function grant(identity, name) {
    const access = new sdk.AccessToken(config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET, {
      identity,
      name,
      ttl: ttlSec,
      metadata: String(marker.sessionId),
    });
    access.addGrant({ roomJoin: true, room, canPublish: true, canSubscribe: true, canPublishData: true });
    return access.toJwt();
  }
  const mayaToken = await grant(`maya-${runId}`, "Maya");
  const arjunToken = await grant(`arjun-${runId}`, "Arjun");
  return {
    room,
    url: config.LIVEKIT_URL,
    sessionId: marker.sessionId,
    runId,
    ttlSec,
    expiresAt: new Date(Date.now() + ttlSec * 1000).toISOString(),
    participants: {
      maya: { identity: `maya-${runId}`, name: "Maya", token: mayaToken },
      arjun: { identity: `arjun-${runId}`, name: "Arjun", token: arjunToken },
    },
  };
}

const localDir = join(tmpdir(), "opencode", "liveval-signer");
mkdirSync(localDir, { recursive: true });
const deadline = t0 + maxMinutes * 60000;
let served = false;
try {
  while (Date.now() < deadline && !served) {
    const listing = remoteList();
    if (listing.includes("session.json")) {
      const localMarker = join(localDir, "session.json");
      if (download(`${REMOTE_EXCHANGE}/markers/session.json`, localMarker)) {
        const marker = JSON.parse(readFileSync(localMarker, "utf8"));
        if (typeof marker.sessionId !== "string" || !marker.sessionId.startsWith("live:")) {
          result.classification = "refused-marker-not-live-session";
          break;
        }
        // Both admissions must be confirmed by the harness BEFORE the
        // one-use reservation is consumed (live mode only; the marker is
        // only written after both returned the same live: session).
        if (live && marker.admissionsOk !== true) {
          result.classification = "refused-marker-admissions-not-confirmed";
          break;
        }
        log(`marker seen zone=${marker.zoneId ?? "?"} runId=${marker.runId ?? "?"}`);
        if (live) {
          const runId = String(marker.runId ?? "liveval").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 20) || "liveval";
          reserveOneUse(runId);
        }
        const grants = await mintGrants(marker);
        const localGrants = join(localDir, "grants.json");
        writeFileSync(localGrants, JSON.stringify(grants), { mode: 0o600 });
        const okUp = upload(localGrants, `${REMOTE_EXCHANGE}/grants/grants.json`);
        result.grantsUploaded = okUp;
        result.room = grants.room;
        result.expiresAt = grants.expiresAt;
        rmSync(localGrants, { force: true });
        result.localCopyDeleted = !existsSync(localGrants);
        served = okUp;
        if (served) result.classification = live ? "signer-live-ok" : "signer-dry-ok";
      }
    }
    if (!served) await new Promise((r) => setTimeout(r, 3000));
  }
  if (!served && result.classification === "incomplete") result.classification = "signer-timeout";
} catch (e) {
  result.classification = "signer-error";
  result.errorKind = e instanceof Error ? e.name : "unknown";
  log(`error ${result.errorKind}: ${String(e?.message ?? e).slice(0, 200)}`);
} finally {
  result.finishedAt = new Date().toISOString();
  result.elapsedMs = Date.now() - t0;
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
  log(`classification=${result.classification}`);
}
process.exit(result.classification.endsWith("-ok") ? 0 : 2);
