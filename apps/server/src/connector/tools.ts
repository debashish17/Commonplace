import type postgres from "postgres";
import { dmChannel, OFFICE_CHANNEL, type ConnectorArgs, type ConnectorTool, type RoomPass } from "@office/shared";
import { asPerson } from "../access/asPerson.js";
import { asItWas } from "../ask/history.js";
import { faultOf, refreshSearch, search, type AskDeps } from "../ask/pipeline.js";
import { recentMeetings, waitingNote } from "../agent/brief.js";
import { clientFacts, factSources, matchClients, propose, visibleClients, type Ctx } from "../agent/tools.js";
import { happenedDay, officeToday } from "../clock.js";
import type { ChatDesk } from "../chat/desk.js";

/**
 * M12: what a connector (Claude, ChatGPT) may do for the person signed in to it. Every read runs as
 * that person, through the connector (asPerson under viaConnector), so the database's rules decide
 * what comes back, exactly as in the app, less what a connector is never given (no admin, no
 * important approvals). No model is asked here: the connector's own model reads the records.
 */
export type Me = RoomPass & { id: string; name: string; office: string; via: string };

export type ConnectorDeps = {
  sql: postgres.Sql;
  embedder: AskDeps["embedder"];
  today?: () => string;
  /** Who is in an office now (OfficeRoom.whosIn). */
  whosIn(office: string): unknown[];
  /** Whether a call is still going on in an office. */
  callLive(office: string, callId: string): boolean;
  /** A chat message for the person (OfficeRoom.postFor). */
  post(office: string, from: { userId: string; name: string } & RoomPass, channel: string, text: string, via: string): ReturnType<ChatDesk["postAs"]>;
  /** An office's records changed: everyone who has them open reloads. */
  changed(office: string): void;
};

/** A refusal the connector shows its person as it is: it says what to do instead. */
export class Refused extends Error {}

const DOCUMENT_PART = 30_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function connectorTools(deps: ConnectorDeps, me: Me) {
  const as = <T,>(run: (tx: postgres.TransactionSql) => Promise<T>, write = false) => asPerson(deps.sql, me.id, run, write);
  const ctx = (asked = ""): Ctx => ({
    deps: { sql: deps.sql, embedder: deps.embedder, llm: null as never, today: deps.today },
    office: me.office, personId: me.id, name: me.name, today: deps.today?.() ?? officeToday(),
    asked, retrieved: [], proposed: [], filed: new Set(), steps: [], via: me.via,
  });
  const record = (r: { kind: string; refId: string; title: string; text: string }) => ({ kind: r.kind, id: r.refId, title: r.title, text: r.text });

  const tools: { [T in ConnectorTool]: (args: ConnectorArgs<T>) => Promise<unknown> } = {
    async search({ query, as_of }) {
      // As the app does before each question: what changed today is found today.
      await refreshSearch({ sql: deps.sql, embedder: deps.embedder }, me.office);
      const hits = await search({ sql: deps.sql, embedder: deps.embedder }, me.id, query, 10);
      const today = deps.today?.() ?? officeToday();
      const then = as_of && as_of < today ? await as((tx) => asItWas(tx, hits, as_of)) : hits;
      return then.length ? then.map(record) : { found: "nothing on record that you may see" };
    },

    async list_clients() {
      return (await visibleClients(ctx())).map((c) => ({ id: c.id, name: c.name, status: c.status, contact: c.contact_name, contactRole: c.contact_role }));
    },

    async get_client({ client }) {
      const c = ctx();
      const clients = await visibleClients(c);
      const found = matchClients(clients, client);
      if (!found.length) throw new Refused(`No client you may see is called "${client}". Yours: ${clients.map((x) => x.name).join(", ") || "none"}.`);
      if (found.length > 1) throw new Refused(`Several clients have that name: ${found.map((x) => x.name).join(", ")}. Which one?`);
      factSources(c, await clientFacts(c, found[0]));
      return { id: found[0].id, client: found[0].name, status: found[0].status, contact: found[0].contact_name, contactRole: found[0].contact_role, contactEmail: found[0].contact_email, records: c.retrieved.map(record) };
    },

    list_meetings({ limit }) {
      return as(async (tx) => {
        const meetings = await recentMeetings(tx, limit);
        const topics = meetings.length ? await tx`select meeting_id, title from public.meeting_topics where meeting_id in ${tx(meetings.map((m) => m.id))} order by created_at` : [];
        return meetings.map((m) => ({ id: m.id, ended: happenedDay(m.ended_at), summary: `${m.summary}${waitingNote(m.waiting)}`, topics: topics.filter((t) => t.meeting_id === m.id).map((t) => t.title as string) }));
      });
    },

    get_meeting({ meeting_id }) {
      return as(async (tx) => {
        const [m] = await tx`select m.id, m.zone_id, m.started_at, m.ended_at, m.attendees, s.text as summary from public.meetings m left join public.meeting_summaries s on s.meeting_id = m.id where m.id = ${meeting_id}`;
        if (!m) throw new Refused("There is no meeting with that id that you may see.");
        const people = new Map((await tx`select id, name from public.people`).map((p) => [p.id as string, p.name as string]));
        const topics = await tx`select t.id, t.title, t.summary, c.name as client from public.meeting_topics t left join public.clients c on c.id = t.client_id where t.meeting_id = ${meeting_id} order by t.created_at`;
        const [{ readable }] = await tx`select public.can_read_transcript(${meeting_id}) as readable`;
        return {
          id: m.id, room: m.zone_id, started: (m.started_at as Date).toISOString(), ended: (m.ended_at as Date).toISOString(),
          attendees: (m.attendees as string[]).map((id) => people.get(id) ?? "someone"),
          summary: m.summary ?? null,
          topics: topics.map((t) => ({ id: t.id, title: t.title, client: t.client, summary: t.summary })),
          transcript: readable ? "yes: get_transcript" : "not for you: only those who were there, or lead a client it was about, read it",
        };
      });
    },

    get_transcript({ meeting_id }) {
      return as(async (tx) => {
        const [t] = await tx`select lines from public.meeting_transcripts where meeting_id = ${meeting_id}`;
        if (!t) throw new Refused("You may not read that meeting's transcript (only those who were there, or lead a client it was about), or it has none.");
        const lines = (t.lines as { speaker: string; text: string; at: number }[]) ?? [];
        return { meeting: meeting_id, lines: lines.map((l) => `${l.speaker}: ${l.text}`) };
      });
    },

    async whos_here() {
      return deps.whosIn(me.office);
    },

    async follow_meeting({ after }) {
      // Live lines are the server's alone (the table is closed to sign-ins): only a business meeting this person is in, or was in.
      const [draft] = await deps.sql`select id, call_id, zone_id, started_at from public.meeting_drafts
        where office_id = ${me.office} and ${me.id} = any(attendees) order by started_at desc limit 1`;
      if (!draft) throw new Refused("You are in no business meeting now. Personal calls are never written down.");
      const lines = await deps.sql`select n, speaker, text from public.meeting_draft_lines where draft_id = ${draft.id} and n >= ${after} order by n limit 400`;
      return {
        room: draft.zone_id, started: (draft.started_at as Date).toISOString(), live: deps.callLive(me.office, draft.call_id as string),
        lines: lines.map((l) => `${l.speaker}: ${l.text}`), next: after + lines.length,
      };
    },

    get_document({ document, from }) {
      return as(async (tx) => {
        const docs = UUID.test(document)
          ? await tx`select d.id, d.name, d.chars, d.text, c.name as client from public.documents d left join public.clients c on c.id = d.client_id where d.id = ${document}`
          : await tx`select d.id, d.name, d.chars, d.text, c.name as client from public.documents d left join public.clients c on c.id = d.client_id where d.name ilike ${`%${document.replace(/[\\%_]/g, "\\$&")}%`} order by d.created_at desc limit 6`;
        if (!docs.length) throw new Refused(`No document you may read is called "${document}".`);
        if (docs.length > 1) throw new Refused(`Several documents fit: ${docs.map((d) => `${d.name} (${d.id})`).join("; ")}. Which one?`);
        const d = docs[0];
        const text = (d.text as string | null) ?? "";
        const part = text.slice(from, from + DOCUMENT_PART);
        return { id: d.id, name: d.name, client: d.client, chars: text.length, from, text: part, ...(from + part.length < text.length && { more: `get_document with from = ${from + part.length}` }) };
      });
    },

    brain_page({ title }) {
      return as(async (tx) => {
        const pages = await tx`select id, title, kind from public.brain_pages where lower(title) = lower(${title}) or lower(title) like lower(${`%${title.replace(/[\\%_]/g, "\\$&")}%`}) order by lower(title) = lower(${title}) desc, title limit 6`;
        if (!pages.length) throw new Refused(`The company brain has no page you may read called "${title}".`);
        const exact = pages.filter((p) => p.title.toLowerCase() === title.toLowerCase());
        if (!exact.length && pages.length > 1) throw new Refused(`Several pages fit: ${pages.map((p) => p.title).join(", ")}. Which one?`);
        const page = (exact[0] ?? pages[0]) as { id: string; title: string; kind: string };
        const lines = await tx`select text from public.brain_lines where page_id = ${page.id} and not hidden order by position`;
        return { title: page.title, kind: page.kind, lines: lines.map((l) => l.text as string) };
      });
    },

    list_approvals() {
      return as(async (tx) => {
        const rows = await tx`
          select ch.id, ch.summary, ch.kind, ch.target, ch.action, ch.source, ch.via, ch.created_at, cl.name as client, p.name as proposed_by,
            public.can_approve(ch.client_id, ch.kind) as can_decide
          from public.changes ch left join public.clients cl on cl.id = ch.client_id left join public.people p on p.id = ch.proposed_by
          where ch.status = 'pending' order by ch.created_at desc limit 30`;
        return rows.map((r) => ({
          id: r.id, summary: r.summary, client: r.client, kind: r.kind, change: `${r.action} ${r.target}`,
          proposedBy: r.source === "ai" ? `Ada, for ${r.proposed_by ?? "someone"}` : (r.proposed_by ?? r.source), ...(r.via && { via: r.via }),
          proposed: happenedDay(r.created_at),
          youMayDecide: r.can_decide ? "yes" : r.kind === "important" ? "not from here: important changes are approved in Commonplace" : "no",
        }));
      });
    },

    async propose_change({ target, action, record_id, client, project, fields, summary }) {
      const c = ctx(summary);
      if (action === "update") {
        if (!record_id) throw new Refused(`Give record_id: the id of the ${target} to change, from search or get_client.`);
        c.retrieved.push({ kind: target, refId: record_id, clientId: null, title: "", text: "" });
      }
      const out = (await propose(c, { target, action, record: action === "update" ? 1 : null, client, project, fields, summary })) as { error?: string };
      if (out.error) throw new Refused(out.error);
      deps.changed(me.office);
      return { ...out, note: "Waiting for approval in Commonplace's Approvals; nothing changes until somebody approves it." };
    },

    decide_change({ change_id, approve }) {
      return as(async (tx) => {
        const [ch] = await tx`select kind, status, public.can_approve(client_id, kind) as may from public.changes where id = ${change_id}`;
        if (!ch) throw new Refused("There is no change with that id that you may see.");
        if (ch.status !== "pending") throw new Refused(`That change is already ${ch.status}.`);
        if (!ch.may) throw new Refused(ch.kind === "important" ? "Important changes are approved in Commonplace itself, not through a connector." : "You may not decide that change: it is for its client's team.");
        try {
          const [done] = await tx`select id, status, summary from public.decide_change(${change_id}, ${approve})`;
          return { id: done.id, status: done.status, summary: done.summary };
        } catch (e) {
          throw /^code (?:42501|22023)$/.test(faultOf(e)) ? new Refused("That change could not be decided: it may have changed meanwhile.") : e;
        }
      }, true).then((out) => {
        deps.changed(me.office);
        return out;
      });
    },

    async post_message({ channel, text }) {
      const said = channel.trim();
      let to = said.toLowerCase() === "office" ? OFFICE_CHANNEL : said;
      if (!to.startsWith("room:") && to !== OFFICE_CHANNEL) {
        const people = await as((tx) => tx`select id, name from public.people where id <> ${me.id}`);
        const q = said.toLowerCase();
        const exact = people.filter((p) => p.name.toLowerCase() === q);
        const found = exact.length ? exact : people.filter((p) => p.name.toLowerCase().split(" ")[0] === q.split(" ")[0]);
        if (found.length !== 1) throw new Refused(found.length ? `Several people are called that: ${found.map((p) => p.name).join(", ")}.` : `Nobody here is called "${said}". Use "office", "room:<room>", or a colleague's name.`);
        to = dmChannel(me.id, found[0].id as string);
      }
      const sent = await deps.post(me.office, { userId: me.id, name: me.name, role: me.role, guestRooms: me.guestRooms, closedRooms: me.closedRooms }, to, text, me.via);
      if (sent === "not allowed") throw new Refused("You may not write there.");
      if (sent === "not sent") throw new Refused("The message was not sent: try again in a moment.");
      return { sent: true, channel: said, at: new Date(sent.at).toISOString(), shownAs: `${me.name} (via ${me.via})` };
    },
  };
  return tools;
}
