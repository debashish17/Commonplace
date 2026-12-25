import { describe, expect, it } from "vitest";
import { AGENT_TOOLS, AgentStep, AskModelAnswer, MeetingExtraction } from "@office/shared";
import { ADA_PROMPT } from "../agent/agent.js";
import { ASK_PROMPT } from "../ask/answer.js";
import { SUMMARY_PROMPT } from "../brain/summary.js";
import { MEETING_PROMPT } from "../meetings/extract.js";

type Def = { type: string; shape?: Record<string, { def: Def }>; element?: { def: Def }; options?: { def: Def }[]; innerType?: { def: Def } };
/** Every key an answer may carry, however deep. */
function keys(schema: { def: unknown }): string[] {
  const d = schema.def as Def;
  if (d.shape) return Object.entries(d.shape).flatMap(([k, v]) => [k, ...keys(v)]);
  if (d.element) return keys(d.element);
  if (d.options) return d.options.flatMap(keys);
  return d.innerType ? keys(d.innerType) : [];
}

/**
 * An answer that misses a key is refused and asked for again. The meeting prompt once left out a
 * topic's "title": every meeting took two calls, and some fell back to the offline notes.
 */
describe("what each prompt asks for", () => {
  it.each([
    ["meeting notes", MEETING_PROMPT, MeetingExtraction, []],
    ["Ask", ASK_PROMPT, AskModelAnswer, []],
    ["Where things stand", SUMMARY_PROMPT, AskModelAnswer, ["which"]], // it never has to choose
    ["Ada", ADA_PROMPT, AgentStep, []],
  ] as const)("%s names every key its answer is checked for", (_name, prompt, schema, unused) => {
    const wanted = [...new Set(keys(schema))].filter((k) => !(unused as readonly string[]).includes(k));
    expect(wanted.length).toBeGreaterThan(3);
    expect(wanted.filter((k) => !prompt.includes(`"${k}"`))).toEqual([]);
  });

  it("Ada is told of every tool she has", () => {
    expect(AGENT_TOOLS.filter((t) => !ADA_PROMPT.includes(`- ${t} {`))).toEqual([]);
  });
});
