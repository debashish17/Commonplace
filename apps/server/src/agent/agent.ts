import { AgentStep, checkExtraction, type AgentDraft, type AgentProposal, type AgentReply, type AskSource, type Retrieved } from "@office/shared";
import { asPerson } from "../access/asPerson.js";
import { askOffice, type AskDeps } from "../ask/pipeline.js";
import { retrieve } from "../ask/retrieve.js";
import { syncBrain } from "../brain/writer.js";
import { syncIndex } from "../ask/docs.js";
import { structured } from "../llm/llm.js";
import { fixtureExtract } from "../meetings/extract.js";
import { loadContext } from "../meetings/store.js";
import { buildBrief } from "./brief.js";

/**
 * Ada, the AI coworker's agent (M8). It answers in a short loop: call a tool, read the result,
 * call another or reply. Tools read as the person asking (row-level security), and the only
 * write is propose_change, which always waits for approval. Drafts are text: Ada never sends.
 * With no model, a deterministic version handles the same requests (brief, drafts, changes, questions).
 */
export type AgentDeps = AskDeps;
type Message = { role: "user" | "ada"; text: string };
type Ctx = { deps: AgentDeps; personId: string; name: string; today: string; retrieved: Retrieved[]; proposed: AgentProposal[]; steps: string[] };

const SYSTEM = `You are Ada, the AI coworker of a small client-services team, inside their virtual office.
You help with their clients' records: answer, brief, draft follow-ups, and propose record changes.
Rules:
- Use only what your tools return. Never invent facts, names, dates or promises.
- Cite records you used as [n], with the numbers search_records and client_context give.
- You never send anything: write emails as drafts for the person to check and send.
- Record changes: call propose_change; it only proposes. A person approves it in Approvals. Say so.
- If the records do not answer, say you have no record of it.
Tools (call one per step):
- search_records {"query": string}: find records by keyword and meaning.
- client_context {"client": string}: a client's contact, status, open promises, open tasks and recent timeline.
- open_meetings {}: the latest business meetings with their summaries.
- my_day {}: the person's morning brief.
- propose_change {"target": "task"|"milestone"|"promise", "action": "create"|"update", "targetId": string|null, "fields": object, "summary": string}
  Fields: task {title, status (todo|in_progress|blocked|done), due_date (YYYY-MM-DD), note, project_id}; milestone {name, due_date, status}; promise {text, due_date, status, client_id}.
Answer with ONE JSON object per step:
{"type": "tool", "tool": "<name>", "args": {...}}  or  {"type": "reply", "reply": "<text>", "drafts": [{"title": "...", "body": "..."}]}`;

function addSources(ctx: Ctx, items: Retrieved[]): { n: number; kind: string; title: string; text: string }[] {
  return items.map((r) => {
    let i = ctx.retrieved.findIndex((x) => x.kind === r.kind && x.refId === r.refId);
    if (i < 0) i = ctx.retrieved.push(r) - 1;
    return { n: i + 1, kind: r.kind, title: r.title, text: r.text };
  });
}

async function visibleClients(ctx: Ctx) {
  return asPerson(ctx.deps.sql, ctx.personId, (tx) => tx`select id, name, contact_name, contact_role, status from public.clients order by name`);
}

async function clientContext(ctx: Ctx, name: string) {
  const clients = await visibleClients(ctx);
  const q = name.toLowerCase().trim();
  const c = clients.find((x) => x.name.toLowerCase() === q) ?? clients.find((x) => q && (x.name.toLowerCase().includes(q) || q.includes(x.name.toLowerCase().split(" ")[0])));
  if (!c) return { error: `no client you may see is called "${name}"`, clients: clients.map((x) => x.name) };
  return asPerson(ctx.deps.sql, ctx.personId, async (tx) => {
    const promises = await tx`select id, text, due_date, status from public.promises where client_id = ${c.id} and status = 'open' order by due_date nulls last`;
    const tasks = await tx`select t.id, t.title, t.status, t.due_date, p.name as project from public.tasks t join public.projects p on p.id = t.project_id where p.client_id = ${c.id} and t.status <> 'done' order by t.created_at`;
    const timeline = await tx`select id, text, at from public.timeline where client_id = ${c.id} order by at desc limit 5`;
    const topics = await tx`select t.id, t.summary, m.ended_at from public.meeting_topics t join public.meetings m on m.id = t.meeting_id where t.client_id = ${c.id} order by m.ended_at desc limit 1`;
    const iso = (d: unknown) => (d ? (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10) : null);
    const src = (kind: Retrieved["kind"], refId: string, title: string, text: string): Retrieved => ({ kind, refId, clientId: c.id, title, text });
    const sources = addSources(ctx, [
      src("client", c.id, `${c.name} (client)`, `${c.name}: ${c.status}; contact ${c.contact_name ?? "none"}${c.contact_role ? `, ${c.contact_role}` : ""}.`),
      ...promises.map((p) => src("promise", p.id, `Promise to ${c.name}`, `${p.text}${p.due_date ? ` (due ${iso(p.due_date)})` : ""}`)),
      ...tasks.map((t) => src("task", t.id, `Task: ${t.title}`, `${t.title} on ${t.project}: ${t.status}${t.due_date ? `, due ${iso(t.due_date)}` : ""}`)),
      ...timeline.map((l) => src("timeline", l.id, `${c.name} timeline`, `${iso(l.at)}: ${l.text}`)),
      ...topics.map((t) => src("topic", t.id, `Meeting about ${c.name}`, `${iso(t.ended_at)}: ${t.summary}`)),
    ]);
    return { client: c.name, clientId: c.id, contact: c.contact_name, contactRole: c.contact_role, records: sources };
  });
}

async function runTool(ctx: Ctx, tool: AgentStep & { type: "tool" }): Promise<unknown> {
  const args = tool.args as Record<string, unknown>;
  ctx.steps.push(tool.tool);
  switch (tool.tool) {
    case "search_records": {
      const query = String(args.query ?? "").slice(0, 300);
      if (query.length < 2) return { error: "give a query" };
      const hits = await asPerson(ctx.deps.sql, ctx.personId, (tx) => retrieve(tx, query, null, 8));
      return addSources(ctx, hits.map(({ kind, refId, clientId, title, text }) => ({ kind, refId, clientId, title, text })));
    }
    case "client_context":
      return clientContext(ctx, String(args.client ?? ""));
    case "open_meetings":
      return asPerson(ctx.deps.sql, ctx.personId, (tx) => tx`select summary, ended_at from public.meetings order by ended_at desc limit 5`);
    case "my_day":
      return (await buildBrief(ctx.deps.sql, ctx.personId, ctx.today)).lines;
    case "propose_change": {
      const summary = String(args.summary ?? "").trim().slice(0, 300) || "Change proposed by Ada";
      try {
        const [ch] = await asPerson(ctx.deps.sql, ctx.personId, (tx) =>
          tx`select status, kind, summary from public.propose_ai_change(${String(args.target)}, ${String(args.action)}, ${(args.targetId as string | null) ?? null}, ${(args.fields ?? {}) as never}::jsonb, ${summary})`, true);
        ctx.proposed.push({ summary: ch.summary, status: ch.status, kind: ch.kind });
        return { proposed: ch.summary, status: "waiting for approval" };
      } catch (e) {
        return { error: e instanceof Error ? e.message.replace(/^.*?: /, "") : "could not propose that" };
      }
    }
  }
}

/** Keep only [n] citations that exist; list the cited sources. */
function cited(ctx: Ctx, reply: string): { reply: string; sources: AskSource[] } {
  const used: number[] = [];
  const text = reply.replace(/\[(\d+)\]/g, (m, d: string) => {
    const n = Number(d);
    if (n < 1 || n > ctx.retrieved.length) return "";
    if (!used.includes(n)) used.push(n);
    return m;
  });
  return { reply: text.replace(/ +([.,;])/g, "$1"), sources: used.map((n) => ({ n, ...ctx.retrieved[n - 1] })) };
}

export async function runAgent(deps: AgentDeps, personId: string, name: string, messages: Message[]): Promise<AgentReply> {
  const today = deps.today?.() ?? new Date().toISOString().slice(0, 10);
  const ctx: Ctx = { deps, personId, name, today, retrieved: [], proposed: [], steps: [] };
  await syncBrain(deps.sql);
  await syncIndex(deps.sql, deps.embedder);
  if (deps.llm.name !== "fixture") {
    const results: { tool: string; args: unknown; result: unknown }[] = [];
    for (let step = 0; step < 5; step += 1) {
      const user = JSON.stringify({ today, me: name, conversation: messages, toolResults: results });
      const out = await structured(deps.llm, { system: SYSTEM, user, schema: AgentStep, fixture: (): AgentStep => ({ type: "reply", reply: "", drafts: [] }) });
      if (out.by === "fixture") break; // the model failed twice: answer offline instead
      if (out.value.type === "reply") {
        const { reply, sources } = cited(ctx, out.value.reply);
        return { reply, drafts: out.value.drafts, proposed: ctx.proposed, sources, by: "model", steps: ctx.steps };
      }
      results.push({ tool: out.value.tool, args: out.value.args, result: await runTool(ctx, out.value) });
    }
    ctx.retrieved = [];
    ctx.proposed = [];
    ctx.steps = [];
  }
  return fixtureAgent(ctx, messages);
}

/** The offline Ada: the same requests by plain rules, quoting the records as they are. */
async function fixtureAgent(ctx: Ctx, messages: Message[]): Promise<AgentReply> {
  const q = [...messages].reverse().find((m) => m.role === "user")?.text ?? "";
  const done = (reply: string, drafts: AgentDraft[] = []): AgentReply => {
    const c = cited(ctx, reply);
    return { reply: c.reply, drafts, proposed: ctx.proposed, sources: c.sources, by: "fixture", steps: ctx.steps };
  };

  if (/\b(brief|my day|morning|today)\b/i.test(q)) {
    const lines = (await runTool(ctx, { type: "tool", tool: "my_day", args: {} })) as string[];
    return done(`Good morning, ${ctx.name.split(" ")[0]}. ${lines.join(" ")}`);
  }

  if (/\b(draft|e-?mail|follow[- ]?up|write to)\b/i.test(q)) {
    const clients = await visibleClients(ctx);
    const client = clients.find((c) => new RegExp(`\\b${c.name.split(" ")[0]}\\b`, "i").test(q));
    if (!client) return done(`Which client should I write to? You can ask me about ${clients.map((c) => c.name).join(", ") || "no clients yet"}.`);
    const c = (await runTool(ctx, { type: "tool", tool: "client_context", args: { client: client.name } })) as { contact: string | null; records: { n: number; kind: string; text: string }[] };
    const of = (kind: string) => c.records.filter((r) => r.kind === kind);
    const recap = of("topic")[0] ?? of("timeline")[0];
    const first = c.contact?.split(" ")[0] ?? "there";
    const body = [
      `Hi ${first},`,
      "",
      "Thank you for your time. A short recap from our side:",
      ...(recap ? [`- ${recap.text.replace(/^\d{4}-\d{2}-\d{2}: /, "")}`] : []),
      ...(of("promise").length ? ["", "What we promised:", ...of("promise").map((p) => `- ${p.text}`)] : []),
      ...(of("task").length ? ["", "Where things stand:", ...of("task").slice(0, 4).map((t) => `- ${t.text.replace(/ on [^:]+:/, ":").replace(/_/g, " ")}`)] : []),
      "",
      "Let me know if anything is missing.",
      "",
      "Best,",
      ctx.name,
    ].join("\n");
    const used = [recap, ...of("promise"), ...of("task").slice(0, 4)].filter(Boolean).map((r) => `[${r!.n}]`).join("");
    return done(`Here is a draft for ${c.contact ?? client.name}, from ${client.name}'s records only ${used}. Check it, then send it yourself.`, [{ title: `Follow-up to ${c.contact ?? client.name} (${client.name})`, body }]);
  }

  if (/\b(mark|move|set|new task|add (?:a )?task|promised?|commit)\b/i.test(q)) {
    const visible = new Set((await visibleClients(ctx)).map((c) => c.id as string));
    const all = await loadContext(ctx.deps.sql, ctx.today);
    const context = { ...all, clients: all.clients.filter((c) => visible.has(c.id)) };
    const lines = [{ speakerId: ctx.personId, speaker: ctx.name, text: q, at: 0 }];
    const checked = checkExtraction(fixtureExtract(lines, context), context, 1);
    for (const p of checked.topics.flatMap((t) => t.proposals)) {
      if (p.action === "delete" || !["task", "milestone", "promise"].includes(p.target)) continue;
      await runTool(ctx, { type: "tool", tool: "propose_change", args: { target: p.target, action: p.action, targetId: p.targetId, fields: p.fields, summary: p.summary } });
    }
    if (!ctx.proposed.length) return done("I could not tell which record to change. Name the client and the task, promise or milestone, for example: \"Mark Acme's checkout redirect done\".");
    return done(`I proposed ${ctx.proposed.length === 1 ? "a change" : `${ctx.proposed.length} changes`}: ${ctx.proposed.map((p) => p.summary).join("; ")}. ${ctx.proposed.length === 1 ? "It waits" : "They wait"} for approval in Approvals.`);
  }

  const answer = await askOffice(ctx.deps, ctx.personId, q);
  if (answer.none) return done("I don't have a record of that.");
  ctx.retrieved = answer.sources.map((s) => ({ kind: s.kind, refId: s.refId, clientId: s.clientId, title: s.title, text: s.text }));
  return done(answer.claims.map((c) => `${c.text} ${c.sources.map((n) => `[${n}]`).join("")}`).join(" "));
}
