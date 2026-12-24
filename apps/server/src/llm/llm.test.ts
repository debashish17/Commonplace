import { describe, expect, it } from "vitest";
import { jsonIn } from "./llm.js";

describe("reading a model's answer", () => {
  it("finds the JSON object, alone, fenced, or after a sentence", () => {
    const want = { type: "reply", reply: 'She said "done {really}" \\ ok' };
    const json = JSON.stringify(want);
    expect(jsonIn(json)).toEqual(want);
    expect(jsonIn(`\`\`\`json\n${json}\n\`\`\``)).toEqual(want);
    expect(jsonIn(`I'll look that up first.\n\n${json}\n\nOne moment.`)).toEqual(want);
    expect(jsonIn(`${json}\n{"type":"tool"}`)).toEqual(want); // one step at a time: the first
  });

  it("refuses what holds no whole object", () => {
    for (const text of ["", "I'll pull up Acme's records.", '{"type": "reply", "reply": "cut o', "so } it { goes"]) expect(() => jsonIn(text), text).toThrow(SyntaxError);
  });
});
