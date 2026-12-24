import type postgres from "postgres";
import { asOf, searchWords, type AskAbout, type AskResponse } from "@office/shared";
import { asPerson } from "../access/asPerson.js";
import { syncBrain } from "../brain/writer.js";
import { officeToday } from "../clock.js";
import type { LlmClient } from "../llm/llm.js";
import { answer } from "./answer.js";
import { syncIndex } from "./docs.js";
import type { Embedder } from "./embed.js";
import { asItWas } from "./history.js";
import { retrieve, withPending, withPicked, type Hit } from "./retrieve.js";

export type AskDeps = { sql: postgres.Sql; llm: LlmClient; embedder: Embedder; today?: () => string };

/**
 * Bring the brain and the search index up to date. A fault in either never stops an answer
 * (REVIEW.md R1): the question is then answered from the index as it last was.
 */
export async function refreshSearch(deps: Pick<AskDeps, "sql" | "embedder">): Promise<void> {
  await syncBrain(deps.sql).catch((e: unknown) => console.warn("[brain] could not update the brain:", faultOf(e)));
  await syncIndex(deps.sql, deps.embedder).catch((e: unknown) => console.warn("[ask] could not update the index:", faultOf(e)));
}

/** What went wrong, for the log: never a database error's message, which can quote a record. */
export function faultOf(e: unknown): string {
  if (e && typeof e === "object" && "code" in e) return `code ${String(e.code)}`;
  return e instanceof Error ? e.name : "unknown error";
}

/** A search text as a vector, or null: keyword search still answers. */
export async function queryVector(embedder: Embedder, text: string): Promise<{ vector: number[]; model: string } | null> {
  try {
    const [vector] = await embedder.embed([text], "query");
    return { vector, model: embedder.model };
  } catch {
    return null;
  }
}

/** Search the records as a person: what they may see, with waiting changes beside their records. */
export async function search(deps: Pick<AskDeps, "sql" | "embedder">, personId: string, text: string, k = 12): Promise<Hit[]> {
  const query = await queryVector(deps.embedder, text);
  return asPerson(deps.sql, personId, async (tx) => withPending(tx, await retrieve(tx, text, query, k)));
}

/** The fixed question pipeline: refresh the index, retrieve as the asker, answer, check citations. */
export async function askOffice(deps: AskDeps, personId: string, question: string, about?: AskAbout): Promise<AskResponse> {
  await refreshSearch(deps);
  const today = deps.today?.() ?? officeToday();
  const past = asOf(question, today);
  const text = past?.rest ?? searchWords(question, today);
  const query = await queryVector(deps.embedder, text);
  const { hits, picked } = await asPerson(deps.sql, personId, async (tx) => {
    let found = await retrieve(tx, text, query);
    if (about) found = await withPicked(tx, found, about);
    return {
      // What is only proposed now says nothing about the past.
      hits: past ? await asItWas(tx, found, past.day) : await withPending(tx, found),
      picked: Boolean(about && found[0]?.refId === about.refId),
    };
  });
  const out = await answer(deps.llm, { question, today, past: Boolean(past), picked }, hits);
  return past?.day && out.claims.length ? { ...out, asOf: past.day } : out;
}
