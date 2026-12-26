import { randomUUID } from "node:crypto";
import { SERVER_MESSAGE, canUseChannel, dmPeer, type ChatMessage, type RoomPass } from "@office/shared";
import type { ChatStore } from "./store.js";

/** Someone in the office, as chat needs them. */
export type ChatPerson = RoomPass & { sessionId: string; userId: string; name: string };

export interface ChatIo {
  person(sessionId: string): ChatPerson | null;
  /** Everyone in the office now. */
  people(): Iterable<ChatPerson>;
  /** Whether a user id is somebody of this office who may be away. */
  known(userId: string): Promise<boolean>;
  send(sessionId: string, type: string, message: unknown): void;
  /** A kept message, for the brain's room notes. */
  posted?(message: ChatMessage, by: ChatPerson): void;
}

/**
 * Chat in the office (Q10): checks who may use a channel, keeps the message, then sends it to
 * everyone who may read it. A message is shown only once it is kept.
 */
export class ChatDesk {
  constructor(private readonly store: ChatStore, private readonly io: ChatIo) {}

  async post(sessionId: string, channel: string, text: string): Promise<void> {
    const from = this.io.person(sessionId);
    if (!from) return;
    if ((await this.postAs(from, channel, text)) === "not sent") this.io.send(sessionId, SERVER_MESSAGE.notice, { text: "Your message was not sent. Try again." });
  }

  /**
   * A message from somebody, in the office or not (M12: a connector writes for its person, `via`
   * says which). The same checks for both: who may use the channel, and that a DM's other person is here.
   */
  async postAs(from: ChatPerson, channel: string, text: string, via?: string): Promise<ChatMessage | "not allowed" | "not sent"> {
    if (!canUseChannel(channel, from)) return "not allowed";
    const peer = dmPeer(channel, from.userId);
    if (peer !== null && ![...this.io.people()].some((p) => p.userId === peer) && !(await this.io.known(peer))) return "not allowed";
    const message: ChatMessage = { id: randomUUID(), channel, fromUserId: from.userId, fromName: from.name, text, at: Date.now(), ...(via && { via }) };
    try {
      await this.store.add(message);
    } catch {
      return "not sent";
    }
    for (const p of this.io.people()) if (canUseChannel(channel, p)) this.io.send(p.sessionId, SERVER_MESSAGE.chat, message);
    this.io.posted?.(message, from);
    return message;
  }

  async history(sessionId: string, channel: string): Promise<void> {
    const who = this.io.person(sessionId);
    if (!who || !canUseChannel(channel, who)) return;
    const messages = await this.store.history(channel, who.userId).catch(() => null);
    if (!messages) return this.io.send(sessionId, SERVER_MESSAGE.notice, { text: "Could not load the messages." });
    this.io.send(sessionId, SERVER_MESSAGE.chatHistory, { channel, messages });
  }

  async seen(sessionId: string, channel: string): Promise<void> {
    const who = this.io.person(sessionId);
    if (who && canUseChannel(channel, who)) await this.store.read(who.userId, channel).catch(() => undefined);
  }

  /** What was said while you were away, by channel (only those you may read). */
  async unread(sessionId: string): Promise<void> {
    const who = this.io.person(sessionId);
    if (!who) return;
    const counts = await this.store.unread(who.userId).catch(() => ({}));
    const mine = Object.fromEntries(Object.entries(counts).filter(([channel]) => canUseChannel(channel, who)));
    if (Object.keys(mine).length) this.io.send(sessionId, SERVER_MESSAGE.chatUnread, mine);
  }
}
