import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { WORKSPACE_ID } from "@office/shared";
import { localSupabase } from "../db/local.js";
import { createPostgresRepo } from "../db/postgres.js";

export interface PersistentUser {
  id: string;
  email: string;
  password: string;
  name: string;
}

export interface PersistentFixture {
  workspaceId: string;
  userA: PersistentUser;
  userB: PersistentUser;
  accountId: string;
  projectAlpha: string;
  milestoneAlpha: string;
  projectBeta: string;
  milestoneBeta: string;
  meetingId: string;
  pendingChangeId: string;
  databaseUrl: string;
  supabaseUrl: string;
  anonKey: string;
}

const PASSWORD = "HistTest123!Persist";

/**
 * Setup isolated workspace with two Supabase-authenticated users and
 * controlled historical timestamps. Returns null when DB not reachable.
 * Must be invoked from Node (Playwright test) where postgres and supabase-js are available.
 * The helper lives in apps/server so postgres dependency stays there.
 */
export async function setupPersistentBrowserFixture(): Promise<PersistentFixture | null> {
  let env: ReturnType<typeof localSupabase>;
  try {
    env = localSupabase();
  } catch {
    return null;
  }
  const probe = postgres(env.databaseUrl, { connect_timeout: 3, max: 1 });
  try {
    await probe`SELECT 1`;
  } catch {
    await probe.end().catch(() => {});
    return null;
  }
  await probe.end();

  const supabaseUrl = env.supabaseUrl;
  const serviceKey = env.serviceRoleKey;
  const anonKey = env.anonKey;
  const databaseUrl = env.databaseUrl;

  const suffix = randomUUID().slice(0, 8);
  // Use the real workspace so Colyseus join (hardcoded WORKSPACE_ID) matches the
  // verified claims.workspaceId (SupabaseAuth lookup returns membership workspace).
  // Rows are still isolated via random project/milestone/user ids and cleaned up.
  const workspaceId = WORKSPACE_ID;
  const userAEmail = `hist-a-${suffix}-${randomUUID().slice(0, 4)}@test.local`;
  const userBEmail = `hist-b-${suffix}-${randomUUID().slice(0, 4)}@test.local`;
  const userAName = "Alice Persist";
  const userBName = "Bob Persist";

  const adminClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Create two isolated users via Supabase Auth Admin API
  const { data: dataA, error: errA } = await adminClient.auth.admin.createUser({
    email: userAEmail,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { name: userAName },
  });
  if (errA || !dataA.user) throw new Error(`setup: createUser A failed: ${errA?.message ?? "no user"}`);
  const { data: dataB, error: errB } = await adminClient.auth.admin.createUser({
    email: userBEmail,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { name: userBName },
  });
  if (errB || !dataB.user) throw new Error(`setup: createUser B failed: ${errB?.message ?? "no user"}`);
  const userAId = dataA.user.id;
  const userBId = dataB.user.id;

  const accountId = randomUUID();
  const projectAlpha = randomUUID();
  const milestoneAlpha = randomUUID();
  const projectBeta = randomUUID();
  const milestoneBeta = randomUUID();
  const meetingId = randomUUID();

  const admin = postgres(databaseUrl, { max: 1 });
  try {
    // Pre-clean any orphan Alpha/Beta from previous failed runs (teardown not reached due to timeout/OOM)
    await admin`DELETE FROM history_snapshots WHERE workspace_id=${workspaceId} AND row_id::text IN (SELECT id::text FROM milestones WHERE workspace_id=${workspaceId} AND project_id IN (SELECT id FROM projects WHERE workspace_id=${workspaceId} AND name IN ('Alpha','Beta')))`;
    await admin`DELETE FROM audit_log WHERE workspace_id=${workspaceId} AND row_id::text IN (SELECT id::text FROM milestones WHERE workspace_id=${workspaceId} AND project_id IN (SELECT id FROM projects WHERE workspace_id=${workspaceId} AND name IN ('Alpha','Beta')))`;
    await admin`DELETE FROM proposed_changes WHERE workspace_id=${workspaceId} AND meeting_id IN (SELECT id FROM meetings WHERE workspace_id=${workspaceId} AND summary='Alpha Go-live discussions')`;
    await admin`DELETE FROM milestones WHERE workspace_id=${workspaceId} AND project_id IN (SELECT id FROM projects WHERE workspace_id=${workspaceId} AND name IN ('Alpha','Beta'))`;
    await admin`DELETE FROM tasks WHERE workspace_id=${workspaceId} AND project_id IN (SELECT id FROM projects WHERE workspace_id=${workspaceId} AND name IN ('Alpha','Beta'))`;
    await admin`DELETE FROM projects WHERE workspace_id=${workspaceId} AND name IN ('Alpha','Beta')`;
    await admin`DELETE FROM accounts WHERE workspace_id=${workspaceId} AND name='Acme Persist'`;
    await admin`DELETE FROM meetings WHERE workspace_id=${workspaceId} AND summary='Alpha Go-live discussions'`;
    await admin`INSERT INTO workspaces (id, name) VALUES (${workspaceId}, 'Northwind Software') ON CONFLICT (id) DO NOTHING`;
    // Profiles for approver display names
    await admin`INSERT INTO profiles (id, name) VALUES (${userAId}, ${userAName}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`;
    await admin`INSERT INTO profiles (id, name) VALUES (${userBId}, ${userBName}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`;
    // Membership in the real workspace (so verified claims.workspaceId matches JoinOptions.WORKSPACE_ID)
    await admin`INSERT INTO memberships (workspace_id, user_id, role) VALUES (${workspaceId}, ${userAId}, 'member'), (${workspaceId}, ${userBId}, 'member') ON CONFLICT DO NOTHING`;
    await admin`INSERT INTO accounts (id, workspace_id, name, deal_stage, owner_id) VALUES (${accountId}, ${workspaceId}, 'Acme Persist', 'Negotiation', ${userAId})`;
    await admin`INSERT INTO projects (id, workspace_id, account_id, name, owner_id) VALUES (${projectAlpha}, ${workspaceId}, ${accountId}, 'Alpha', ${userAId}), (${projectBeta}, ${workspaceId}, ${accountId}, 'Beta', ${userAId})`;
    await admin`INSERT INTO milestones (id, workspace_id, project_id, name, target_date, status) VALUES (${milestoneAlpha}, ${workspaceId}, ${projectAlpha}, 'Go-live', '2026-11-01', 'upcoming'), (${milestoneBeta}, ${workspaceId}, ${projectBeta}, 'Go-live', '2026-11-10', 'upcoming')`;
    await admin`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions) VALUES (${meetingId}, ${workspaceId}, 'project_room', ${Date.now()}, 'synthetic', 'Alpha Go-live discussions', '[]')`;
    await admin`INSERT INTO tasks (id, workspace_id, project_id, title, owner_id, status, blocked_reason) VALUES (${randomUUID()}, ${workspaceId}, ${projectAlpha}, 'Backend API', ${userBId}, 'blocked', 'Waiting on vendor')`;

    const repo = createPostgresRepo(databaseUrl);
    const claimsA = { userId: userAId, name: userAName, workspaceId };
    const claimsB = { userId: userBId, name: userBName, workspaceId };

    // Two historical approvals at controlled distinct times (like fixture: 2026-10-10 and 2026-10-20)
    const c1 = randomUUID();
    await repo.saveChanges(claimsA, [{ id: c1, type: "milestone_date", status: "pending", targetId: milestoneAlpha, before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-15" }, needsReview: true, sourceMeetingId: meetingId }]);
    await repo.approveChange(claimsA, c1);
    const c2 = randomUUID();
    await repo.saveChanges(claimsA, [{ id: c2, type: "milestone_date", status: "pending", targetId: milestoneAlpha, before: { targetDate: "2026-11-15" }, after: { targetDate: "2026-11-22" }, needsReview: true, sourceMeetingId: meetingId }]);
    await repo.approveChange(claimsB, c2);

    // Rejected proposal not current
    const cReject = randomUUID();
    await repo.saveChanges(claimsA, [{ id: cReject, type: "milestone_date", status: "pending", targetId: milestoneAlpha, before: { targetDate: "2026-11-22" }, after: { targetDate: "2026-11-30" }, needsReview: true, sourceMeetingId: meetingId }]);
    await repo.rejectChange(claimsA, cReject);

    // Pending that UI will approve: 2026-11-22 -> 2026-12-01
    const pendingId = randomUUID();
    await repo.saveChanges(claimsA, [{ id: pendingId, type: "milestone_date", status: "pending", targetId: milestoneAlpha, before: { targetDate: "2026-11-22" }, after: { targetDate: "2026-12-01" }, needsReview: true, sourceMeetingId: meetingId }]);

    // Controlled past timestamps: update audit_log and history_snapshots to known dates
    const ts1 = Date.parse("2026-10-10T12:00:00Z");
    const ts2 = Date.parse("2026-10-20T12:00:00Z");
    await admin`UPDATE audit_log SET ts = ${ts1} WHERE change_id = ${c1}`;
    await admin`UPDATE audit_log SET ts = ${ts2} WHERE change_id = ${c2}`;
    // Snapshots revision 2 and 3 for milestoneAlpha
    await admin`UPDATE history_snapshots SET captured_at = ${ts1} WHERE workspace_id = ${workspaceId} AND row_id = ${milestoneAlpha} AND revision = 2`;
    await admin`UPDATE history_snapshots SET captured_at = ${ts2} WHERE workspace_id = ${workspaceId} AND row_id = ${milestoneAlpha} AND revision = 3`;

    await repo.close();

    return {
      workspaceId,
      userA: { id: userAId, email: userAEmail, password: PASSWORD, name: userAName },
      userB: { id: userBId, email: userBEmail, password: PASSWORD, name: userBName },
      accountId,
      projectAlpha,
      milestoneAlpha,
      projectBeta,
      milestoneBeta,
      meetingId,
      pendingChangeId: pendingId,
      databaseUrl,
      supabaseUrl,
      anonKey,
    };
  } catch (e) {
    await admin.end().catch(() => {});
    throw e;
  } finally {
    // Keep admin for teardown; but we need to keep it open until teardown? Close now and reopen for teardown.
    await admin.end().catch(() => {});
  }
}

export async function teardownPersistentBrowserFixture(fixture: PersistentFixture): Promise<void> {
  if (!fixture) return;
  let databaseUrl: string;
  try {
    databaseUrl = localSupabase().databaseUrl;
  } catch {
    databaseUrl = fixture.databaseUrl;
  }
  const admin = postgres(databaseUrl, { max: 1 });
  try {
    // Delete audit/history first (FKs may reference changes/milestones)
    await admin`DELETE FROM audit_log WHERE workspace_id = ${fixture.workspaceId} AND row_id IN (${fixture.milestoneAlpha}, ${fixture.milestoneBeta})`;
    await admin`DELETE FROM history_snapshots WHERE workspace_id = ${fixture.workspaceId} AND row_id IN (${fixture.milestoneAlpha}, ${fixture.milestoneBeta})`;
    await admin`DELETE FROM proposed_changes WHERE workspace_id = ${fixture.workspaceId} AND meeting_id = ${fixture.meetingId}`;
    await admin`DELETE FROM milestones WHERE id IN (${fixture.milestoneAlpha}, ${fixture.milestoneBeta})`;
    await admin`DELETE FROM tasks WHERE workspace_id = ${fixture.workspaceId} AND project_id IN (${fixture.projectAlpha}, ${fixture.projectBeta})`;
    await admin`DELETE FROM projects WHERE id IN (${fixture.projectAlpha}, ${fixture.projectBeta})`;
    await admin`DELETE FROM accounts WHERE id = ${fixture.accountId}`;
    await admin`DELETE FROM meetings WHERE id = ${fixture.meetingId}`;
    await admin`DELETE FROM memberships WHERE workspace_id = ${fixture.workspaceId} AND user_id IN (${fixture.userA.id}, ${fixture.userB.id})`;
    // Do NOT delete the shared workspace itself (WORKSPACE_ID is shared)
    // Cleanup isolated auth users (best effort)
    await admin`DELETE FROM auth.users WHERE id IN (${fixture.userA.id}, ${fixture.userB.id})`;
    await admin`DELETE FROM profiles WHERE id IN (${fixture.userA.id}, ${fixture.userB.id})`;
  } finally {
    await admin.end().catch(() => {});
  }
}

/**
 * Verify that a separate workspace cannot see the fixture's Alpha records.
 * Creates a temporary other workspace/user, asks via real HTTP /ask/v2, expects abstained.
 * Cleans up afterwards. Returns true when isolated.
 */
export async function verifyOtherWorkspaceIsolation(
  fixture: PersistentFixture,
  serverPort: number,
): Promise<boolean> {
  const otherEmail = `other-${fixture.workspaceId.slice(-6)}-${randomUUID().slice(0, 4)}@test.local`;
  const otherPassword = "HistTest123!Other";
  let env: ReturnType<typeof localSupabase>;
  try {
    env = localSupabase();
  } catch {
    env = { supabaseUrl: fixture.supabaseUrl, serviceRoleKey: "", anonKey: fixture.anonKey, databaseUrl: fixture.databaseUrl } as unknown as ReturnType<typeof localSupabase>;
    // Need service key from fixture's env; fallback to discovering via localSupabase failed, use fixture's supabaseUrl/keys
    // But we need serviceRoleKey — try to get from process env if not in fixture
    const maybe = (() => {
      try {
        return localSupabase();
      } catch {
        return null;
      }
    })();
    if (maybe) env = maybe;
    else throw new Error("cannot resolve Supabase env for isolation check");
  }
  const adminClient = createClient(env.supabaseUrl, env.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await adminClient.auth.admin.createUser({
    email: otherEmail,
    password: otherPassword,
    email_confirm: true,
    user_metadata: { name: "Other" },
  });
  if (error || !data.user) throw new Error(`isolation: createUser failed ${error?.message}`);
  const otherUserId = data.user.id;
  const otherWs = `other-${fixture.workspaceId}`;
  const admin = postgres(env.databaseUrl, { max: 1 });
  let isolated = false;
  try {
    await admin`INSERT INTO workspaces (id, name) VALUES (${otherWs}, 'Other')`;
    await admin`INSERT INTO profiles (id, name) VALUES (${otherUserId}, 'Other') ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`;
    await admin`INSERT INTO memberships (workspace_id, user_id, role) VALUES (${otherWs}, ${otherUserId}, 'member')`;
    const anonClient = createClient(env.supabaseUrl, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const login = await anonClient.auth.signInWithPassword({ email: otherEmail, password: otherPassword });
    const token = login.data.session?.access_token;
    if (!token) throw new Error("isolation: no token");
    const resp = await fetch(`http://localhost:${serverPort}/ask/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ question: "What is the go-live for Alpha?" }),
    });
    const body = (await resp.json()) as { kind: string };
    isolated = body.kind === "abstained" || body.kind === "clarification";
  } finally {
    try {
      await admin`DELETE FROM workspaces WHERE id = ${otherWs}`;
      await admin`DELETE FROM auth.users WHERE id = ${otherUserId}`;
      await admin`DELETE FROM profiles WHERE id = ${otherUserId}`;
    } catch (_e) {
      void _e;
    }
    await admin.end().catch(() => {});
    await adminClient.auth.admin.deleteUser(otherUserId).catch(() => {});
  }
  return isolated;
}
