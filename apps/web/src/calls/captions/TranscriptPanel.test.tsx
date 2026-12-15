// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ProposedChange } from "@office/shared";
import TranscriptPanel from "./TranscriptPanel.js";
import { NO_SPEECH_NOTICE } from "./assembly.js";
import {
  LIVE_SESSION_EXPIRED_CODE,
  LIVE_SESSION_RECOVERY_NOTICE,
} from "./endMeeting.js";
import { useCaptions } from "./store.js";
import { preserveRecovery, useRecoveries } from "../recovery.js";

afterEach(cleanup);

beforeEach(() => {
  useCaptions.getState().clearCaptions();
  useRecoveries.getState().resetRecoveries();
});

const CHANGE: ProposedChange = {
  id: "ac0e0020-0020-4020-8020-000000000020",
  type: "task_create",
  status: "pending",
  targetId: null,
  before: null,
  after: { title: "Notify Acme of new date" },
  needsReview: false,
  sourceMeetingId: "ac0e0030-0030-4030-8030-000000000030",
};

function deps(processMeeting = vi.fn(async () => ({ meetingId: CHANGE.sourceMeetingId, proposedChanges: [CHANGE] }))) {
  return { api: { processMeeting }, refetch: vi.fn(async () => undefined) };
}

describe("TranscriptPanel", () => {
  it("shows the live captions with their speakers", () => {
    useCaptions.getState().pushCaption({ name: "Maya", text: "moving go-", final: false, ts: 1 });
    useCaptions.getState().pushCaption({ name: "Arjun", text: "i will take it", final: true, ts: 2 });
    render(<TranscriptPanel zoneId="acme_room" zoneName="Acme room" deps={deps()} />);

    expect(screen.getByLabelText("Live captions").textContent).toContain("Maya: moving go-");
    expect(screen.getByLabelText("Live captions").textContent).toContain("Arjun: i will take it");
  });

  it("ends the meeting from the final segments and clears them", async () => {
    useCaptions.getState().pushCaption({ name: "Maya", text: "go-live moves", final: true, ts: 1 });
    const d = deps();
    const onMeeting = vi.fn();
    render(<TranscriptPanel zoneId="acme_room" deps={d} onMeeting={onMeeting} />);

    fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("1 proposed change"),
    );
    expect(d.api.processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      transcript: "Maya: go-live moves",
    });
    expect(onMeeting).toHaveBeenCalledWith(CHANGE.sourceMeetingId);
    expect(useCaptions.getState().captions).toEqual([]);
  });

  it("offers direct review access after a saved End (V2-3B.3)", async () => {
    const onOpen = vi.fn();
    window.addEventListener("commonplace:open-approvals", onOpen);
    try {
      useCaptions.getState().pushCaption({ name: "Maya", text: "go-live moves", final: true, ts: 1 });
      render(<TranscriptPanel zoneId="acme_room" deps={deps()} />);
      fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
      const review = await screen.findByTestId("review-meeting");
      fireEvent.click(review);
      expect(onOpen).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("commonplace:open-approvals", onOpen);
    }
  });

  it("does not post when the pre-End drain reports unconfirmed finals (lead correction)", async () => {
    useCaptions.getState().pushCaption({ name: "Maya", text: "panel words", final: true, ts: 1 });
    const processMeeting = vi.fn(async () => ({
      meetingId: CHANGE.sourceMeetingId,
      proposedChanges: [CHANGE],
    }));
    render(
      <TranscriptPanel
        zoneId="acme_room"
        sessionId="live:panel-unconfirmed"
        deps={deps(processMeeting)}
        onBeforeEnd={async () => ({ remaining: 1 })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("could not be confirmed"),
    );
    expect(processMeeting).not.toHaveBeenCalled();
    expect(useCaptions.getState().finals).toHaveLength(1);
    const parked = useRecoveries.getState().recoveries.find(
      (e) => e.sessionId === "live:panel-unconfirmed",
    );
    expect(parked).toMatchObject({ zoneId: "acme_room", text: "Maya: panel words" });
  });

  it("posts the session id as the idempotency key when given one, and keeps pasting keyless", async () => {
    useCaptions.getState().pushCaption({ name: "Maya", text: "go-live moves", final: true, ts: 1 });
    const d = deps();
    render(<TranscriptPanel zoneId="acme_room" sessionId="session-panel-1" deps={d} />);

    fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("1 proposed change"),
    );
    expect(d.api.processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      transcript: "Maya: go-live moves",
      idempotencyKey: "session-panel-1",
    });

    useCaptions.getState().pushCaption({ name: "Maya", text: "pasted words", final: true, ts: 2 });
    fireEvent.change(screen.getByLabelText("Paste a transcript"), {
      target: { value: "Maya: pasted words" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create meeting from transcript" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("1 proposed change"),
    );
    expect(d.api.processMeeting).toHaveBeenLastCalledWith({
      zoneId: "acme_room",
      transcript: "Maya: pasted words",
    });
  });

  it("reports no speech when the buffer is empty instead of posting", async () => {
    const d = deps();
    render(<TranscriptPanel zoneId="acme_room" deps={d} />);

    fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(NO_SPEECH_NOTICE));
    expect(d.api.processMeeting).not.toHaveBeenCalled();
  });

  it("creates a meeting from pasted text, the no-microphone route", async () => {
    const d = deps();
    render(<TranscriptPanel zoneId="acme_room" deps={d} />);

    fireEvent.change(screen.getByLabelText("Paste a transcript"), {
      target: { value: "Maya: go-live moves to 22 Nov" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create meeting from transcript" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("1 proposed change"),
    );
    expect(d.api.processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      transcript: "Maya: go-live moves to 22 Nov",
    });
  });

  it("on live recovery, parks the text for explicit review outside the paste box", async () => {
    const error = Object.assign(new Error(LIVE_SESSION_RECOVERY_NOTICE), {
      status: 409,
      code: LIVE_SESSION_EXPIRED_CODE,
    });
    const processMeeting = vi.fn().mockRejectedValueOnce(error);
    useCaptions.getState().pushCaption({ name: "Maya", text: "go-live moves", final: true, ts: 1 });
    const onMeeting = vi.fn();
    render(
      <TranscriptPanel zoneId="acme_room" sessionId="live:session-panel-recovery" deps={deps(processMeeting)} onMeeting={onMeeting} />,
    );
    // A paste draft already in progress belongs to this room and must survive.
    fireEvent.change(screen.getByLabelText("Paste a transcript"), {
      target: { value: "Maya: my own draft" },
    });

    fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(LIVE_SESSION_RECOVERY_NOTICE),
    );
    // Nothing saved or auto-submitted: exactly the one live attempt.
    expect(processMeeting).toHaveBeenCalledTimes(1);
    expect(processMeeting).toHaveBeenLastCalledWith({
      zoneId: "acme_room",
      liveEnd: { sessionId: "live:session-panel-recovery" },
    });
    expect(onMeeting).not.toHaveBeenCalled();
    // The recoverable text is NOT in the paste box; the draft is untouched.
    const paste = screen.getByLabelText("Paste a transcript") as HTMLTextAreaElement;
    expect(paste.value).toBe("Maya: my own draft");
    // It is parked under its origin binding for the recovered-meetings card
    // (covered in RecoveredMeetings.test.tsx); captions stay intact.
    const recoveries = useRecoveries.getState().recoveries;
    expect(recoveries).toHaveLength(1);
    expect(recoveries[0]).toMatchObject({
      zoneId: "acme_room",
      sessionId: "live:session-panel-recovery",
      text: "Maya: go-live moves",
    });
    expect(useCaptions.getState().finals).toHaveLength(1);
  });

  it("warns when finals were omitted at the bound and carries the count into the parked recovery", async () => {
    const error = Object.assign(new Error(LIVE_SESSION_RECOVERY_NOTICE), {
      status: 409,
      code: LIVE_SESSION_EXPIRED_CODE,
    });
    const processMeeting = vi.fn().mockRejectedValueOnce(error);
    for (let i = 0; i <= 1000; i += 1) {
      useCaptions.getState().pushCaption({ name: "Maya", text: `line ${i}`, final: true, ts: i });
    }
    render(
      <TranscriptPanel zoneId="acme_room" sessionId="live:session-panel-overflow" deps={deps(processMeeting)} />,
    );
    const warning = screen.getByTestId("captions-omitted-warning");
    expect(warning.textContent).toContain("not kept");
    // The live list still shows only the newest captions.
    expect(screen.getByLabelText("Live captions").textContent).toContain("line 1000");

    fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(LIVE_SESSION_RECOVERY_NOTICE),
    );
    const [entry] = useRecoveries.getState().recoveries;
    expect(entry.omittedFinals).toBe(1);
    expect(entry.text).toContain("Maya: line 0");
    expect(entry.text).toContain("Maya: line 999");
    expect(entry.text).not.toContain("Maya: line 1000");
  });

  it("never consumes another room's recovery into its paste box", async () => {
    // Regression (Phase 4A.3 room recovery): a recovery parked for the Acme
    // room must stay there when the Project room panel mounts, even with an
    // empty paste box, and must not overwrite Project-room draft text.
    preserveRecovery(
      { workspaceId: "northwind-demo", userId: null, zoneId: "acme_room", sessionId: "live:session-a" },
      "Maya: acme words",
    );
    render(<TranscriptPanel zoneId="project_room" zoneName="Project room" deps={deps()} />);

    const paste = screen.getByLabelText("Paste a transcript") as HTMLTextAreaElement;
    expect(paste.value).toBe("");
    fireEvent.change(paste, { target: { value: "Arjun: project draft" } });
    expect(paste.value).toBe("Arjun: project draft");
    expect(screen.queryByText(LIVE_SESSION_RECOVERY_NOTICE)).toBeNull();

    const recoveries = useRecoveries.getState().recoveries;
    expect(recoveries).toHaveLength(1);
    expect(recoveries[0].zoneId).toBe("acme_room");
    expect(recoveries[0].text).toBe("Maya: acme words");
  });

  it("fires onBeforeEnd before an End post (capture fence) but not for paste", async () => {
    useCaptions.getState().pushCaption({ name: "Maya", text: "go-live moves", final: true, ts: 1 });
    const d = deps();
    const onBeforeEnd = vi.fn();
    render(<TranscriptPanel zoneId="acme_room" deps={d} onBeforeEnd={onBeforeEnd} />);

    fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("1 proposed change"),
    );
    expect(onBeforeEnd).toHaveBeenCalledTimes(1);
    expect(onBeforeEnd.mock.invocationCallOrder[0]).toBeLessThan(
      d.api.processMeeting.mock.invocationCallOrder[0],
    );

    fireEvent.change(screen.getByLabelText("Paste a transcript"), {
      target: { value: "Maya: pasted words" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create meeting from transcript" }));
    await waitFor(() => expect(d.api.processMeeting).toHaveBeenCalledTimes(2));
    expect(onBeforeEnd).toHaveBeenCalledTimes(1);
  });

  it("fences a delayed End success to its originating call after a same-zone re-entry", async () => {
    let liveGeneration = 1;
    let resolvePost!: (value: { meetingId: string; proposedChanges: ProposedChange[] }) => void;
    const pending = new Promise<{ meetingId: string; proposedChanges: ProposedChange[] }>(
      (resolve) => {
        resolvePost = resolve;
      },
    );
    const processMeeting = vi.fn(() => pending);
    const onMeeting = vi.fn();
    useCaptions.getState().pushCaption({ name: "Maya", text: "old call words", final: true, ts: 1 });
    const isCurrentCall = (gen: number): boolean => gen === liveGeneration;
    const view = render(
      <TranscriptPanel
        zoneId="acme_room"
        sessionId="live:old-call"
        callGeneration={1}
        isCurrentCall={isCurrentCall}
        deps={deps(processMeeting)}
        onMeeting={onMeeting}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
    // The End handler now awaits the capture drain before posting
    // (V2-3B.3); the assertion itself is unchanged.
    await waitFor(() => expect(processMeeting).toHaveBeenCalledTimes(1));
    expect(processMeeting).toHaveBeenLastCalledWith({
      zoneId: "acme_room",
      liveEnd: { sessionId: "live:old-call" },
    });

    // Same zone, new call: generation moves on and new captions arrive.
    liveGeneration = 2;
    view.rerender(
      <TranscriptPanel
        zoneId="acme_room"
        sessionId="live:new-call"
        callGeneration={2}
        isCurrentCall={isCurrentCall}
        deps={deps(processMeeting)}
        onMeeting={onMeeting}
      />,
    );
    useCaptions.getState().clearCaptions();
    useCaptions.getState().pushCaption({ name: "Arjun", text: "new call words", final: true, ts: 5 });

    resolvePost({ meetingId: CHANGE.sourceMeetingId, proposedChanges: [CHANGE] });
    await new Promise((resolve) => setTimeout(resolve, 50));

    // The late success belongs to the old call: no clear, no onMeeting, no outcome here.
    expect(onMeeting).not.toHaveBeenCalled();
    expect(useCaptions.getState().finals).toEqual([
      { name: "Arjun", text: "new call words", ts: 5 },
    ]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("fences a delayed End notice to its originating call", async () => {
    let liveGeneration = 1;
    let rejectPost!: (error: unknown) => void;
    const pending = new Promise<never>((_resolve, reject) => {
      rejectPost = reject;
    });
    const processMeeting = vi.fn(() => pending);
    const isCurrentCall = (gen: number): boolean => gen === liveGeneration;
    const view = render(
      <TranscriptPanel
        zoneId="acme_room"
        sessionId="live:old-notice"
        callGeneration={1}
        isCurrentCall={isCurrentCall}
        deps={deps(processMeeting)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
    await waitFor(() =>
      expect(processMeeting).toHaveBeenLastCalledWith({
        zoneId: "acme_room",
        liveEnd: { sessionId: "live:old-notice" },
      }),
    );
    liveGeneration = 2;
    view.rerender(
      <TranscriptPanel
        zoneId="acme_room"
        sessionId="live:new-notice"
        callGeneration={2}
        isCurrentCall={isCurrentCall}
        deps={deps(processMeeting)}
      />,
    );
    rejectPost(Object.assign(new Error(NO_SPEECH_NOTICE), { status: 400 }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("parks a delayed plain End failure under the old binding without disturbing the new call", async () => {
    let liveGeneration = 1;
    let rejectPost!: (error: unknown) => void;
    const pending = new Promise<never>((_resolve, reject) => {
      rejectPost = reject;
    });
    const processMeeting = vi.fn(() => pending);
    useCaptions.getState().pushCaption({ name: "Maya", text: "old call words", final: true, ts: 1 });
    const isCurrentCall = (gen: number): boolean => gen === liveGeneration;
    const view = render(
      <TranscriptPanel
        zoneId="acme_room"
        sessionId="live:old-fail"
        callGeneration={1}
        isCurrentCall={isCurrentCall}
        deps={deps(processMeeting)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
    await waitFor(() => expect(processMeeting).toHaveBeenCalledTimes(1));

    liveGeneration = 2;
    view.rerender(
      <TranscriptPanel
        zoneId="acme_room"
        sessionId="live:new-fail"
        callGeneration={2}
        isCurrentCall={isCurrentCall}
        deps={deps(processMeeting)}
      />,
    );
    useCaptions.getState().clearCaptions();
    useCaptions.getState().pushCaption({ name: "Arjun", text: "new call words", final: true, ts: 9 });

    rejectPost(new Error("could not reach the server"));
    await new Promise((resolve) => setTimeout(resolve, 50));

    const parked = useRecoveries.getState().recoveries.find((e) => e.sessionId === "live:old-fail");
    expect(parked).toMatchObject({ zoneId: "acme_room", text: "Maya: old call words" });
    expect(useCaptions.getState().finals).toEqual([
      { name: "Arjun", text: "new call words", ts: 9 },
    ]);
    expect(screen.queryByRole("status")).toBeNull();
    // Parked for explicit review only: no automatic retry was issued.
    expect(processMeeting).toHaveBeenCalledTimes(1);
  });

  it("shows the server's error instead of failing silently", async () => {
    const d = deps(vi.fn(async () => {
      throw new Error("could not reach the server");
    }));
    useCaptions.getState().pushCaption({ name: "Maya", text: "hi", final: true, ts: 1 });
    render(<TranscriptPanel zoneId="acme_room" deps={d} />);

    fireEvent.click(screen.getByRole("button", { name: "End meeting" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("could not reach the server"),
    );
    // A plain explicit-End failure also preserves the attempted text for
    // explicit review under its binding (never auto-retried).
    const parked = useRecoveries.getState().recoveries.find((e) => e.text === "Maya: hi");
    expect(parked).toMatchObject({ zoneId: "acme_room" });
  });

});
