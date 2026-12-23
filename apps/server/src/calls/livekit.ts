import { AccessToken } from "livekit-server-sdk";

/**
 * LiveKit Cloud carries the media; the office room owns who is in which call. Each call is its
 * own LiveKit room. Keys come from env (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET); with
 * none set, calls still work as state and clients say audio is off. Never log a token or key.
 */
export type LiveKitEnv = { url: string; key: string; secret: string } | null;

export function liveKitFromEnv(env: NodeJS.ProcessEnv = process.env): LiveKitEnv {
  const url = env.LIVEKIT_URL?.trim();
  const key = env.LIVEKIT_API_KEY?.trim();
  const secret = env.LIVEKIT_API_SECRET?.trim();
  return url && key && secret ? { url, key, secret } : null;
}

export const liveKitRoomName = (callId: string): string => `call-${callId}`;

/** Seconds a token stays valid for joining; an open connection outlives it. */
const TOKEN_TTL_SECONDS = 10 * 60;

/** A join/publish/subscribe grant for one call's LiveKit room, as the given person. */
export async function mintCallToken(
  env: NonNullable<LiveKitEnv>,
  callId: string,
  identity: string,
  name: string,
): Promise<string> {
  const access = new AccessToken(env.key, env.secret, { identity, name, ttl: TOKEN_TTL_SECONDS });
  access.addGrant({ roomJoin: true, room: liveKitRoomName(callId), canPublish: true, canSubscribe: true });
  return access.toJwt();
}
