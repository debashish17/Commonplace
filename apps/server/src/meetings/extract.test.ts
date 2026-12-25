import { describe, expect, it } from "vitest";
import { checkExtraction, type MeetingContext, type TranscriptLine } from "@office/shared";
import { FIXTURE, structured, type LlmClient } from "../llm/llm.js";
import { extractMeeting, fixtureExtract, parseDate } from "./extract.js";

const ACME = "11111111-1111-4111-8111-111111111111";
const GLOBEX = "22222222-2222-4222-8222-222222222222";
const context: MeetingContext = {
  today: "2026-12-24",
  people: [{ id: "c1111111-1111-4111-8111-111111111111", name: "Priya Shah" }],
  clients: [
    {
      id: ACME,
      name: "Acme Co",
      projects: [{
        id: "a1111111-1111-4111-8111-111111111111",
        name: "Website relaunch",
        milestones: [{ id: "a2222222-2222-4222-8222-222222222222", name: "Go-live", dueDate: "2027-01-29" }],
        tasks: [{ id: "a3333333-3333-4333-8333-333333333333", title: "Fix the checkout redirect", status: "blocked" }],
      }],
      promises: [],
    },
    {
      id: GLOBEX,
      name: "Globex",
      projects: [{ id: "b1111111-1111-4111-8111-111111111111", name: "Data migration", milestones: [], tasks: [{ id: "b2222222-2222-4222-8222-222222222222", title: "Map the legacy fields", status: "in_progress" }] }],
      promises: [],
    },
  ],
};
const line = (speaker: string, text: string): TranscriptLine => ({ speakerId: speaker, speaker, text, at: 0 });

const meeting = [
  line("Theo", "Morning. Let's start with Acme."),
  line("Priya", "Their payment provider fixed it, so the checkout redirect is done."),
  line("Theo", "Then let's move Go-live to 5 Feb."),
  line("Priya", "We promised them a launch plan by 10 Jan."),
  line("Maya", "On Globex, mapping the legacy fields is finished."),
  line("Maya", "Separately, new task: renew the office internet contract."),
];

describe("meeting extraction (M5)", () => {
  it("reads dates on or after the meeting day", () => {
    expect(parseDate("5 Feb", "2026-12-24")).toBe("2027-02-05");
    expect(parseDate("February 5th", "2026-12-24")).toBe("2027-02-05");
    expect(parseDate("28 Dec", "2026-12-24")).toBe("2026-12-28");
    expect(parseDate("2027-03-01", "2026-12-24")).toBe("2027-03-01");
    expect(parseDate("soon", "2026-12-24")).toBeNull();
  });

  it("splits a meeting into one topic per client, with sourced lines and proposals", () => {
    const out = checkExtraction(fixtureExtract(meeting, context), context, meeting);
    const acme = out.topics.find((t) => t.clientId === ACME)!;
    const globex = out.topics.find((t) => t.clientId === GLOBEX)!;
    expect(acme.lines).toEqual([0, 1, 2, 3]);
    expect(acme.proposals.map((p) => [p.target, p.action, p.fields, p.kind])).toEqual([
      ["task", "update", { status: "done" }, "everyday"],
      ["milestone", "update", { due_date: "2027-02-05" }, "important"],
      ["promise", "create", { text: "A launch plan by 10 Jan", due_date: "2027-01-10", client_id: ACME }, "important"],
    ]);
    expect(globex.proposals.map((p) => p.fields)).toEqual([{ status: "done" }]);
    expect(acme.proposals[1].quote).toBe("Theo: Then let's move Go-live to 5 Feb.");
    expect(out.summary).toMatch(/Acme Co and Globex/);
  });

  it("takes the project a line names, and does not guess between two equal records", () => {
    const acme = context.clients[0];
    const app = { id: "a4444444-4444-4444-8444-444444444444", name: "Mobile app", milestones: [{ id: "a5555555-5555-4555-8555-555555555555", name: "Go-live", dueDate: "2027-03-01" }], tasks: [] };
    const two: MeetingContext = { ...context, clients: [{ ...acme, projects: [...acme.projects, app] }] };
    const filed = (text: string) => fixtureExtract([line("Theo", text)], two).topics.flatMap((t) => t.proposals).map((p) => [p.targetId, p.fields]);
    expect(filed("For Acme, move Go-live to 5 March.")).toEqual([]);
    expect(filed("For Acme's mobile app, move Go-live to 5 March.")).toEqual([[app.milestones[0].id, { due_date: "2027-03-05" }]]);
    expect(filed("Acme, new task for the Mobile app: write the store text")).toEqual([[null, { title: "Write the store text", project_id: app.id }]]);
    expect(filed("We promised Acme Co a training day by 19 March")).toEqual([[null, { text: "A training day by 19 March", due_date: "2027-03-19" }]]);
  });

  it("takes a question for a decision only when the answer is yes", () => {
    const asked = (...answer: TranscriptLine[]) =>
      fixtureExtract([line("Theo", "Acme asked to move Go-live to 5 Feb. Shall we?"), ...answer], context).topics.flatMap((t) => t.proposals).map((p) => p.fields);
    expect(asked(line("Maya", "Yes, let's do that."))).toEqual([{ due_date: "2027-02-05" }]);
    expect(asked(line("Maya", "No, keep it as it is."))).toEqual([]);
    expect(asked(line("Theo", "Sure they will ask again."))).toEqual([]);
    expect(asked()).toEqual([]);
  });

  it("keeps the topic it cannot place on a client for the drawer", () => {
    const lines = [line("Maya", "New task: renew the office internet contract.")];
    const out = checkExtraction(fixtureExtract(lines, context), context, lines);
    expect(out.topics).toHaveLength(1);
    expect(out.topics[0].clientId).toBeNull();
    expect(out.topics[0].proposals[0].fields).toEqual({ title: "Renew the office internet contract" });
  });

  it("drops what the records do not support: unknown ids, clients, fields and deletions", () => {
    const out = checkExtraction({
      summary: "x",
      topics: [
        { title: "Acme", clientId: ACME, summary: "x", lines: [0, 99], proposals: [
          { target: "task", action: "update", targetId: "b2222222-2222-4222-8222-222222222222", fields: { status: "done" }, summary: "Globex task under Acme", line: 0 },
          { target: "task", action: "update", targetId: "a3333333-3333-4333-8333-333333333333", fields: { status: "flying" }, summary: "bad status", line: 0 },
          { target: "task", action: "delete", targetId: "a3333333-3333-4333-8333-333333333333", fields: {}, summary: "delete", line: 0 },
          { target: "milestone", action: "update", targetId: "a2222222-2222-4222-8222-222222222222", fields: { due_date: "next week" }, summary: "bad date", line: 0 },
          { target: "milestone", action: "update", targetId: "a2222222-2222-4222-8222-222222222222", fields: { due_date: "2027-02-30" }, summary: "no such day", line: 0 },
          { target: "task", action: "update", targetId: "a3333333-3333-4333-8333-333333333333", fields: { status: "done" }, summary: "nobody said it", line: null },
          { target: "task", action: "update", targetId: "a3333333-3333-4333-8333-333333333333", fields: { status: "done" }, summary: "a line that is not there", line: 7 },
        ] },
        { title: "Made up", clientId: "99999999-9999-4999-8999-999999999999", summary: "x", lines: [1], proposals: [
          { target: "task", action: "update", targetId: "task-12", fields: { status: "done" }, summary: "a made-up record", line: 1 },
        ] },
      ],
    }, context, meeting.slice(0, 2));
    expect(out.topics[0].lines).toEqual([0]);
    expect(out.topics[0].proposals).toEqual([]);
    expect(out.topics[1].clientId).toBeNull();
    expect(out.topics[1].proposals).toEqual([]);
  });

  it("quotes the line that names the new day, and the answer to a question", () => {
    const said = [
      line("Theo", "Acme asked for one more week. Let's move Go-live from the 4th to 11 February."),
      line("Priya", "Agreed. Then I will have the checklist ready by 3 February."),
      line("Theo", "Shall we move it again, to February 18th?"),
      line("Maya", "Yes, let's do that."),
    ];
    const quote = (due_date: string, at: number, lines = said) => checkExtraction({
      summary: "x",
      topics: [{ title: "Acme", clientId: ACME, summary: "x", lines: [0], proposals: [
        { target: "milestone", action: "update", targetId: "a2222222-2222-4222-8222-222222222222", fields: { due_date }, summary: "Move Go-live", line: at },
      ] }],
    }, context, lines).topics[0].proposals[0].quote.split("\n");
    const words = said.map((l) => `${l.speaker}: ${l.text}`);
    expect(quote("2027-02-11", 0)).toEqual([words[0]]);
    expect(quote("2027-02-11", 1)).toEqual([words[0], words[1]]); // the model picks the line that agreed
    expect(quote("2027-02-18", 2)).toEqual([words[2], words[3]]);
    expect(quote("2027-02-18", 3)).toEqual([words[2], words[3]]);
    expect(quote("2027-03-01", 1)).toEqual([words[1]]); // nobody named that day
    expect(quote("2027-02-11", 1, [line("Theo", `To 11 February. ${"x".repeat(390)}`), said[1]])[0]).toHaveLength(400);
  });

  it("gives work to the person who took it on, and to nobody it does not know", () => {
    const propose = (owner_id: string) => checkExtraction({
      summary: "x",
      topics: [{ title: "Acme", clientId: ACME, summary: "x", lines: [0], proposals: [
        { target: "task", action: "create", targetId: null, fields: { title: "Chase the provider", owner_id }, summary: "New task", line: 0 },
      ] }],
    }, context, meeting.slice(0, 1)).topics[0].proposals[0].fields;
    expect(propose(context.people[0].id)).toMatchObject({ title: "Chase the provider", owner_id: context.people[0].id });
    expect(propose("d1111111-1111-4111-8111-111111111111")).not.toHaveProperty("owner_id");
  });

  it("shows the model short ids and reads them back; ones it makes up name nothing", async () => {
    let seen = "";
    const model: LlmClient = {
      name: "test:model",
      completeJson: async (_system, user) => {
        seen = user;
        return JSON.stringify({ summary: "x", topics: [
          { title: "Acme", clientId: "c1", summary: "x", lines: [2], proposals: [
            { target: "milestone", action: "update", targetId: "m1", fields: { due_date: "2027-02-05" }, summary: "Move Go-live", line: 2 },
            { target: "task", action: "create", targetId: null, fields: { title: "Call the provider", owner_id: "u1", project_id: "p1" }, summary: "New task", line: 1 },
            { target: "task", action: "update", targetId: "t99", fields: { status: "done" }, summary: "made up", line: 1 },
          ] },
        ] });
      },
    };
    const out = checkExtraction((await extractMeeting(model, meeting, context)).value, context, meeting);
    expect(seen).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
    expect(out.topics[0].clientId).toBe(ACME);
    expect(out.topics[0].proposals.map((p) => [p.targetId, p.fields])).toEqual([
      ["a2222222-2222-4222-8222-222222222222", { due_date: "2027-02-05" }],
      [null, { title: "Call the provider", owner_id: "c1111111-1111-4111-8111-111111111111", project_id: "a1111111-1111-4111-8111-111111111111" }],
    ]);
  });

  it("tells the model whose room the meeting was in, when that client may be named", async () => {
    const seen = async (roomOf?: string | null) => {
      let user = "";
      await extractMeeting({ name: "test:model", completeJson: async (_s, u) => { user = u; return JSON.stringify({ summary: "x", topics: [] }); } }, meeting, { ...context, roomOf });
      return (JSON.parse(user) as { room?: string }).room;
    };
    expect(await seen(GLOBEX)).toBe("c2");
    expect(await seen("99999999-9999-4999-8999-999999999999")).toBeUndefined();
    expect(await seen()).toBeUndefined();
  });

  it("validates a model's answer, retries once, then falls back to the fixture", async () => {
    let calls = 0;
    const bad: LlmClient = { name: "test:bad", completeJson: async () => { calls += 1; return "{\"summary\": 3}"; } };
    const out = await extractMeeting(bad, meeting, context);
    expect(calls).toBe(2);
    expect(out.by).toBe("fixture");
    const good: LlmClient = { name: "test:good", completeJson: async () => JSON.stringify({ summary: "Short.", topics: [] }) };
    expect((await extractMeeting(good, meeting, context)).by).toBe("model");
    expect((await structured(FIXTURE, { system: "", user: "", schema: { safeParse: () => ({ success: false }) } as never, fixture: () => 1 })).value).toBe(1);
  });
});
