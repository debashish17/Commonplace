import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { DEMO_ACCOUNT, OfficeRecords, WORKSPACE_ID } from "@office/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildDeps } from "../deps.js";
import { loadEnv } from "../env.js";
import { InMemoryRepo } from "../db/repo.js";
import { StubBus } from "../room/bus.js";
import { httpRoutes } from "./routes.js";

/** User-flow step 3: customers and projects a team adds itself, over dev auth and the in-memory repo. */

const servers: Server[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

async function boot() {
  const deps = buildDeps(loadEnv({}));
  deps.repo = new InMemoryRepo();
  const bus = new StubBus();
  deps.bus = bus;
  const app = express();
  app.use(express.json());
  httpRoutes(app, deps);
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown, token: string | null = "dev:Maya") => {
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
  return { call, bus };
}

describe("customers and projects", () => {
  it("adds a customer and a project under it, owned by the caller, and tells the room", async () => {
    const { call, bus } = await boot();
    const customer = await call("POST", "/accounts", { name: " Globex ", dealStage: "Prospect" });
    expect(customer.status).toBe(201);
    expect(customer.json).toMatchObject({ name: "Globex", dealStage: "Prospect", ownerId: "dev-maya" });

    const project = await call("POST", "/projects", { name: "Globex rollout", accountId: customer.json["id"] });
    expect(project.status).toBe(201);
    expect(project.json).toMatchObject({ name: "Globex rollout", accountId: customer.json["id"] });

    const records = OfficeRecords.parse((await call("GET", "/records")).json);
    expect(records.accounts.map((a) => a.name)).toEqual(["Acme Corp", "Globex"].sort());
    expect(records.projects.map((p) => p.name)).toContain("Globex rollout");
    expect(bus.calls).toEqual([
      { workspaceId: WORKSPACE_ID, kinds: ["records"] },
      { workspaceId: WORKSPACE_ID, kinds: ["records"] },
    ]);
  });

  it("refuses a name already used, ignoring case", async () => {
    const { call } = await boot();
    const again = await call("POST", "/accounts", { name: DEMO_ACCOUNT.name.toUpperCase(), dealStage: "Live" });
    expect(again.status).toBe(409);
    expect(again.json["error"]).toBe("duplicate_name");
  });

  it("refuses a project for a customer the workspace does not have", async () => {
    const { call } = await boot();
    const res = await call("POST", "/projects", { name: "Ghost", accountId: "00000000-0000-4000-8000-000000000000" });
    expect(res.status).toBe(404);
  });

  it("rejects bad bodies and client-chosen fields, and needs sign-in", async () => {
    const { call } = await boot();
    expect((await call("POST", "/accounts", { name: "", dealStage: "Live" })).status).toBe(400);
    expect((await call("POST", "/accounts", { name: "X", dealStage: "Live", ownerId: "arjun" })).status).toBe(400);
    expect((await call("POST", "/projects", { name: "Y", accountId: "not-a-uuid" })).status).toBe(400);
    expect((await call("GET", "/records", undefined, null)).status).toBe(401);
  });
});
