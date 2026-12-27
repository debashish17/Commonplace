import { describe, expect, it } from "vitest";
import { ChangeRequest, changeKind, changedRecordName, fieldChanges, shortDate, summaryOf } from "./index";

describe("records (M4)", () => {
  it("classifies changes as the database does (Q46)", () => {
    expect(changeKind("task", "update", { status: "done" })).toBe("everyday");
    expect(changeKind("task", "update", { owner_id: "x" })).toBe("everyday");
    expect(changeKind("task", "create", { title: "x" })).toBe("everyday");
    expect(changeKind("promise", "update", { status: "kept" })).toBe("everyday");
    expect(changeKind("task", "update", { due_date: "2027-01-01" })).toBe("important");
    expect(changeKind("milestone", "update", { name: "x" })).toBe("important");
    expect(changeKind("client", "update", { status: "at_risk" })).toBe("important");
    expect(changeKind("task", "delete", {})).toBe("important");
  });

  it("accepts only the fields a target may change, and needs a record to update", () => {
    const id = "6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f";
    expect(ChangeRequest.safeParse({ target: "task", action: "update", targetId: id, fields: { status: "done" }, summary: "Done" }).success).toBe(true);
    expect(ChangeRequest.safeParse({ target: "client", action: "update", targetId: id, fields: { is_private: "true" }, summary: "x" }).success).toBe(false);
    expect(ChangeRequest.safeParse({ target: "task", action: "update", targetId: null, fields: {}, summary: "x" }).success).toBe(false);
    expect(ChangeRequest.safeParse({ target: "task", action: "create", targetId: null, fields: { title: "New" }, summary: "New task" }).success).toBe(true);
  });

  const nameOf = (id: string) => ({ m: "Maya Patel" })[id];
  const goLive = { target: "milestone", action: "update", fields: { due_date: "2027-02-05" }, before: { name: "Go-live", due_date: "2027-01-29" } } as const;

  it("shows what a change does, value by value", () => {
    expect(changedRecordName(goLive)).toBe("Go-live");
    expect(fieldChanges(goLive, nameOf)).toEqual([{ field: "due_date", label: "Due date", from: "29 Jan 2027", to: "5 Feb 2027" }]);
    expect(fieldChanges({ target: "task", action: "update", fields: { owner_id: "m", status: "done" }, before: { title: "T", owner_id: "gone", status: "in_progress" } }, nameOf)
      .map((v) => `${v.label}: ${v.from} -> ${v.to}`)).toEqual(["Owner: Someone who left -> Maya Patel", "Status: In progress -> Done"]);
  });

  it("writes a corrected change as its values say, not as it was first worded", () => {
    expect(summaryOf({ ...goLive, fields: { due_date: "2027-02-12" } }, nameOf)).toBe("Go-live: due date 12 Feb 2027");
    expect(summaryOf({ target: "task", action: "create", fields: { project_id: "p", title: "Renew the contract", owner_id: "m", due_date: null }, before: null }, nameOf)).toBe("New task: Renew the contract (owner Maya Patel)");
    // a new record leaves out its usual status, and says when it is due in plain words
    expect(summaryOf({ target: "promise", action: "create", fields: { client_id: "c", text: "Send Alex the plan", status: "open", due_date: "2027-01-18" }, before: null }, nameOf)).toBe("New promise: Send Alex the plan (due 18 Jan 2027)");
    expect(summaryOf({ target: "promise", action: "delete", fields: {}, before: { text: "Send the plan" } }, nameOf)).toBe("Delete promise: Send the plan");
  });

  it("writes short dates", () => {
    const today = new Date(2027, 0, 3);
    expect(shortDate("2027-01-29", today)).toBe("29 Jan");
    expect(shortDate("2028-02-05", today)).toBe("5 Feb 2028");
    expect(shortDate(null, today)).toBe("");
  });
});
