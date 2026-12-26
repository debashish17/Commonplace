import { z } from "zod";
import { CHAT_MAX } from "../net/chat.js";

/**
 * M12: the office as a connector in Claude and ChatGPT (QUESTIONNAIRE Q60-Q64). They speak MCP to
 * the server at CONNECTOR_PATH, signed in as one person through Supabase's OAuth server, and do
 * what that person may: read, propose, approve everyday changes, write in a chat. Their own model
 * answers; Ada is not asked.
 */
export const CONNECTOR_PATH = "/mcp";

/**
 * Where a sign-in may be sent back to: the connectors this was made for. The consent page refuses
 * any other, as a client can register itself with any address (allow_dynamic_registration).
 */
export const CONNECTOR_HOSTS = ["claude.ai", "claude.com", "chatgpt.com", "chat.openai.com"] as const;
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether a client's redirect address belongs to a connector we know (or, in development, to this computer). */
export function connectorReturnAllowed(address: string, development = false): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (development && LOCAL.has(url.hostname)) return url.protocol === "http:" || url.protocol === "https:";
  return url.protocol === "https:" && (CONNECTOR_HOSTS as readonly string[]).some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
}

const Id = z.string().uuid();
const Text = (max: number) => z.string().trim().min(1).max(max);

/** Each tool's input: the server parses every call with these (and the SDK lists them as JSON Schema). */
export const ConnectorInput = {
  search: z.object({ query: Text(300).describe("What to look for, in words"), as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("A past day (YYYY-MM-DD): how things stood then") }),
  list_clients: z.object({}),
  get_client: z.object({ client: Text(120).describe("The client's name, or part of it") }),
  list_meetings: z.object({ limit: z.number().int().min(1).max(20).default(8) }),
  get_meeting: z.object({ meeting_id: Id }),
  get_transcript: z.object({ meeting_id: Id }),
  whos_here: z.object({}),
  follow_meeting: z.object({ after: z.number().int().min(0).default(0).describe("Lines already read: only those after come back") }),
  get_document: z.object({ document: Text(200).describe("The document's id, or its name"), from: z.number().int().min(0).default(0).describe("Where to start reading, in characters: a long document comes in parts") }),
  brain_page: z.object({ title: Text(200).describe("The page's title, as in [[links]]") }),
  list_approvals: z.object({}),
  propose_change: z.object({
    target: z.enum(["task", "milestone", "promise"]),
    action: z.enum(["create", "update"]),
    record_id: Id.optional().describe("update: the id of the task, milestone or promise, from search or get_client"),
    client: Text(80).optional().describe("create: the client it is for"),
    project: Text(80).optional().describe("create (task, milestone): the client's project"),
    fields: z.record(z.string(), z.union([z.string().max(500), z.null()])).default({}).describe("The values to set: title, due_date (YYYY-MM-DD), status, owner (a person's name), text"),
    summary: Text(300).describe("One line on what changes and why, for whoever approves it"),
  }),
  decide_change: z.object({ change_id: Id, approve: z.boolean() }),
  post_message: z.object({ channel: Text(160).describe('"office", "room:<zone>" or a person\'s name for a direct message'), text: Text(CHAT_MAX) }),
} as const;
export type ConnectorTool = keyof typeof ConnectorInput;
export type ConnectorArgs<T extends ConnectorTool> = z.infer<(typeof ConnectorInput)[T]>;

/** Tools that change something: Claude and ChatGPT ask the person before each call. */
export const CONNECTOR_WRITES: readonly ConnectorTool[] = ["propose_change", "decide_change", "post_message"];

/** Most connector calls one person may make a minute. */
export const CONNECTOR_CALLS_PER_MINUTE = 60;
