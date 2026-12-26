import { z } from "zod";
import { canEnterRoom, type RoomPass } from "../access/index.js";
import { isRoomZone } from "./calls.js";

/** Chat (Q10): #office, one channel per room, and DMs. No threads. Kept in the database. */

export const CHAT_MAX = 2000;
/** Messages a channel shows when it is opened. */
export const CHAT_KEEP = 200;
export const OFFICE_CHANNEL = "office";

export const roomChannel = (zoneId: string): string => `room:${zoneId}`;
/** A DM channel is the two user ids, sorted, so both sides name it the same way. */
export const dmChannel = (a: string, b: string): string => `dm:${[a, b].sort().join("|")}`;

/**
 * Who may read and post. #office is the team's (guests are clients and freelancers: they see only
 * the rooms they are invited to, Q44). A room's channel follows its door: whoever may enter the
 * room. A DM is its two people's.
 */
export function canUseChannel(channel: string, who: RoomPass & { userId: string }): boolean {
  if (channel === OFFICE_CHANNEL) return who.role !== "guest";
  if (channel.startsWith("room:")) return isRoomZone(channel.slice(5)) && canEnterRoom(who, channel.slice(5));
  if (channel.startsWith("dm:")) {
    const pair = channel.slice(3).split("|");
    return pair.length === 2 && pair[0] !== pair[1] && pair.includes(who.userId);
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
    /** M12: written for its author by a connector ("Claude"): the office says so. */
    via: z.string().max(80).optional(),
  })
  .strict();
export type ChatMessage = z.infer<typeof ChatMessage>;
