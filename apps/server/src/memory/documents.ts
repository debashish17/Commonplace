import type { Meeting } from "@office/shared";

/**
 * Evidence documents (V2-1C, task 1C.1). Derived from stored sources;
 * operational tables stay the source of truth. No speaker or timestamp
 * is invented for pasted text — only explicit `Name:` prefixes are read.
 */
export const SEGMENT_MAX_CHARS = 500;

export type DocumentSourceType =
  | "meeting"
  | "task"
  | "milestone"
  | "commitment"
  | "project"
  | "account";

export type DocumentAuthority = "statement" | "current" | "approved";

export interface MemoryDocument {
  id: string;
  workspaceId: string;
  sourceType: DocumentSourceType;
  sourceId: string;
  revision: number;
  authority: DocumentAuthority;
  text: string;
  speaker: string | null;
  startOffset: number;
  endOffset: number;
  occurredAt: number | null;
  contentHash: string;
}

export interface EntityLink {
  workspaceId: string;
  meetingId: string;
  entityKind: "project" | "account" | "task";
  entityId: string;
  confidence: "explicit" | "ai-inferred" | "unresolved";
  source: "record-link" | "validated-context" | "user-confirmed";
}

/** Deterministic FNV-1a content hash (no dependency, no crypto needed). */
export function contentHash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function chunk(text: string): Array<{ text: string; start: number; end: number; speaker: string | null }> {
  const out: Array<{ text: string; start: number; end: number; speaker: string | null }> = [];
  // Match against the original text so blank lines, CRLF and speaker prefixes
  // remain part of the coordinate system used by evidence citations.
  for (const paragraph of text.matchAll(/[^\r\n]+/g)) {
    const para = paragraph[0];
    const trim = para.trim();
    // Explicit "Name: ..." speaker prefixes only.
    const speakerMatch = /^([A-Za-z][A-Za-z .()-]{0,40}):\s+(.*)$/.exec(trim);
    const speaker = speakerMatch ? (speakerMatch[1] ?? null) : null;
    const body = speakerMatch ? (speakerMatch[2] ?? trim) : trim;
    if (body.length === 0) continue;
    const bodyStart = paragraph.index + para.length - para.trimStart().length + trim.length - body.length;
    // Bounded chunks split on sentence boundaries first, then hard cap.
    for (const sentence of body.matchAll(/[^.!?]+[.!?]?\s*/g)) {
      let base = bodyStart + sentence.index;
      let piece = sentence[0];
      while (piece.length > SEGMENT_MAX_CHARS) {
        out.push({
          text: piece.slice(0, SEGMENT_MAX_CHARS),
          start: base,
          end: base + SEGMENT_MAX_CHARS,
          speaker,
        });
        base += SEGMENT_MAX_CHARS;
        piece = piece.slice(SEGMENT_MAX_CHARS);
      }
      if (piece.trim().length === 0) continue;
      out.push({ text: piece, start: base, end: base + piece.length, speaker });
    }
  }
  return out;
}

/**
 * Segments a meeting transcript/summary into bounded documents.
 * The meeting's own `startedAt` is the occurrence time; speaker and
 * per-segment times appear only when the transcript supplies them.
 */
export function segmentMeeting(meeting: Meeting): MemoryDocument[] {
  const parts = chunk(meeting.transcript);
  const sum = `${meeting.summary}`.trim();
  if (sum.length > 0) {
    parts.push({ text: sum, start: 0, end: sum.length, speaker: null });
  }
  return parts.map((p, i) => ({
    id: `${meeting.id}:${i}`,
    workspaceId: "",
    sourceType: "meeting" as const,
    sourceId: meeting.id,
    revision: 1,
    authority: "statement" as const,
    text: p.text,
    speaker: p.speaker,
    startOffset: p.start,
    endOffset: p.end,
    occurredAt: meeting.startedAt,
    contentHash: contentHash(`${meeting.id}|${i}|${p.text}`),
  }));
}

/** One document for any non-transcript record (status snapshot text). */
export function recordDocument(
  workspaceId: string,
  sourceType: DocumentSourceType,
  sourceId: string,
  revision: number,
  authority: DocumentAuthority,
  text: string,
  occurredAt: number | null = null,
): MemoryDocument {
  return {
    id: `${sourceId}:snap`,
    workspaceId,
    sourceType,
    sourceId,
    revision,
    authority,
    text,
    speaker: null,
    startOffset: 0,
    endOffset: text.length,
    occurredAt,
    contentHash: contentHash(`${sourceId}|${revision}|${text}`),
  };
}
