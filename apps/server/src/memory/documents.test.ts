import { describe, expect, it } from "vitest";
import { segmentMeeting, contentHash } from "./documents.js";
import type { Meeting } from "@office/shared";

function meeting(transcript: string): Meeting {
  return {
    id: "11111111-1111-4111-8111-000000000001",
    zoneId: "acme_room",
    startedAt: 1700000000000,
    transcript,
    summary: "Sync summary.",
    decisions: [],
  };
}

describe("evidence document segmentation (V2-1C)", () => {
  it("preserves exact transcript offsets across speakers, whitespace and long chunks", () => {
    const m = meeting(`  Maya: Hello. Second sentence.\r\n\r\n  Arjun: ${"x".repeat(1100)}!\n  Plain paragraph.  `);
    m.summary = "";
    const docs = segmentMeeting(m);
    expect(docs.length).toBeGreaterThan(3);
    for (const doc of docs) {
      expect(m.transcript.slice(doc.startOffset, doc.endOffset)).toBe(doc.text);
      expect(doc.text.length).toBeLessThanOrEqual(500);
    }
    expect(docs[0]?.speaker).toBe("Maya");
    expect(docs.find((d) => d.text.startsWith("x"))?.speaker).toBe("Arjun");
  });

  it("segments by paragraph and explicit speakers, bounded size", () => {
    const docs = segmentMeeting(meeting("Maya: Go-live moves to Friday.\nWe reassign the webhook.\nArjun: Confirmed."));
    const withSpeaker = docs.filter((d) => d.speaker !== null);
    expect(withSpeaker.length).toBeGreaterThan(0);
    expect(withSpeaker.every((d) => (d.speaker ?? "").length > 0)).toBe(true);
    expect(docs.every((d) => d.endOffset - d.startOffset <= 500 + 200)).toBe(true);
    expect(docs.every((d) => typeof d.contentHash === "string" && d.contentHash.length === 8)).toBe(true);
  });

  it("does not invent speakers for pasted text", () => {
    const docs = segmentMeeting(meeting("Just some pasted text without speakers"));
    expect(docs.find((d) => d.text.includes("Just some pasted"))?.speaker).toBeNull();
  });

  it("is deterministic", () => {
    const m = meeting("Maya: Hello there.\nOk.");
    const a = segmentMeeting(m);
    const b = segmentMeeting(m);
    expect(a.map((d) => d.contentHash)).toEqual(b.map((d) => d.contentHash));
    expect(contentHash("x")).toBe(contentHash("x"));
  });
});
