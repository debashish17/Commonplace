import { randomUUID } from "node:crypto";
import { MEETING_MAX_LINES, type TranscriptLine } from "@office/shared";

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
  said(rec: Recording, n: number): void;
  attended(rec: Recording): void;
}

type LiveCall = { id: string; place: string; privacy: string; members: readonly { sessionId: string; userId: string }[] };

export class MeetingRecorder {
  private live = new Map<string, Recording>();

  constructor(
    private readonly finish: (recording: Recording) => void,
    private readonly journal: Journal | null = null,
    private readonly now: () => number = Date.now,
  ) {}

  /** A caption line; kept only for a business call the speaker is in. Returns whether it was kept. */
  line(call: LiveCall, speaker: { sessionId: string; userId: string; name: string }, text: string): boolean {
    if (call.privacy !== "business" || !call.members.some((m) => m.sessionId === speaker.sessionId)) return false;
    let rec = this.live.get(call.id);
    if (!rec) {
      rec = { id: randomUUID(), callId: call.id, zoneId: call.place || null, startedAt: this.now(), attendees: new Set(call.members.map((m) => m.userId)), lines: [] };
      this.live.set(call.id, rec);
      this.journal?.started(rec);
    }
    if (rec.lines.length >= MEETING_MAX_LINES) return false;
    const before = rec.attendees.size;
    for (const m of call.members) rec.attendees.add(m.userId);
    if (rec.attendees.size !== before) this.journal?.attended(rec);
    rec.lines.push({ speakerId: speaker.userId, speaker: speaker.name, text, at: this.now() });
    this.journal?.said(rec, rec.lines.length - 1);
    return true;
  }

  /** The call ended: hand over what was recorded (nothing when no line was). */
  ended(callId: string): void {
    const rec = this.live.get(callId);
    this.live.delete(callId);
    if (rec) this.finish(rec);
  }

  /** The office is closing: every call ends now. */
  endAll(): void {
    for (const callId of [...this.live.keys()]) this.ended(callId);
  }
}
