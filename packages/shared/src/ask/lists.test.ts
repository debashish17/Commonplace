import { describe, expect, it } from "vitest";
import { listAsked, type Known, type ListAsked } from "./lists.js";

const TODAY = "2027-02-03"; // a Wednesday
const known: Known = {
  people: [{ id: "priya", name: "Priya Shah" }, { id: "theo", name: "Theo Grant" }, { id: "will", name: "Will Moss" }],
  clients: [{ id: "acme", name: "Acme Co" }, { id: "nw", name: "Northwind Traders" }, { id: "nl", name: "Northwind Labs" }, { id: "os", name: "Open Studio" }, { id: "next", name: "Next Retail" }],
  projects: [{ id: "site", name: "Website relaunch", clientId: "acme" }, { id: "app1", name: "Mobile app", clientId: "nw" }, { id: "app2", name: "Mobile app", clientId: "nl" }],
};
const ask = (q: string) => listAsked(q, TODAY, "theo", known);
/** What was understood, short: kinds, states, from..to, whose, where. */
const got = (q: string) => {
  const a = ask(q);
  if (!a) return null;
  const states = [...new Set(Object.values(a.states as Record<string, string[]>).flat())].join("/");
  return [a.kinds.join("+"), states || "any", a.from || a.to ? `${a.from ?? ""}..${a.to ?? ""}` : "", a.owner ? `${a.leads ? "led by " : ""}${a.owner}` : "", [...a.clients, ...a.projects].join(",")].filter(Boolean).join(" | ");
};
const [TODO, OPEN] = ["todo/in_progress/blocked", "todo/in_progress/blocked/upcoming/open"];

describe("questions that ask for a list", () => {
  it.each<[string, string]>([
    // by state
    ["What is blocked?", "task | blocked"],
    ["what's blocked at acme", "task | blocked | acme"],
    ["Which tasks are stuck for Northwind Labs?", "task | blocked | nl"],
    ["What is holding the Website relaunch up?", "task | blocked | site"],
    ["Which clients are at risk?", "client | at_risk"],
    ["List all paused accounts", "client | paused"],
    ["Which promises did we break?", "promise | broken"],
    ["What did we promise Acme?", "promise | any | acme"],
    ["Show me everything that's in progress for Open Studio", "task | in_progress | os"],
    ["Which tasks are done on the website relaunch?", "task | done | site"],
    ["What is still open for Acme?", `task+milestone+promise | ${OPEN} | acme`],
    ["What are all the milestones of the Website relaunch?", "milestone | any | site"],
    // open and finished ones: no state is left out
    ["List our open and past commitments to Acme.", "promise | any | acme"],
    ["Show me open and closed tasks for Acme", "task | any | acme"],
    ["Which tasks for Acme are not yet finished?", `task | ${TODO} | acme`],
    ["How many clients do we have?", "client | any"],
    ["What projects does Acme have?", "project | any | acme"],
    // by day
    ["What is due this week?", `task+milestone+promise | ${OPEN} | 2027-02-01..2027-02-07`],
    ["What's due today?", `task+milestone+promise | ${OPEN} | 2027-02-03..2027-02-03`],
    ["Which deadlines are coming up in the next ten days?", `milestone | upcoming | 2027-02-03..2027-02-13`],
    ["What is due next week for Next Retail?", `task+milestone+promise | ${OPEN} | 2027-02-08..2027-02-14 | next`],
    ["Which tasks are due by Friday?", `task | ${TODO} | ..2027-02-05`],
    ["What has to be done before 1 March?", `task+milestone+promise | ${OPEN} | ..2027-02-28`],
    ["Which milestones are in March?", `milestone | upcoming | 2027-03-01..2027-03-31`],
    ["When is the next milestone for Acme?", `milestone | upcoming | 2027-02-03.. | acme`],
    ["What is overdue?", "task+milestone+promise | todo/in_progress/blocked/upcoming/missed/open | ..2027-02-02"],
    ["Are we late on anything for Acme?", "task+milestone+promise | todo/in_progress/blocked/upcoming/missed/open | ..2027-02-02 | acme"],
    // by person
    ["What is Priya working on?", `task+promise | ${TODO}/open | priya`],
    ["What's on Priya Shah's plate this week?", `task+promise | ${TODO}/open | 2027-02-01..2027-02-07 | priya`],
    ["What do I have to do tomorrow?", `task+promise | ${TODO}/open | 2027-02-04..2027-02-04 | theo`],
    ["Show my tasks", `task | ${TODO} | theo`],
    ["Which clients does Priya lead?", "client | any | led by priya"],
    ["Which clients does Theo work on?", "client | any | theo"],
    // what happened, and what waits
    ["What changed for Acme last week?", "event | any | 2027-01-25..2027-02-03 | acme"],
    ["What happened since Monday?", "event | any | 2027-02-01..2027-02-03"],
    ["Anything new at Northwind Traders?", "event | any | 2027-01-20..2027-02-03 | nw"],
    ["What did Priya change yesterday?", "event | any | 2027-02-02..2027-02-03 | priya"],
    ["What is waiting for my approval?", "change | pending"],
    ["Which changes for Acme still need approval?", "change | pending | acme"],
    ["Which proposals were rejected?", "change | rejected"],
  ])("%s", (question, want) => {
    expect(got(question)).toBe(want);
  });

  it.each([
    "When is Go-live?", "Who owns the launch checklist?", "Who leads Acme?", "Why is the checkout redirect blocked?", "Is the design signed off?",
    "What is the status of the launch checklist?", "What is the due date of the beta?", "Summarise the website relaunch", "Has staging been set up?",
    "What is our contact's email at Acme?", "How is Acme doing?", "What did Alex say about the budget?", "Which client does Omar Haddad work for?",
  ])("one thing, left to search: %s", (question) => {
    expect(got(question)).toBeNull();
  });

  it("a name nobody knows is not read as everything", () => {
    for (const q of ["What is blocked at Globex?", "what is blocked at globex", "Which promises did we make to Initech?", "What changed for Umbrella last week?"]) expect(got(q), q).toBeNull();
  });

  it("half a name two clients share means both; a whole one means that one", () => {
    expect(ask("What is due this week for Northwind?")!.clients.sort()).toEqual(["nl", "nw"]);
    expect(ask("What is due this week for Northwind Labs?")!.clients).toEqual(["nl"]);
    expect(ask("What is blocked on the mobile app?")!.projects.sort()).toEqual(["app1", "app2"]);
    expect(ask("What is blocked on Northwind Labs' mobile app?")!.projects).toEqual(["app2"]);
    // Somebody called Will, not the word "will".
    expect(ask("What will be due next week?")!.owner).toBeNull();
    expect(ask("What does Will have on this week?")!.owner).toBe("will");
  });

  it("says in words what it looked for", () => {
    const words = (q: string) => (ask(q) as ListAsked).words;
    expect(words("What is blocked at Acme?")).toBe("tasks blocked, for Acme Co");
    expect(words("What is due this week?")).toBe("tasks, milestones and promises still open, due 1 Feb 2027 to 7 Feb 2027");
    expect(words("What is overdue for Priya?")).toBe("tasks and promises overdue, of Priya Shah");
    expect(words("Which clients does Priya lead?")).toBe("clients, led by Priya Shah");
    expect(words("What changed for Acme last week?")).toBe("changes and meetings, for Acme Co, 25 Jan 2027 to 3 Feb 2027");
  });
});
