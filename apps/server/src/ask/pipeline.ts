import type postgres from "postgres";
import type { AskResponse } from "@office/shared";
import { asPerson } from "../access/asPerson.js";
import type { LlmClient } from "../llm/llm.js";
import { answer } from "./answer.js";
import { syncIndex } from "./docs.js";
import { syncBrain } from "../brain/writer.js";
import type { Embedder } from "./embed.js";
import { retrieve } from "./retrieve.js";

export type AskDeps = { sql: postgres.Sql; llm: LlmClient; embedder: Embedder; today?: () => string };

/** The fixed question pipeline: sync the index, retrieve as the asker, answer, check citations. */
export async function askOffice(deps: AskDeps, personId: string, question: string): Promise<AskResponse> {
  await syncBrain(deps.sql);
  await syncIndex(deps.sql, deps.embedder);
  let query: { vector: number[]; model: string } | null = null;
  try {
    const [vector] = await deps.embedder.embed([question], "query");
    query = { vector, model: deps.embedder.model };
  } catch {
    query = null; // keyword search still answers
  }
  const hits = await asPerson(deps.sql, personId, (tx) => retrieve(tx, question, query));
  const today = deps.today?.() ?? new Date().toISOString().slice(0, 10);
  return answer(deps.llm, question, hits, today);
}
