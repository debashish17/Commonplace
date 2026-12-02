import { V2_FOLLOW_UP_TTL_MS } from "@office/shared";

/**
 * Bounded follow-up context: resolved entity/change references only —
 * never generated prose — keyed to (user, workspace) with a TTL.
 * Process-local by design: after a restart the next turn starts fresh
 * and ambiguous follow-ups clarify instead of guessing.
 */
export interface TurnContext {
  projectId: string | null;
  accountId: string | null;
  /** Most recent approved/rejected change ids (for "that change"). */
  changeIds: string[];
  ts: number;
}

const contexts = new Map<string, TurnContext>();

function keyOf(userId: string, workspaceId: string): string {
  return `${workspaceId}|${userId}`;
}

export function readContext(userId: string, workspaceId: string, now: number): TurnContext | null {
  const found = contexts.get(keyOf(userId, workspaceId));
  if (!found) return null;
  if (now - found.ts > V2_FOLLOW_UP_TTL_MS) {
    contexts.delete(keyOf(userId, workspaceId));
    return null;
  }
  return found;
}

export function writeContext(userId: string, workspaceId: string, ctx: TurnContext, now: number): void {
  contexts.set(keyOf(userId, workspaceId), { ...ctx, ts: now });
}

export function clearContext(userId: string, workspaceId: string): void {
  contexts.delete(keyOf(userId, workspaceId));
}

/** Clear one user's contexts (sign-out / workspace change). */
export function clearUserContexts(userId: string): void {
  for (const key of [...contexts.keys()]) {
    if (key.endsWith(`|${userId}`)) contexts.delete(key);
  }
}

/** Test helper: reset all contexts. */
export function resetContexts(): void {
  contexts.clear();
}
