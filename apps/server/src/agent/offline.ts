import { NO_RECORD, checkExtraction, longDay, type AgentDraft, type AgentReply } from "@office/shared";
import { askOffice } from "../ask/pipeline.js";
import { dateColumn } from "../clock.js";
import { FIXTURE } from "../llm/llm.js";
import { fixtureExtract } from "../meetings/extract.js";
import { loadContext } from "../meetings/store.js";
import { cited, clientFacts, factSources, file, matchClients, runTool, visibleClients, type Ctx } from "./tools.js";

/**
 * Ada without a model (M8): the same requests by plain rules, quoting the records as they are.
 * Tests and the demo use it, and so does the office when the model is away or its daily limit is
 * reached. It never invents a sentence about a client.
 */
export type Message = { role: "user" | "ada"; text: string };

const WHICH = "Which one do you mean?";
const WHO = "Which client should I write to?";
const human = (s: string) => s.replace(/_/g, " ");

export async function offlineAgent(ctx: Ctx, messages: Message[]): Promise<AgentReply> {
  const q = ctx.asked;
  const done = (reply: string, more: { drafts?: AgentDraft[]; options?: string[] } = {}): AgentReply => {
    const c = cited(ctx, reply);
    return { reply: c.reply, drafts: more.drafts ?? [], options: more.options ?? [], proposed: ctx.proposed, sources: c.sources, by: "fixture", steps: ctx.steps };
  };

  // An answer to "Which one do you mean?": the question before it, about that record.
  const said = messages.filter((m) => m.role === "user");
  const before = messages.at(-2);
  if (before?.role === "ada" && before.text.startsWith(WHICH) && said.length >= 2) {
    const question = said[said.length - 2].text;
    const asked = await askOffice({ ...ctx.deps, llm: FIXTURE }, ctx.personId, question);
    const picked = asked.options.find((o) => o.label === q);
    if (picked) return fromAnswer(ctx, done, await askOffice({ ...ctx.deps, llm: FIXTURE }, ctx.personId, question, picked.about));
  }

  if (/\b(brief|my day|morning)\b/i.test(q)) {
    const lines = (await runTool(ctx, { type: "tool", tool: "my_day", args: {} })) as string[];
    return done(`Good morning, ${ctx.name.split(" ")[0]}. ${lines.join(" ")}`);
  }

  // "Acme Co" alone, said back to "Which client should I write to?", asks for that draft.
  const told = before?.role === "ada" && before.text.startsWith(WHO) && matchClients(await visibleClients(ctx), q).length === 1;
  if (told || /\b(draft|e-?mail|follow[- ]?up|write to)\b/i.test(q)) {
    const clients = await visibleClients(ctx);
    const named = matchClients(clients, q);
    if (named.length !== 1) {
      const options = (named.length ? named : clients).map((c) => c.name);
      return done(options.length ? WHO : "There are no clients yet, so I have nobody to write to.", { options: options.slice(0, 5) });
    }
    const facts = await clientFacts(ctx, named[0]);
    ctx.steps.push("client_context");
    const numbered = factSources(ctx, facts);
    const cite = (kind: string, max: number) => numbered.filter((r) => r.kind === kind).slice(0, max).map((r) => `[${r.n}]`).join("");
    const { client, promises, tasks, topics, timeline } = facts;
    const recap = topics[0]?.summary ?? timeline[0]?.text;
    const due = (d: unknown) => (dateColumn(d) ? `, due ${longDay(dateColumn(d)!)}` : "");
    const body = [
      `Hi ${client.contact_name?.split(" ")[0] ?? "there"},`,
      "",
      "Thank you for your time. A short recap from our side:",
      ...(recap ? [`- ${recap}`] : []),
      ...(promises.length ? ["", "What we promised:", ...promises.map((p) => `- ${p.text}`)] : []),
      ...(tasks.length ? ["", "Where things stand:", ...tasks.slice(0, 4).map((t) => `- ${t.title}: ${human(t.status)}${due(t.due_date)}`)] : []),
      "",
      "Let me know if anything is missing.",
      "",
      "Best,",
      ctx.name,
    ].join("\n");
    const used = `${topics[0] ? cite("topic", 1) : cite("timeline", 1)}${cite("promise", 15)}${cite("task", 4)}`;
    const to = client.contact_name ?? client.name;
    return done(`Here is a draft for ${to}, from ${client.name}'s records only ${used}. Check it, then send it yourself.`, { drafts: [{ title: `Follow-up to ${to} (${client.name})`, body }] });
  }

  if (/\b(mark|move|set|new task|add (?:a )?task|promised?|commit)\b/i.test(q) && !/\?\s*$/.test(q)) {
    const context = await loadContext(ctx.deps.sql, ctx.today, [ctx.personId]);
    // "Mark the redirect done, and move Go-live to 12 Feb" are two changes.
    const lines = q.split(/[.;]\s+|,?\s+(?:and|then)\s+(?=(?:also\s+|then\s+)?(?:mark|move|set|add|new task)\b)/i).filter((s) => s.trim())
      .map((text, at) => ({ speakerId: ctx.personId, speaker: ctx.name, text, at }));
    ctx.steps.push("propose_change");
    for (const p of checkExtraction(fixtureExtract(lines, context), context, lines).topics.filter((t) => t.clientId).flatMap((t) => t.proposals)) await file(ctx, p);
    if (!ctx.proposed.length) return done("I could not tell which record to change. Name the client and the task, promise or milestone, for example: \"Mark Acme's checkout redirect done\".");
    return done(proposedText(ctx));
  }

  return fromAnswer(ctx, done, await askOffice({ ...ctx.deps, llm: FIXTURE }, ctx.personId, q));
}

/** What was put forward, in one sentence. */
export function proposedText(ctx: Ctx): string {
  const n = ctx.proposed.length;
  return `I proposed ${n === 1 ? "a change" : `${n} changes`}: ${ctx.proposed.map((p) => p.summary).join("; ")}. ${n === 1 ? "It waits" : "They wait"} for approval in Approvals.`;
}

function fromAnswer(ctx: Ctx, done: (reply: string, more?: { options?: string[] }) => AgentReply, answer: Awaited<ReturnType<typeof askOffice>>): AgentReply {
  if (answer.options.length) return done(WHICH, { options: answer.options.map((o) => o.label) });
  if (answer.none) return done(NO_RECORD);
  ctx.retrieved = answer.sources.map(({ kind, refId, clientId, title, text }) => ({ kind, refId, clientId, title, text }));
  return done(answer.claims.map((c) => `${c.text} ${c.sources.map((n) => `[${n}]`).join("")}`).join(" "));
}
