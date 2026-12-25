import { randomUUID } from "node:crypto";
import { MEETING_MAX_LINES, type TranscriptLine } from "@office/shared";
import { LOCAL_OFFICE } from "../access/identity.js";

/**
 * Business calls being transcribed (M5, Q7a). Each person captions their own speech and sends
 * the final lines; the recorder keeps them only while the call is business and hands the whole
 * meeting over when the call ends. Personal calls are never kept. Whoever is in the call when
 * something is recorded attended the meeting; someone who left before that did not, and cannot
 * read it later. Speech text is never logged.
 */
export type Recording = {
  /** One meeting, unlike the call's id: a room's calls share theirs. */
  id: string;
  /** The office it was held in. */
  office: string;
  callId: string;
  zoneId: string | null;
  /** When the first line was said. */
  startedAt: number;
  /** User ids. */
  attendees: Set<string>;
  lines: TranscriptLine[];
};

/** Writes a recording down as it happens, so a crash loses nothing that was said (meetings/drafts.ts). */
export interface Journal {
  started(rec: Recording): void;
  /** Line `n` is new, or has grown. */
  said(rec: Recording, n: number): void;
  attended(rec: Recording): void;
}

/** What somebody said, and when: it began `agoMs` ago. Typed in rather than spoken, it took no time. */
type Line = { text: string; agoMs?: number; lastedMs?: number };
type LiveCall = { id: string; place: string; privacy: string; members: readonly { sessionId: string; userId: string }[] };
type Speaker = { sessionId: string; userId: string; name: string };

/** Speech becomes text a moment after it is said: what somebody said before leaving may come this much later. */
export const LAST_WORDS_MS = 5000;
/** Speech comes in pieces, cut at every small pause. Pieces of one turn make one line, up to this many characters. */
const TURN_MAX = 400;
const TURN_PAUSE_MS = 2500;

export class MeetingRecorder {
  private live = new Map<string, Recording>();
  /** Ended, and waiting for last words. */
  private closing = new Map<Recording, ReturnType<typeof setTimeout>>();
  private leavers = new Map<string, { until: number; call: LiveCall }>(); // by call and user
  private spokenUntil = new Map<Recording, number>(); // the end of the last piece; nothing when it was typed

  constructor(
    private readonly finish: (recording: Recording) => void,
    private readonly journal: Journal | null = null,
    private readonly now: () => number = Date.now,
    private readonly lastWordsMs = 0,
    private readonly office: string = LOCAL_OFFICE,
  ) {}

  /** A caption line; kept only for a business call the speaker is in, or has just left. Returns whether it was kept. */
  line(call: LiveCall, speaker: Speaker, said: Line): boolean {
    if (call.privacy !== "business") return false;
    if (!call.members.some((m) => m.sessionId === speaker.sessionId)) return this.lastWords(call.id, speaker, said);
    const rec = this.live.get(call.id) ?? this.start(call, said);
    this.live.set(call.id, rec);
    const before = rec.attendees.size;
    for (const m of call.members) rec.attendees.add(m.userId);
    if (rec.attendees.size !== before) this.journal?.attended(rec);
    return this.write(rec, speaker, said);
  }

  /** From somebody who left a moment ago: it belongs to the meeting they left, also when that has ended since. */
  lastWords(callId: string, speaker: Speaker, said: Line): boolean {
    const left = this.leavers.get(`${callId} ${speaker.userId}`);
    if (!left || left.until < this.now()) return false;
    let rec = this.live.get(callId) ?? [...this.closing.keys()].reverse().find((r) => r.callId === callId);
    if (!rec) {
      rec = this.start(left.call, said); // the only words of the call
      this.close(rec);
    }
    return this.write(rec, speaker, said);
  }

  /** Somebody is leaving a call; `call` still has them. */
  left(call: LiveCall, userId: string): void {
    for (const [key, { until }] of this.leavers) if (until < this.now()) this.leavers.delete(key);
    if (call.privacy === "business") this.leavers.set(`${call.id} ${userId}`, { until: this.now() + this.lastWordsMs, call });
  }

  /** The call ended: hand over what was recorded (nothing when no line was), once the last words are in. */
  ended(callId: string): void {
    const rec = this.live.get(callId);
    this.live.delete(callId);
    if (rec) this.close(rec);
  }

  /** The office is closing: every call ends now. */
  endAll(): void {
    for (const rec of [...this.closing.keys(), ...this.live.values()]) this.hand(rec);
    this.live.clear();
  }

  private start(call: LiveCall, { agoMs = 0 }: Line): Recording {
    const rec: Recording = { id: randomUUID(), office: this.office, callId: call.id, zoneId: call.place || null, startedAt: this.now() - agoMs, attendees: new Set(call.members.map((m) => m.userId)), lines: [] };
    this.journal?.started(rec);
    return rec;
  }

  private write(rec: Recording, speaker: Speaker, { text, agoMs = 0, lastedMs = 0 }: Line): boolean {
    const at = this.now() - agoMs;
    const last = rec.lines.at(-1);
    const sameTurn = lastedMs > 0 && last?.speakerId === speaker.userId && last.text.length + text.length < TURN_MAX && at - (this.spokenUntil.get(rec) ?? -Infinity) < TURN_PAUSE_MS;
    if (sameTurn) last.text = `${last.text} ${text}`;
    else if (rec.lines.length >= MEETING_MAX_LINES) return false;
    else rec.lines.push({ speakerId: speaker.userId, speaker: speaker.name, text, at });
    this.spokenUntil.set(rec, lastedMs > 0 ? at + lastedMs : -Infinity);
    this.journal?.said(rec, rec.lines.length - 1);
    return true;
  }

  private close(rec: Recording): void {
    if (this.lastWordsMs > 0) this.closing.set(rec, setTimeout(() => this.hand(rec), this.lastWordsMs));
    else this.hand(rec);
  }

  private hand(rec: Recording): void {
    clearTimeout(this.closing.get(rec));
    this.closing.delete(rec);
    this.spokenUntil.delete(rec);
    rec.lines.sort((a, b) => a.at - b.at); // in the order they were said, not in the order they became text
    this.finish(rec);
  }
}
