import { afterEach, describe, expect, it, vi } from "vitest";
import { MeetingRecorder, type Journal, type Recording } from "./recorder.js";

const who = (id: string) => ({ sessionId: `s_${id}`, userId: `u_${id}`, name: id });
const call = (...ids: string[]) => ({ id: "c1", place: "acme_room", privacy: "business", members: ids.map(who) });

describe("MeetingRecorder (M5)", () => {
  it("keeps lines of business calls only, from people in the call, and hands them over at the end", () => {
    const done: Recording[] = [];
    const rec = new MeetingRecorder((r) => done.push(r), null, () => 1000);
    expect(rec.line(call("theo", "priya", "maya"), who("theo"), { text: "Let's start with Acme." })).toBe(true);
    expect(rec.line(call("theo", "priya"), who("sam"), { text: "I'm not in this call." })).toBe(false);
    expect(rec.line({ ...call("theo", "priya"), privacy: "personal" }, who("priya"), { text: "Off the record." })).toBe(false);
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
    rec.line({ ...call("ann", "bob", "sam"), privacy: "personal" }, who("sam"), { text: "Bye." });
    rec.line(call("ann", "bob"), who("ann"), { text: "Now that Sam left: the budget is 40k." });
    rec.line(call("ann", "bob", "cy"), who("bob"), { text: "Agreed." });
    rec.ended("c1");
    expect([...done[0].attendees].sort()).toEqual(["u_ann", "u_bob", "u_cy"]);
  });

  it("hands over nothing for a call with no lines, and everything when the office closes", () => {
    const done: Recording[] = [];
    const rec = new MeetingRecorder((r) => done.push(r));
    rec.ended("c2");
    expect(done).toHaveLength(0);
    rec.line(call("ann"), who("ann"), { text: "One." });
    rec.line({ ...call("bob"), id: "c3" }, who("bob"), { text: "Two." });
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
    rec.line(call("ann"), who("ann"), { text: "One." });
    rec.line(call("ann", "bob"), who("bob"), { text: "Two." });
    rec.ended("c1");
    expect(log).toEqual(["start 1", "0 One.", "now 2", "1 Two.", "end"]);
  });

  it("puts the pieces of one turn on one line, and lines in the order they were said", () => {
    let t = 0;
    const log: string[] = [];
    const done: Recording[] = [];
    const journal: Journal = { started: () => undefined, attended: () => undefined, said: (r, n) => log.push(`${n}: ${r.lines[n].text}`) };
    const rec = new MeetingRecorder((r) => done.push(r), journal, () => t);
    /** `who` said it from second `from` to second `to`; it arrives at second `at`. */
    const say = (name: string, text: string, from: number, to: number, at = to + 1.5) => {
      t = at * 1000;
      rec.line(call("theo", "priya"), who(name), { text, agoMs: Math.round((at - from) * 1000), lastedMs: Math.round((to - from) * 1000) });
    };
    say("theo", "right in progress", 1, 2);
    say("theo", "the account migration is slower than I had hoped", 2.5, 6);
    say("priya", "okay", 7, 7.4);
    say("theo", "but", 8, 8.3);
    say("theo", "something else", 14, 15);
    say("priya", "yes", 23, 23.3, 25);
    say("theo", "shall we stop here", 20, 22, 29); // it had to be heard twice
    rec.ended("c1");
    const joined = "right in progress the account migration is slower than I had hoped";
    expect(done[0].startedAt).toBe(1000);
    expect(done[0].lines.map((l) => [l.speaker, l.text, l.at / 1000])).toEqual([
      ["theo", joined, 1], ["priya", "okay", 7], ["theo", "but", 8], ["theo", "something else", 14], ["theo", "shall we stop here", 20], ["priya", "yes", 23],
    ]);
    expect(log.slice(0, 3)).toEqual(["0: right in progress", `0: ${joined}`, "1: okay"]);
    // a line stays short enough to be quoted
    for (let i = 0; i < 12; i += 1) say("theo", "x".repeat(60), 40 + i, 41 + i);
    rec.ended("c1");
    expect(done[1].lines.length).toBeGreaterThan(1);
    expect(Math.max(...done[1].lines.map((l) => l.text.length))).toBeLessThanOrEqual(400);
    // typed lines are whole ones
    for (const text of ["One.", "Two."]) rec.line(call("theo"), who("theo"), { text });
    rec.ended("c1");
    expect(done[2].lines).toHaveLength(2);
  });

  describe("last words", () => {
    let t = 0;
    const setup = () => {
      vi.useFakeTimers();
      t = 0;
      const done: Recording[] = [];
      const rec = new MeetingRecorder((r) => done.push(r), null, () => t, 5000);
      const wait = (ms: number) => { t += ms; vi.advanceTimersByTime(ms); };
      return { rec, done, wait };
    };
    afterEach(() => vi.useRealTimers());

    it("still count when they become text after somebody left, and the notes wait for them", () => {
      const { rec, done, wait } = setup();
      rec.line(call("theo", "priya"), who("theo"), { text: "Shall we stop here?" });
      rec.left(call("theo", "priya"), "u_priya");
      rec.left(call("theo"), "u_theo");
      rec.ended("c1");
      wait(2000);
      expect(rec.lastWords("c1", who("priya"), { text: "I will send it by Friday, bye." })).toBe(true);
      expect(done).toHaveLength(0);
      wait(3000);
      expect(done.map((r) => r.lines.map((l) => l.text))).toEqual([["Shall we stop here?", "I will send it by Friday, bye."]]);
      wait(1000);
      expect(rec.lastWords("c1", who("priya"), { text: "Too late." })).toBe(false);
    });

    it("may be the only words of a call, and go to the call they were said in", () => {
      const { rec, done, wait } = setup();
      rec.left(call("theo", "priya"), "u_priya");
      expect(rec.lastWords("c1", who("priya"), { text: "I will send it by Friday." })).toBe(true);
      // others go on in the same room: hers is a meeting of its own only if nothing was recorded yet
      rec.line(call("theo"), who("theo"), { text: "Thanks." });
      rec.ended("c1");
      wait(5000);
      expect(done.map((r) => [...r.attendees].length)).toEqual([2, 1]);
    });

    it("are not taken from a stranger, from a personal call, or from a call that turned personal", () => {
      const { rec, done, wait } = setup();
      rec.line(call("theo", "priya"), who("theo"), { text: "On the record." });
      expect(rec.lastWords("c1", who("sam"), { text: "I was never there." })).toBe(false);
      rec.left({ ...call("theo", "priya", "sam"), privacy: "personal" }, "u_sam");
      expect(rec.lastWords("c1", who("sam"), { text: "That was private." })).toBe(false);
      rec.left(call("theo", "priya"), "u_priya");
      expect(rec.line({ ...call("theo"), privacy: "personal" }, who("priya"), { text: "Bye." })).toBe(false);
      expect(rec.line(call("theo"), who("priya"), { text: "Bye." })).toBe(true); // it is still business
      rec.endAll();
      expect(done.map((r) => r.lines.map((l) => l.text))).toEqual([["On the record.", "Bye."]]);
      wait(9000);
      expect(done).toHaveLength(1); // handed over once
    });
  });
});
