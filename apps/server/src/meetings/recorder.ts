import { MEETING_MAX_LINES, type TranscriptLine } from "@office/shared";

/**
 * Business calls being transcribed (M5, Q7a). Each person captions their own speech and sends
 * the final lines; the recorder keeps them only while the call is business, with who attended,
 * and hands the whole meeting over when the call ends. Personal calls are never kept. Speech
 * text is never logged.
 */
export type Recording = {
  callId: string;
  zoneId: string | null;
  startedAt: number;
  attendees: Set<string>;
  lines: TranscriptLine[];
};

export class MeetingRecorder {
  private live = new Map<string, Recording>();

  constructor(private readonly finish: (recording: Recording) => void, private readonly now: () => number = Date.now) {}

  /** Someone joined the call: an attendee if anything is recorded. */
  joined(callId: string, zoneId: string | null, userId: string): void {
    this.recording(callId, zoneId).attendees.add(userId);
  }

  /** A caption line; kept only for a business call the speaker is in. Returns whether it was kept. */
  line(call: { id: string; place: string; privacy: string; members: readonly string[] }, speaker: { sessionId: string; userId: string; name: string }, text: string): boolean {
    if (call.privacy !== "business" || !call.members.includes(speaker.sessionId)) return false;
    const rec = this.recording(call.id, call.place || null);
    if (rec.lines.length >= MEETING_MAX_LINES) return false;
    rec.attendees.add(speaker.userId);
    rec.lines.push({ speakerId: speaker.userId, speaker: speaker.name, text, at: this.now() });
    return true;
  }

  /** The call ended: hand over what was recorded (nothing when no line was). */
  ended(callId: string): void {
    const rec = this.live.get(callId);
    this.live.delete(callId);
    if (rec && rec.lines.length > 0) this.finish(rec);
  }

  lineCount(callId: string): number {
    return this.live.get(callId)?.lines.length ?? 0;
  }

  private recording(callId: string, zoneId: string | null): Recording {
    let rec = this.live.get(callId);
    if (!rec) {
      rec = { callId, zoneId, startedAt: this.now(), attendees: new Set(), lines: [] };
      this.live.set(callId, rec);
    }
    return rec;
  }
}
