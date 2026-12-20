import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { InviteCreated, Me, Team, WORKSPACE_ID } from "@office/shared";
import { afterEach, describe, expect, it } from "vitest";
import { UnauthorizedError, type AuthVerifier } from "../auth/verify.js";
import { buildDeps } from "../deps.js";
import { loadEnv } from "../env.js";
import { httpRoutes } from "../http/routes.js";
import { UserRateLimiter } from "../http/rateLimit.js";
import { StubBus } from "../room/bus.js";
import { InMemoryAccountStore } from "./store.js";

const servers: Server[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

/** `test:<name>` is a verified identity with email `<name>@example.org`. */
const verifier: AuthVerifier = {
  verify: async () => {
    throw new UnauthorizedError("membership-requiring verify is not used by account routes");
  },
  verifyIdentity: async (token) => {
    const name = token?.startsWith("test:") ? token.slice(5) : "";
    if (!name) throw new UnauthorizedError("invalid token");
    return { userId: `u-${name}`, name, email: `${name}@example.org` };
  },
};

async function boot(mode: "verified" | "dev" = "verified", limiter?: UserRateLimiter) {
  const deps = buildDeps(
    loadEnv(mode === "dev" ? {} : { AUTH_MODE: "supabase", SUPABASE_URL: "https://example.supabase.co" }),
  );
  if (mode === "verified") {
    deps.auth = verifier;
    deps.accounts = new InMemoryAccountStore();
  }
  deps.bus = new StubBus();
  const app = express();
  app.use(express.json());
  httpRoutes(app, deps, limiter ? { limiter } : {});
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return async (method: string, path: string, token: string | null, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json().catch(() => null)) as Record<string, unknown> };
  };
}

describe("account routes", () => {
  it("requires a verified token", async () => {
    const call = await boot();
    expect((await call("GET", "/me", null)).status).toBe(401);
    expect((await call("GET", "/me", "forged")).status).toBe(401);
  });

  it("takes a new account from no workspace to owner, idempotently", async () => {
    const call = await boot();
    expect(Me.parse((await call("GET", "/me", "test:ada")).json).workspace).toBeNull();

    const created = await call("POST", "/workspaces", "test:ada", { displayName: "Ada", organisationName: "Acme" });
    expect(created.status).toBe(201);
    expect(Me.parse(created.json).workspace).toMatchObject({ name: "Acme", role: "owner" });

    const again = await call("POST", "/workspaces", "test:ada", { displayName: "Ada", organisationName: "Acme 2" });
    expect(again.status).toBe(200);
    expect(Me.parse(again.json).workspace?.name).toBe("Acme");
  });

  it("rejects bodies that try to choose a workspace or role", async () => {
    const call = await boot();
    const res = await call("POST", "/workspaces", "test:ada", {
      displayName: "Ada",
      organisationName: "Acme",
      role: "owner",
    });
    expect(res.status).toBe(400);
  });

  it("invites by link, binds it to the invited email, and keeps the secret out of the team view", async () => {
    const call = await boot();
    await call("POST", "/workspaces", "test:ada", { displayName: "Ada", organisationName: "Acme" });

    const issued = await call("POST", "/workspace/invites", "test:ada", { email: "Bob@Example.org" });
    expect(issued.status).toBe(201);
    const { token } = InviteCreated.parse(issued.json);

    const team = Team.parse((await call("GET", "/workspace/team", "test:ada")).json);
    expect(team.invites).toEqual([{ email: "bob@example.org", expiresAt: expect.any(String) }]);
    expect(JSON.stringify(team)).not.toContain(token);

    expect((await call("POST", "/invites/accept", "test:eve", { token, displayName: "Eve" })).status).toBe(403);
    const joined = await call("POST", "/invites/accept", "test:bob", { token, displayName: "Bob" });
    expect(joined.status).toBe(200);
    expect(Me.parse(joined.json).workspace).toMatchObject({ name: "Acme", role: "member" });
    expect((await call("POST", "/invites/accept", "test:bob", { token, displayName: "Bob" })).status).toBe(410);

    expect((await call("PATCH", "/workspace", "test:bob", { name: "Bob's" })).status).toBe(403);
    expect((await call("POST", "/workspace/invites", "test:bob", { email: "x@example.org" })).status).toBe(403);
    const renamed = await call("PATCH", "/workspace", "test:ada", { name: "Acme Ltd" });
    expect(renamed.json).toMatchObject({ name: "Acme Ltd", role: "owner" });
  });

  it("lets any member rename themselves, and the team sees the new name", async () => {
    const call = await boot();
    await call("POST", "/workspaces", "test:ada", { displayName: "Ada", organisationName: "Acme" });
    expect((await call("PATCH", "/me", "test:ada", { displayName: "  " })).status).toBe(400);
    const renamed = await call("PATCH", "/me", "test:ada", { displayName: "Ada Lovelace" });
    expect(renamed.status).toBe(200);
    expect(Me.parse(renamed.json)).toMatchObject({ displayName: "Ada Lovelace", workspace: { role: "owner" } });
    const team = Team.parse((await call("GET", "/workspace/team", "test:ada")).json);
    expect(team.members.map((m) => m.displayName)).toEqual(["Ada Lovelace"]);
  });

  it("answers 404 for team actions before onboarding", async () => {
    const call = await boot();
    expect((await call("GET", "/workspace/team", "test:ada")).status).toBe(404);
  });

  it("rate-limits per account", async () => {
    const call = await boot("verified", new UserRateLimiter({ max: 2, windowMs: 60_000 }));
    expect((await call("GET", "/me", "test:ada")).status).toBe(200);
    expect((await call("GET", "/me", "test:ada")).status).toBe(200);
    expect((await call("GET", "/me", "test:ada")).status).toBe(429);
    expect((await call("GET", "/me", "test:bob")).status).toBe(200);
  });

  it("in dev mode reports the demo workspace and refuses every account write", async () => {
    const call = await boot("dev");
    const me = Me.parse((await call("GET", "/me", "dev:Maya")).json);
    expect(me).toMatchObject({ displayName: "Maya", workspace: { id: WORKSPACE_ID, role: "member" } });
    const write = await call("POST", "/workspaces", "dev:Maya", { displayName: "Maya", organisationName: "Mine" });
    expect(write.status).toBe(403);
    expect((await call("POST", "/workspace/invites", "dev:Maya", { email: "a@example.org" })).status).toBe(403);
  });
});
