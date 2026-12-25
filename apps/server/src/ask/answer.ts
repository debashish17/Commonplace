import { AskModelAnswer, citeChecked, type AskResponse } from "@office/shared";
import { isFixture, structured, type LlmClient } from "../llm/llm.js";
import type { Hit } from "./retrieve.js";

/**
 * The answer step (M6): only the retrieved records, every claim cited, "no record" when they do
 * not answer the question, and a question back when several records fit it equally. The model's
 * answer is validated (retry once, then the fixture), and citations are checked against what was
 * retrieved before anything is shown.
 */
export const ASK_PROMPT = `You answer questions about a small client-services team's records.
Use ONLY the numbered records you are given. Never use outside knowledge and never guess.
Every claim must cite the numbers of the records that state it.
If the records do not answer the question, answer {"none": true, "claims": [], "which": []}.
A record about a different client, person or thing does not answer the question.

Changes: a record of kind "change" is a proposal that is waiting for approval, was rejected, or was not applied. It did not happen.
When the value asked for has a change waiting, give the value as it is now, then say in a second claim that a change is waiting and what it would do.

The past: a record titled "..., as of <day>" or "..., originally" says how that thing stood then; the same record without it says how it stands now. Answer a question about the past from the first kind, and add what it is now if it changed.

Why: give a reason only when a record says that it is the reason. That two things stand in the same record, or happened at the same time, does not make one the reason for the other. When no record gives the reason, say what happened, and then in a claim of its own that the records do not say why, citing the records you looked at. You may add what else stands there, but never as the reason.

Which one: sometimes a question is about ONE thing, but two or more records fit it equally well and nothing in it says which (it asks for "the review" and two clients each have a review; it gives a first name two people share). Then do not pick one and do not answer for each: answer {"none": false, "claims": [], "which": [the numbers of those records]}.
Leave "which" empty when the question names the client or project, asks for a list or a count, or when one record clearly fits better. When "meant" is given, the person has already said which record they mean: answer about that one.

Lists: when "list" is given, it says which records were looked up for this question and how many there are, and the records marked "fits" are all of them. Name every one that answers the question, one short claim each (several in one claim when there are more than ten). Use other records only to explain those.

Return one JSON object: {"none": boolean, "claims": [{"text": string, "sources": number[]}], "which": number[]}.
At most 5 short claims (12 for a list), in plain English, with dates as written in the records.`;

export type Asked = {
  question: string;
  today: string;
  /** The question is about how things stood in the past. */
  past?: boolean;
  /** The asker said which record they mean: the first hit. */
  picked?: boolean;
  /** The question asks for a list: what was looked up; the hits marked `listed` are all of it. */
  list?: string;
};

const RECORDS = new Set(["client", "project", "milestone", "task", "promise"]);
/** A question about one thing, by how it starts: "When is the review?", "Who owns the audit?" */
const ABOUT_ONE = /^(?:when(?:'s| is| was| does)|who(?:'s| is| owns| runs| leads)|what(?:'s| is| was) (?:the )?(?:status|date|due date|deadline|owner|state)|is (?:the )?|has (?:the )?|where(?:'s| is))\b/i;
const FROM_THE_PAST = /, (?:as of .+|originally)$/;

/** The offline answer: records containing every keyword of the question, quoted as they are. */
export function fixtureAnswer(hits: Hit[], asked: Asked): AskModelAnswer {
  if (asked.list) {
    const claims = hits.flatMap((h, i) => (h.listed ? [{ text: h.text.slice(0, 400), sources: [i + 1] }] : [])).slice(0, 12);
    return { none: claims.length === 0, claims, which: [] };
  }
  let exact = hits.map((h, i) => ({ h, n: i + 1 })).filter(({ h }) => h.exact);
  const then = exact.filter(({ h }) => FROM_THE_PAST.test(h.title));
  if (asked.past && then.length) exact = then;
  const records = exact.filter(({ h }) => RECORDS.has(h.kind));
  const same = records.filter(({ h }) => h.kind === records[0].h.kind);
  if (!asked.picked && !asked.past && ABOUT_ONE.test(asked.question) && new Set(same.map(({ h }) => h.refId)).size >= 2) {
    return { none: false, claims: [], which: same.map(({ n }) => n) };
  }
  const claims = exact.slice(0, 4).map(({ h, n }) => ({ text: h.text, sources: [n] }));
  return { none: claims.length === 0, claims, which: [] };
}

export async function answer(llm: LlmClient, asked: Asked, hits: Hit[]): Promise<AskResponse> {
  if (!hits.length) return citeChecked({ none: true, claims: [] }, [], asked.question, isFixture(llm) ? "fixture" : "model");
  const user = JSON.stringify({
    today: asked.today,
    question: asked.question,
    ...(asked.picked ? { meant: 1 } : {}),
    ...(asked.list ? { list: asked.list } : {}),
    records: hits.map((h, i) => ({ n: i + 1, kind: h.kind, title: h.title, text: h.text, ...(h.listed ? { fits: true } : {}) })),
  });
  const out = await structured(llm, { system: ASK_PROMPT, user, schema: AskModelAnswer, fixture: () => fixtureAnswer(hits, asked) });
  return citeChecked(out.value, hits, asked.question, out.by);
}
