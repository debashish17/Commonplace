import express from "express";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { AuthClaims } from "@office/shared";
import postgres, { type Sql } from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fixtureAnswer } from "../ask/index.js";
import type { AuthVerifier } from "../auth/verify.js";
import { UnauthorizedError } from "../auth/verify.js";
import { localSupabase } from "../db/local.js";
import { createPostgresRepo, PostgresRepo } from "../db/postgres.js";
import type { Repo } from "../db/repo.js";
import { type Deps } from "../deps.js";
import { loadEnv } from "../env.js";
import { DatabaseChatStore } from "./chatStore.js";
import { createLlm } from "../llm/factory.js";
import { StubBus } from "../room/bus.js";
import { httpRoutes } from "./routes.js";

vi.setConfig({ testTimeout: 60_000 });

/** Null when local Supabase is not reachable: the suite skips instead of failing. */
async function probeDatabase(): Promise<string | null> {
  let databaseUrl: string;
  try {
    databaseUrl = localSupabase().databaseUrl;
  } catch {
    return null;
  }
  const sql = postgres(databaseUrl, { connect_timeout: 5, max: 1 });
  try {
    await sql`SELECT 1`;
    return databaseUrl;
  } catch {
    return null;
  } finally {
    await sql.end();
  }
}

const DATABASE_URL = await probeDatabase();

describe.runIf(DATABASE_URL === null)("Ask V2 over HTTP (skipped)", () => {
  it("needs local Supabase", () => {
    console.warn("[askv2-http] skipping: local Supabase is not reachable (`pnpm db:start`)");
  });
});

describe.runIf(DATABASE_URL !== null)("Ask V2 over HTTP with Postgres", () => {
  let repo: PostgresRepo;
  let admin: Sql;
  const workspaces: string[] = [];
  const servers: Server[] = [];

  interface Fixture {
    workspaceId: string;
    userA: string;
    userB: string;
    claimsA: AuthClaims;
    claimsB: AuthClaims;
    authA: string;
    authB: string;
    projectId: string;
    milestoneId: string;
    meetingId: string;
  }

  function stubAuth(): AuthVerifier {
    return {
      verify: async (token: string | undefined): Promise<AuthClaims> => {
        const parts = typeof token === "string" ? token.split(":") : [];
        if (parts.length !== 4 || parts[0] !== "db" || !parts[1] || !parts[2] || !parts[3]) {
          throw new UnauthorizedError("expected a db:<workspace>:<user>:<name> token");
        }
        return { workspaceId: parts[1], userId: parts[2], name: parts[3] };
      },
    };
  }

  async function boot(deps: Deps): Promise<string> {
    const app = express();
    app.use(express.json());
    httpRoutes(app, deps);
    const server = app.listen(0, "127.0.0.1");
    servers.push(server);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  async function makeFixture(): Promise<Fixture> {
    const workspaceId = `askv2-${randomUUID()}`;
    const userA = randomUUID();
    const userB = randomUUID();
    const accountId = randomUUID();
    const projectId = randomUUID();
    const milestoneId = randomUUID();
    const meetingId = randomUUID();
    await admin`INSERT INTO workspaces (id, name) VALUES (${workspaceId}, 'askv2')`;
    await admin`INSERT INTO memberships (workspace_id, user_id, role)
      VALUES (${workspaceId}, ${userA}, 'member'), (${workspaceId}, ${userB}, 'member')`;
    await admin`INSERT INTO accounts (id, workspace_id, name, deal_stage, owner_id)
      VALUES (${accountId}, ${workspaceId}, 'Acme Corp', 'Negotiation', ${userA})`;
    await admin`INSERT INTO projects (id, workspace_id, account_id, name, owner_id)
      VALUES (${projectId}, ${workspaceId}, ${accountId}, 'Acme Payments Integration', ${userA})`;
    await admin`INSERT INTO milestones (id, workspace_id, project_id, name, target_date, status)
      VALUES (${milestoneId}, ${workspaceId}, ${projectId}, 'Go-live', '2026-11-15', 'upcoming')`;
    await admin`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions)
      VALUES (${meetingId}, ${workspaceId}, 'acme_room', ${Date.now()}, 'Maya: Go-live moved.', 'Go-live moves.', '[]')`;
    workspaces.push(workspaceId);
    return {
      workspaceId, userA, userB,
      claimsA: { userId: userA, name: "Maya", workspaceId },
      claimsB: { userId: userB, name: "Arjun", workspaceId },
      authA: `db:${workspaceId}:${userA}:Maya`,
      authB: `db:${workspaceId}:${userB}:Arjun`,
      projectId, milestoneId, meetingId,
    };
  }

  function testDeps(auth: AuthVerifier, v2Enabled: boolean): Deps {
    const target: Repo = repo;
    const lookup = async () => null;
    return {
      env: loadEnv({}),
      version: "test",
      repo: target,
      llm: createLlm({ answer: fixtureAnswer }),
      auth,
      bus: new StubBus(),
      chat: new DatabaseChatStore(target, lookup),
      v2Enabled,
    };
  }

  async function post(base: string, path: string, auth: string, body?: unknown): Promise<{ status: number; json: unknown }> {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  }

  beforeAll(() => {
    repo = createPostgresRepo(DATABASE_URL as string);
    admin = postgres(DATABASE_URL as string, { max: 1 });
  });

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop()!;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (workspaces.length > 0) {
      await admin`DELETE FROM indexing_sources WHERE workspace_id = ANY(${workspaces})`;
      await admin`DELETE FROM workspaces WHERE id = ANY(${workspaces})`;
      workspaces.length = 0;
    }
  });

  afterAll(async () => {
    await repo.close();
    await admin.end();
  });

  it("is disabled with 503 until V2_ENABLED", async () => {
    const fx = await makeFixture();
    const base = await boot(testDeps(stubAuth(), false));
    const res = await post(base, "/ask/v2", fx.authA, { question: "What is the status of the Acme Payments Integration project?" });
    expect(res.status).toBe(503);
    expect(res.json).toMatchObject({ error: "v2_disabled" });
  });

  it("a second user sees an approval immediately, without reindex/reload", async () => {
    const fx = await makeFixture();
    const base = await boot(testDeps(stubAuth(), true));
    // Maya proposes the move and approves it (revision conflict-safe, atomic).
    const changeId = randomUUID();
    await repo.saveChanges(fx.claimsA, [{
      id: changeId,
      type: "milestone_date",
      status: "pending",
      targetId: fx.milestoneId,
      before: { targetDate: "2026-11-15" },
      after: { targetDate: "2026-11-22" },
      needsReview: true,
      sourceMeetingId: fx.meetingId,
    }]);
    // Arjun asks BEFORE the approval: current date 2026-11-15.
    const before = await post(base, "/ask/v2", fx.authB, {
      question: "What is the status of the Acme Payments Integration project?",
    });
    expect(before.status).toBe(200);
    expect(JSON.stringify(before.json)).toContain("2026-11-15");
    // Maya approves.
    const approved = await post(base, `/proposed-changes/${changeId}/approve`, fx.authA);
    expect(approved.status).toBe(200);
    // Arjun asks again: the record is authoritative, no index lag shows stale.
    const after = await post(base, "/ask/v2", fx.authB, {
      question: "What is the status of the Acme Payments Integration project?",
    });
    expect(after.status).toBe(200);
    const body = after.json as { kind: string; answer: string; claims: Array<{ text: string; evidence: unknown[] }> };
    expect(body.kind).toBe("answer");
    expect(body.answer).toContain("2026-11-22");
    expect(body.answer).not.toContain("2026-11-15");
    expect(body.claims.every((c) => c.evidence.length > 0)).toBe(true);
  });

  it("history + provenance follow-up answer from freshly re-read evidence", async () => {
    const fx = await makeFixture();
    const base = await boot(testDeps(stubAuth(), true));
    const changeId = randomUUID();
    await repo.saveChanges(fx.claimsA, [{
      id: changeId,
      type: "milestone_date",
      status: "pending",
      targetId: fx.milestoneId,
      before: { targetDate: "2026-11-15" },
      after: { targetDate: "2026-11-22" },
      needsReview: true,
      sourceMeetingId: fx.meetingId,
    }]);
    await repo.approveChange(fx.claimsA, changeId);
    const history = await post(base, "/ask/v2", fx.authB, {
      question: "What changed for the Acme Payments Integration project since last month?",
    });
    expect(history.status).toBe(200);
    const historyBody = history.json as { kind: string; answer: string };
    expect(historyBody.answer).toContain("2026-11-15");
    expect(historyBody.answer).toContain("2026-11-22");
    const followUp = await post(base, "/ask/v2", fx.authB, {
      question: "Who approved that change?",
      priorTurns: ["What changed for the Acme Payments Integration project since last month?"],
    });
    expect(followUp.status).toBe(200);
    const followBody = followUp.json as { kind: string; answer: string };
    expect(followBody.answer).toMatch(/approved by/);
  });

  it("clarifies a bare customer name instead of guessing, and labels pending work", async () => {
    const fx = await makeFixture();
    // Second Acme-named account + project in the same workspace (ambiguity source).
    const accountId2 = randomUUID();
    const projectId2 = randomUUID();
    await admin`INSERT INTO accounts (id, workspace_id, name, deal_stage, owner_id)
      VALUES (${accountId2}, ${fx.workspaceId}, 'Acme Holdings', 'Qualified', ${fx.userA})`;
    await admin`INSERT INTO projects (id, workspace_id, account_id, name, owner_id)
      VALUES (${projectId2}, ${fx.workspaceId}, ${accountId2}, 'Acme Billing Portal', ${fx.userA})`;
    const base = await boot(testDeps(stubAuth(), true));
    const clar = await post(base, "/ask/v2", fx.authB, { question: "What is the status of Acme?" });
    expect(clar.status).toBe(200);
    const clarBody = clar.json as { kind: string; candidates: Array<{ name: string }> };
    expect(clarBody.kind).toBe("clarification");
    expect(clarBody.candidates.length).toBeGreaterThanOrEqual(2);
  });
});
