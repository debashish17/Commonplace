import { WORKSPACE_ID } from "@office/shared";
import { InMemoryRepo } from "../db/repo.js";

/**
 * Development-only synthetic historical fixture for the Ask panel demo.
 * Opt-in via HISTORICAL_FIXTURE=1 (or HISTORICAL_DEMO=1). Does not affect
 * normal startup, production, or the original Acme demo when disabled.
 * Reproducible: `HISTORICAL_FIXTURE=1 pnpm dev` or `HISTORICAL_FIXTURE=1 pnpm --filter @office/server dev`
 * Uses the same workspace (WORKSPACE_ID) and dev auth (dev:Maya/dev:Alice) so the existing
 * AskPanel + real /ask/v2 route can see Alpha/Beta without workspace patching.
 */
const ALPHA_PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const BETA_PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const ALPHA_MILESTONE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BETA_MILESTONE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ALPHA_TASK_1 = "33333333-3333-4111-8111-333333333333";
const ALPHA_TASK_2 = "44444444-4444-4222-8222-444444444444";

const SEED_CLAIMS = { userId: "alice", name: "Alice", workspaceId: WORKSPACE_ID } as const;
const BOB_CLAIMS = { userId: "bob", name: "Bob", workspaceId: WORKSPACE_ID } as const;

export async function maybeSeedHistoricalFixture(repo: unknown): Promise<void> {
  const enabled =
    process.env.HISTORICAL_FIXTURE === "1" ||
    process.env.HISTORICAL_DEMO === "1" ||
    process.env.VITE_HISTORICAL_FIXTURE === "1";
  if (!enabled) return;
  if (!(repo instanceof InMemoryRepo)) {
    // Postgres path: not yet seeded via SQL; leave as field-history fallback and document.
    console.log("[historical-fixture] HISTORICAL_FIXTURE enabled but repo is Postgres — skipping in-memory seed (Postgres seed not yet implemented)");
    return;
  }
  const anyRepo = repo as unknown as {
    projectsById: Map<string, { id: string; accountId: string; name: string; ownerId: string }>;
    milestonesById: Map<string, { id: string; projectId: string; name: string; targetDate: string; status: string; sourceMeetingId: string | null }>;
    tasksById: Map<string, { id: string; projectId: string | null; accountId: string | null; title: string; ownerId: string | null; dueDate: string | null; status: string; blockedReason: string | null; sourceMeetingId: string | null }>;
    revisions: Map<string, number>;
    projects: (claims: typeof SEED_CLAIMS) => Promise<{ id: string }[]>;
  };

  // Idempotent: if Alpha already exists, skip
  const existing = await (repo as InMemoryRepo).projects(SEED_CLAIMS as unknown as import("@office/shared").AuthClaims);
  if (existing.some((p) => p.id === ALPHA_PROJECT_ID)) {
    console.log("[historical-fixture] Alpha/Beta already seeded, skipping");
    return;
  }

  console.log("[historical-fixture] Seeding Alpha/Beta historical demo...");

  // Directly insert projects/milestones/tasks (initial state, before history)
  anyRepo.projectsById.set(ALPHA_PROJECT_ID, { id: ALPHA_PROJECT_ID, accountId: "ac0e0001-0001-4001-8001-000000000001", name: "Alpha", ownerId: "alice" });
  anyRepo.projectsById.set(BETA_PROJECT_ID, { id: BETA_PROJECT_ID, accountId: "ac0e0001-0001-4001-8001-000000000001", name: "Beta", ownerId: "alice" });
  anyRepo.milestonesById.set(ALPHA_MILESTONE_ID, { id: ALPHA_MILESTONE_ID, projectId: ALPHA_PROJECT_ID, name: "Go-live", targetDate: "2026-11-01", status: "upcoming", sourceMeetingId: null });
  anyRepo.milestonesById.set(BETA_MILESTONE_ID, { id: BETA_MILESTONE_ID, projectId: BETA_PROJECT_ID, name: "Go-live", targetDate: "2026-11-10", status: "upcoming", sourceMeetingId: null });
  anyRepo.revisions.set(ALPHA_MILESTONE_ID, 1);
  anyRepo.revisions.set(BETA_MILESTONE_ID, 1);
  anyRepo.revisions.set(ALPHA_PROJECT_ID, 1);
  anyRepo.revisions.set(BETA_PROJECT_ID, 1);

  // Tasks for Alpha (to demo blocker/owner)
  anyRepo.tasksById.set(ALPHA_TASK_1, {
    id: ALPHA_TASK_1,
    projectId: ALPHA_PROJECT_ID,
    accountId: null,
    title: "Design review",
    ownerId: "alice",
    dueDate: null,
    status: "todo",
    blockedReason: null,
    sourceMeetingId: null,
  });
  anyRepo.tasksById.set(ALPHA_TASK_2, {
    id: ALPHA_TASK_2,
    projectId: ALPHA_PROJECT_ID,
    accountId: null,
    title: "Backend API",
    ownerId: "bob",
    dueDate: null,
    status: "todo",
    blockedReason: "Waiting on vendor",
    sourceMeetingId: null,
  });
  anyRepo.revisions.set(ALPHA_TASK_1, 1);
  anyRepo.revisions.set(ALPHA_TASK_2, 1);

  // History: two approved changes at distinct times, plus rejected/pending
  const originalNow = Date.now;
  const at = (iso: string) => Date.parse(iso);

  // Create a synthetic meeting for the historical changes so sourceMeetingId validates as RecordId
  const syntheticMeetingId = "00000000-0000-4000-8000-000000000099";
  const anyRepoForMeeting = repo as unknown as {
    meetingsById: Map<string, { id: string; workspaceId: string; zoneId: string; startedAt: number; transcript: string; summary: string; decisions: unknown[]; agenda?: string }>;
  };
  if (!anyRepoForMeeting.meetingsById.has(syntheticMeetingId)) {
    anyRepoForMeeting.meetingsById.set(syntheticMeetingId, {
      id: syntheticMeetingId,
      zoneId: "project_room",
      startedAt: at("2026-10-01T09:00:00Z"),
      transcript: "Synthetic historical fixture meeting",
      summary: "Alpha Go-live discussions",
      decisions: [],
    } as unknown as { id: string; workspaceId: string; zoneId: string; startedAt: number; transcript: string; summary: string; decisions: unknown[] });
  }

  const saveAndApprove = async (time: string, targetId: string, before: string, after: string, actor: typeof SEED_CLAIMS | typeof BOB_CLAIMS, changeId: string) => {
    const t = at(time);
    (Date as unknown as { now: () => number }).now = () => t;
    // Use vi-like fake time via Date.now override; InMemoryRepo uses Date.now() for ts
    await (repo as InMemoryRepo).saveChanges(actor as unknown as import("@office/shared").AuthClaims, [
      {
        id: changeId,
        type: "milestone_date" as const,
        status: "pending" as const,
        targetId,
        before: { targetDate: before },
        after: { targetDate: after },
        needsReview: true,
        sourceMeetingId: syntheticMeetingId,
      },
    ]);
    await (repo as InMemoryRepo).approveChange(actor as unknown as import("@office/shared").AuthClaims, changeId);
  };

  try {
    await saveAndApprove("2026-10-10T12:00:00Z", ALPHA_MILESTONE_ID, "2026-11-01", "2026-11-15", SEED_CLAIMS, "00000000-0000-4000-a000-000000000001");
    await saveAndApprove("2026-10-20T12:00:00Z", ALPHA_MILESTONE_ID, "2026-11-15", "2026-11-22", BOB_CLAIMS, "00000000-0000-4000-a000-000000000002");

    // Rejected at 2026-10-12
    (Date as unknown as { now: () => number }).now = () => at("2026-10-12T12:00:00Z");
    await (repo as InMemoryRepo).saveChanges(SEED_CLAIMS as unknown as import("@office/shared").AuthClaims, [
      {
        id: "00000000-0000-4000-a000-000000000003",
        type: "milestone_date" as const,
        status: "pending" as const,
        targetId: ALPHA_MILESTONE_ID,
        before: { targetDate: "2026-11-22" },
        after: { targetDate: "2026-11-30" },
        needsReview: true,
        sourceMeetingId: syntheticMeetingId,
      },
    ]);
    await (repo as InMemoryRepo).rejectChange(SEED_CLAIMS as unknown as import("@office/shared").AuthClaims, "00000000-0000-4000-a000-000000000003");

    // Pending at 2026-10-25
    (Date as unknown as { now: () => number }).now = () => at("2026-10-25T12:00:00Z");
    await (repo as InMemoryRepo).saveChanges(SEED_CLAIMS as unknown as import("@office/shared").AuthClaims, [
      {
        id: "00000000-0000-4000-a000-000000000004",
        type: "milestone_date" as const,
        status: "pending" as const,
        targetId: ALPHA_MILESTONE_ID,
        before: { targetDate: "2026-11-22" },
        after: { targetDate: "2026-12-01" },
        needsReview: true,
        sourceMeetingId: syntheticMeetingId,
      },
    ]);
  } finally {
    (Date as unknown as { now: () => number }).now = originalNow;
  }

  console.log("[historical-fixture] Seeded Alpha (Go-live 2026-11-01→2026-11-15→2026-11-22, rejected 2026-11-30, pending 2026-12-01) and Beta (Go-live 2026-11-10, no history)");
}

export const FIXTURE_PROJECTS = {
  ALPHA_PROJECT_ID,
  ALPHA_MILESTONE_ID,
  BETA_PROJECT_ID,
  BETA_MILESTONE_ID,
};
