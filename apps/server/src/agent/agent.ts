import { AgentStep, CHOICES_MAX, type AgentReply } from "@office/shared";
import { officeOf } from "../access/offices.js";
import { AskError } from "../ask/http.js";
import { refreshSearch, type AskDeps } from "../ask/pipeline.js";
import { officeToday } from "../clock.js";
import { isFixture, structured } from "../llm/llm.js";
import { withClients } from "./keep.js";
import { offlineAgent, proposedText, type Message } from "./offline.js";
import { cited, runTool, unmarked, visibleClients, type Ctx } from "./tools.js";

/**
 * Ada, the AI coworker's agent (M8). It answers in a short loop: call a tool, read the result,
 * call another or reply. Tools read as the person asking (row-level security), and the only
 * write is propose_change, which always waits for approval. Drafts are text: Ada never sends.
 * With no model, or when it fails, plain rules handle the same requests (offline.ts).
 */
export type AgentDeps = AskDeps;

/** Model calls per message. The last one must be a reply. */
const MAX_STEPS = 7;
const A_DATE = /\b\d{1,2}(?:st|nd|rd|th)? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\b20\d\d-\d\d\b/i;

export const ADA_PROMPT = `You are Ada, the AI coworker of a small client-services team, inside their virtual office.
You help with their clients' records: answer, brief, draft follow-ups, and propose record changes.
Rules:
- Use only what your tools return. Never invent facts, names, dates or promises. Write people's names, never "he" or "she".
- Give a reason, in a reply or in a draft, only when a record says that it is the reason. That two things stand in the same record does not make one the reason for the other. Asked why when no record says it: say what happened, and that the records do not say why.
- Cite the records you used as [n], with the numbers your tools gave them.
- You never send anything: write emails as drafts for the person to check and send. A draft goes to a client: leave out internal notes and anything about another client.
- You cannot delete or approve anything either. Say so, and where they can: a record is removed on its client's page, a change is approved in Approvals. Never file another change instead, such as marking a task done that nobody did.
- Record changes: call propose_change once per change; it only proposes. A person approves it in Approvals. Say so. A change that is waiting or was rejected did not happen.
- If it is not clear which client, record or person they mean, do not guess: reply with a short question, and put the choices in "options", the likeliest first, ${CHOICES_MAX} at most.
- If the records do not answer, say you have no record of it.
Tools (call one per step):
- search_records {"query": string, "as_of": "YYYY-MM-DD" or null}: find records by keyword and meaning; as_of adds how they stood on a past day.
- list_records {"question": string}: EVERY record that fits a plain question for a list, such as "which tasks are blocked at Acme?", "what is due next week?", "what is Priya working on?", "which clients does Theo lead?", "what is overdue?", "what changed for Acme last week?". Use it, not search_records, when they ask for all of something.
- client_context {"client": string}: a client's contact, status, projects, milestones, open tasks and promises, waiting changes, and what happened lately.
- open_meetings {}: the latest business meetings with their summaries.
- my_day {}: the person's morning brief.
- propose_change {"target": "task"|"milestone"|"promise", "action": "create"|"update", "record": n, "client": string, "project": string, "fields": object, "summary": string}
  To update, give "record", the number of that record. To create, give "client", and "project" when the client has several. "fields" holds only the values that change.
  Fields: task {title, status (todo|in_progress|blocked|done), owner (a person's name), due_date (YYYY-MM-DD), note}; milestone {name, due_date, status (upcoming|done|missed)}; promise {text, owner, due_date, status (open|kept|broken)}.
Every answer is ONE JSON object and nothing else: no words before or after it, not even to say what you will do next. What the person should read goes in "reply".
{"type": "tool", "tool": "<name>", "args": {...}}  or  {"type": "reply", "reply": "<text>", "drafts": [{"title": "...", "body": "..."}], "options": ["..."]}
"stepsLeft" says how many steps remain: when it is 1, reply.`;

export async function runAgent(deps: AgentDeps, personId: string, name: string, messages: Message[]): Promise<AgentReply> {
  const today = deps.today?.() ?? officeToday();
  const asked = [...messages].reverse().find((m) => m.role === "user")?.text ?? "";
  const office = await officeOf(deps.sql, personId);
  if (!office) throw new AskError(403, "not a member of this office");
  const ctx: Ctx = { deps, office, personId, name, today, asked, retrieved: [], proposed: [], filed: new Set(), steps: [] };
  await refreshSearch(deps, office);
  return withClients(ctx, messages, await answer(ctx, messages));
}

async function answer(ctx: Ctx, messages: Message[]): Promise<AgentReply> {
  const { deps, today, name } = ctx;
  if (isFixture(deps.llm)) return offlineAgent(ctx, messages);

  const results: { tool: string; args: unknown; result: unknown }[] = [];
  for (let left = MAX_STEPS; left > 0; left -= 1) {
    const user = JSON.stringify({ today, me: name, conversation: messages, toolResults: results, stepsLeft: left });
    const out = await structured(deps.llm, { system: ADA_PROMPT, user, schema: AgentStep, fixture: (): AgentStep => ({ type: "reply", reply: "", drafts: [], options: [] }) });
    if (out.by === "fixture") break; // the model failed twice
    if (out.value.type === "reply") {
      const { reply, sources } = cited(ctx, out.value.reply);
      const { options } = out.value;
      const drafts = out.value.drafts.map(unmarked);
      // A question back, or a change to approve, stands for itself; anything else that states facts needs a source.
      const unsourced = !sources.length && !options.length && !ctx.proposed.length && (A_DATE.test(reply) || (await visibleClients(ctx)).some((c) => reply.includes(c.name)));
      return { reply, drafts, options, proposed: ctx.proposed, sources, by: "model", steps: ctx.steps, ...(unsourced ? { uncited: true } : {}) };
    }
    results.push({ tool: out.value.tool, args: out.value.args, result: await runTool(ctx, out.value) });
  }
  // Changes already filed are real: say so, instead of starting over and filing them again.
  if (ctx.proposed.length) {
    return { reply: `${proposedText(ctx)} I could not finish the rest, so check what is missing.`, drafts: [], options: [], proposed: ctx.proposed, sources: [], by: "model", steps: ctx.steps };
  }
  const plain = await offlineAgent({ ...ctx, retrieved: [], steps: [] }, messages);
  return { ...plain, reply: `${plain.reply}\n\n(The AI is not answering right now, so this comes from my simple rules. Check that nothing is missing.)` };
}
