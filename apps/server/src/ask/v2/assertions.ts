import { V2Assertions, type V2Assertion } from "@office/shared";
import type { StructuredFacts } from "./ground.js";

/**
 * Typed factual assertions (Phase 2 slice): the model selects facts,
 * never prose. Parsing is strict (shared Zod union); then assertion
 * verification binds subject + value + authority + evidence revision
 * against request-scoped facts before any text reaches the UI.
 */

export type AssertionEvidence = V2Assertion["evidence"][number];

/** Parse raw model output with the strict shared Zod union; unknown shapes reject. */
export function parseAssertions(value: unknown): V2Assertion[] | null {
  const parsed = V2Assertions.safeParse(value);
  return parsed.success ? parsed.data.assertions : null;
}

/** Verify one assertion against request-scoped typed facts (fail closed). */
export function verifyAssertion(a: V2Assertion, facts: StructuredFacts): boolean {
  switch (a.kind) {
    case "date": {
      const milestone = facts.milestones.get(a.subjectId);
      if (!milestone) return false;
      // The subject must be the milestone of a read project (subject binding).
      if (!facts.projectName.has(milestone.projectId)) return false;
      // The supporting source for this date must be the subject milestone.
      if (!a.evidence.some((e) => e.sourceType === "milestone" && e.sourceId === a.subjectId)) return false;
      // A co-cited project must be the milestone's own project.
      for (const e of a.evidence) {
        if (e.sourceType === "project" && e.sourceId !== milestone.projectId) return false;
      }
      const equal = milestone.date.toLowerCase() === a.value.toLowerCase();
      return a.negated ? !equal : equal;
    }
    case "count": {
      const actual = facts.openCountByProject.get(a.subjectId);
      if (actual === undefined) return false;
      // Count may be supported by the project itself or by tasks that belong to it.
      const hasProject = a.evidence.some((e) => e.sourceType === "project" && e.sourceId === a.subjectId);
      const hasTaskForProject = a.evidence.some(
        (e) => e.sourceType === "task" && facts.taskProject.get(e.sourceId) === a.subjectId,
      );
      if (!hasProject && !hasTaskForProject) return false;
      for (const e of a.evidence) {
        if (e.sourceType === "project" && e.sourceId !== a.subjectId) return false;
        if (e.sourceType === "task" && facts.taskProject.get(e.sourceId) !== a.subjectId) return false;
      }
      return a.negated ? actual !== a.value : actual === a.value;
    }
    case "owner": {
      const actual = facts.taskOwner.get(a.subjectId);
      if (actual === undefined) return false;
      // The supporting source must be the subject task record.
      if (!a.evidence.some((e) => e.sourceType === "task" && e.sourceId === a.subjectId)) return false;
      return a.negated ? actual !== a.ownerId : actual === a.ownerId;
    }
    case "approvedChange": {
      const actual = facts.changeActual.get(a.changeId);
      // Approved changes must belong to the claimed (subject) milestone.
      if (!actual || actual.authority !== "approved") return false;
      if (a.subjectId !== actual.targetMilestoneId) return false;
      // The supporting source must be the linked change record.
      if (!a.evidence.some((e) => e.sourceType === "change" && e.sourceId === a.changeId)) return false;
      return (
        actual.before.toLowerCase() === a.before.toLowerCase() &&
        actual.after.toLowerCase() === a.after.toLowerCase()
      );
    }
    case "statement": {
      if (!facts.linkedMeetings.has(a.subjectId)) return false;
      // The excerpt must be a verbatim slice of ONE authorised passage of
      // this meeting, cited at that passage's revision. Passages are
      // never pooled: an excerpt spanning two passages, assembled from
      // words in different passages, or copied from another meeting
      // does not verify, and neither does the meeting id alone.
      const passages = facts.statementPassages.get(a.subjectId);
      if (!passages || passages.length === 0) return false;
      const needle = a.excerpt.trim().toLowerCase();
      if (needle.length === 0) return false;
      return passages.some((p) =>
        p.text.trim().length > 0 &&
        p.text.toLowerCase().includes(needle) &&
        a.evidence.some((e) => e.sourceType === "meeting" && e.sourceId === a.subjectId && e.revision === p.revision)
      );
    }
    default:
      return false;
  }
}
