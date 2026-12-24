import type postgres from "postgres";
import { checkExtraction } from "@office/shared";
import type { LlmClient } from "../llm/llm.js";
import { extractMeeting } from "./extract.js";
import type { Recording } from "./recorder.js";
import { loadContext, saveMeeting } from "./store.js";

export type MeetingDeps = { sql: postgres.Sql; llm: LlmClient };
export type MeetingResult = { id: string; clients: string[]; topics: number; unplaced: number; proposals: number; by: string };

/**
 * After a business meeting (M5): the records it may touch -> the extractor (validated, with a
 * fallback) -> checked against those records -> stored with its topics, timeline lines and
 * proposed changes. Nothing is applied: every proposal waits for approval.
 */
export async function processMeeting(rec: Recording, deps: MeetingDeps, today = new Date().toISOString().slice(0, 10)): Promise<MeetingResult> {
  const context = await loadContext(deps.sql, today);
  const extraction = await extractMeeting(deps.llm, rec.lines, context);
  const checked = checkExtraction(extraction.value, context, rec.lines.length);
  const saved = await saveMeeting(deps.sql, {
    callId: rec.callId,
    zoneId: rec.zoneId,
    startedAt: rec.startedAt,
    attendees: [...rec.attendees],
    lines: rec.lines,
    summary: checked.summary,
    topics: checked.topics,
    extractor: extraction.by === "model" ? deps.llm.name : "fixture",
  });
  return {
    id: saved.id,
    clients: saved.clients,
    topics: checked.topics.length,
    unplaced: checked.topics.filter((t) => !t.clientId).length,
    proposals: saved.proposals,
    by: extraction.by,
  };
}
