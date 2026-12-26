import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "@colyseus/core";
import { DemoEntry, DemoFriends, DemoMine, type DemoKey } from "@office/shared";
import "../room/testRoom.js"; // keeps the server's process messages from the test runner
import { createServer } from "../server.js";
import type { Copy, DemoCopies } from "./copies.js";
import { demoDoor } from "./door.js";

/** The public demo over HTTP, as a browser asks for it. The copies themselves are tested with the database (access/offices.test.ts). */
const CODE = "abcdefgh23456789";
const copy: Copy = {
  office: "copy", code: CODE, startedAt: new Date("2026-12-25T10:00:00Z"), endsAt: new Date("2026-12-25T11:00:00Z"),
  people: [{ id: "maya", key: "admin", name: "Maya Patel" }, { id: "theo", key: "lead", name: "Theo Grant" }, { id: "sam", key: "guest", name: "Sam Rivera" }], // Priya was removed
};
const state = { full: false, here: new Set(["maya"]) };
const enterAs = (_: Copy, key: DemoKey) => (copy.people.some((p) => p.key === key) ? { email: `${key}.copy@demo.commonplace.test`, password: `${key}'s` } : null);
const copies = {
  open: async () => (state.full ? null : enterAs(copy, "admin")),
  of: async (id: string) => (copy.people.some((p) => p.id === id) ? copy : null),
  byCode: async (code: string) => (code === CODE ? copy : null),
  enterAs,
} as unknown as DemoCopies;

let server: Server;
let base = "";
const start = async (demo: boolean, proxies = 1): Promise<Server> => {
  const verify = async (token: string) => { if (token === "bad") throw new Error("no"); return { userId: token }; };
  const s = createServer({ origins: ["http://office.test", "https://office.example"], proxies, demo: demo ? demoDoor(copies, verify, () => state.here) : null });
  await s.listen(0);
  base = `http://127.0.0.1:${(s.transport as unknown as { server: { address(): { port: number } } }).server.address().port}`;
  return s;
};
beforeAll(async () => { server = await start(true); });
afterAll(async () => { await server.gracefullyShutdown(false); });

let visitor = 0;
/** Everybody has an address of their own, as behind a host's proxy. */
const ask = async (method: string, path: string, { body, token, from = `10.0.0.${(visitor += 1)}` }: { body?: unknown; token?: string; from?: string } = {}) => {
  const res = await fetch(base + path, { method, headers: { origin: "https://office.example", "x-forwarded-for": from, "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as { error?: string }, from: res.headers.get("access-control-allow-origin") };
};

describe("the demo's door", () => {
  it("says that there is a demo, and gives a visitor an account in a copy of their own", async () => {
    expect((await ask("GET", "/auth/config")).body).toEqual({ signIn: false, demo: true, people: false });
    const { status, body, from } = await ask("POST", "/demo");
    expect([status, from]).toEqual([200, "https://office.example"]);
    expect(DemoEntry.parse(body).email).toMatch(/^admin\./);
  });

  it("lets a page on another address ask, with a token", async () => {
    const res = await fetch(`${base}/demo`, { method: "OPTIONS", headers: { origin: "https://office.example", "access-control-request-method": "GET", "access-control-request-headers": "authorization,content-type" } });
    expect(res.ok).toBe(true);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://office.example");
    expect(res.headers.get("access-control-allow-headers")?.toLowerCase()).toMatch(/authorization/);
    expect(res.headers.get("access-control-allow-methods")).toMatch(/GET/);
  });

  it("tells somebody in it how long it lasts, who is in, and the code for a friend", async () => {
    const mine = DemoMine.parse((await ask("GET", "/demo", { token: "maya" })).body);
    expect(mine).toMatchObject({ code: CODE, endsAt: "2026-12-25T11:00:00.000Z" });
    expect(mine.people.map((p) => [p.key, p.here])).toEqual([["admin", true], ["lead", false], ["guest", false]]);
    expect((await ask("GET", "/demo", { token: "somebody of the team" })).status).toBe(410);
    expect((await ask("GET", "/demo", { token: "bad" })).status).toBe(401);
    expect((await ask("GET", "/demo")).status).toBe(410); // nobody
  });

  it("changes seats within the copy, but not to one that is taken or gone", async () => {
    const as = (person: string, token = "maya") => ask("POST", "/demo/as", { token, body: { person } });
    expect(DemoEntry.parse((await as("lead")).body).password).toBe("lead's");
    expect(await as("admin", "theo")).toMatchObject({ status: 409, body: { error: "somebody is here as Maya Patel already" } });
    expect((await as("member")).status).toBe(404);
    expect((await as("boss")).status).toBe(400);
    expect((await as("lead", "somebody of the team")).status).toBe(410);
  });

  it("opens to a friend by its link, without saying the code again", async () => {
    const shown = await ask("POST", "/demo/friends", { body: { code: CODE } });
    expect(DemoFriends.parse(shown.body).people).toHaveLength(3);
    expect(shown.body).not.toHaveProperty("code");
    expect(DemoEntry.parse((await ask("POST", "/demo/join", { body: { code: CODE, person: "guest" } })).body).email).toMatch(/^guest\./);
    expect((await ask("POST", "/demo/join", { body: { code: CODE, person: "admin" } })).status).toBe(409);
    expect(await ask("POST", "/demo/friends", { body: { code: "zzzzzzzzzzzzzzzz" } })).toMatchObject({ status: 410, body: { error: "this demo has ended" } });
    expect((await ask("POST", "/demo/friends", { body: { code: "../../etc" } })).status).toBe(400);
  });

  it("starts five for one address in ten minutes, and says so when all are taken", async () => {
    const from = "10.1.1.1";
    const tries = [];
    for (let i = 0; i < 6; i += 1) tries.push((await ask("POST", "/demo", { from })).status);
    expect(tries).toEqual([200, 200, 200, 200, 200, 429]);
    state.full = true;
    expect(await ask("POST", "/demo")).toMatchObject({ status: 503, body: { error: expect.stringMatching(/taken right now/) } });
    state.full = false;
  });

  it("counts visitors behind Fly, which puts the app's own address after theirs (TRUST_PROXY=2 in fly.toml)", async () => {
    const [open, address] = [server, base];
    const fly = await start(true, 2);
    /** The first address is whatever the visitor says it is. */
    const from = async (own: string, said: string) => (await ask("POST", "/demo", { from: `${said}, ${own}, 66.241.124.9` })).status;
    const tries = [];
    for (let i = 0; i < 6; i += 1) tries.push(await from("10.2.2.2", `1.2.3.${i}`));
    expect(tries).toEqual([200, 200, 200, 200, 200, 429]);
    expect(await from("10.2.2.3", "1.2.3.0")).toBe(200);
    await fly.gracefullyShutdown(false);
    [server, base] = [open, address];
  });

  it("answers a body it cannot read in a line of JSON, not with a page that shows the stack", async () => {
    const post = (body: string) => fetch(`${base}/demo/join`, { method: "POST", headers: { "content-type": "application/json" }, body });
    const broken = await post('{"code":');
    expect(broken.status).toBe(400);
    expect(await broken.json()).toEqual({ error: "that request could not be read" });
    const big = await post(JSON.stringify({ code: "x".repeat(200_000) }));
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: "that is too big to send" });
  });

  it("is shut on a server without it", async () => {
    const [open, address] = [server, base];
    const shut = await start(false);
    expect((await ask("GET", "/auth/config")).body).toMatchObject({ demo: false });
    for (const [method, path] of [["POST", "/demo"], ["GET", "/demo"], ["POST", "/demo/as"], ["POST", "/demo/friends"], ["POST", "/demo/join"], ["POST", "/auth/demo"]]) expect([path, (await ask(method, path, { body: method === "GET" ? undefined : {} })).status]).toEqual([path, 404]);
    await shut.gracefullyShutdown(false);
    [server, base] = [open, address];
  });
});
