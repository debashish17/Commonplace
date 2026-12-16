// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_LOOK, type PlayerView } from "@office/shared";
import { useNet } from "../net/store.js";
import RecoveredMeetings from "./RecoveredMeetings.js";
import { LIVE_SESSION_EXPIRED_CODE, LIVE_SESSION_RECOVERY_NOTICE } from "./captions/endMeeting.js";
import { preserveRecovery, useRecoveries, type RecoveryBinding } from "./recovery.js";

function setSelf(userId: string | null): void {
  if (userId === null) {
    useNet.setState({ status: "offline", selfId: null, players: {}, npcs: {}, chat: [] });
    return;
  }
  const self: PlayerView = {
    id: "self",
    userId,
    name: "Maya",
    look: DEFAULT_LOOK,
    x: 15,
    z: 3,
    facing: 0,
    pose: "stand",
    speed: 0,
    activity: null,
    status: "available",
    zoneId: null,
    lastSeq: 0,
  };
  useNet.setState({ status: "online", selfId: "self", players: { self }, npcs: {}, chat: [] });
}

function binding(overrides: Partial<RecoveryBinding> = {}): RecoveryBinding {
  return {
    workspaceId: "northwind-demo",
    userId: "user-maya",
    zoneId: "acme_room",
    sessionId: "live:session-a",
    ...overrides,
  };
}

const SAVED_ID = "11111111-1111-4111-8111-111111111111";

function deps(processMeeting = vi.fn(async () => ({ meetingId: SAVED_ID, proposedChanges: [] }))) {
  return { api: { processMeeting }, refetch: vi.fn(async () => undefined) };
}

beforeEach(() => {
  useRecoveries.getState().resetRecoveries();
  setSelf("user-maya");
});

afterEach(cleanup);

describe("RecoveredMeetings", () => {
  it("renders nothing when there is nothing to recover", () => {
    render(<RecoveredMeetings deps={deps()} />);
    expect(screen.queryByTestId("recovered-meetings")).toBeNull();
  });

  it("shows the origin room, the expiry notice and the incomplete warning", () => {
    preserveRecovery(binding(), "Maya: go-live moves");
    render(<RecoveredMeetings deps={deps()} />);

    expect(screen.getByText("Recovered from Acme room")).toBeTruthy();
    expect(screen.getByText(LIVE_SESSION_RECOVERY_NOTICE)).toBeTruthy();
    expect(screen.getByText(/may be incomplete/)).toBeTruthy();
    const area = screen.getByLabelText("Recovered transcript from Acme room") as HTMLTextAreaElement;
    expect(area.value).toBe("Maya: go-live moves");
  });

  it("warns clearly when later finals were omitted from the bounded local copy", () => {
    preserveRecovery(binding({ omittedFinals: 4 }), "Maya: first kept line");
    render(<RecoveredMeetings deps={deps()} />);
    const warning = screen.getByTestId("recovery-omitted-warning");
    expect(warning.textContent).toContain("4");
    expect(warning.textContent).toContain("not kept");
    expect(warning.textContent).toContain("whole meeting");
  });

  it("shows no omitted-final warning for a complete local copy", () => {
    preserveRecovery(binding(), "Maya: complete copy");
    render(<RecoveredMeetings deps={deps()} />);
    expect(screen.queryByTestId("recovery-omitted-warning")).toBeNull();
  });

  it("saves only on explicit confirmation, under the original room, then clears", async () => {
    const processMeeting = vi.fn(async () => ({ meetingId: SAVED_ID, proposedChanges: [] }));
    preserveRecovery(binding(), "Maya: go-live moves");
    render(<RecoveredMeetings deps={deps(processMeeting)} />);

    // Showing the card submitted nothing.
    expect(processMeeting).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save recovered meeting" }));
    await waitFor(() => expect(screen.queryByTestId("recovered-meeting")).toBeNull());
    expect(processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      transcript: "Maya: go-live moves",
    });
    expect(useRecoveries.getState().recoveries).toEqual([]);
    expect(screen.getByText(/Recovered meeting saved to Acme room/)).toBeTruthy();
  });

  it("keeps the recovery when saving fails", async () => {
    const processMeeting = vi.fn(async () => {
      throw new Error("could not reach the server");
    });
    preserveRecovery(binding(), "Maya: go-live moves");
    render(<RecoveredMeetings deps={deps(processMeeting)} />);

    fireEvent.click(screen.getByRole("button", { name: "Save recovered meeting" }));
    await waitFor(() => expect(screen.getByTestId("recovered-outcome").textContent).toContain("could not reach the server"));
    expect(useRecoveries.getState().recoveries).toHaveLength(1);
    expect(screen.getByTestId("recovered-meeting")).toBeTruthy();
  });

  it("keeps the recovery when the save is rejected as expired again", async () => {
    const error = Object.assign(new Error(LIVE_SESSION_RECOVERY_NOTICE), {
      status: 409,
      code: LIVE_SESSION_EXPIRED_CODE,
    });
    const processMeeting = vi.fn(async () => {
      throw error;
    });
    preserveRecovery(binding(), "Maya: go-live moves");
    render(<RecoveredMeetings deps={deps(processMeeting)} />);

    fireEvent.click(screen.getByRole("button", { name: "Save recovered meeting" }));
    await waitFor(() => expect(screen.getByTestId("recovered-outcome").textContent).toContain("was not saved by the server"));
    expect(useRecoveries.getState().recoveries).toHaveLength(1);
  });

  it("discards without posting", () => {
    const processMeeting = vi.fn(async () => ({ meetingId: SAVED_ID, proposedChanges: [] }));
    preserveRecovery(binding(), "Maya: go-live moves");
    render(<RecoveredMeetings deps={deps(processMeeting)} />);

    fireEvent.click(screen.getByRole("button", { name: "Discard recovered transcript" }));
    expect(screen.queryByTestId("recovered-meeting")).toBeNull();
    expect(processMeeting).not.toHaveBeenCalled();
    expect(useRecoveries.getState().recoveries).toEqual([]);
  });

  it("preserves edits across unmount (collapse or leaving the room)", () => {
    preserveRecovery(binding(), "Maya: original words");
    const first = render(<RecoveredMeetings deps={deps()} />);
    fireEvent.change(screen.getByLabelText("Recovered transcript from Acme room"), {
      target: { value: "Maya: my correction" },
    });
    first.unmount();

    render(<RecoveredMeetings deps={deps()} />);
    const area = screen.getByLabelText("Recovered transcript from Acme room") as HTMLTextAreaElement;
    expect(area.value).toBe("Maya: my correction");
  });

  it("shows independent recoveries separately", () => {
    preserveRecovery(binding(), "Maya: from A");
    preserveRecovery(binding({ sessionId: "live:session-b", zoneId: "project_room" }), "Arjun: from B");
    render(<RecoveredMeetings deps={deps()} />);

    expect(screen.getAllByTestId("recovered-meeting")).toHaveLength(2);
    expect(screen.getByText("Recovered from Acme room")).toBeTruthy();
    expect(screen.getByText("Recovered from Project room")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Discard recovered transcript" })[0]);
    expect(screen.getAllByTestId("recovered-meeting")).toHaveLength(1);
    expect(screen.getByText("Recovered from Project room")).toBeTruthy();
  });

  it("ignores a save callback that lands after an identity change", async () => {
    let resolvePost!: (value: { meetingId: string; proposedChanges: never[] }) => void;
    const pending = new Promise<{ meetingId: string; proposedChanges: never[] }>((resolve) => {
      resolvePost = resolve;
    });
    const processMeeting = vi.fn(() => pending);
    preserveRecovery(binding(), "Maya: go-live moves");
    render(<RecoveredMeetings deps={deps(processMeeting)} />);

    fireEvent.click(screen.getByRole("button", { name: "Save recovered meeting" }));
    expect(processMeeting).toHaveBeenCalledTimes(1);
    // Identity changes while the save is in flight: the entry clears, and
    // the late success must not resurrect a notice under the new identity.
    setSelf("user-arjun");
    resolvePost({ meetingId: SAVED_ID, proposedChanges: [] });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(useRecoveries.getState().recoveries).toEqual([]);
    expect(useRecoveries.getState().notice).toBeNull();
    expect(screen.queryByText(/Recovered meeting saved/)).toBeNull();
  });

  it("never shows another user's recovery", () => {
    preserveRecovery(binding(), "Maya: private words");
    setSelf("user-arjun");
    render(<RecoveredMeetings deps={deps()} />);
    expect(screen.queryByTestId("recovered-meetings")).toBeNull();
    expect(useRecoveries.getState().recoveries).toEqual([]);
  });
});
