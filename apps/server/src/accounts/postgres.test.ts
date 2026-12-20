import { randomBytes, randomUUID } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AuthIdentity } from "../auth/verify.js";
import { localSupabase } from "../db/local.js";
import { createPostgresRepo, type PostgresRepo } from "../db/postgres.js";
import { createPostgresAccountStore } from "./postgres.js";
import { AccountError, type AccountStore } from "./store.js";

vi.setConfig({ testTimeout: 30_000 });

/** The suite needs local Supabase Auth (`auth.users` with confirmation) and the invitations table. */
async function probe(): Promise<string | null> {
  let databaseUrl: string;
  try {
    databaseUrl = localSupabase().databaseUrl;
  } catch {
    return null;
  }
  const sql = postgres(databaseUrl, { connect_timeout: 5, max: 1 });
  try {
    const [row] = await sql`
      SELECT to_regclass('public.workspace_invitations') AS invitations,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'auth'
          AND table_name = 'users' AND column_name = 'email_confirmed_at') AS auth`;
    return row?.["invitations"] && row["auth"] ? databaseUrl : null;
  } catch {
    return null;
  } finally {
    await sql.end();
  }
}

const DATABASE_URL = await probe();

describe.runIf(DATABASE_URL === null)("PostgresAccountStore (skipped)", () => {
  it("needs local Supabase with the invitations migration", () => {
    console.warn("[accounts] skipping: local Supabase is not reachable (`pnpm db:start`, `pnpm db:reset`)");
  });
});

describe.runIf(DATABASE_URL !== null)("PostgresAccountStore", () => {
  let repo: PostgresRepo;
  let admin: Sql;
  let store: AccountStore;
  const users: string[] = [];

  beforeAll(() => {
    repo = createPostgresRepo(DATABASE_URL!);
    admin = postgres(DATABASE_URL!, { max: 1 });
    store = createPostgresAccountStore(repo);
  });

  afterAll(async () => {
    if (users.length) {
      await admin`DELETE FROM workspaces WHERE id IN (
        SELECT workspace_id FROM memberships WHERE user_id = ANY(${users}))`;
      await admin`DELETE FROM auth.users WHERE id::text = ANY(${users})`;
    }
    await admin.end();
    await repo.close();
  });

  /** A confirmed auth user; its profile cascades with it. */
  async function account(tag: string): Promise<AuthIdentity> {
    const userId = randomUUID();
    const email = `${tag}-${userId}@example.org`;
    await admin`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (${userId}, ${email}, now())`;
    users.push(userId);
    return { userId, name: tag, email };
  }

  const code = (p: Promise<unknown>) =>
    p.then(() => "ok", (e: unknown) => (e instanceof AccountError ? e.code : String(e)));

  it("creates exactly one workspace per account, even under concurrent submissions", async () => {
    const ada = await account("ada");
    expect((await store.me(ada)).workspace).toBeNull();
    const results = await Promise.all(
      [1, 2, 3].map(() => store.createWorkspace(ada, { displayName: "Ada", organisationName: "Acme" })),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.me.workspace?.id)).size).toBe(1);
    const me = await store.me(ada);
    expect(me).toMatchObject({ displayName: "Ada", workspace: { name: "Acme", role: "owner" } });
  });

  it("redeems an invitation once, only for the invited confirmed email, never as an owner", async () => {
    const ada = await account("owner");
    const bob = await account("bob");
    const eve = await account("eve");
    await store.createWorkspace(ada, { displayName: "Ada", organisationName: "Acme" });

    const old = randomBytes(32).toString("hex");
    const digest = randomBytes(32).toString("hex");
    await store.issueInvite(ada.userId, bob.email!, old);
    await store.issueInvite(ada.userId, bob.email!, digest);
    expect(await code(store.acceptInvite(bob, old, "Bob"))).toBe("invite_invalid");
    expect(await code(store.acceptInvite(eve, digest, "Eve"))).toBe("wrong_email");

    const attempts = await Promise.all([1, 2].map(() => code(store.acceptInvite(bob, digest, "Bob"))));
    expect(attempts.sort()).toEqual(["invite_invalid", "ok"]);
    expect((await store.me(bob)).workspace).toMatchObject({ name: "Acme", role: "member" });

    expect(await code(store.renameWorkspace(bob.userId, "Bob's"))).toBe("forbidden");
    expect(await code(store.issueInvite(bob.userId, eve.email!, digest))).toBe("forbidden");
    const team = await store.team(ada.userId);
    expect(team.members.map((m) => [m.displayName, m.role])).toEqual([
      ["Ada", "owner"],
      ["Bob", "member"],
    ]);
  });

  it("refuses expired invitations and accounts that already belong to an organisation", async () => {
    const ada = await account("owner2");
    const eve = await account("eve2");
    await store.createWorkspace(ada, { displayName: "Ada", organisationName: "Acme" });
    await store.createWorkspace(eve, { displayName: "Eve", organisationName: "Evil" });
    const digest = randomBytes(32).toString("hex");
    await store.issueInvite(ada.userId, eve.email!, digest);
    expect(await code(store.acceptInvite(eve, digest, "Eve"))).toBe("already_member");
    await admin`UPDATE workspace_invitations SET expires_at = now() WHERE token_hash = ${digest}`;
    expect(await code(store.acceptInvite(eve, digest, "Eve"))).toBe("invite_invalid");
  });
});
