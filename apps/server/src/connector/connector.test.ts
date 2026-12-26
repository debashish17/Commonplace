import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "@colyseus/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CONNECTOR_WRITES, connectorReturnAllowed } from "@office/shared";
import "../room/testRoom.js"; // keeps the server's process messages from the test runner
import { personLookup } from "../access/supabase.js";
import { clientId, demo, office, seeded, sql } from "../access/testDb.js";
import { hashEmbedder } from "../ask/embed.js";
import { memoryChat } from "../chat/store.js";
import { createServer } from "../server.js";
import type { ConnectorOptions } from "./http.js";

/**
 * M12 against the local database: Commonplace as a connector in Claude, over MCP as Claude speaks
 * it. The sign-in is played (verify), the rest is real: the database's rules for connectors, the
 * tools, the audit. The OAuth flow itself is Supabase's (checked by hand, docs/rethink/DEPLOY.md).
 */
describe("where a connector may send a sign-in back to", () => {
  it("takes Claude's and ChatGPT's addresses, and this computer only in development", () => {
    expect(connectorReturnAllowed("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(connectorReturnAllowed("https://chatgpt.com/connector_platform_oauth_redirect")).toBe(true);
    expect(connectorReturnAllowed("https://claude.ai.evil.example/cb")).toBe(false);
    expect(connectorReturnAllowed("http://claude.ai/cb")).toBe(false);
    expect(connectorReturnAllowed("http://localhost:6274/oauth/callback")).toBe(false);
    expect(connectorReturnAllowed("http://localhost:6274/oauth/callback", true)).toBe(true);
    expect(connectorReturnAllowed("not an address", true)).toBe(false);
  });
});

describe.runIf(seeded)("Commonplace as a connector (seeded demo office)", () => {
  let server: Server;
  let base = "";
  let claude = "";
  const posted: { channel: string; text: string; via: string }[] = [];
  const changed: string[] = [];
  const chat = memoryChat();

  beforeAll(async () => {
    [{ id: claude }] = await sql!`insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method)
      values (${randomUUID()}, 'dynamic', 'https://claude.ai/api/mcp/auth_callback', 'authorization_code,refresh_token', 'Claude', 'public', 'none') returning id`;
    // A token here is "<person>" (the app's own sign-in) or "<person> via" (one given to Claude).
    const verify: ConnectorOptions["verify"] = async (token) => {
      const [who, via] = token.split(" ");
      if (!demo[who]) throw new Error("no");
      return { userId: demo[who].id, ...(via && { clientId: claude }) };
    };
    server = createServer({
      origins: ["http://office.test"],
      connector: {
        sql: sql!, embedder: hashEmbedder(), today: () => "2026-12-24", verify, person: personLookup(sql!), supabaseUrl: "http://supabase.test",
        whosIn: () => [{ name: "Theo Grant", where: "Acme room", inCall: null }],
        callLive: () => true,
        post: async (_office, from, channel, text, via) => {
          posted.push({ channel, text, via });
          await chat.add({ id: randomUUID(), channel, fromUserId: from.userId, fromName: from.name, text, at: Date.now(), via });
          return { id: "m", channel, fromUserId: from.userId, fromName: from.name, text, at: Date.now(), via };
        },
        changed: (o) => changed.push(o),
      },
    });
    await server.listen(0);
    base = `http://127.0.0.1:${(server.transport as unknown as { server: { address(): { port: number } } }).server.address().port}`;
  });
  afterAll(async () => {
    await server?.gracefullyShutdown(false);
    if (sql) {
      await sql`update public.office_settings set connectors = false where office_id = ${office}`;
      await sql`delete from public.tasks where title = 'Send Acme the launch checklist'`;
      await sql`delete from public.changes where via is not null`;
      await sql`delete from public.meeting_drafts where call_id = 'connector-test'`;
      await sql`delete from public.connector_calls where office_id = ${office}`;
      await sql`delete from auth.oauth_clients where id = ${claude}`;
    }
    await sql?.end();
  });

  const switchTo = (on: boolean) => sql!`update public.office_settings set connectors = ${on} where office_id = ${office}`;
  const connect = async (token: string) => {
    const c = new Client({ name: "test", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return c;
  };
  const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
    const r = (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { refused: Boolean(r.isError), text: r.content[0].text, json: () => JSON.parse(r.content[0].text) };
  };

  it("says where to sign in, and lets in only a sign-in given to a connector", async () => {
    const meta = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
    expect(meta).toEqual({ resource: `${base}/mcp`, authorization_servers: ["http://supabase.test/auth/v1"], bearer_methods_supported: ["header"], resource_name: "Commonplace" });
    const post = (token?: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token && { authorization: `Bearer ${token}` }) }, body: "{}" });
    const none = await post();
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toContain(`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`);
    expect((await post("nobody via")).status).toBe(401);
    // The app's own sign-in is not a connector's: the database's rules for connectors would not hold for it.
    expect((await post("member")).status).toBe(401);
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
  });

  it("is off until an admin turns it on, and never for a guest", async () => {
    await switchTo(false);
    const priya = await connect("member via");
    const tools = (await priya.listTools()).tools;
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(["search", "get_transcript", "follow_meeting", "get_document", "decide_change", "post_message"]));
    // Claude and ChatGPT ask before each tool that changes something.
    expect(tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name).sort()).toEqual([...CONNECTOR_WRITES].sort());
    const off = await call(priya, "list_clients");
    expect(off).toMatchObject({ refused: true });
    expect(off.text).toMatch(/Connectors are off for your office: an admin can turn them on/);
    await switchTo(true);
    expect((await call(priya, "list_clients")).json().map((c: { name: string }) => c.name)).toEqual(["Acme Co", "Initech"]);
    expect((await call(await connect("guest via"), "list_clients")).text).toBe("Guests do not use connectors.");
  });

  it("an admin through a connector is no admin: the rules are the database's, so the API is held too", async () => {
    await switchTo(true);
    const claims = (who: string, via: boolean) => JSON.stringify({ sub: demo[who].id, role: "authenticated", ...(via && { client_id: claude }) });
    const ask = async (who: string, via: boolean) => {
      let out: Record<string, unknown> = {};
      await sql!.begin(async (tx) => {
        await tx`select set_config('request.jwt.claims', ${claims(who, via)}, true)`;
        await tx`set local role authenticated`;
        [out] = await tx`select public.is_admin() as admin, public.my_role() as role, public.can_change_important(${await clientId("Acme Co")}) as important,
          (select count(*)::int from public.clients) as clients, public.connector_name() as via`;
        throw new Error("rollback");
      }).catch(() => undefined);
      return out;
    };
    expect(await ask("admin", false)).toEqual({ admin: true, role: "admin", important: true, clients: 3, via: null });
    // Maya sees what a member on her teams sees (Globex, whose team she is on, too), and approves nothing important.
    expect(await ask("admin", true)).toEqual({ admin: false, role: "member", important: false, clients: 3, via: "Claude" });
    expect(await ask("lead", true)).toMatchObject({ important: false, role: "member" });
    await switchTo(false);
    expect(await ask("lead", true)).toMatchObject({ role: null, clients: 0 });
  });

  it("reads as the person: their clients, search, meetings and transcripts only where they may", async () => {
    await switchTo(true);
    const priya = await connect("member via");
    const acme = (await call(priya, "get_client", { client: "Acme" })).json();
    expect(acme.client).toBe("Acme Co");
    expect(acme.records.map((r: { kind: string }) => r.kind)).toEqual(expect.arrayContaining(["client", "task", "promise", "change"]));
    expect(acme.records.every((r: { id: string }) => /^[0-9a-f-]{36}$/.test(r.id))).toBe(true);
    expect(await call(priya, "get_client", { client: "Globex" })).toMatchObject({ refused: true, text: 'No client you may see is called "Globex". Yours: Acme Co, Initech.' });
    const found = (await call(priya, "search", { query: "launch plan" })).json();
    expect(found.some((r: { title: string }) => /Acme/.test(r.title))).toBe(true);
    expect(JSON.stringify(found)).not.toMatch(/Globex/);
    expect((await call(priya, "whos_here")).json()).toEqual([{ name: "Theo Grant", where: "Acme room", inCall: null }]);
    expect((await call(priya, "get_meeting", { meeting_id: "nope" })).refused).toBe(true);

    const meeting = await sql!.begin(async (tx) => {
      const [m] = await tx`insert into public.meetings (office_id, call_id, started_at, ended_at, attendees) values (${office}, 'connector-test', now() - interval '1 hour', now(), ${[demo.lead.id]}::uuid[]) returning id`;
      await tx`insert into public.meeting_transcripts (meeting_id, lines) values (${m.id}, ${tx.json([{ speaker: "Theo Grant", text: "Globex is nervous.", at: 0 }])})`;
      await tx`insert into public.meeting_summaries (meeting_id, text) values (${m.id}, 'A word on Globex.')`;
      return m.id as string;
    });
    try {
      expect((await call(await connect("lead via"), "get_transcript", { meeting_id: meeting })).json()).toEqual({ meeting, lines: ["Theo Grant: Globex is nervous."] });
      // Priya was not there.
      expect((await call(priya, "get_transcript", { meeting_id: meeting })).refused).toBe(true);
    } finally {
      await sql!`delete from public.meetings where id = ${meeting}`;
    }
  });

  it("follows a business meeting live only for those in it", async () => {
    await switchTo(true);
    const draft = randomUUID();
    await sql!`insert into public.meeting_drafts (id, office_id, call_id, zone_id, started_at, attendees) values (${draft}, ${office}, 'connector-test', 'acme_room', now(), ${[demo.lead.id]}::text[])`;
    for (const [n, text] of ["Hello", "The launch is on track"].entries()) {
      await sql!`insert into public.meeting_draft_lines (draft_id, n, speaker_id, speaker, text, at) values (${draft}, ${n}, ${demo.lead.id}, 'Theo Grant', ${text}, now())`;
    }
    const theo = await connect("lead via");
    expect((await call(theo, "follow_meeting")).json()).toMatchObject({ room: "acme_room", live: true, lines: ["Theo Grant: Hello", "Theo Grant: The launch is on track"], next: 2 });
    expect((await call(theo, "follow_meeting", { after: 1 })).json()).toMatchObject({ lines: ["Theo Grant: The launch is on track"], next: 2 });
    expect(await call(await connect("member via"), "follow_meeting")).toMatchObject({ refused: true, text: "You are in no business meeting now. Personal calls are never written down." });
  });

  it("proposes and approves everyday changes, marked as through Claude, and never an important one", async () => {
    await switchTo(true);
    const priya = await connect("member via");
    const proposed = await call(priya, "propose_change", { target: "task", action: "create", client: "Acme", fields: { title: "Send Acme the launch checklist", owner: "me" }, summary: "Add a task to send Acme the launch checklist" });
    expect(proposed.json()).toMatchObject({ status: "waiting for approval" });
    const [ch] = await sql!`select id, kind, via, source, quote from public.changes where summary = 'Add a task to send Acme the launch checklist'`;
    expect(ch).toMatchObject({ kind: "everyday", via: "Claude", source: "ai", quote: "Priya Shah, in Claude: Add a task to send Acme the launch checklist" });
    expect(changed).toContain(office);

    const approvals = (await call(await connect("admin via"), "list_approvals")).json();
    const important = approvals.find((a: { kind: string }) => a.kind === "important");
    expect(important.youMayDecide).toMatch(/^not from here/);
    // Maya may approve it in the app; not through Claude.
    expect(await call(await connect("admin via"), "decide_change", { change_id: important.id, approve: true })).toMatchObject({ refused: true, text: "Important changes are approved in Commonplace itself, not through a connector." });
    expect((await sql!`select status from public.changes where id = ${important.id}`)[0].status).toBe("pending");

    expect((await call(await connect("lead via"), "decide_change", { change_id: ch.id, approve: true })).json()).toMatchObject({ status: "approved" });
    expect((await sql!`select status, decided_via from public.changes where id = ${ch.id}`)[0]).toEqual({ status: "approved", decided_via: "Claude" });
    expect((await sql!`select count(*)::int as n from public.tasks where title = 'Send Acme the launch checklist'`)[0].n).toBe(1);
  });

  it("writes in the chat as the person, marked, only where they may, and keeps a record of every call", async () => {
    await switchTo(true);
    const priya = await connect("member via");
    expect((await call(priya, "post_message", { channel: "office", text: "On my way" })).json()).toMatchObject({ sent: true, shownAs: "Priya Shah (via Claude)" });
    expect((await call(priya, "post_message", { channel: "Theo", text: "Got a minute?" })).json()).toMatchObject({ sent: true });
    expect(posted.slice(-2)).toEqual([
      { channel: "office", text: "On my way", via: "Claude" },
      { channel: `dm:${[demo.member.id, demo.lead.id].sort().join("|")}`, text: "Got a minute?", via: "Claude" },
    ]);
    expect((await call(priya, "post_message", { channel: "Nobody", text: "Hi" })).refused).toBe(true);
    const audit = await sql!`select connector, tool, ok from public.connector_calls where person_id = ${demo.member.id} and tool = 'post_message' order by id`;
    expect(audit.map((a) => [a.connector, a.ok])).toEqual([["Claude", true], ["Claude", true], ["Claude", false]]);
    // Priya reads her own calls, never Theo's; nobody writes them but the server.
    const theirs = await sql!.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: demo.member.id, role: "authenticated" })}, true)`;
      await tx`set local role authenticated`;
      const seen = await tx`select distinct person_id from public.connector_calls`;
      const wrote = await tx.savepoint((s) => s`insert into public.connector_calls (office_id, person_id, connector, tool, ok) values (${office}, ${demo.member.id}, 'x', 'x', true)`).then(() => true, () => false);
      return { seen: seen.map((r) => r.person_id), wrote };
    });
    expect(theirs).toEqual({ seen: [demo.member.id], wrote: false });
  });
});
