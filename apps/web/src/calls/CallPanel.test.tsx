// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_LOOK, type PlayerView, type Status } from "@office/shared";
import { useNet } from "../net/store.js";
import CallPanel, { type CallsDebugHook } from "./CallPanel.js";
import { MockRoom } from "./mockRoom.js";
import { useCaptions } from "./captions/store.js";
import { LIVE_SESSION_EXPIRED_CODE, LIVE_SESSION_RECOVERY_NOTICE } from "./captions/endMeeting.js";
import { preserveRecovery, useRecoveries } from "./recovery.js";

// The meeting post behind the bar/panel End buttons and the recovered-meeting
// save: controllable here, inert everywhere else. `listPending` serves the
// records refetch that follows a successful post.
const mockApi = vi.hoisted(() => ({
  processMeeting: vi.fn(),
  listPending: vi.fn(async () => []),
  myDay: vi.fn(async () => undefined),
  projectStatus: vi.fn(async () => undefined),
  accountStatus: vi.fn(async () => undefined),
  meeting: vi.fn(async () => undefined),
}));
vi.mock("../api/index.js", () => ({ api: mockApi }));

const SAVED_ID = "11111111-1111-4111-8111-111111111111";

function recoveryError(): Error {
  return Object.assign(new Error(LIVE_SESSION_RECOVERY_NOTICE), {
    status: 409,
    code: LIVE_SESSION_EXPIRED_CODE,
  });
}

/** A fake JWT carrying a logical call session id in its metadata claim. */
function jwtWithSession(sessionId: string): string {
  const segment = (value: unknown): string =>
    globalThis
      .btoa(JSON.stringify(value))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  return `${segment({ alg: "none" })}.${segment({ metadata: sessionId })}.signature`;
}
import {
  debugAddPeer,
  debugPeerScreen,
  debugRemovePeer,
  resetCallsForTests,
  setRoomFactory,
  setTokenDeps,
  startCallWatcher,
  useCalls,
} from "./store.js";

function selfPlayer(overrides: Partial<PlayerView> = {}): PlayerView {
  return {
    id: "self",
    userId: "user-maya",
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
    ...overrides,
  };
}

function goOnline(self: PlayerView): void {
  useNet.setState({
    status: "online",
    selfId: self.id,
    players: { [self.id]: self },
    npcs: {},
    chat: [],
    send: {
      chat: () => undefined,
      status: (s: Status) => {
        const net = useNet.getState();
        const current = net.selfId ? net.players[net.selfId] : undefined;
        if (net.selfId && current) {
          useNet.setState({
            players: { ...net.players, [net.selfId]: { ...current, status: s } },
          });
        }
      },
    },
  });
}

function moveSelfTo(zoneId: string | null): void {
  const net = useNet.getState();
  const self = net.selfId ? net.players[net.selfId] : undefined;
  if (!net.selfId || !self) throw new Error("not online in test");
  useNet.setState({
    players: { ...net.players, [net.selfId]: { ...self, zoneId } },
  });
}

beforeEach(() => {
  resetCallsForTests();
  mockApi.processMeeting.mockReset();
  mockApi.processMeeting.mockResolvedValue({ meetingId: SAVED_ID, proposedChanges: [] });
  useRecoveries.getState().resetRecoveries();
  useCaptions.getState().clearCaptions();
  useNet.setState({ status: "offline", selfId: null, players: {}, npcs: {}, chat: [] });
  setRoomFactory(async (url, token) => {
    const room = new MockRoom({ localIdentity: "user-maya", localName: "Maya" });
    await room.connect(url, token);
    return room;
  });
  setTokenDeps({
    baseUrl: "http://server:2567",
    getToken: async () => "dev:Maya",
    fetchFn: (async () =>
      new Response(JSON.stringify({ url: "mock://livekit", token: "mock-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch,
  });
  startCallWatcher();
});

afterEach(() => {
  cleanup();
  resetCallsForTests();
  useNet.setState({ status: "offline", selfId: null, players: {}, npcs: {}, chat: [] });
  delete (window as unknown as Record<string, unknown>).__callsDebug;
});

async function joinLive(): Promise<void> {
  render(<CallPanel />);
  goOnline(selfPlayer({ zoneId: null }));
  moveSelfTo("acme_room");
  await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
  await waitFor(() => expect(screen.queryByTestId("call-panel")).toBeTruthy());
}

describe("CallPanel", () => {
  it("renders nothing when idle", () => {
    render(<CallPanel />);
    expect(screen.queryByTestId("call-panel")).toBeNull();
  });

  it("shows the joining state with the room name", () => {
    render(<CallPanel />);
    act(() => {
      useCalls.setState({ phase: "joining", zoneId: "acme_room" });
    });
    expect(screen.getByTestId("call-panel")).toBeTruthy();
    expect(screen.getByText("Acme room")).toBeTruthy();
    expect(screen.getByText("Joining the call…")).toBeTruthy();
  });

  it("shows Calls unavailable with a dismiss button", () => {
    render(<CallPanel />);
    act(() => {
      useCalls.setState({ phase: "unavailable", zoneId: "acme_room", notice: "Calls unavailable" });
    });
    expect(screen.getByText("Calls unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("call-panel")).toBeNull();
    expect(useCalls.getState().phase).toBe("idle");
  });

  it("joins through the mocked room: bar, tiles and leave", async () => {
    await joinLive();
    expect(screen.getByText("Acme room")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mute" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Camera" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Leave" })).toBeTruthy();

    debugAddPeer("user-arjun", "Arjun", { camera: true });
    await waitFor(() => expect(screen.queryByText("Arjun")).toBeTruthy());
    const tile = screen.getByTestId("call-tile-user-arjun");
    expect(tile.querySelector("video")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Camera" }));
    await waitFor(() => expect(screen.queryByText("You")).toBeTruthy());

    debugRemovePeer("user-arjun");
    await waitFor(() => expect(screen.queryByText("Arjun")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(screen.queryByTestId("call-panel")).toBeNull());
    expect(useCalls.getState().phase).toBe("idle");
  });

  it("shows a screen-share tile while a peer shares", async () => {
    await joinLive();
    debugAddPeer("user-arjun", "Arjun", {});
    debugPeerScreen("user-arjun");
    await waitFor(() => expect(screen.queryByText("Arjun's screen")).toBeTruthy());
    debugPeerScreen(null);
    await waitFor(() => expect(screen.queryByText("Arjun's screen")).toBeNull());
  });

  it("stays usable listen-only: the notice shows and nothing is blocked", async () => {
    await joinLive();
    act(() => {
      useCalls.setState({
        listenOnly: true,
        micOn: false,
        notice: "Microphone unavailable — you're listening only.",
      });
    });
    expect(screen.getByTestId("call-notice")).toBeTruthy();
    expect(screen.getByText("Microphone unavailable — you're listening only.")).toBeTruthy();
    for (const name of ["Unmute", "Camera", "Share", "Leave"]) {
      const button = screen.getByRole("button", { name }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
    }
  });

  it("collapses to a tab and reopens", async () => {
    await joinLive();
    fireEvent.click(screen.getByRole("button", { name: "Collapse call panel" }));
    expect(screen.queryByTestId("call-panel")).toBeNull();
    const tab = screen.getByRole("button", { name: "Open call panel" });
    expect(tab).toBeTruthy();
    fireEvent.click(tab);
    await waitFor(() => expect(screen.queryByTestId("call-panel")).toBeTruthy());
  });

  it("installs the DEV debug hook while mounted", () => {
    expect(
      (window as unknown as { __callsDebug?: CallsDebugHook }).__callsDebug,
    ).toBeUndefined();
    const { unmount } = render(<CallPanel />);
    const hook = (window as unknown as { __callsDebug?: CallsDebugHook }).__callsDebug;
    expect(hook).toBeTruthy();
    expect(hook?.state().phase).toBe("idle");
    unmount();
    expect(
      (window as unknown as { __callsDebug?: CallsDebugHook }).__callsDebug,
    ).toBeUndefined();
  });

  it("shows a recovered meeting while idle, with its origin room", async () => {
    preserveRecovery(
      { workspaceId: "northwind-demo", userId: "user-maya", zoneId: "acme_room", sessionId: "live:session-a" },
      "Maya: recovered while away",
    );
    render(<CallPanel />);
    await waitFor(() => expect(screen.getByTestId("recovered-meeting")).toBeTruthy());
    expect(useCalls.getState().phase).toBe("idle");
    expect(screen.getByText("Recovered from Acme room")).toBeTruthy();
    expect(
      (screen.getByLabelText("Recovered transcript from Acme room") as HTMLTextAreaElement).value,
    ).toBe("Maya: recovered while away");
  });

  it("clears a shown recovery when the signed-in user changes", async () => {
    preserveRecovery(
      { workspaceId: "northwind-demo", userId: "user-maya", zoneId: "acme_room", sessionId: "live:session-a" },
      "Maya: private words",
    );
    render(<CallPanel />);
    await waitFor(() => expect(screen.getByTestId("recovered-meeting")).toBeTruthy());

    goOnline(selfPlayer({ userId: "user-arjun", zoneId: null }));
    await waitFor(() => expect(screen.queryByTestId("recovered-meeting")).toBeNull());
    expect(useRecoveries.getState().recoveries).toEqual([]);
    expect(screen.queryByTestId("call-panel")).toBeNull();
  });

  it("parks a call-bar End recovery as a labelled card and stays in the call", async () => {
    mockApi.processMeeting.mockRejectedValue(recoveryError());
    await joinLive();
    useCaptions.getState().pushCaption({ name: "Maya", text: "bar words", final: true, ts: 1 });

    // The call bar precedes the transcript panel's own End meeting button.
    fireEvent.click(screen.getAllByRole("button", { name: "End meeting" })[0]);
    await waitFor(() => expect(screen.getByText("Recovered from Acme room")).toBeTruthy());

    expect(useCalls.getState().phase).toBe("live");
    expect(screen.getByTestId("call-notice").textContent).toContain("session expired");
    // Separate from ordinary paste: the paste box stays empty, captions stay.
    expect((screen.getByLabelText("Paste a transcript") as HTMLTextAreaElement).value).toBe("");
    expect(useCaptions.getState().finals).toHaveLength(1);

    // Collapse surfaces the recovery on the tab; reopening loses nothing.
    fireEvent.click(screen.getByRole("button", { name: "Collapse call panel" }));
    expect(screen.getByRole("button", { name: "Open call panel" }).textContent).toContain("recovered");
    fireEvent.click(screen.getByRole("button", { name: "Open call panel" }));
    await waitFor(() => expect(screen.getByText("Recovered from Acme room")).toBeTruthy());
    expect(
      (screen.getByLabelText("Recovered transcript from Acme room") as HTMLTextAreaElement).value,
    ).toBe("Maya: bar words");
  });

  it("keeps a delayed last-out recovery under its origin room after walking A to B", async () => {
    const sessions = ["live:session-a", "live:session-b"];
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            url: "mock://livekit",
            token: jwtWithSession(sessions.shift() ?? "live:session-b"),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as typeof fetch,
    });
    let rejectPost!: (error: unknown) => void;
    const pending = new Promise<never>((_resolve, reject) => {
      rejectPost = reject;
    });
    mockApi.processMeeting.mockReset();
    mockApi.processMeeting
      .mockImplementationOnce(() => pending)
      .mockResolvedValue({ meetingId: SAVED_ID, proposedChanges: [] });

    render(<CallPanel />);
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    await waitFor(() => expect(useCalls.getState().sessionId).toBe("live:session-a"));
    useCaptions.getState().pushCaption({ name: "Maya", text: "acme words", final: true, ts: 1 });

    // Walk A -> B while A's last-person-out post is still in flight.
    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().zoneId).toBe("project_room"));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(mockApi.processMeeting).toHaveBeenCalledTimes(1);
    expect(mockApi.processMeeting).toHaveBeenLastCalledWith({
      zoneId: "acme_room",
      transcript: "Maya: acme words",
      idempotencyKey: "live:session-a",
    });

    // B has its own paste draft; the delayed 409 must not touch it.
    const paste = screen.getByLabelText("Paste a transcript") as HTMLTextAreaElement;
    fireEvent.change(paste, { target: { value: "Arjun: project draft" } });
    rejectPost(recoveryError());
    await waitFor(() => expect(screen.getByText("Recovered from Acme room")).toBeTruthy());
    expect(paste.value).toBe("Arjun: project draft");
    const area = screen.getByLabelText("Recovered transcript from Acme room") as HTMLTextAreaElement;
    expect(area.value).toBe("Maya: acme words");

    // Edit, collapse, reopen: the edit survives.
    fireEvent.change(area, { target: { value: "Maya: acme words, reviewed" } });
    fireEvent.click(screen.getByRole("button", { name: "Collapse call panel" }));
    fireEvent.click(screen.getByRole("button", { name: "Open call panel" }));
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Recovered transcript from Acme room") as HTMLTextAreaElement).value,
      ).toBe("Maya: acme words, reviewed"),
    );

    // Walk out of B: idle now, recovery still available for review.
    moveSelfTo(null);
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    await waitFor(() => expect(screen.getByTestId("recovered-meeting")).toBeTruthy());
    expect(screen.getByText("Recovered from Acme room")).toBeTruthy();

    // Explicit save posts under the origin room A, keyless, edited text.
    fireEvent.click(screen.getByRole("button", { name: "Save recovered meeting" }));
    await waitFor(() => expect(mockApi.processMeeting).toHaveBeenCalledTimes(2));
    expect(mockApi.processMeeting).toHaveBeenLastCalledWith({
      zoneId: "acme_room",
      transcript: "Maya: acme words, reviewed",
    });
    await waitFor(() => expect(screen.queryByTestId("recovered-meeting")).toBeNull());
    expect(useRecoveries.getState().recoveries).toEqual([]);
  });
});
