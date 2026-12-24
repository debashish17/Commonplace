import { describe, expect, it } from "vitest";
import { MeetingRecorder, type Journal, type Recording } from "./recorder.js";

const who = (id: string) => ({ sessionId: `s_${id}`, userId: `u_${id}`, name: id });
const call = (...ids: string[]) => ({ id: "c1", place: "acme_room", privacy: "business", members: ids.map(who) });

describe("MeetingRecorder (M5)", () => {
  it("keeps lines of business calls only, from people in the call, and hands them over at the end", () => {
    const done: Recording[] = [];
    const rec = new MeetingRecorder((r) => done.push(r), null, () => 1000);
    expect(rec.line(call("theo", "priya", "maya"), who("theo"), "Let's start with Acme.")).toBe(true);
    expect(rec.line(call("theo", "priya"), who("sam"), "I'm not in this call.")).toBe(false);
    expect(rec.line({ ...call("theo", "priya"), privacy: "personal" }, who("priya"), "Off the record.")).toBe(false);
    rec.ended("c1");
    expect(done).toHaveLength(1);
    expect(done[0].lines.map((l) => l.text)).toEqual(["Let's start with Acme."]);
    expect([...done[0].attendees].sort()).toEqual(["u_maya", "u_priya", "u_theo"]);
    expect(done[0].zoneId).toBe("acme_room");
  });

  it("counts as attending only who was there while something was said (S7)", () => {
    const done: Recording[] = [];
    const rec = new MeetingRecorder((r) => done.push(r));
    // Sam was in the call while it was personal, and left before it turned business.
    rec.line({ ...call("ann", "bob", "sam"), privacy: "personal" }, who("sam"), "Bye.");
    rec.line(call("ann", "bob"), who("ann"), "Now that Sam left: the budget is 40k.");
    rec.line(call("ann", "bob", "cy"), who("bob"), "Agreed.");
    rec.ended("c1");
    expect([...done[0].attendees].sort()).toEqual(["u_ann", "u_bob", "u_cy"]);
  });

  it("hands over nothing for a call with no lines, and everything when the office closes", () => {
    const done: Recording[] = [];
    const rec = new MeetingRecorder((r) => done.push(r));
    rec.ended("c2");
    expect(done).toHaveLength(0);
    rec.line(call("ann"), who("ann"), "One.");
    rec.line({ ...call("bob"), id: "c3" }, who("bob"), "Two.");
    rec.endAll();
    expect(done.map((r) => r.lines[0].text)).toEqual(["One.", "Two."]);
    expect(new Set(done.map((r) => r.id)).size).toBe(2);
  });

  it("writes every line down as it is said", () => {
    const log: string[] = [];
    const journal: Journal = {
      started: (r) => log.push(`start ${r.attendees.size}`),
      said: (r, n) => log.push(`${n} ${r.lines[n].text}`),
      attended: (r) => log.push(`now ${r.attendees.size}`),
    };
    const rec = new MeetingRecorder(() => log.push("end"), journal);
    rec.line(call("ann"), who("ann"), "One.");
    rec.line(call("ann", "bob"), who("bob"), "Two.");
    rec.ended("c1");
    expect(log).toEqual(["start 1", "0 One.", "now 2", "1 Two.", "end"]);
  });
});
