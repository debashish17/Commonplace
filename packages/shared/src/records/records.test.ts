import { describe, expect, it } from "vitest";
import { ChangeRequest, changeKind, shortDate } from "./index";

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

  it("writes short dates", () => {
    const today = new Date(2027, 0, 3);
    expect(shortDate("2027-01-29", today)).toBe("29 Jan");
    expect(shortDate("2028-02-05", today)).toBe("5 Feb 2028");
    expect(shortDate(null, today)).toBe("");
  });
});
