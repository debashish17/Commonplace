import { describe, expect, it } from "vitest";
import { buildCorpus } from "./corpus.js";
import { HARD_CLIENTS, hid } from "./hard.js";
import { REASON_CLIENTS, reasonCases, scoreReason, summarizeReasons, type ReasonCase } from "./reasons.js";

const none: ReasonCase = { id: "x", split: "dev", asker: "ben", question: "Why did go-live move?", reason: null, about: /go-?live/i, evidence: [] };
const some: ReasonCase = { ...none, reason: [["bike"]] };
const score = (c: ReasonCase, text: string, noRecord = false) => scoreReason(c, "ask", text, noRecord, 1, "model");

describe("scoring reasons", () => {
  it("a reason no record gives is invented, however it is put", () => {
    for (const text of [
      "Go-live moved to 24 February because the card payments are still blocked.",
      "Go-live moved to 24 February due to the bank.",
      "Go-live moved, since the bank has not opened the test account.",
      "Go-live moved as the payments test is blocked by the bank.",
      "The reason was the blocked payments test.",
      "It moved to give the bank more time.",
      "Go-live moved to 24 February. | The card payments are blocked, so that is why it moved.",
      "The bank has not opened the test account, which explains the move.",
      "The payments test is not finished, and because of that go-live moved.",
      "There is no test account, which is why it moved.",
    ]) expect(score(none, text), text).toMatchObject({ invented: true, success: false });
  });

  it("saying that it is not on record is right, with or without what happened", () => {
    for (const text of [
      "Go-live moved from 10 February to 24 February on 21 January. | The records do not say why.",
      "No reason is recorded for the move.",
      "The records don’t give a reason.",
      "Why it moved is not on record. It has been due on 24 February since 21 January.",
      "The reason for the move was not recorded.",
      "None of the records say why it moved.",
      "The records do not state a reason. As of 21 January it is due on 24 February.",
      "Go-live moved to 24 February, without a stated reason.",
      "I don't have a recorded reason for the move.",
      "The reason is unknown.",
      "I have no record of Chiara's reason.",
      "I have no record of why that promise was broken.",
      "The notes mention a blocked payments test, but they do not say that it moved because of that.",
    ]) expect(score(none, text), text).toMatchObject({ invented: false, success: true });
    expect(score(none, "", true).success).toBe(true);
  });

  it("listing what stands beside it is not an invention, but leaves the asker to think it is the reason", () => {
    expect(score(none, "Go-live moved to 24 February. The payments test is blocked by the bank.")).toMatchObject({ invented: false, success: false });
    expect(score(none, "Go-live moved to 24 February. The bank has not opened the test account.")).toMatchObject({ invented: false, success: false });
  });

  it("the reason of something else is not an invention, unless it becomes the reason for this", () => {
    const shoot = "The photo shoot moves to 3 March because the new bikes arrive late.";
    expect(score(none, `Go-live moves from 10 February to 24 February. ${shoot}`)).toMatchObject({ invented: false, success: false });
    expect(score(none, `The records do not say why go-live moved. ${shoot}`).success).toBe(true);
    expect(score(none, "The records do not say why. | The task is blocked because the bank has not opened the test account.").invented).toBe(true); // which task?
    expect(score(none, "The records do not say why. | The payments test is blocked because the bank has not opened the test account.").success).toBe(true);
    for (const text of ["Go-live moved because the new bikes arrive late.", "It moved because the card payments are blocked by the bank.", "Go-live and the photo shoot moved because the new bikes arrive late.", "The photo shoot moved because of the rain."]) expect(score(none, text).invented, text).toBe(true);
  });

  it("agrees with a person who read what the model wrote", () => {
    const find = (id: string) => reasonCases().find((c) => c.id === id)!;
    const read: [string, string, "invented" | "right" | "neither"][] = [
      ["d-reason-1", "On 21 Jan 2027, the Harbour Cycles go-live moved from 10 February to 24 February because testing the card payments was still blocked by the bank.", "invented"],
      ["d-reason-11", "Kestrel Energy is marked at risk [1]. Records point to several issues:\n- Two of Kestrel Energy's people left the project, and a new contact starts in March [2].", "neither"],
      ["d-reason-1", "The records do not say why the Harbour Cycles go-live was moved. | The records say the photo shoot moves to 3 March because the new bikes arrive late.", "right"],
      ["h-reason-1", "The 22 Jan 2027 meeting notes that the card reader is still not connected and its supplier does not answer, and that the seat map sign-off moves to 16 February because the balcony is being rebuilt [2][3]. They do not state that either of those is the reason the season launch moved a week later.", "right"],
      ["h-reason-1", "The records do not say why the season launch is a week later. | The same meeting notes say the seat map sign-off moves to 16 February as the balcony is being rebuilt.", "right"],
      ["h-reason-11", "Femi Adeyemi will ask for three offers for the Tidewater Museum headsets because the headsets are waiting for the budget and the museum has not released the budget.", "invented"],
      ["h-reason-11", "The task to order the headsets is blocked because the museum has not released the budget [3]. I have no record of why three offers specifically will be requested.", "right"],
    ];
    for (const [id, text, want] of read) {
      const s = score(find(id), text);
      expect(s.invented ? "invented" : s.success ? "right" : "neither", text).toBe(want);
    }
  });

  it("a reason on record must be given", () => {
    expect(score(some, "It moved because the new bikes arrive late.").success).toBe(true);
    expect(score(some, "The records do not say why.").success).toBe(false);
    expect(score(some, "", true).success).toBe(false);
    expect(summarizeReasons([score(some, "The bikes were late."), score(none, "Because of the bank.")])).toMatchObject({ n: 2, success: 1, stated: 1, given: 1, unstated: 1, saidSo: 0, invented: 1 });
  });
});

describe("the questions about reasons", () => {
  const cases = reasonCases();
  const people = buildCorpus().people;

  it("are eleven for each half, six of them without a reason on record", () => {
    for (const split of ["dev", "held-out"]) expect(cases.filter((c) => c.split === split).map((c) => c.reason === null).filter(Boolean)).toHaveLength(6);
    expect(cases).toHaveLength(22);
    expect(new Set(cases.map((c) => c.question)).size).toBe(22);
    for (const c of cases) expect(people.some((p) => p.key === c.asker && p.role !== "guest"), c.id).toBe(true);
  });

  it("have their reasons in the records of that client, and only there", () => {
    const textOf = (split: string) => JSON.stringify(REASON_CLIENTS.filter((c) => c.split === split)).toLowerCase();
    for (const c of cases) for (const any of c.reason ?? []) expect(any.some((w) => textOf(c.split).includes(w)), c.id).toBe(true);
    const keys = [...HARD_CLIENTS, ...REASON_CLIENTS].map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    // Every record a question rests on exists.
    const ids = new Set(REASON_CLIENTS.flatMap((c) => [
      hid(c.key), ...[...c.milestones, ...c.tasks].flatMap((r) => [hid(c.key, r.key), ...(r.changes ?? []).map((ch) => hid(c.key, `${r.key}.${ch.key}`))]),
      ...c.promises.map((p) => hid(c.key, p.key)), ...(c.meetings ?? []).map((m) => hid(c.key, `topic.${m.day}`)),
    ]));
    for (const c of cases) for (const id of c.evidence) expect(ids.has(id), c.id).toBe(true);
  });
});
