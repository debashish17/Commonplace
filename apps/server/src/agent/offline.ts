import { NO_RECORD, checkExtraction, longDay, type AgentDraft, type AgentReply } from "@office/shared";
import { asPerson } from "../access/asPerson.js";
import { askOffice } from "../ask/pipeline.js";
import { dateColumn } from "../clock.js";
import { FIXTURE } from "../llm/llm.js";
import { fixtureExtract } from "../meetings/extract.js";
import { loadContext } from "../meetings/store.js";
import { cited, clientFacts, escaped, factSources, file, matchClients, runTool, visibleClients, type Ctx } from "./tools.js";

/**
 * Ada without a model (M8): the same requests by plain rules, quoting the records as they are.
 * Tests and the demo use it, and so does the office when the model is away or its daily limit is
 * reached. It never invents a sentence about a client.
 */
export type Message = { role: "user" | "ada"; text: string };

const WHICH = "Which one do you mean?";
const WHO = "Which client should I write to?";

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
    const byName = matchClients(clients, q);
    // "Email Alex …": the client whose contact that is.
    const named = byName.length ? byName : clients.filter((c) => c.contact_name && new RegExp(`\\b${escaped(c.contact_name.split(" ")[0])}\\b`, "i").test(q));
    if (named.length !== 1) {
      const options = (named.length ? named : clients).map((c) => c.name);
      return done(options.length ? WHO : "There are no clients yet, so I have nobody to write to.", { options: options.slice(0, 5) });
    }
    const facts = await clientFacts(ctx, named[0]);
    ctx.steps.push("client_context");
    factSources(ctx, facts);
    // It goes to the client, so only what they know already: no notes, no tasks, nothing undecided.
    const { client, promises } = facts;
    // "… to Sam Rivera": somebody from the office, such as a guest who was in the meeting.
    const people = await asPerson(ctx.deps.sql, ctx.personId, (tx) => tx<{ name: string }[]>`select name from public.people where id <> ${ctx.personId}`);
    const to = people.find((p) => new RegExp(`\\b(?:to|e-?mail|write)\\s+${escaped(p.name)}(?![\\p{L}\\p{N}])`, "iu").test(q))?.name ?? client.contact_name;
    const dates = facts.milestones.filter((m) => m.due_date).slice(0, 4);
    const cite = (kind: string, ids: string[]) => ids.map((id) => `[${ctx.retrieved.findIndex((r) => r.kind === kind && r.refId === id) + 1}]`).join("");
    const body = [
      `Hi ${to?.split(" ")[0] ?? "there"},`,
      "",
      "Thank you for your time. A short overview from our side:",
      ...(promises.length ? ["", "What we promised:", ...promises.map((p) => `- ${p.text}`)] : []),
      ...(dates.length ? ["", "Next dates:", ...dates.map((m) => `- ${m.name}: ${longDay(dateColumn(m.due_date)!)}`)] : []),
      ...(promises.length || dates.length ? [] : ["- Nothing is open right now."]),
      "",
      "Let me know if anything is missing.",
      "",
      "Best,",
      ctx.name,
    ].join("\n");
    const used = `${cite("promise", promises.map((p) => p.id))}${cite("milestone", dates.map((m) => m.id))}` || cite("client", [client.id]);
    return done(`Here is a draft for ${to ?? client.name}, from what we promised ${client.name} and the dates on record ${used}. Notes and tasks are left out. Check it, then send it yourself.`, { drafts: [{ title: `Follow-up to ${to ?? client.name} (${client.name})`, body }] });
  }

  if (/\b(mark|move|set|new task|add (?:a )?task|promised?|commit)\b/i.test(q) && !/\?\s*$/.test(q)) {
    const context = await loadContext(ctx.deps.sql, ctx.office, ctx.today, [ctx.personId]);
    // "Mark the redirect done, and move Go-live to 12 Feb" are two changes.
    const lines = q.split(/[.;]\s+|,?\s+(?:and|then)\s+(?=(?:also\s+|then\s+)?(?:mark|move|set|add|new task)\b)/i).filter((s) => s.trim())
      .map((text, at) => ({ speakerId: ctx.personId, speaker: ctx.name, text, at }));
    ctx.steps.push("propose_change");
    for (const p of checkExtraction(fixtureExtract(lines, context), context, lines).topics.filter((t) => t.clientId).flatMap((t) => t.proposals)) await file(ctx, p);
    if (!ctx.proposed.length) return done("I could not tell which record to change. Name the client and the task, promise or milestone, for example: \"Mark Acme's checkout redirect done\".");
    return done(proposedText(ctx));
  }

  if (/^\s*(?:please\s+)?(?:delete|remove|approve|reject|assign|reassign|hand|give(?! me\b)|rename|cancel|close)\b/i.test(q)) {
    return done("I can only mark tasks, move dates, and add tasks and promises by my simple rules. Do this on the client's page, or in Approvals.");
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
