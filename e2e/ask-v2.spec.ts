import { test, expect } from "./helpers/twoUsers";
import {
  ABSTAIN_TEXT,
  APPROVED_DATE,
  CEO_QUESTION,
  DEMO_VIEWPORT,
  STATUS_QUESTION,
  askQuestion,
  freezeRender,
  serverBaseUrl,
  waitAskAnswer,
  waitOnline,
  waitReady,
} from "./helpers/demo";

// Ask V2 in the browser (2C.2 freshness story): Maya processes the scripted
// Acme meeting and approves the go-live change through the API; Arjun's
// ask panel — with no reload — answers the status question from the
// re-read records (V2 pipeline, structured SQL, not the legacy path).
//
// Approval is driven over HTTP because walking Maya to the room is what the
// demo spec covers; the user-visible Ask flow is what's under test here.
// The spec mutates the seeded Acme records, so it runs on a fresh server
// (scripts/e2e.mjs FRESH_STATE_SPECS).
test.setTimeout(900_000);

test("ask v2 reflects a second user's approval without reload", async ({ alice: maya, bob: arjun }) => {
  await maya.page.setViewportSize(DEMO_VIEWPORT);
  await arjun.page.setViewportSize(DEMO_VIEWPORT);

  await arjun.page.goto("/?name=Arjun&noao&noshadow");
  await waitReady(arjun.page);
  await waitOnline(arjun.page);
  await freezeRender(arjun.page);
  await maya.page.goto("/?name=Maya&noao&noshadow");
  await waitReady(maya.page);
  await waitOnline(maya.page);
  await freezeRender(maya.page);

  // Maya processes the scripted meeting and approves the go-live change.
  const base = await serverBaseUrl(maya.page);
  const processRes = await fetch(`${base}/meetings`, {
    method: "POST",
    headers: { Authorization: "Bearer dev:Maya", "Content-Type": "application/json" },
    body: JSON.stringify({ zoneId: "acme_room", fixture: "acme-sync" }),
  });
  expect(processRes.status).toBe(201);
  const processed = (await processRes.json()) as {
    meetingId: string;
    proposedChanges: Array<{ id: string; type: string; status: string }>;
  };
  const milestoneChange = processed.proposedChanges.find((c) => c.type === "milestone_date");
  expect(milestoneChange).toBeDefined();
  const approveRes = await fetch(`${base}/proposed-changes/${milestoneChange!.id}/approve`, {
    method: "POST",
    headers: { Authorization: "Bearer dev:Maya", "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(approveRes.status).toBe(200);

  // Arjun (never reloaded) asks; V2 answers from the re-read records.
  await askQuestion(arjun.page, STATUS_QUESTION);
  const answer = await waitAskAnswer(arjun.page, "arjun", APPROVED_DATE);
  expect(answer).toContain(APPROVED_DATE);
  expect(await arjun.page.locator(".pan-sources li").count()).toBeGreaterThan(0);

  // History + provenance follow-up through the panel. (Poll for the
  // history-specific "became" so the previous status answer can't match.)
  await askQuestion(
    arjun.page,
    "What changed for the Acme Payments Integration project since last month?",
  );
  const history = await waitAskAnswer(arjun.page, "arjun", "became");
  expect(history).toContain("became");
  await askQuestion(arjun.page, "Who approved that change?");
  const provenance = await waitAskAnswer(arjun.page, "arjun", "approved by");
  expect(provenance).toContain("approved by");

  // CEO question abstains through V2.
  await askQuestion(arjun.page, CEO_QUESTION);
  const abstention = await waitAskAnswer(arjun.page, "arjun", ABSTAIN_TEXT);
  expect(abstention).toContain(ABSTAIN_TEXT);
});
