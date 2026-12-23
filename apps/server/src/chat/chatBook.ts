import { randomUUID } from "node:crypto";
import { CHAT_KEEP, canUseChannel, type ChatMessage } from "@office/shared";

/**
 * Chat in memory (persistence arrives with the database in M3): #office, room channels and DMs.
 * The room decides who receives a message; this keeps the history and the access rule.
 */
export class ChatBook {
  private readonly channels = new Map<string, ChatMessage[]>();

  /** Store a message, or null when this person may not post there. */
  post(channel: string, fromUserId: string, fromName: string, text: string, at = Date.now()): ChatMessage | null {
    if (!canUseChannel(channel, fromUserId)) return null;
    const message: ChatMessage = { id: randomUUID(), channel, fromUserId, fromName, text, at };
    const list = this.channels.get(channel) ?? [];
    list.push(message);
    if (list.length > CHAT_KEEP) list.splice(0, list.length - CHAT_KEEP);
    this.channels.set(channel, list);
    return message;
  }

  history(channel: string, userId: string): ChatMessage[] | null {
    if (!canUseChannel(channel, userId)) return null;
    return [...(this.channels.get(channel) ?? [])];
  }

  /** The DM channels this person has messages in, for their sidebar. */
  dmsOf(userId: string): string[] {
    return [...this.channels.keys()].filter((c) => c.startsWith("dm:") && canUseChannel(c, userId));
  }
}
