import { z } from "zod";

/**
 * The company brain (M7). Room chat feeds it only with lines that record a decision, an
 * agreement or a note, said in a room that belongs to a client; everyday chat stays chat.
 */
const NOTE = /^(?:note|decision|decided|agreed|action|fyi)\s*[:\-–]|\b(?:we(?:'ve)? (?:decided|agreed)|decision is|let's go with|we will|we'll)\b/i;

export function isRoomNote(text: string): boolean {
  const t = text.trim();
  return t.length >= 8 && t.length <= 500 && NOTE.test(t);
}

/** "Where things stand" on a client or project page: a few sentences, each citing lines of the brain. */
export type BrainSummary = {
  claims: { text: string; sources: { id: string; text: string }[] }[];
  by: "fixture" | "model";
  at: string;
};
export const SummaryRequest = z.object({ page: z.string().uuid() }).strict();

/** [[Page title]] links in a line, in order, without duplicates. */
export function linksIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\[\[([^[\]]{1,120})\]\]/g)) {
    const t = m[1].trim();
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}
