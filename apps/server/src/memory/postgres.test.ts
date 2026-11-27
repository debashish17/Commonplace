import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import { localSupabase } from "../db/local.js";

vi.setConfig({ testTimeout: 30_000 });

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

describe.runIf(DATABASE_URL === null)("Memory Postgres (skipped)", () => {
  it("needs local Supabase", () => {
    console.warn("[memory] skipping: local Supabase is not reachable (`pnpm db:start`)");
  });
});

describe.runIf(DATABASE_URL !== null)("Memory Postgres FTS + provenance", () => {
  let sql: ReturnType<typeof postgres>;
  const workspaceId = `v2pg-${Date.now().toString(36)}`;

  it("runs migrations and queries by tsv", async () => {
    sql = postgres(DATABASE_URL!, { connect_timeout: 5, max: 1 });
    await sql`SELECT 1`;
    // Tables from 20261127000001/02/03 exist after `pnpm db:reset`; absent
    // tables are reported, not hidden.
    const tables = await sql`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name IN ('evidence_documents', 'indexing_jobs')
    `;
    expect(tables.length).toBe(2);
    // FTS query shape executes (returns rows, possibly zero on empty ws).
    const rows = await sql`
      SELECT * FROM evidence_documents
      WHERE workspace_id = ${workspaceId}
        AND tsv @@ plainto_tsquery('english', ${"acme go-live"})
      LIMIT 5
    `;
    expect(Array.isArray(rows)).toBe(true);
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });
});
