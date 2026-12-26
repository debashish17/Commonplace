import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type express from "express";
import { CONNECTOR_CALLS_PER_MINUTE, CONNECTOR_PATH, CONNECTOR_WRITES, ConnectorInput, type ConnectorTool } from "@office/shared";
import { asPerson, viaConnector } from "../access/asPerson.js";
import type { PersonLookup } from "../access/identity.js";
import { faultOf } from "../ask/pipeline.js";
import { RateLimit } from "../limits.js";
import { connectorTools, Refused, type ConnectorDeps, type Me } from "./tools.js";

export type ConnectorOptions = ConnectorDeps & {
  /** Checks a sign-in; a connector's carries its OAuth client id. */
  verify(token: string): Promise<{ userId: string; clientId?: string }>;
  person: PersonLookup;
  /** Supabase, whose OAuth server signs people in for connectors. */
  supabaseUrl: string;
  /** This server's address as the world sees it; else taken from each request. */
  publicUrl?: string;
};

/** What each tool is for, as Claude and ChatGPT read it when they choose one. */
const ABOUT: Record<ConnectorTool, { title: string; description: string }> = {
  search: { title: "Search the office", description: "Search the records you may see in Commonplace (clients, projects, milestones, tasks, promises, meeting notes, documents, the company brain), by meaning and by words. as_of: how things stood on a past day." },
  list_clients: { title: "List clients", description: "The clients you may see, with their status and contact." },
  get_client: { title: "Client overview", description: "One client: its projects, upcoming milestones, open tasks and promises, changes waiting for approval, recent meetings and timeline." },
  list_meetings: { title: "Recent meetings", description: "Recent meetings you may see, newest first, each with its summary and topics. Ids for get_meeting and get_transcript." },
  get_meeting: { title: "Meeting notes", description: "A meeting's summary, topics (by client) and who was there, and whether you may read its transcript." },
  get_transcript: { title: "Meeting transcript", description: "Everything said in a meeting, line by line. Only for those who were there, or who lead a client it was about." },
  whos_here: { title: "Who is in the office", description: "Who is in the office now, where they are, and who is in a call with whom. Nothing of what is said." },
  follow_meeting: { title: "Follow a meeting live", description: "The live transcript of the business meeting you are in (or have just left) while it runs. Call again with after = next for the lines since. Personal calls are never written down." },
  get_document: { title: "Read a document", description: "The text of a document uploaded to Commonplace, by id or name. A long one comes in parts: call again with from." },
  brain_page: { title: "Company brain page", description: "A page of the company brain (the office's wiki, kept from records and meetings), by title." },
  list_approvals: { title: "Changes waiting for approval", description: "Changes waiting for approval that you may see, and which of them you may decide here. Important changes are approved in Commonplace itself." },
  propose_change: { title: "Propose a change", description: "Propose adding or updating a task, milestone or promise. It waits in Approvals until somebody who may approve it does; nothing changes before. For update, give record_id; for create, the client (and for a task or milestone, the project)." },
  decide_change: { title: "Approve or reject a change", description: "Approve or reject an everyday change waiting for approval (see list_approvals). Approving applies it to the records. Important changes cannot be approved through a connector." },
  post_message: { title: "Write in the office chat", description: 'Write a chat message as you, marked as sent through this connector: to "office", to a room ("room:<room>"), or to a colleague by name.' },
};

const text = (value: unknown, isError = false) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 1) }], ...(isError && { isError }) });

/**
 * M12: Commonplace as a remote MCP server (QUESTIONNAIRE Q60-Q64). Each request carries a sign-in
 * Supabase's OAuth server gave to one connector for one person; the server says where to get one
 * (RFC 9728), and answers without keeping a session.
 */
export function connectorRoutes(app: express.Application, options: ConnectorOptions): void {
  const calls = new RateLimit(CONNECTOR_CALLS_PER_MINUTE, 60_000);
  const base = (req: express.Request) => options.publicUrl ?? `${req.protocol}://${req.get("host")}`;
  const metadataUrl = (req: express.Request) => `${base(req)}/.well-known/oauth-protected-resource${CONNECTOR_PATH}`;

  const metadata = (req: express.Request, res: express.Response) => {
    res.json({
      resource: `${base(req)}${CONNECTOR_PATH}`,
      authorization_servers: [`${options.supabaseUrl}/auth/v1`],
      bearer_methods_supported: ["header"],
      resource_name: "Commonplace",
    });
  };
  app.get("/.well-known/oauth-protected-resource", metadata);
  app.get(`/.well-known/oauth-protected-resource${CONNECTOR_PATH}`, metadata);

  const refuse = (req: express.Request, res: express.Response, status: number, error: string, description: string) => {
    res.status(status).header("WWW-Authenticate", `Bearer resource_metadata="${metadataUrl(req)}", error="${error}", error_description="${description}"`)
      .json({ jsonrpc: "2.0", error: { code: -32001, message: description }, id: null });
  };

  app.post(CONNECTOR_PATH, async (req, res) => {
    const token = req.header("Authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return refuse(req, res, 401, "invalid_request", "sign in to Commonplace");
    const signedIn = await options.verify(token).catch(() => null);
    // A sign-in of the app itself is not for connectors: the database's rules for them hang on the client id.
    if (!signedIn?.clientId) return refuse(req, res, 401, "invalid_token", "sign in to Commonplace again");
    if (!calls.allow(signedIn.userId)) return void res.status(429).json({ jsonrpc: "2.0", error: { code: -32000, message: "that is a lot at once: wait a minute" }, id: null });

    await viaConnector.run(signedIn.clientId, async () => {
      const me = await whoIsIt(options, signedIn.userId).catch((e: unknown) => {
        console.warn("[connector] could not look the person up:", faultOf(e));
        return null;
      });
      const server = new McpServer({ name: "commonplace", title: "Commonplace", version: "1.0.0" }, {
        instructions: "Commonplace is a client-services team's office: clients, projects, tasks, promises, meetings and a company brain. You act as the signed-in person and see only what they may. Cite the record ids you used. Changes you propose wait for approval in Commonplace.",
      });
      const tools = me && typeof me !== "string" ? connectorTools(options, me) : null;
      for (const name of Object.keys(ConnectorInput) as ConnectorTool[]) {
        const writes = CONNECTOR_WRITES.includes(name);
        server.registerTool(name, {
          ...ABOUT[name],
          inputSchema: ConnectorInput[name],
          annotations: { title: ABOUT[name].title, readOnlyHint: !writes, destructiveHint: name === "decide_change", idempotentHint: !writes, openWorldHint: false },
        }, async (args: unknown) => {
          if (!tools || typeof me === "string" || !me) return text(typeof me === "string" ? me : "Commonplace could not be reached just now: try again in a moment.", true);
          let ok = false;
          try {
            const out = await (tools[name] as (a: unknown) => Promise<unknown>)(args);
            ok = true;
            return text(out);
          } catch (e) {
            if (e instanceof Refused) return text(e.message, true);
            console.warn(`[connector] ${name} failed:`, faultOf(e));
            return text("That did not work just now: try again in a moment.", true);
          } finally {
            await options.sql`insert into public.connector_calls (office_id, person_id, connector, tool, ok) values (${me.office}, ${me.id}, ${me.via}, ${name}, ${ok})`.catch(() => undefined);
          }
        });
      }
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    }).catch((e: unknown) => {
      console.warn("[connector] request failed:", faultOf(e));
      if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "that did not work right now" }, id: null });
    });
  });
  // No sessions and no stream from the server: one answer for each request.
  for (const method of ["get", "delete"] as const) app[method](CONNECTOR_PATH, (_req, res) => void res.status(405).header("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "use POST" }, id: null }));
}

/** The person behind a connector's sign-in, or why it may not come in (said to them as it is). */
async function whoIsIt(options: ConnectorOptions, userId: string): Promise<Me | string> {
  const [row] = await asPerson(options.sql, userId, (tx) => tx`select public.my_office() as office, public.connector_name() as via`);
  if (!row?.office) {
    const [why] = await options.sql`select p.role, o.kind, coalesce(s.connectors, false) as on from public.people p join public.offices o on o.id = p.office_id
      left join public.office_settings s on s.office_id = o.id where p.id = ${userId} and (o.ends_at is null or o.ends_at > now())`;
    if (!why) return "You are not in a Commonplace office.";
    if (why.kind === "demo") return "The demo office takes no connectors.";
    if (why.role === "guest") return "Guests do not use connectors.";
    return "Connectors are off for your office: an admin can turn them on in Commonplace, under Admin, Office.";
  }
  const person = await options.person(userId);
  if (!person) return "You are not in a Commonplace office.";
  return { id: userId, name: person.name, office: row.office as string, via: row.via as string, role: person.role, guestRooms: person.guestRooms, closedRooms: person.closedRooms ?? [] };
}
