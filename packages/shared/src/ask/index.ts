import { z } from "zod";

/**
 * Ask the office (M6). A question goes through one fixed pipeline: retrieve the records the
 * asker may see (keyword + meaning), answer only from them, and cite every claim. Cited
 * sources must be among the retrieved ones; with nothing relevant the answer is NO_RECORD.
 */
export const NO_RECORD = "I don't have a record of that.";
export const QUESTION_MAX = 300;

export const SourceKind = z.enum(["client", "project", "milestone", "task", "promise", "timeline", "topic", "brain", "change", "document"]);
export type SourceKind = z.infer<typeof SourceKind>;

/** The record the asker picked when a question fitted several. */
export const AskAbout = z.object({ kind: SourceKind, refId: z.string().uuid() }).strict();
export type AskAbout = z.infer<typeof AskAbout>;

export const AskRequest = z.object({ question: z.string().trim().min(2).max(QUESTION_MAX), about: AskAbout.optional() });
export type AskRequest = z.infer<typeof AskRequest>;

/** What the model must return: claims citing the numbered sources it was given, or which of them to ask about. */
export const AskModelAnswer = z.object({
  none: z.boolean(),
  /** Several records fit the question equally: their numbers, so the asker can say which. */
  which: z.array(z.number().int().min(1)).max(8).default([]),
  claims: z.array(z.object({
    text: z.string().trim().min(1).max(400),
    sources: z.array(z.number().int().min(1)).min(1).max(12),
  })).max(12),
});
export type AskModelAnswer = z.infer<typeof AskModelAnswer>;

export type AskSource = { n: number; kind: SourceKind; refId: string; clientId: string | null; title: string; text: string };
export type AskClaim = { text: string; sources: number[] };
/** One of the records a question may mean; asking again with it as `about` settles which. */
export type AskOption = { label: string; about: AskAbout };
export type AskResponse = {
  question: string;
  none: boolean;
  claims: AskClaim[];
  sources: AskSource[];
  /** Not empty: the question fits several records, and the office asks which one is meant. */
  options: AskOption[];
  by: "fixture" | "model";
  /** The day the answer is about, when the question asked about the past (YYYY-MM-DD). */
  asOf?: string;
  /** The question asked for a list: what was looked up, and how many there are. */
  looked?: string;
  /** Today's AI limit is reached: this came from plain search. */
  limited?: boolean;
};

/** One retrieved record, numbered 1..n in the order it was given to the answerer. */
export type Retrieved = Omit<AskSource, "n"> & {
  /** Its client's name, to tell two of the same name apart. */
  owner?: string | null;
};

export const OPTIONS_MAX = 5;

/**
 * Keep only claims whose citations are all among the retrieved records, then number the cited
 * sources 1..k in the order they first appear. With no claim, two or more records that fit
 * equally become the question back; otherwise no claim left means "no record".
 */
export function citeChecked(answer: z.input<typeof AskModelAnswer>, retrieved: Retrieved[], question: string, by: AskResponse["by"]): AskResponse {
  const valid = (n: number) => Number.isInteger(n) && n >= 1 && n <= retrieved.length;
  const kept = answer.none ? [] : answer.claims.filter((c) => c.sources.length > 0 && c.sources.every(valid));
  if (!kept.length) {
    const options: AskOption[] = [];
    for (const n of answer.none ? [] : answer.which ?? []) {
      const r = valid(n) ? retrieved[n - 1] : undefined;
      if (r && !options.some((o) => o.about.refId === r.refId)) options.push({ label: optionLabel(r), about: { kind: r.kind, refId: r.refId } });
    }
    const asks = options.length >= 2;
    return { question, none: !asks, claims: [], sources: [], options: asks ? options.slice(0, OPTIONS_MAX) : [], by };
  }
  const order: number[] = [];
  for (const c of kept) for (const n of c.sources) if (!order.includes(n)) order.push(n);
  const renumber = (n: number) => order.indexOf(n) + 1;
  return {
    question,
    none: false,
    claims: kept.map((c) => ({ text: c.text, sources: [...new Set(c.sources.map(renumber))] })),
    sources: order.map((n, i) => {
      const { kind, refId, clientId, title, text } = retrieved[n - 1];
      return { n: i + 1, kind, refId, clientId, title, text };
    }),
    options: [],
    by,
  };
}

/** What to call a record when asking which one is meant: its title, and whose it is. */
function optionLabel(r: Retrieved): string {
  const name = r.title.replace(/^(?:Milestone|Task|Promise|Document|Brain|Proposed change): /, "").replace(/ \((?:client|project)\)$/, "");
  return r.owner && !name.includes(r.owner) ? `${name} (${r.owner})` : name;
}
