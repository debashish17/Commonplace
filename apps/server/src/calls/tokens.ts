import { randomUUID } from "node:crypto";
import {
  CallTokenResponse,
  ZONES,
  type AuthClaims,
  type ZoneType,
} from "@office/shared";
import { AccessToken } from "livekit-server-sdk";
import type { Env } from "../env.js";
import { getRoom } from "../room/rooms.js";
import { roomCallSessions } from "./session.js";

/**
 * The call service (ARCHITECTURE.md 12.9): `POST /calls/token` hands a caller a LiveKit token
 * for the meeting-room zone their avatar is standing in right now. Presence comes from the
 * office room's live state through the registry; the client's zone claim is never trusted.
 * With no `LIVEKIT_*` set every live path is guarded off and the office works as before.
 */

/** Call tokens live for one hour. */
export const CALL_TOKEN_TTL_SECONDS = 3600;

/** Only these zone types can hold a call; the kitchen and the open plan cannot. */
const CALLABLE_ZONE_TYPES: readonly ZoneType[] = ["meeting_room", "customer_room", "project_room"];

/** Live calls are not configured: the endpoint answers 503 `calls_off`. */
export class CallsOffError extends Error {
  constructor() {
    super("calls are not configured");
    this.name = "CallsOffError";
  }
}

/** The caller may not call from that zone: the endpoint answers 403. */
export class CallForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CallForbiddenError";
  }
}

/** True only when the URL, the API key and the secret are all set. */
export function callsEnabled(env: Env): boolean {
  return Boolean(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET);
}

/** One LiveKit room per meeting-room zone per workspace. */
export function liveKitRoomName(workspaceId: string, zoneId: string): string {
  return `${workspaceId}--${zoneId}`;
}

/**
 * The zone of a player's live avatar, or null when they are not connected. Tests inject a
 * stub; the route uses the registry.
 */
export type PlayerZoneLookup = (workspaceId: string, userId: string) => string | null;

/** The zone from the office room's own state: `""` (no zone) reads as not there. */
export function livePlayerZone(workspaceId: string, userId: string): string | null {
  const room = getRoom(workspaceId);
  if (!room) {
    return null;
  }
  for (const player of room.state.players.values()) {
    if (player.userId === userId) {
      return player.zoneId || null;
    }
  }
  return null;
}

export interface CallTokenArgs {
  env: Env;
  claims: AuthClaims;
  zoneId: string;
  playerZone?: PlayerZoneLookup;
  /** How the logical call session id for this zone is resolved; tests inject a stub. */
  sessionIdFor?: CallSessionIdLookup;
}

/** Resolves the server-issued logical call session id for a workspace zone. */
export type CallSessionIdLookup = (
  workspaceId: string,
  zoneId: string,
  claims: AuthClaims,
) => string | Promise<string>;

/**
 * The active call session for the zone from the live office room: every
 * participant joining the same logical meeting receives the same id.
 * Without a capable room (bare tests/stubs) an ephemeral id is minted so
 * token issuance still works; it simply cannot deduplicate across clients.
 * Ephemeral ids are deliberately unprefixed: with no registry there are
 * no authoritative finals to protect, so `POST /meetings` treats such a
 * key as an ordinary submission (the pre-fix behaviour). Real rooms
 * always mint the prefixed live ids from `session.ts`.
 */
export function liveCallSessionId(workspaceId: string, zoneId: string): string {
  const room = roomCallSessions(getRoom(workspaceId));
  return room ? room.sessionIdForZone(zoneId) : randomUUID();
}

/**
 * Issues `{ url, token }` for the caller's zone: identity is the user id, name the display
 * name, and the grant is join, publish and subscribe for that one LiveKit room. Throws
 * `CallsOffError` without keys, `CallForbiddenError` unless the caller is in a callable
 * zone of that id right now.
 */
export async function issueCallToken({
  env,
  claims,
  zoneId,
  playerZone = livePlayerZone,
  sessionIdFor,
}: CallTokenArgs): Promise<{ url: string; token: string; sessionId: string }> {
  if (!callsEnabled(env)) {
    throw new CallsOffError();
  }
  const zone = ZONES.find((candidate) => candidate.id === zoneId);
  if (!zone || !CALLABLE_ZONE_TYPES.includes(zone.type)) {
    throw new CallForbiddenError(`zone ${zoneId} cannot hold a call`);
  }
  if (playerZone(claims.workspaceId, claims.userId) !== zoneId) {
    throw new CallForbiddenError(`caller is not in zone ${zoneId}`);
  }
  // The logical call session id is surfaced explicitly in the response
  // (V2-3B.2) and still travels in the token's `metadata` claim for
  // older clients that read it back from their own token. Never log
  // the token or metadata.
  const sessionId = await (sessionIdFor ?? liveCallSessionId)(
    claims.workspaceId,
    zoneId,
    claims,
  );
  const access = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
    identity: claims.userId,
    name: claims.name,
    ttl: CALL_TOKEN_TTL_SECONDS,
    metadata: sessionId,
  });
  access.addGrant({
    roomJoin: true,
    room: liveKitRoomName(claims.workspaceId, zoneId),
    canPublish: true,
    canSubscribe: true,
  });
  return CallTokenResponse.parse({
    url: env.LIVEKIT_URL,
    token: await access.toJwt(),
    sessionId,
  });
}
