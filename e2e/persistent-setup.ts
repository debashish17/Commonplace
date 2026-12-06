import { randomUUID } from "node:crypto";
// postgres is only in apps/server, not at root — use relative path for e2e globalSetup
import postgres from "../apps/server/node_modules/postgres/src/index.js";
import { localSupabase } from "../apps/server/src/db/local.ts";
import { createPostgresRepo } from "../apps/server/src/db/postgres.js";

export default async function globalSetup() {
  let databaseUrl: string;
  try {
    databaseUrl = localSupabase().databaseUrl;
  } catch {
    console.log("[persistent-setup] no DB, skipping");
    return;
  }
  const probe = postgres(databaseUrl, { connect_timeout: 3, max: 1 });
  try {
    await probe`SELECT 1`;
  } catch {
    console.log("[persistent-setup] DB not reachable, skipping");
    await probe.end();
    return;
  }
  await probe.end();

  const admin = postgres(databaseUrl, { max: 1 });
  try {
    const [maya] = await admin`SELECT id FROM auth.users WHERE email = 'maya@northwind.local' LIMIT 1`;
    const [arjun] = await admin`SELECT id FROM auth.users WHERE email = 'arjun@northwind.local' LIMIT 1`;
    if (!maya || !arjun) {
      console.log("[persistent-setup] seed users not found, skipping");
      return;
    }
    const mayaId = String(maya["id"]);
    const arjunId = String(arjun["id"]);
    const workspaceId = `hist-persist-${randomUUID()}`;
    const accountId = randomUUID();
    const projectAlpha = randomUUID();
    const milestoneAlpha = randomUUID();
    const projectBeta = randomUUID();
    const milestoneBeta = randomUUID();
    const meetingId = randomUUID();
    const taskId = randomUUID();

    await admin`INSERT INTO workspaces (id, name) VALUES (${workspaceId}, 'Hist Persistent')`;
    await admin`INSERT INTO memberships (workspace_id, user_id, role) VALUES (${workspaceId}, ${mayaId}, 'member'), (${workspaceId}, ${arjunId}, 'member')`;
    await admin`INSERT INTO accounts (id, workspace_id, name, deal_stage, owner_id) VALUES (${accountId}, ${workspaceId}, 'Acme Persist', 'Negotiation', ${mayaId})`;
    await admin`INSERT INTO projects (id, workspace_id, account_id, name, owner_id) VALUES (${projectAlpha}, ${workspaceId}, ${accountId}, 'Alpha', ${mayaId}), (${projectBeta}, ${workspaceId}, ${accountId}, 'Beta', ${mayaId})`;
    await admin`INSERT INTO milestones (id, workspace_id, project_id, name, target_date, status) VALUES (${milestoneAlpha}, ${workspaceId}, ${projectAlpha}, 'Go-live', '2026-11-01', 'upcoming'), (${milestoneBeta}, ${workspaceId}, ${projectBeta}, 'Go-live', '2026-11-10', 'upcoming')`;
    await admin`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions) VALUES (${meetingId}, ${workspaceId}, 'project_room', ${Date.now()}, 'synthetic', 'Alpha Go-live', '[]')`;
    await admin`INSERT INTO tasks (id, workspace_id, project_id, title, owner_id, status, blocked_reason) VALUES (${taskId}, ${workspaceId}, ${projectAlpha}, 'Backend API', ${arjunId}, 'blocked', 'Waiting on vendor')`;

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
    await repo.close();

    // Write workspaceId for the test to use
    const fs = await import("node:fs/promises");
    await fs.writeFile("e2e/.persistent-workspace.json", JSON.stringify({ workspaceId, projectAlpha, milestoneAlpha, projectBeta, milestoneBeta, meetingId, pendingChangeId: pendingId, mayaId, arjunId }, null, 2));
    console.log(`[persistent-setup] workspace ${workspaceId} seeded`);
  } finally {
    await admin.end();
  }
}
