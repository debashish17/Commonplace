import { randomUUID } from "node:crypto";
import { AccessToken, RoomServiceClient } from "livekit-server-sdk";

/**
 * LiveKit Cloud carries the media; the office room owns who is in which call. Keys come from env
 * (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET); with none set, calls still work as state
 * and clients say audio is off. Never log a token or key.
 */
export type LiveKitEnv = { url: string; key: string; secret: string } | null;

export function liveKitFromEnv(env: NodeJS.ProcessEnv = process.env): LiveKitEnv {
  const url = env.LIVEKIT_URL?.trim();
  const key = env.LIVEKIT_API_KEY?.trim();
  const secret = env.LIVEKIT_API_SECRET?.trim();
  return url && key && secret ? { url, key, secret } : null;
}

/** Long enough to connect with; an open connection outlives its token. */
const TOKEN_TTL_SECONDS = 2 * 60;

/** A join/publish/subscribe grant for one media room, as the given person. */
export async function mintCallToken(env: NonNullable<LiveKitEnv>, room: string, identity: string, name: string): Promise<string> {
  const access = new AccessToken(env.key, env.secret, { identity, name, ttl: TOKEN_TTL_SECONDS });
  access.addGrant({ roomJoin: true, room, canPublish: true, canSubscribe: true });
  return access.toJwt();
}

/**
 * The media behind the office's calls (docs/rethink/REVIEW.md S8). Every call gets a media room
 * of its own, also when the same meeting room is used again, so an old token opens nothing. And
 * whoever leaves a call, or loses access to it, is let go by the media server too: until now
 * that was left to their own browser.
 */
export class CallMedia {
  private readonly rooms = new Map<string, string>(); // call id -> media room
  private readonly leaving = new Map<string, Promise<void>>();
  private readonly service: Pick<RoomServiceClient, "removeParticipant"> | null;

  constructor(private readonly env: LiveKitEnv, service?: Pick<RoomServiceClient, "removeParticipant">) {
    this.service = service ?? (env ? new RoomServiceClient(env.url, env.key, env.secret, { requestTimeout: 3 }) : null);
  }

  /** Where to connect, and a token for it; null when media is off or could not be granted. */
  async grant(callId: string, sessionId: string, name: string): Promise<{ url: string; token: string } | null> {
    if (!this.env) return null;
    const room = this.rooms.get(callId) ?? `call-${randomUUID()}`;
    this.rooms.set(callId, room);
    // Back a moment after leaving: wait until the old connection is let go, or the new one would be.
    await this.leaving.get(`${room} ${sessionId}`);
    try {
      return { url: this.env.url, token: await mintCallToken(this.env, room, sessionId, name) };
    } catch {
      return null;
    }
  }

  left(callId: string, sessionId: string): void {
    const room = this.rooms.get(callId);
    if (!room || !this.service) return;
    const key = `${room} ${sessionId}`;
    const work: Promise<void> = this.service
      .removeParticipant(room, sessionId, { revokeTokenTs: BigInt(Math.floor(Date.now() / 1000)) })
      .catch(() => undefined) // most often their browser had already left
      .finally(() => { if (this.leaving.get(key) === work) this.leaving.delete(key); });
    this.leaving.set(key, work);
  }

  ended(callId: string): void {
    this.rooms.delete(callId);
  }
}
