import { z } from "zod";

/**
 * Ask the office (M6). A question goes through one fixed pipeline: retrieve the records the
 * asker may see (keyword + meaning), answer only from them, and cite every claim. Cited
 * sources must be among the retrieved ones; with nothing relevant the answer is NO_RECORD.
 */
export const NO_RECORD = "I don't have a record of that.";
export const QUESTION_MAX = 300;

export const AskRequest = z.object({ question: z.string().trim().min(2).max(QUESTION_MAX) });
export type AskRequest = z.infer<typeof AskRequest>;

export const SourceKind = z.enum(["client", "project", "milestone", "task", "promise", "timeline", "topic", "brain"]);
export type SourceKind = z.infer<typeof SourceKind>;

/** What the model must return: claims citing the numbered sources it was given. */
export const AskModelAnswer = z.object({
  none: z.boolean(),
  claims: z.array(z.object({
    text: z.string().trim().min(1).max(400),
    sources: z.array(z.number().int().min(1)).min(1).max(6),
  })).max(6),
});
export type AskModelAnswer = z.infer<typeof AskModelAnswer>;

export type AskSource = { n: number; kind: SourceKind; refId: string; clientId: string | null; title: string; text: string };
export type AskClaim = { text: string; sources: number[] };
export type AskResponse = { question: string; none: boolean; claims: AskClaim[]; sources: AskSource[]; by: "fixture" | "model" };

/** One retrieved record, numbered 1..n in the order it was given to the answerer. */
export type Retrieved = Omit<AskSource, "n">;

/**
 * Keep only claims whose citations are all among the retrieved records, then number the cited
 * sources 1..k in the order they first appear. No claim left means "no record".
 */
export function citeChecked(answer: AskModelAnswer, retrieved: Retrieved[], question: string, by: AskResponse["by"]): AskResponse {
  const valid = (n: number) => Number.isInteger(n) && n >= 1 && n <= retrieved.length;
  const kept = answer.none ? [] : answer.claims.filter((c) => c.sources.length > 0 && c.sources.every(valid));
  if (!kept.length) return { question, none: true, claims: [], sources: [], by };
  const order: number[] = [];
  for (const c of kept) for (const n of c.sources) if (!order.includes(n)) order.push(n);
  const renumber = (n: number) => order.indexOf(n) + 1;
  return {
    question,
    none: false,
    claims: kept.map((c) => ({ text: c.text, sources: [...new Set(c.sources.map(renumber))] })),
    sources: order.map((n, i) => ({ n: i + 1, ...retrieved[n - 1] })),
    by,
  };
}
