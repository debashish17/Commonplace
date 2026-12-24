import type postgres from "postgres";
import type { AgentReply, AgentRequest, Brief, IngestRequest } from "@office/shared";
import { AskError } from "../ask/http.js";
import { ingestDocument, type StorageEnv } from "../documents/ingest.js";
import { runAgent, type AgentDeps } from "./agent.js";
import { buildBrief } from "./brief.js";

/**
 * Ada's routes (M8) for signed-in members and admins: the agent, the morning brief and document
 * ingestion. Each request is verified, then runs as that person. Nothing they say is logged.
 */
export type Coworker = {
  agent: (token: string, req: AgentRequest) => Promise<AgentReply>;
  brief: (token: string) => Promise<Brief>;
  ingest: (token: string, req: IngestRequest) => Promise<{ id: string; chars: number }>;
};

export function coworker(deps: AgentDeps, verify: (token: string) => Promise<{ userId: string }>, storage: StorageEnv): Coworker {
  const sql: postgres.Sql = deps.sql;
  const busy = new Set<string>();
  const who = async (token: string) => {
    const { userId } = await verify(token).catch(() => { throw new AskError(401, "sign in first"); });
    const [person] = await sql`select id, name, role from public.people where id = ${userId}`;
    if (!person) throw new AskError(403, "not a member of this office");
    if (person.role === "guest") throw new AskError(403, "Ada works with members and admins");
    return { id: userId, name: person.name as string };
  };
  /** One agent run or upload at a time per person: each can take several model calls. */
  const one = async <T,>(id: string, work: () => Promise<T>): Promise<T> => {
    if (busy.has(id)) throw new AskError(429, "one request at a time");
    busy.add(id);
    try { return await work(); } finally { busy.delete(id); }
  };
  const today = () => deps.today?.() ?? new Date().toISOString().slice(0, 10);
  return {
    agent: async (token, req) => {
      const me = await who(token);
      return one(me.id, () => runAgent(deps, me.id, me.name, req.messages));
    },
    brief: async (token) => buildBrief(sql, (await who(token)).id, today()),
    ingest: async (token, req) => {
      const me = await who(token);
      return one(me.id, () => ingestDocument(sql, storage, token, me.id, req));
    },
  };
}
