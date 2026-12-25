import type postgres from "postgres";
import type { AgentReply, AgentRequest, AiUsageReport, AskAbout, AskResponse, BrainSummary, Brief, IngestRequest } from "@office/shared";
import { AskError } from "../ask/http.js";
import { askOffice, faultOf, type AskDeps } from "../ask/pipeline.js";
import { summaryPage, writeSummary } from "../brain/summary.js";
import { officeToday } from "../clock.js";
import { ingestDocument, type StorageEnv } from "../documents/ingest.js";
import { RateLimit } from "../limits.js";
import { limitsFromEnv, pricesFromEnv, usageReport, type AiMeter } from "../llm/usage.js";
import { runAgent } from "./agent.js";
import { buildBrief } from "./brief.js";
import { keepDrafts } from "./keep.js";

/**
 * What a signed-in person may ask of the server over HTTP: ask the office, Ada, the morning
 * brief, a page's summary, reading a document, and (admins) what the AI was used for. Each
 * request is verified, then runs as that person, within limits. Nothing they say is logged.
 */
export type OfficeApi = {
  ask(token: string, question: string, about?: AskAbout): Promise<AskResponse>;
  agent(token: string, req: AgentRequest): Promise<AgentReply>;
  brief(token: string): Promise<Brief>;
  summary(token: string, page: string): Promise<BrainSummary>;
  ingest(token: string, req: IngestRequest): Promise<{ id: string; chars: number }>;
  usage(token: string): Promise<AiUsageReport>;
};

const MINUTE = 60_000;

/** `changed` is called when a request changed an office's records, so that everyone who has them open reloads. */
export function officeApi(deps: Omit<AskDeps, "llm">, meter: AiMeter, verify: (token: string) => Promise<{ userId: string }>, storage: StorageEnv, changed: (office: string) => void = () => {}): OfficeApi {
  const sql: postgres.Sql = deps.sql;
  const busy = new Set<string>();
  const asks = new RateLimit(20, MINUTE);
  const agents = new RateLimit(12, MINUTE);
  const uploads = new RateLimit(10, 10 * MINUTE);
  const summaries = new RateLimit(30, MINUTE);
  const writing = new Map<string, Promise<BrainSummary>>();
  const today = () => deps.today?.() ?? officeToday();

  const who = async (token: string, needs?: "member" | "admin") => {
    const { userId } = await verify(token).catch(() => { throw new AskError(401, "sign in first"); });
    const [person] = await sql`
      select p.name, p.role, p.office_id, o.kind from public.people p join public.offices o on o.id = p.office_id
      where p.id = ${userId} and (o.ends_at is null or o.ends_at > now())`;
    if (!person) throw new AskError(403, "not a member of this office");
    if (needs && person.role === "guest") throw new AskError(403, "Ada works with members and admins");
    if (needs === "admin" && person.role !== "admin") throw new AskError(403, "only admins can see this");
    return { id: userId, name: person.name as string, office: { id: person.office_id as string, demo: person.kind === "demo" } };
  };
  const within = (limit: RateLimit, id: string) => {
    if (!limit.allow(id)) throw new AskError(429, "that is a lot at once: wait a minute and try again");
  };
  /** One at a time per person and kind: each can take several model calls. */
  const one = async <T,>(key: string, work: () => Promise<T>): Promise<T> => {
    if (busy.has(key)) throw new AskError(429, "one request at a time");
    busy.add(key);
    try {
      return await work();
    } finally {
      busy.delete(key);
    }
  };

  return {
    async ask(token, question, about) {
      const me = await who(token);
      within(asks, me.id);
      return one(`ask ${me.id}`, async () => {
        const { out, limited } = await meter.use(me.id, "ask", (llm) => askOffice({ ...deps, llm }, me.id, question, about), (r) => r.by, me.office);
        return limited ? { ...out, limited } : out;
      });
    },
    async agent(token, req) {
      const me = await who(token, "member");
      within(agents, me.id);
      return one(`agent ${me.id}`, async () => {
        const { out, limited } = await meter.use(me.id, "agent", (llm) => runAgent({ ...deps, llm }, me.id, me.name, req.messages), (r) => r.by, me.office);
        if (out.proposed.length) changed(me.office.id);
        await keepDrafts(sql, me.id, out).catch((e: unknown) => console.warn("[ada] a draft could not be kept:", faultOf(e)));
        return limited ? { ...out, limited } : out;
      });
    },
    brief: async (token) => buildBrief(sql, (await who(token)).id, today()),
    async summary(token, pageId) {
      const me = await who(token, "member");
      within(summaries, me.id);
      const page = await summaryPage(sql, me.id, pageId);
      if (!page) throw new AskError(404, "no such page");
      // Two people opening the same page at once write it once, and both read it.
      const had = writing.get(page.id);
      if (had) return had;
      const work = meter.use(me.id, "summary", (llm) => writeSummary({ sql, llm }, page, today()), (r) => r.by, me.office).then((r) => r.out).finally(() => writing.delete(page.id));
      writing.set(page.id, work);
      return work;
    },
    async ingest(token, req) {
      const me = await who(token, "member");
      within(uploads, me.id);
      const out = await one(`upload ${me.id}`, () => ingestDocument(sql, storage, token, me.id, req));
      changed(me.office.id);
      return out;
    },
    async usage(token) {
      const me = await who(token, "admin");
      const limits = { ...limitsFromEnv(), officeTokensPerDay: meter.allowance(me.office) };
      return usageReport(sql, me.office.id, meter.llm, limits, pricesFromEnv());
    },
  };
}
