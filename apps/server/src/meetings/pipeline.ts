import type postgres from "postgres";
import { checkExtraction } from "@office/shared";
import { officeToday } from "../clock.js";
import { isFixture, type LlmClient } from "../llm/llm.js";
import { extractMeeting } from "./extract.js";
import type { Recording } from "./recorder.js";
import { loadContext, saveMeeting } from "./store.js";

export type MeetingDeps = { sql: postgres.Sql; llm: LlmClient };
export type MeetingResult = { id: string; clients: string[]; topics: number; unplaced: number; proposals: number; by: "model" | "fixture" };

/** The model did not answer; the meeting is kept and tried again (meetings/queue.ts). */
export class ModelUnavailable extends Error {}

/**
 * After a business meeting (M5): the records its attendees may see -> the extractor (validated,
 * with a fallback) -> checked against those records -> stored with its topics, timeline lines and
 * proposed changes. Nothing is applied: every proposal waits for approval. `acceptOffline` false
 * asks for the model's notes or none, so a passing fault does not leave the meeting with poor ones.
 */
export async function processMeeting(rec: Recording, deps: MeetingDeps, today: string = officeToday(new Date(rec.startedAt)), acceptOffline = true): Promise<MeetingResult> {
  const context = await loadContext(deps.sql, rec.office, today, [...rec.attendees], rec.zoneId);
  const extraction = await extractMeeting(deps.llm, rec.lines, context);
  if (extraction.by === "fixture" && !isFixture(deps.llm) && !acceptOffline) throw new ModelUnavailable("no notes from the model yet");
  const checked = checkExtraction(extraction.value, context, rec.lines);
  const saved = await saveMeeting(deps.sql, {
    id: rec.id,
    office: rec.office,
    callId: rec.callId,
    zoneId: rec.zoneId,
    startedAt: rec.startedAt,
    endedAt: Math.max(rec.startedAt, rec.lines.at(-1)?.at ?? 0),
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
