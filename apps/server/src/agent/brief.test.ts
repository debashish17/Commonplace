import { describe, expect, it } from "vitest";
import type { Brief } from "@office/shared";
import { briefLines, firstThings } from "./brief.js";

type Task = Brief["tasks"][number];
type Due = Brief["promisesDue"][number];
const today = "2027-01-11"; // a Monday
const task = (id: string, over: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, project: "Site", client: "Acme Co", status: "todo", dueDate: null, clientId: "acme", ...over });
const promise = (id: string, dueDate: string): Due => ({ id, text: `Promise ${id}`, client: "Globex", dueDate, overdue: dueDate < today, clientId: "globex" });
const first = (tasks: Task[], promisesDue: Due[], needsMe = 0) =>
  firstThings({ date: today, tasks, promisesDue, needsMe }, needsMe ? { text: "Move Go-live to 5 Feb (Acme Co)", clientId: "acme" } : undefined);

describe("what to do first today", () => {
  it("puts what is late before today, then the decision, what is stuck, and what is due this week", () => {
    const stuck = task("stuck", { status: "blocked" });
    // Node versions write "Fri 8 Jan" or "Fri, 8 Jan".
    expect(first([stuck, task("late", { dueDate: "2027-01-08" }), task("today", { dueDate: today })], [], 2).map((f) => f.text.replace("Fri,", "Fri"))).toEqual([
      "Late since Fri 8 Jan: Task late (Acme Co)", "Due today: Task today (Acme Co)", "Decide: Move Go-live to 5 Feb (Acme Co), and 1 more",
    ]);
    expect(first([stuck], [promise("p", "2027-01-15")], 1).map((f) => [f.open, f.clientId])).toEqual([["approvals", "acme"], ["client", "acme"], ["client", "globex"]]);
  });

  it("counts a record once, and leaves out what can wait", () => {
    expect(first([task("both", { status: "blocked", dueDate: "2027-01-04" })], [])).toHaveLength(1);
    expect(first([task("far", { dueDate: "2027-01-19" }), task("open")], [promise("far", "2027-01-25")])).toEqual([]);
  });

  it("cites the records a line names", () => {
    const brief: Brief = { date: today, tasks: [task("a", { status: "blocked" }), task("b")], promisesDue: [promise("p", "2027-01-15")], needsMe: 0, meetings: [], first: [], lines: [] };
    const lines = briefLines(brief, (id) => ` [${id}]`);
    expect(lines[0]).toBe("You have 2 open tasks, 1 blocked (Task a [a]).");
    expect(lines[1]).toMatch(/Promise p \(Globex\) \[p\]\.$/);
  });
});
