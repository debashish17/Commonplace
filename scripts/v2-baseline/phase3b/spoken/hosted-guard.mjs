// V2-3B.1 aggregate hosted-usage guard (lead-review follow-up, 14 Dec 2026).
//
// The earlier two-speaker pilot consumed its allowance across retries
// (~7.4 connected minutes per participant cumulative) because each attempt
// applied its own per-run bound. This guard makes the bound cumulative:
//
//   * Every hosted script (mint-tokens.mjs, spoken-demo.mjs,
//     livekit-media.mjs) must pass `assertHostedRunAllowed` BEFORE reading
//     credentials, tokens files, or connecting anything.
//   * The verified allowance must be supplied explicitly via
//     COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT. Unset/invalid
//     means DENY — there is no default allowance and no reset per attempt.
//   * Usage accumulates in an append-only ledger (default
//     docs/benchmarks/v2/phase3b-spoken/hosted-usage-ledger.json, override
//     with COMMONPLACE_HOSTED_LEDGER). Connecting scripts record measured
//     connected minutes at finalize via `recordHostedUsage`.
//   * Preflight denies when cumulative(participant) + planned maximum for
//     this run would exceed the allowance for any participant.
//
// Recording nothing here connects to LiveKit; the guard is pure local file
// and environment logic. No hosted run is authorised by this module alone —
// the allowance value itself must be verified by the owner/lead.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(join(here, "..", "..", "..", ".."));
export const DEFAULT_LEDGER_PATH = join(
  repoRoot, "docs", "benchmarks", "v2", "phase3b-spoken", "hosted-usage-ledger.json",
);

export function ledgerPath() {
  return process.env.COMMONPLACE_HOSTED_LEDGER || DEFAULT_LEDGER_PATH;
}

export function verifiedAllowanceMinutesPerParticipant(env = process.env) {
  const raw = env.COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT;
  if (raw === undefined || raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function readLedger(path = ledgerPath()) {
  if (!existsSync(path)) return { version: 1, entries: [] };
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (!parsed || !Array.isArray(parsed.entries)) {
    throw new Error(`hosted usage ledger at ${path} is malformed (expected {entries: [...]})`);
  }
  return parsed;
}

/** Cumulative recorded connected minutes per participant across all entries. */
export function cumulativeMinutesPerParticipant(ledger = readLedger()) {
  const totals = {};
  for (const entry of ledger.entries) {
    for (const [participant, minutes] of Object.entries(entry.connectedMinutesPerParticipant ?? {})) {
      totals[participant] = (totals[participant] ?? 0) + Number(minutes || 0);
    }
  }
  return totals;
}

/**
 * Preflight for any run that would connect to hosted LiveKit. Throws (deny)
 * unless a verified allowance is configured and cumulative + planned fits.
 * Returns the preflight facts for logging/recording by the caller.
 */
export function assertHostedRunAllowed({ script, participants, plannedMaxMinutesPerParticipant, env = process.env }) {
  const allowance = verifiedAllowanceMinutesPerParticipant(env);
  if (allowance === null) {
    throw new Error(
      `hosted run refused (${script}): no verified allowance configured. ` +
      "Set COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT (verified by owner/lead) " +
      "before any hosted LiveKit run; the guard never defaults to allowed.",
    );
  }
  if (!Array.isArray(participants) || participants.length === 0) {
    throw new Error(`hosted run refused (${script}): participants list is empty`);
  }
  if (!Number.isFinite(plannedMaxMinutesPerParticipant) || plannedMaxMinutesPerParticipant <= 0) {
    throw new Error(`hosted run refused (${script}): planned maximum minutes must be a positive number`);
  }
  const ledger = readLedger();
  const cumulative = cumulativeMinutesPerParticipant(ledger);
  for (const participant of participants) {
    const used = cumulative[participant] ?? 0;
    if (used + plannedMaxMinutesPerParticipant > allowance) {
      throw new Error(
        `hosted run refused (${script}): aggregate limit for ${participant}: ` +
        `cumulative ${used.toFixed(2)}min + planned ${plannedMaxMinutesPerParticipant}min ` +
        `exceeds verified allowance ${allowance}min/participant. Usage is never reset per attempt.`,
      );
    }
  }
  return { allowanceMinutesPerParticipant: allowance, cumulativeMinutesPerParticipant: cumulative, ledgerPath: ledgerPath() };
}

/**
 * Elapsed minutes since `startMs` (pure; for accounting that begins at the
 * first join ATTEMPT, not after both participants join — a partial join or
 * crash must not leave usage uncounted).
 */
export function participantMinutesSince(startMs, nowMs = Date.now()) {
  if (!Number.isFinite(startMs) || startMs <= 0) return 0;
  return Math.max(0, Math.round(((nowMs - startMs) / 60000) * 100) / 100);
}

/**
 * Hard elapsed-time cutoff for a connecting run: invokes `onExceeded` once
 * when the planned maximum elapses, whatever stage the run is in. Returns a
 * handle whose `stop()` disarms it (call on normal finalize so the process
 * is not kept alive or cut off after completion).
 */
export function armHostedDeadline({ plannedMaxMinutesPerParticipant, onExceeded }) {
  const ms = Math.max(1, Math.round(Number(plannedMaxMinutesPerParticipant) * 60000));
  let fired = false;
  const timer = setTimeout(() => {
    if (fired) return;
    fired = true;
    onExceeded();
  }, ms);
  timer.unref?.();
  return {
    stop() {
      clearTimeout(timer);
    },
  };
}

/** Append measured usage after a connecting run. No-op entries are refused. */
export function recordHostedUsage({ script, runId, connectedMinutesPerParticipant, source = "" }) {
  const minutes = {};
  for (const [participant, value] of Object.entries(connectedMinutesPerParticipant ?? {})) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) minutes[participant] = Math.round(n * 100) / 100;
  }
  if (Object.keys(minutes).length === 0) {
    throw new Error(`refusing to record empty hosted usage for ${script}`);
  }
  const path = ledgerPath();
  const ledger = readLedger(path);
  ledger.entries.push({
    runId: runId || "unknown-run",
    script,
    recordedAt: new Date().toISOString(),
    connectedMinutesPerParticipant: minutes,
    ...(source ? { source } : {}),
  });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(ledger, null, 2)}\n`);
  return ledger;
}
