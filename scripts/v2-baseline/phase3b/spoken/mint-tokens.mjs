// V2-3B spoken demo — LOCAL token helper (run on the owner's machine only).
//
// This is the ONLY script allowed to read LiveKit credentials. It reads
// LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET from the repo-root
// .env.local, verifies the project with a read-only room list, and mints
// two short-lived (10 min) LiveKit grants for ONE unique private test room
// and the two demo identities. Grants are written to a protected temporary
// file (caller-chosen path, e.g. %TEMP%\opencode\spoken-tokens.json) that
// is transferred into the sandbox with `sbx cp`, used by spoken-demo.mjs,
// and deleted on both sides after the run. Tokens are never printed to
// stdout/logs/git: stdout carries only room, identities, expiry and the
// pre-existing room count.
//
// Token shape mirrors apps/server/src/calls/tokens.ts (identity = demo
// user, name = display name, roomJoin/publish/subscribe for the one room)
// with two disclosed bridge deviations: (1) the room is a unique test-room
// name, not `${workspaceId}--${zoneId}`; (2) metadata is an ordinary
// unprefixed idempotency UUID, not a server `live:` session id (the cloud
// server's session registry is not involved; see README).
//
// Usage (repo root, owner's machine):
//   node scripts/v2-baseline/phase3b/spoken/mint-tokens.mjs --out <temp-file> [--run-id <id>] [--ttl-sec 600]
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
import process from "node:process";
import { assertHostedRunAllowed } from "./hosted-guard.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const outPath = arg("--out", "");
if (!outPath) throw new Error("--out <protected temp file> is required");
const runId = arg("--run-id", "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 20) || randomUUID().slice(0, 8);
const ttlSec = Math.min(1200, Math.max(60, Number(arg("--ttl-sec", "900")) || 900));

// Aggregate hosted-usage preflight (hosted-guard.mjs): refuses BEFORE any
// credential file is read unless a verified cumulative allowance is set.
assertHostedRunAllowed({
  script: "mint-tokens.mjs",
  participants: ["maya", "arjun"],
  plannedMaxMinutesPerParticipant: ttlSec / 60,
});

const config = parseEnv(readFileSync(new URL("../../../../.env.local", import.meta.url), "utf8"));
for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"]) {
  if (!config[key]) throw new Error(`missing ${key} in .env.local`);
}
const serverRequire = createRequire(new URL("../../../../apps/server/package.json", import.meta.url));
const { AccessToken, RoomServiceClient } = await import(pathToFileURL(serverRequire.resolve("livekit-server-sdk")).href);

// Read-only allowance/auth verification: list rooms on the existing
// development project. No room is created/modified by this call.
const host = config.LIVEKIT_URL.replace(/^wss:/, "https:").replace(/^ws:/, "http:");
const svc = new RoomServiceClient(host, config.LIVEKIT_URL ? config.LIVEKIT_API_KEY : "", config.LIVEKIT_API_SECRET);
const rooms = await svc.listRooms();
const room = `spoken-3b-${runId}`;
const sessionId = randomUUID(); // ordinary unprefixed idempotency key (see header)
async function grant(identity, name) {
  const access = new AccessToken(config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET, {
    identity,
    name,
    ttl: ttlSec,
    metadata: sessionId,
  });
  access.addGrant({ roomJoin: true, room, canPublish: true, canSubscribe: true });
  return access.toJwt();
}
const mayaToken = await grant(`maya-${runId}`, "Maya");
const arjunToken = await grant(`arjun-${runId}`, "Arjun");
const payload = {
  room,
  url: config.LIVEKIT_URL,
  sessionId,
  runId,
  expiresAt: new Date(Date.now() + ttlSec * 1000).toISOString(),
  ttlSec,
  participants: {
    maya: { identity: `maya-${runId}`, name: "Maya", token: mayaToken },
    arjun: { identity: `arjun-${runId}`, name: "Arjun", token: arjunToken },
  },
};
writeFileSync(outPath, JSON.stringify(payload), { mode: 0o600 });
console.log(
  JSON.stringify({
    room,
    sessionIdKind: "ordinary-uuid",
    identities: [payload.participants.maya.identity, payload.participants.arjun.identity],
    ttlSec,
    expiresAt: payload.expiresAt,
    existingRoomsListed: Array.isArray(rooms) ? rooms.length : null,
    tokenLengths: [mayaToken.length, arjunToken.length],
    outPath,
  }),
);
