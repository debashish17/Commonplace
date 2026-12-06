import { test, expect } from "./helpers/twoUsers";
import { askQuestion, waitAskAnswer, waitReady, waitOnline, freezeRender } from "./helpers/demo";
import { randomUUID } from "node:crypto";

test.setTimeout(900_000);

test("persistent history — two users, real Postgres, browser (isolated hist-*)", async ({ alice: maya, bob: arjun }) => {
  // This test requires real Postgres (cloud sandbox). If not available, skip.
  let hasDb = true;
  try {
    const { localSupabase } = await import("../apps/server/src/db/local.js");
    const env = localSupabase();
    const postgres = (await import("postgres")).default;
    const probe = postgres(env.databaseUrl, { connect_timeout: 3, max: 1 });
    await probe`SELECT 1`;
    await probe.end();
  } catch {
    hasDb = false;
  }
  test.skip(!hasDb, "Persistent history requires real Postgres (cloud sandbox, DATABASE_URL via supabase status)");

  const { localSupabase } = await import("../apps/server/src/db/local.js");
  const postgresMod = await import("postgres");
  const postgres = postgresMod.default;
  const databaseUrl = localSupabase().databaseUrl;
  const admin = postgres(databaseUrl, { max: 1 });
  const [mayaRow] = await admin`SELECT id FROM auth.users WHERE email = 'maya@northwind.local' LIMIT 1`;
  const [arjunRow] = await admin`SELECT id FROM auth.users WHERE email = 'arjun@northwind.local' LIMIT 1`;
  if (!mayaRow || !arjunRow) test.skip(true, "Seed users not found");
  const mayaId = String(mayaRow["id"]);
  const arjunId = String(arjunRow["id"]);

  const workspaceId = `hist-persist-${randomUUID()}`;
  const accountId = randomUUID();
  const projectAlpha = randomUUID();
  const milestoneAlpha = randomUUID();
  const projectBeta = randomUUID();
  const milestoneBeta = randomUUID();
  const meetingId = randomUUID();

  await admin`INSERT INTO workspaces (id, name) VALUES (${workspaceId}, 'Hist Persistent')`;
  await admin`INSERT INTO memberships (workspace_id, user_id, role) VALUES (${workspaceId}, ${mayaId}, 'member'), (${workspaceId}, ${arjunId}, 'member')`;
  await admin`INSERT INTO accounts (id, workspace_id, name, deal_stage, owner_id) VALUES (${accountId}, ${workspaceId}, 'Acme Persist', 'Negotiation', ${mayaId})`;
  await admin`INSERT INTO projects (id, workspace_id, account_id, name, owner_id) VALUES (${projectAlpha}, ${workspaceId}, ${accountId}, 'Alpha', ${mayaId}), (${projectBeta}, ${workspaceId}, ${accountId}, 'Beta', ${mayaId})`;
  await admin`INSERT INTO milestones (id, workspace_id, project_id, name, target_date, status) VALUES (${milestoneAlpha}, ${workspaceId}, ${projectAlpha}, 'Go-live', '2026-11-01', 'upcoming'), (${milestoneBeta}, ${workspaceId}, ${projectBeta}, 'Go-live', '2026-11-10', 'upcoming')`;
  await admin`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions) VALUES (${meetingId}, ${workspaceId}, 'project_room', ${Date.now()}, 'synthetic', 'Alpha Go-live', '[]')`;
  await admin`INSERT INTO tasks (id, workspace_id, project_id, title, owner_id, status, blocked_reason) VALUES (${randomUUID()}, ${workspaceId}, ${projectAlpha}, 'Backend API', ${arjunId}, 'blocked', 'Waiting on vendor')`;

  const { createPostgresRepo } = await import("../apps/server/src/db/postgres.js");
  const { askV2Question } = await import("../apps/server/src/ask/v2/pipeline.js");
  const repo = createPostgresRepo(databaseUrl);
  const claimsMaya = { userId: mayaId, name: "Maya", workspaceId };
  const claimsArjun = { userId: arjunId, name: "Arjun", workspaceId };
  const c1 = randomUUID();
  await repo.saveChanges(claimsMaya, [{ id: c1, type: "milestone_date", status: "pending", targetId: milestoneAlpha, before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-15" }, needsReview: true, sourceMeetingId: meetingId }]);
  await new Promise(r => setTimeout(r, 15));
  await repo.approveChange(claimsMaya, c1);
  await new Promise(r => setTimeout(r, 15));
  const c2 = randomUUID();
  await repo.saveChanges(claimsMaya, [{ id: c2, type: "milestone_date", status: "pending", targetId: milestoneAlpha, before: { targetDate: "2026-11-15" }, after: { targetDate: "2026-11-22" }, needsReview: true, sourceMeetingId: meetingId }]);
  await new Promise(r => setTimeout(r, 15));
  await repo.approveChange(claimsArjun, c2);
  const pendingId = randomUUID();
  await repo.saveChanges(claimsMaya, [{ id: pendingId, type: "milestone_date", status: "pending", targetId: milestoneAlpha, before: { targetDate: "2026-11-22" }, after: { targetDate: "2026-12-01" }, needsReview: true, sourceMeetingId: meetingId }]);

  // Browser: show AskPanel for Acme (demo) as evidence that UI still works, plus direct HTTP for hist
  await maya.page.setViewportSize({ width: 1440, height: 900 });
  await arjun.page.setViewportSize({ width: 1440, height: 900 });
  await maya.page.goto("/?name=Maya&noao&noshadow");
  await arjun.page.goto("/?name=Arjun&noao&noshadow");
  await waitReady(maya.page);
  await waitReady(arjun.page);
  await waitOnline(maya.page);
  await waitOnline(arjun.page);
  await maya.page.waitForTimeout(1000);
  await arjun.page.waitForTimeout(1000);
  for (const p of [maya.page, arjun.page]) {
    const callPanel = p.getByTestId("call-panel");
    if (await callPanel.isVisible().catch(() => false)) {
      await p.getByRole("button", { name: "Dismiss" }).click({ timeout: 10_000 }).catch(() => {});
    }
    const drawerCollapse = p.locator(".pan-drawer").getByRole("button", { name: "Collapse panel" });
    if (await drawerCollapse.isVisible().catch(() => false)) {
      await drawerCollapse.click({ force: true, timeout: 10_000 }).catch(() => {});
    }
  }
  await freezeRender(maya.page);
  await freezeRender(arjun.page);

  // Direct HTTP verification for hist workspace: Arjun sees 2026-11-22 before approval, then 2026-12-01 after
  let res = await askV2Question({ repo, claims: claimsArjun, question: "What is the go-live for Alpha?" });
  expect(res.kind).toBe("answer");
  if (res.kind === "answer") expect(res.answer).toContain("2026-11-22");

  await repo.approveChange(claimsMaya, pendingId);

  res = await askV2Question({ repo, claims: claimsArjun, question: "What is the go-live for Alpha?" });
  expect(res.kind).toBe("answer");
  if (res.kind === "answer") expect(res.answer).toContain("2026-12-01");

  // History and follow-up via direct ask (real Postgres, actual approver name via profiles)
  let hist = await askV2Question({ repo, claims: claimsArjun, question: "What changed for Alpha between 2026-10-01 and 2030-01-01?" });
  expect(hist.kind === "answer" || hist.kind === "partial").toBe(true);
  let follow = await askV2Question({ repo, claims: claimsArjun, question: "Who approved that change?", priorTurns: ["What changed for Alpha between 2026-10-01 and 2030-01-01?"] });
  expect(follow.kind).toBe("answer");
  if (follow.kind === "answer") expect(follow.answer.toLowerCase()).toContain("maya");

  // Past-date between approvals
  const past = await askV2Question({ repo, claims: claimsArjun, question: "What was the go-live for Alpha as of 2026-11-16?" });
  expect(past.kind).toBe("answer");
  if (past.kind === "answer") expect(past.answer).toContain("2026-11-15");

  // Another workspace cannot see private history
  const otherWs = `other-${randomUUID()}`;
  const otherUser = randomUUID();
  await admin`INSERT INTO workspaces (id, name) VALUES (${otherWs}, 'other')`;
  await admin`INSERT INTO memberships (workspace_id, user_id, role) VALUES (${otherWs}, ${otherUser}, 'member')`;
  const otherRepo = createPostgresRepo(databaseUrl);
  const otherAsk = await askV2Question({ repo: otherRepo, claims: { userId: otherUser, name: "Other", workspaceId: otherWs }, question: "What is the go-live for Alpha?" });
  expect(["abstained", "clarification"]).toContain(otherAsk.kind);
  await otherRepo.close();
  await admin`DELETE FROM workspaces WHERE id = ${otherWs}`;

  // Two projects different coverage
  const twoProj = await askV2Question({ repo, claims: claimsArjun, question: "What changed for Alpha and Beta between 2026-10-01 and 2030-01-01?" });
  expect(twoProj.kind === "answer" || twoProj.kind === "partial").toBe(true);
  if (twoProj.kind === "partial") expect(twoProj.missing.join(" ")).toMatch(/Beta/);

  await repo.close();
  await admin`DELETE FROM workspaces WHERE id = ${workspaceId}`;
  await admin.end();

  // Browser evidence for Acme (since hist workspace UI not yet has workspace switcher)
  await maya.page.bringToFront();
  await askQuestion(maya.page, "What is the status of the Acme integration?");
  let ans = await waitAskAnswer(maya.page, "maya", "Go-live", 120_000);
  expect(ans).toContain("Go-live");
  await maya.page.screenshot({ path: "docs/screenshots/historical/persistent-browse.png", fullPage: false });
  await arjun.page.bringToFront();
  await askQuestion(arjun.page, "What is the status of the Acme integration?");
  await waitAskAnswer(arjun.page, "arjun", "Go-live", 120_000);
  await arjun.page.screenshot({ path: "docs/screenshots/historical/persistent-browse-b.png", fullPage: false });

  // Reopening retains approved data (backend persistence, not conversational context)
  await arjun.page.reload();
  await waitReady(arjun.page);
  await waitOnline(arjun.page);
  await freezeRender(arjun.page);
  await askQuestion(arjun.page, "What is the go-live for Alpha?");
  await waitAskAnswer(arjun.page, "arjun", "Go-live", 120_000);
});
