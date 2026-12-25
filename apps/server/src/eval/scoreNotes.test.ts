import { describe, expect, it } from "vitest";
import { checkExtraction, type CheckedProposal, type CheckedTopic } from "@office/shared";
import { fixtureExtract } from "../meetings/extract.js";
import { NOTES_CASES, NOTES_OFFICE, NOTES_TODAY, type NotesCase } from "./meetings.js";
import { scoreNotes, summarizeNotes } from "./scoreNotes.js";

const proposal = (over: Partial<CheckedProposal>): CheckedProposal => ({ target: "milestone", action: "update", targetId: "delta.beta", fields: { due_date: "2027-03-12" }, summary: "x", line: 0, quote: "Ben: x", kind: "important", ...over });
const topic = (clientId: string | null, ...proposals: CheckedProposal[]): CheckedTopic => ({ title: "x", clientId, projectId: null, summary: "x", lines: [0], proposals });
const meeting = (over: Partial<NotesCase>): NotesCase => ({ id: "t", split: "dev", about: "", lines: [], clients: ["delta"], expected: [{ client: "delta", target: "milestone", action: "update", record: "delta.beta", fields: { due_date: "2027-03-12" } }], ...over });

describe("scoring meeting notes", () => {
  it("counts a change only with the right client, record and value", () => {
    expect(scoreNotes(meeting({}), [topic("delta", proposal({}))], 1, "model")).toMatchObject({ found: 1, wrong: 0, exact: true, clientsFound: 1 });
    // The wrong date is both missed and wrong; so is the right date on another client's record.
    expect(scoreNotes(meeting({}), [topic("delta", proposal({ fields: { due_date: "2027-03-13" } }))], 1, "model")).toMatchObject({ found: 0, wrong: 1, exact: false });
    expect(scoreNotes(meeting({}), [topic("labs", proposal({}))], 1, "model")).toMatchObject({ found: 0, wrong: 1, clientsFound: 0, clientsWrong: 1 });
    // A value nobody mentioned makes it wrong; a note does not.
    expect(scoreNotes(meeting({}), [topic("delta", proposal({ fields: { due_date: "2027-03-12", status: "missed" } }))], 1, "model").wrong).toBe(1);
  });

  it("tells a new record by its words, and accepts what is marked optional", () => {
    const c = meeting({
      expected: [{ client: "delta", target: "task", action: "create", says: ["checklist"], fields: { owner_id: "ben" } }],
      optional: [{ client: "delta", target: "task", action: "create", says: ["ask"] }],
    });
    const made = (title: string, owner_id?: string) => proposal({ target: "task", action: "create", targetId: null, fields: { title, status: "todo", project_id: "delta.api", ...(owner_id ? { owner_id } : {}) } });
    expect(scoreNotes(c, [topic("delta", made("Write the checklist", "ben"), made("Ask their IT"))], 1, "model")).toMatchObject({ found: 1, proposed: 1, wrong: 0, exact: true });
    expect(scoreNotes(c, [topic("delta", made("Write the checklist"), made("Write the checklist", "ben"))], 1, "model")).toMatchObject({ found: 1, wrong: 1 });
  });

  it("asks for the reason somebody gave, in the topic of its client", () => {
    const c = meeting({ why: ["auditor", "can't come"] });
    const say = (clientId: string, summary: string) => ({ ...topic(clientId, proposal({})), summary });
    expect(scoreNotes(c, [say("delta", "The beta moves: the auditors are busy that week.")], 1, "model").whyKept).toBe(true);
    expect(scoreNotes(c, [say("delta", "The beta moves to 12 March.")], 1, "model").whyKept).toBe(false);
    expect(scoreNotes(c, [say("delta", "The beta moves."), say("labs", "The auditors are busy.")], 1, "model").whyKept).toBe(false);
    expect(scoreNotes(meeting({}), [topic("delta", proposal({}))], 1, "model").whyKept).toBeNull();
  });

  it("leaves unplaced topics out: nobody has to decide on them until they are placed", () => {
    const quiet = scoreNotes(meeting({ expected: [], clients: [] }), [topic(null, proposal({}))], 1, "model");
    expect(quiet).toMatchObject({ proposed: 0, exact: true });
    expect(summarizeNotes([quiet])).toMatchObject({ quiet: 1, keptQuiet: 1, recall: null, precision: null });
  });
});

describe("the meetings themselves", () => {
  it("name records that exist, in the split they belong to", () => {
    const ids = new Set(NOTES_OFFICE.clients.flatMap((c) => [...c.projects.flatMap((p) => [...p.milestones.map((m) => m.id), ...p.tasks.map((t) => t.id)]), ...c.promises.map((p) => p.id)]));
    for (const c of NOTES_CASES) {
      for (const e of [...c.expected, ...(c.optional ?? [])]) {
        if (e.record) expect(ids.has(e.record), `${c.id} ${e.record}`).toBe(true);
        expect(c.clients, c.id).toContain(e.client);
        if (e.fields?.owner_id) expect(NOTES_OFFICE.people.some((p) => p.id === e.fields!.owner_id), c.id).toBe(true);
      }
      expect(c.id.startsWith(c.split === "dev" ? "d-" : "h-")).toBe(true);
      expect(c.lines.every((l) => l.text && l.speaker), c.id).toBe(true);
    }
    // Held-out changes are about other clients than development ones.
    const clientsOf = (split: string) => new Set(NOTES_CASES.filter((c) => c.split === split).flatMap((c) => c.expected.map((e) => e.client)));
    expect([...clientsOf("held-out")].filter((x) => clientsOf("dev").has(x))).toEqual([]);
  });

  it("score the offline note-taker, the floor a model is compared with", () => {
    const dev = NOTES_CASES.filter((c) => c.split === "dev").map((c) => scoreNotes(c, checkExtraction(fixtureExtract(c.lines, { ...NOTES_OFFICE, today: NOTES_TODAY }), NOTES_OFFICE, c.lines).topics, 0, "fixture"));
    const s = summarizeNotes(dev);
    expect(s.meetings).toBe(16);
    expect(s.found).toBeGreaterThan(0);
    expect(s.found).toBeLessThan(s.wanted);
  });
});
