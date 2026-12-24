import { AskModelAnswer, citeChecked, type AskResponse } from "@office/shared";
import { structured, type LlmClient } from "../llm/llm.js";
import type { Hit } from "./retrieve.js";

/**
 * The answer step (M6): only the retrieved records, every claim cited, "no record" when they do
 * not answer the question. The model's answer is validated (retry once, then the fixture), and
 * citations are checked against what was retrieved before anything is shown.
 */
const SYSTEM = `You answer questions about a small client-services team's records.
Use ONLY the numbered records you are given. Never use outside knowledge and never guess.
Every claim must cite the numbers of the records that state it.
If the records do not answer the question, answer {"none": true, "claims": []}.
A record about a different client, person or thing does not answer the question.
Return one JSON object: {"none": boolean, "claims": [{"text": string, "sources": number[]}]}.
At most 5 short claims, in plain English, with dates as written in the records.`;

/** The offline answer: records containing every keyword of the question, quoted as they are. */
export function fixtureAnswer(hits: Hit[]): AskModelAnswer {
  const claims = hits
    .map((h, i) => ({ h, n: i + 1 }))
    .filter(({ h }) => h.exact)
    .slice(0, 4)
    .map(({ h, n }) => ({ text: h.text, sources: [n] }));
  return { none: claims.length === 0, claims };
}

export async function answer(llm: LlmClient, question: string, hits: Hit[], today: string): Promise<AskResponse> {
  if (!hits.length) return citeChecked({ none: true, claims: [] }, [], question, llm.name === "fixture" ? "fixture" : "model");
  const user = JSON.stringify({
    today,
    question,
    records: hits.map((h, i) => ({ n: i + 1, kind: h.kind, title: h.title, text: h.text })),
  });
  const out = await structured(llm, { system: SYSTEM, user, schema: AskModelAnswer, fixture: () => fixtureAnswer(hits) });
  const retrieved = hits.map((h) => ({ kind: h.kind, refId: h.refId, clientId: h.clientId, title: h.title, text: h.text }));
  return citeChecked(out.value, retrieved, question, out.by);
}
