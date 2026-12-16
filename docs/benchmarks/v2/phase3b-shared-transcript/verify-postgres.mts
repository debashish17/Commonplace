/**
 * Sandbox-only verification script used for V2-3B.2 (not product code):
 * drives `POST /meetings` backed by PostgresRepo against a disposable
 * database with a stub room over the real registry + session store.
 *
 * To rerun: copy this file to `apps/server/verify-3b2.mts` (imports are
 * written for that placement), set VERIFY_DATABASE_URL to the disposable
 * database (assembled in-process, never committed or printed), then:
 *   pnpm --filter @office/server exec tsx verify-3b2.mts
 * Output JSON was retained as `postgres-verify.json` beside this file.
 * The stub LLM records transcripts only; no provider is called.
 */
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WORKSPACE_ID } from "@office/shared";
import { buildDeps } from "./src/deps.js";
import { loadEnv } from "./src/env.js";
import { httpRoutes } from "./src/http/routes.js";
import { CallSessionRegistry } from "./src/calls/session.js";
import { SessionTranscriptStore } from "./src/calls/sessionTranscript.js";
import { registerRoom, unregisterRoom } from "./src/room/rooms.js";

const dbUrl = process.env.VERIFY_DATABASE_URL;
if (!dbUrl) throw new Error("VERIFY_DATABASE_URL missing");

const seen: string[] = [];
function boot(): Promise<{ base: string; close: () => Promise<void>; meetings: () => Promise<number> }> {
  const deps = buildDeps(loadEnv({ DATABASE_URL: dbUrl }));
  deps.llm = {
    extractMeeting: async (transcript: string) => {
      seen.push(transcript);
      return { summary: "summary", decisions: [], commitments: [], milestoneChanges: [], tasks: [] };
    },
    answer: async () => ({ answer: "", sourceIds: [] }),
  } as never;
  const app = express();
  app.use(express.json());
  httpRoutes(app, deps);
  const server: Server = app.listen(0, "127.0.0.1");
  return new Promise((resolve) => {
    server.once("listening", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(() => r())),
        meetings: async () => {
          const claims = await deps.auth.verify("dev:Maya");
          return (await deps.repo.meetings(claims)).length;
        },
      });
    });
  });
}

function stubRoom(store: SessionTranscriptStore, registry: CallSessionRegistry): void {
  const room = {
    state: { players: new Map() },
    broadcast: () => undefined,
    sessionIdForZone: (z: string) => registry.ensure(z).id,
    callSession: (z: string) => registry.current(z),
    callTranscript: () => "",
    callSessionForKey: (z: string, id: string) => registry.lookupWithTranscript(z, id),
    closeCallSession: (z: string, id: string) => registry.close(z, id),
  } as never;
  registerRoom(WORKSPACE_ID, room as never);
}

async function post(base: string, body: unknown, headers: Record<string, string>) {
  const res = await fetch(`${base}/meetings`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const results: Record<string, unknown> = {};
const { base, close, meetings } = await boot();
try {
  const before = await meetings();
  const store1 = new SessionTranscriptStore();
  const reg1 = new CallSessionRegistry(() => undefined, () => "", () => 1_000_000, {
    store: store1,
    workspaceId: () => WORKSPACE_ID,
  });
  stubRoom(store1, reg1);
  const s1 = reg1.ensure("acme_room");
  const scope1 = { workspaceId: WORKSPACE_ID, zoneId: "acme_room", sessionId: s1.id };
  store1.append(scope1, { userId: "dev-maya", name: "Maya", text: "deadline moves to 22 Nov", clientTs: 1 }, 10);
  store1.append(scope1, { userId: "dev-arjun", name: "Arjun", text: "confirmed", clientTs: 2 }, 20);
  const ended = await post(
    base,
    { zoneId: "acme_room", transcript: "Arjun: confirmed", idempotencyKey: s1.id },
    { Authorization: "Bearer dev:Arjun" },
  );
  results.endByOther = { status: ended.status, meetingId: ended.body["meetingId"] ?? null };
  const got = await fetch(`${base}/meetings/${String(ended.body["meetingId"])}`, {
    headers: { Authorization: "Bearer dev:Maya" },
  });
  const saved = (await got.json()) as { transcript: string };
  results.savedTranscript = saved.transcript;
  results.extractionSaw = seen.slice();
  unregisterRoom(WORKSPACE_ID, reg1 as never);

  const store2 = new SessionTranscriptStore({ maxSegments: 1, maxChars: 100_000 });
  const reg2 = new CallSessionRegistry(() => undefined, () => "", () => 2_000_000, {
    store: store2,
    workspaceId: () => WORKSPACE_ID,
  });
  stubRoom(store2, reg2);
  const s2 = reg2.ensure("acme_room");
  const scope2 = { workspaceId: WORKSPACE_ID, zoneId: "acme_room", sessionId: s2.id };
  store2.append(scope2, { userId: "dev-maya", name: "Maya", text: "kept line", clientTs: 1 }, 10);
  store2.append(scope2, { userId: "dev-maya", name: "Maya", text: "OVERFLOW_MARKER_XYZ", clientTs: 2 }, 20);
  const overflow = await post(
    base,
    { zoneId: "acme_room", transcript: "Maya: kept line", idempotencyKey: s2.id },
    { Authorization: "Bearer dev:Maya" },
  );
  results.overflow = { status: overflow.status, error: overflow.body["error"] ?? null };
  results.keptLinesAfterReject = store2.view(scope2)?.transcript ?? null;
  results.meetingsBefore = before;
  results.meetingsAfter = await meetings();
  results.inferenceCalls = seen.length;
} finally {
  await close();
}
console.log(JSON.stringify(results, null, 2));
