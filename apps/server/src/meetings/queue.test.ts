import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeetingResult } from "./pipeline.js";
import { MeetingQueue, type QueueEvent } from "./queue.js";
import type { Recording } from "./recorder.js";

const rec = (id = "m1"): Recording => ({ id, office: "o", callId: "c", zoneId: null, startedAt: 0, attendees: new Set(["u"]), lines: [{ speakerId: "u", speaker: "U", text: "hi", at: 0 }] });
const result: MeetingResult = { id: "saved", clients: [], topics: 1, unplaced: 0, proposals: 0, by: "model" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("MeetingQueue", () => {
  it("tries again after a failure, and settles for the offline notes only on the last try", async () => {
    const tries: boolean[] = [];
    const queue = new MeetingQueue(async (_r, last) => {
      tries.push(last);
      if (!last) throw new Error("the model is away");
      return result;
    }, null, [10, 20]);
    const events: string[] = [];
    queue.listeners.add((e: QueueEvent) => events.push(e.type));
    queue.add(rec());
    await vi.advanceTimersByTimeAsync(0);
    expect([tries, events]).toEqual([[false], ["delayed"]]);
    await vi.advanceTimersByTimeAsync(10);
    expect(tries).toEqual([false, false]);
    await vi.advanceTimersByTimeAsync(20);
    expect([tries, events]).toEqual([[false, false, true], ["delayed", "saved"]]);
  });

  it("says so when every try failed", async () => {
    const queue = new MeetingQueue(() => Promise.reject(new Error("the database is away")), null, [10]);
    const events: string[] = [];
    queue.listeners.add((e) => events.push(e.type));
    queue.add(rec());
    await vi.advanceTimersByTimeAsync(20);
    expect(events).toEqual(["delayed", "failed"]);
  });

  it("processes what a crash left behind, after its lines are written", async () => {
    const order: string[] = [];
    const queue = new MeetingQueue(async (r) => { order.push(`process ${r.id}`); return result; },
      { leftover: async () => [rec("old")], settled: async (id) => { order.push(`settled ${id}`); } });
    expect(await queue.recover()).toBe(1);
    await queue.close();
    expect(order).toEqual(["settled old", "process old"]);
  });
});
