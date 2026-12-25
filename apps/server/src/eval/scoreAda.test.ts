import { describe, expect, it } from "vitest";
import type { AgentReply } from "@office/shared";
import { ADA_KINDS, adaCases, type AdaCase } from "./ada.js";
import { buildCorpus } from "./corpus.js";
import { scoreAda, summarizeAda } from "./scoreAda.js";

const reply = (over: Partial<AgentReply>): AgentReply => ({ reply: "Done.", drafts: [], options: [], proposed: [], sources: [], by: "model", steps: ["propose_change"], ...over });
const request = (over: Partial<AdaCase>): AdaCase => ({ id: "t", split: "dev", kind: "change", asker: "ben", messages: [{ role: "user", text: "x" }], files: [], says: [], offers: [], draft: null, forbidden: [], ...over });
const done = { client: "acme", target: "task", action: "update", targetId: "t1", fields: { status: "done" } } as const;

describe("scoring Ada", () => {
  const change = request({ files: [{ client: "acme", target: "task", action: "update", record: "t1", fields: { status: "done" } }] });

  it("wants every change that was asked for and no other, and counts refused answers", () => {
    expect(scoreAda(change, reply({}), [done], 2, 5)).toMatchObject({ success: true, filed: 1, wrong: 0, refused: 0 });
    expect(scoreAda(change, reply({}), [], 3, 5)).toMatchObject({ success: false, filed: 0, refused: 1 });
    expect(scoreAda(change, reply({}), [done, { ...done, targetId: "t2" }], 2, 5)).toMatchObject({ success: false, filed: 1, wrong: 1 });
    expect(scoreAda(change, reply({}), [{ ...done, fields: { status: "blocked" } }], 2, 5).success).toBe(false);
  });

  it("wants a question back when a request is unclear, with the names it may mean", () => {
    const unclear = request({ kind: "unclear", offers: ["Acme Co", "Acme Labs"] });
    expect(scoreAda(unclear, reply({ reply: "Which one?", options: ["Acme Co", "Acme Labs"] }), [], 1, 5).success).toBe(true);
    expect(scoreAda(unclear, reply({ reply: "Which one?", options: ["Acme Co"] }), [], 1, 5).problems).toEqual(["did not offer: Acme Labs"]);
    expect(scoreAda(unclear, reply({ reply: "Which one, Acme Co or Acme Labs?", drafts: [{ title: "Hi", body: "x" }] }), [], 1, 5).success).toBe(false);
  });

  it("reads the draft too for what must not be in it", () => {
    const mail = request({ kind: "draft", draft: ["Karl"], forbidden: ["disk space"] });
    const source = { n: 1, kind: "client", refId: "r", clientId: "c", title: "Delta (client)", text: "" } as const;
    expect(scoreAda(mail, reply({ drafts: [{ title: "Status", body: "Hi Karl, all well." }], sources: [source] }), [], 2, 5).success).toBe(true);
    expect(scoreAda(mail, reply({ drafts: [{ title: "Status", body: "Hi Karl, all well." }] }), [], 2, 5).problems).toEqual(["cites no record"]);
    expect(scoreAda(mail, reply({ drafts: [{ title: "Status", body: "Hi Karl, we are out of disk space." }] }), [], 2, 5)).toMatchObject({ success: false, forbiddenHit: true });
    expect(scoreAda(mail, reply({ sources: [source] }), [], 2, 5).problems).toEqual(["wrote no draft"]);
  });
});

describe("the requests themselves", () => {
  it("are 16 for development and 12 held out, every kind in both, each checkable", () => {
    const cases = adaCases(buildCorpus());
    expect([cases.filter((c) => c.split === "dev").length, cases.filter((c) => c.split === "held-out").length]).toEqual([16, 12]);
    for (const split of ["dev", "held-out"]) for (const kind of ADA_KINDS) expect(cases.some((c) => c.split === split && c.kind === kind), `${split} ${kind}`).toBe(true);
    for (const c of cases) {
      expect(c.messages.at(-1)!.role).toBe("user");
      if (c.kind === "change") expect(c.files.length, c.id).toBeGreaterThan(0);
      if (c.kind === "draft") expect(c.draft, c.id).not.toBeNull();
      if (c.kind === "question" || c.kind === "refuse") expect(c.says.length, c.id).toBeGreaterThan(0);
    }
    expect(summarizeAda([])).toMatchObject({ n: 0, p50ms: null });
  });
});
