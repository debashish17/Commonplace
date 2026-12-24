import { describe, expect, it } from "vitest";
import { MeetingRecorder, type Recording } from "./recorder.js";

const speaker = (id: string) => ({ sessionId: `s_${id}`, userId: `u_${id}`, name: id });

describe("MeetingRecorder (M5)", () => {
  it("keeps lines of business calls only, from people in the call, and hands them over at the end", () => {
    const done: Recording[] = [];
    const rec = new MeetingRecorder((r) => done.push(r), () => 1000);
    const call = { id: "c1", place: "acme_room", privacy: "business", members: ["s_theo", "s_priya"] };
    rec.joined("c1", "acme_room", "u_maya");
    expect(rec.line(call, speaker("theo"), "Let's start with Acme.")).toBe(true);
    expect(rec.line(call, speaker("sam"), "I'm not in this call.")).toBe(false);
    expect(rec.line({ ...call, privacy: "personal" }, speaker("priya"), "Off the record.")).toBe(false);
    rec.ended("c1");
    expect(done).toHaveLength(1);
    expect(done[0].lines.map((l) => l.text)).toEqual(["Let's start with Acme."]);
    expect([...done[0].attendees].sort()).toEqual(["u_maya", "u_theo"]);
    expect(done[0].zoneId).toBe("acme_room");
  });

  it("hands over nothing for a call with no lines", () => {
    const done: Recording[] = [];
    const rec = new MeetingRecorder((r) => done.push(r));
    rec.joined("c2", null, "u_a");
    rec.ended("c2");
    expect(done).toHaveLength(0);
  });
});
