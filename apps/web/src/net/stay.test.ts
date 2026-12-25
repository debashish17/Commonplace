import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Losing the office and getting back in (docs/rethink/REVIEW.md R20), with the room itself faked. */
const { connect } = vi.hoisted(() => ({ connect: vi.fn<() => Promise<void>>() }));
vi.mock("./room", async () => ({ ...(await import("./state")), connect }));

const { useNet } = await import("./state");
const { stayIn, tryNow, waitBefore } = await import("./stay");

const listeners = { addEventListener: () => {}, removeEventListener: () => {} };
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", listeners);
  vi.stubGlobal("document", { ...listeners, hidden: false });
  connect.mockReset();
  useNet.setState({ status: "idle", lost: false, ended: null });
});
let stop = () => {};
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const refused = async () => { useNet.setState({ status: "connecting" }); useNet.setState({ status: "offline", lost: true }); };
const letIn = async () => { useNet.setState({ status: "connecting" }); useNet.setState({ status: "online", lost: false }); };

describe("staying in the office", () => {
  it("waits longer after each failed try, up to half a minute", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map((n) => waitBefore(n) / 1000)).toEqual([1, 2, 5, 10, 20, 30, 30]);
  });

  it("joins again by itself, asking who you are each time", async () => {
    connect.mockImplementationOnce(refused).mockImplementationOnce(refused).mockImplementation(letIn);
    const who = vi.fn(async () => ({ displayName: "Maya" }));
    stop = stayIn(who);
    await vi.advanceTimersByTimeAsync(0);
    expect(connect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(connect).toHaveBeenCalledTimes(3);
    expect(who).toHaveBeenCalledTimes(3);
    expect(useNet.getState()).toMatchObject({ status: "online", lost: false });
    // In for a while, then lost for good: the short waits start over.
    await vi.advanceTimersByTimeAsync(60_000);
    useNet.setState({ status: "offline", lost: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(connect).toHaveBeenCalledTimes(4);
  });

  it("treats a sign-in it could not check as not reaching the office", async () => {
    connect.mockImplementation(letIn);
    const who = vi.fn<() => Promise<{ displayName: string }>>().mockRejectedValueOnce(new Error("no network")).mockResolvedValue({ displayName: "Maya" });
    stop = stayIn(who);
    await vi.advanceTimersByTimeAsync(0);
    expect(useNet.getState()).toMatchObject({ status: "offline", lost: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(useNet.getState().status).toBe("online");
  });

  it("does not try again after an admin removed you, or for a page that is out of date", async () => {
    connect.mockImplementation(async () => { useNet.setState({ status: "connecting" }); useNet.setState({ status: "offline", lost: true, ended: "removed" }); });
    stop = stayIn(async () => ({ displayName: "Maya" }));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("tries at once when asked, and stops when nobody is signed in", async () => {
    connect.mockImplementation(refused);
    stop = stayIn(async () => ({ displayName: "Maya" }));
    await vi.advanceTimersByTimeAsync(0);
    tryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(connect).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(connect).toHaveBeenCalledTimes(2);
  });
});
