import { randomUUID } from "node:crypto";
import type { AuthClaims } from "@office/shared";
import postgres, { type Sql } from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import { localSupabase } from "../db/local.js";
import { createPostgresRepo } from "../db/postgres.js";
import { createPostgresMemoryStore } from "../memory/postgres.js";
import { startIndexingPoller } from "./poller.js";
import { SqlJobBackend } from "./sql.js";

vi.setConfig({ testTimeout: 30_000 });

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

describe.runIf(DATABASE_URL === null)("Indexing poller (skipped)", () => {
  it("needs local Supabase", () => {
    console.warn("[poller] skipping: local Supabase is not reachable (`pnpm db:start`)");
  });
});

describe.runIf(DATABASE_URL !== null)("Indexing poller production wiring", () => {
  let admin: Sql;
  const workspaces: string[] = [];

  afterAll(async () => {
    await admin?.end();
  });

  it("starts under the V2 gate and carries an approved change to FTS evidence", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const store = createPostgresMemoryStore(repo);
    const workspaceId = `poller-${randomUUID()}`;
    const userId = randomUUID();
    const meetingId = randomUUID();
    await admin`INSERT INTO workspaces (id, name) VALUES (${workspaceId}, 'poller')`;
    await admin`INSERT INTO memberships (workspace_id, user_id, role)
      VALUES (${workspaceId}, ${userId}, 'member')`;
    await admin`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions)
      VALUES (${meetingId}, ${workspaceId}, 'z', ${Date.now()}, 'Maya: The quadrant refresh deadline is Thursday.', 'Done.', '[]')`;
    workspaces.push(workspaceId);
    const claims: AuthClaims = { userId, name: "poller", workspaceId };
    const deps = {
      repo,
      indexing: { backend },
      memory: store,
      v2Enabled: true,
    } as never;
    const poller = startIndexingPoller(deps, 200);
    try {
      // No job yet: poller stays idle.
      expect(await backend.list(workspaceId)).toEqual([]);
      await backend.enqueue(workspaceId, {
        id: randomUUID(),
        sourceType: "meeting",
        sourceId: meetingId,
        revision: 1,
        contentHash: "h-poller",
        modelKey: "fake-1",
      });
      let status = "";
      for (let i = 0; i < 50; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        status = (await backend.list(workspaceId))[0]?.status ?? "";
        if (status === "done") break;
      }
      expect(status).toBe("done");
      const hits = await store.searchFts!(claims, "quadrant refresh", 10);
      expect(hits.some((h) => h.sourceId === meetingId)).toBe(true);
      // Idempotent: a second drain by the still-running poller is a no-op.
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect((await backend.list(workspaceId))[0]?.status).toBe("done");
    } finally {
      poller.stop();
      await repo.close();
      await admin`DELETE FROM indexing_sources WHERE workspace_id = ANY(${workspaces})`;
      await admin`DELETE FROM workspaces WHERE id = ANY(${workspaces})`;
      workspaces.length = 0;
    }
  }, 30_000);
});
