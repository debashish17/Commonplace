import { z } from "zod";
import { isRoomZone } from "./calls.js";

/** Chat (Q10): #office, one channel per room, and DMs. No threads. */

export const CHAT_MAX = 2000;
/** Messages kept per channel in memory (persistence arrives with the database in M3). */
export const CHAT_KEEP = 200;
export const OFFICE_CHANNEL = "office";

export const roomChannel = (zoneId: string): string => `room:${zoneId}`;
/** A DM channel is the two user ids, sorted, so both sides name it the same way. */
export const dmChannel = (a: string, b: string): string => `dm:${[a, b].sort().join("|")}`;

/** Who may read and post: everyone in #office and room channels; only the two people in a DM. */
export function canUseChannel(channel: string, userId: string): boolean {
  if (channel === OFFICE_CHANNEL) return true;
  if (channel.startsWith("room:")) return isRoomZone(channel.slice(5));
  if (channel.startsWith("dm:")) {
    const pair = channel.slice(3).split("|");
    return pair.length === 2 && pair[0] !== pair[1] && pair.includes(userId);
  }
  return false;
}

/** The other person of a DM channel, or null. */
export function dmPeer(channel: string, userId: string): string | null {
  if (!channel.startsWith("dm:")) return null;
  const pair = channel.slice(3).split("|");
  return pair.find((id) => id !== userId) ?? null;
}

export const ChatMessage = z
  .object({
    id: z.string().min(1),
    channel: z.string().min(1),
    fromUserId: z.string().min(1),
    fromName: z.string().min(1),
    text: z.string().min(1).max(CHAT_MAX),
    at: z.number().int(),
  })
  .strict();
export type ChatMessage = z.infer<typeof ChatMessage>;
