import { test, expect } from "./helpers/twoUsers";
import {
  DEMO_PROJECT_ID,
  DEMO_VIEWPORT,
  freezeRender,
  serverBaseUrl,
  waitOnline,
  waitReady,
} from "./helpers/demo";

// Stable demo ids (packages/shared/src/demo): see helpers/demo.ts.
const DEMO_MILESTONE_ID = "ac0e0004-0004-4004-8004-000000000004";

// The exact acme-sync fixture transcript (packages/shared/src/demo):
// pasting it verbatim is what the deterministic fixture LLM recognises.
const ACME_SYNC_TRANSCRIPT = [
  "Maya: Thanks for joining this Acme sync. Quick round: where are we on the Payments Integration?",
  "Arjun: The integration test suite is in progress, should be done next week. But webhook signature validation is blocked: it depends on a vendor fix, and their support just told me it will not land before the 20th.",
  "Maya: Then the 15th is gone. The Go-live milestone is still 15 November, which we cannot make any more. Let's move go-live to 22 November.",
  "Arjun: Agreed. I'll take over the blocked task so you can focus on the customer side: reassign 'Fix webhook signature validation' to me.",
  "Maya: And I will notify Acme of the new date today. To confirm: go-live moves to 22 Nov, Arjun owns the webhook fix, and I own the Acme update.",
].join("\n");

// Phase 3 (V2-3A): keyed replay, independent meetings, and the paste-a-
// transcript workflow in the approval drawer. The e2e server runs the
// deterministic fixture LLM, so pasting the exact Acme fixture transcript
// produces its four legacy proposals; every proposal this spec creates is
// rejected again at the end, leaving the shared seeded records untouched.

test.setTimeout(900_000);

const AUTH = { Authorization: "Bearer dev:Maya" };
const JSON_AUTH = { ...AUTH, "Content-Type": "application/json" };

async function load(page: import("@playwright/test").Page, name: string): Promise<void> {
  await page.setViewportSize(DEMO_VIEWPORT);
  await page.goto(`/?name=${name}&noao&noshadow`);
  await waitReady(page);
  await waitOnline(page);
  await freezeRender(page);
}

interface MeetingResult {
  meetingId: string;
  proposedChanges: Array<{ id: string; type: string }>;
}

async function postMeeting(base: string, body: unknown): Promise<{ status: number; result: MeetingResult }> {
  const res = await fetch(`${base}/meetings`, {
    method: "POST",
    headers: JSON_AUTH,
    body: JSON.stringify(body),
  });
  return { status: res.status, result: (await res.json()) as MeetingResult };
}

async function rejectAll(base: string, meetingId: string): Promise<void> {
  const list = (await (
    await fetch(`${base}/proposed-changes?status=pending&meetingId=${meetingId}`, { headers: AUTH })
  ).json()) as { changes: Array<{ id: string }> };
  for (const change of list.changes) {
    await fetch(`${base}/proposed-changes/${change.id}/reject`, { method: "POST", headers: AUTH });
  }
}

async function milestoneDate(base: string): Promise<string> {
  const status = (await (
    await fetch(`${base}/projects/${DEMO_PROJECT_ID}/status`, { headers: AUTH })
  ).json()) as { milestones: Array<{ id: string; targetDate: string }> };
  return status.milestones.find((m) => m.id === DEMO_MILESTONE_ID)?.targetDate ?? "";
}

test("keyed replay returns the original meeting; a new key is an independent meeting", async ({ alice: maya }) => {
  await load(maya.page, "Maya");
  const base = await serverBaseUrl(maya.page);
  const before = await milestoneDate(base);

  const body = { zoneId: "acme_room", fixture: "acme-sync", idempotencyKey: "e2e-phase3-replay-1" };
  const first = await postMeeting(base, body);
  expect(first.status).toBe(201);
  expect(first.result.proposedChanges).toHaveLength(4);

  const replay = await postMeeting(base, body);
  expect(replay.status).toBe(200);
  expect(replay.result.meetingId).toBe(first.result.meetingId);
  expect(replay.result.proposedChanges.map((c) => c.id).sort()).toEqual(
    first.result.proposedChanges.map((c) => c.id).sort(),
  );

  const independent = await postMeeting(base, { ...body, idempotencyKey: "e2e-phase3-replay-2" });
  expect(independent.status).toBe(201);
  expect(independent.result.meetingId).not.toBe(first.result.meetingId);
  expect(independent.result.proposedChanges).toHaveLength(4);

  await rejectAll(base, first.result.meetingId);
  await rejectAll(base, independent.result.meetingId);
  expect(await milestoneDate(base)).toBe(before);
});

test("pasting a transcript in the approvals drawer creates reviewable proposals", async ({ alice: maya }) => {
  await load(maya.page, "Maya");
  const base = await serverBaseUrl(maya.page);
  const before = await milestoneDate(base);

  // Decide leftovers from other specs so the drawer count is this paste's.
  const pending = (await (
    await fetch(`${base}/proposed-changes?status=pending`, { headers: AUTH })
  ).json()) as { changes: Array<{ id: string }> };
  for (const change of pending.changes) {
    await fetch(`${base}/proposed-changes/${change.id}/reject`, { method: "POST", headers: AUTH });
  }

  // Force clicks + evaluate fill: after freezeRender, Playwright's rAF
  // stability check hangs (see helpers/demo.ts askQuestion precedent).
  await maya.page.getByRole("navigation", { name: "App" }).getByText("Approvals", { exact: true }).click({ force: true, timeout: 120_000 });
  await maya.page.evaluate((text) => {
    const area = document.querySelector("textarea[aria-label='Paste a transcript'], textarea") as HTMLTextAreaElement | null;
    const target = document.getElementById("pan-paste-text") as HTMLTextAreaElement | null;
    const el = target ?? area;
    if (!el) throw new Error("paste textarea not found");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
    if (setter) setter.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, ACME_SYNC_TRANSCRIPT);
  await maya.page.waitForTimeout(500);
  await maya.page.getByRole("button", { name: "Create meeting from transcript" }).click({ force: true, timeout: 120_000 });

  await expect(maya.page.getByRole("heading", { name: "Approvals (4)" })).toBeVisible({ timeout: 180_000 });
  await expect(maya.page.getByText("Move milestone date")).toBeVisible({ timeout: 120_000 });

  // Reject all four: current records stay exactly as they were.
  const created = (await (
    await fetch(`${base}/proposed-changes?status=pending`, { headers: AUTH })
  ).json()) as { changes: Array<{ id: string; sourceMeetingId: string }> };
  expect(created.changes).toHaveLength(4);
  const meetingIds = [...new Set(created.changes.map((c) => c.sourceMeetingId))];
  for (const meetingId of meetingIds) {
    await rejectAll(base, meetingId);
  }
  expect(await milestoneDate(base)).toBe(before);
});
