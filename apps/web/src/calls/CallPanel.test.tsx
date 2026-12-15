// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_LOOK, type PlayerView, type Status } from "@office/shared";
import { useNet } from "../net/store.js";
import CallPanel, { type CallsDebugHook } from "./CallPanel.js";
import { MockRoom } from "./mockRoom.js";
import { useCaptions } from "./captions/store.js";
import { LIVE_SESSION_EXPIRED_CODE, LIVE_SESSION_RECOVERY_NOTICE } from "./captions/endMeeting.js";
import { sendCaption, setCaptionSessionContext } from "./captions/index.js";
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
  JOIN_CANCELLED_NOTICE,
  JOIN_TIMEOUT_NOTICE,
  debugAddPeer,
  debugBrowserStopShare,
  debugPeerScreen,
  debugRemovePeer,
  resetCallsForTests,
  setEndFlushTimeoutForTests,
  setRoomFactory,
  setTokenDeps,
  startCallWatcher,
  useCalls,
  useTranscriptionDouble,
} from "./store.js";

function fakeTrack(label = "mic"): MediaStreamTrack {
  return {
    kind: "audio",
    readyState: "live",
    enabled: true,
    muted: false,
    label,
    id: label,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    stop: vi.fn(),
  } as unknown as MediaStreamTrack;
}

let trackedRooms: MockRoom[] = [];

/** Arms a mock room holding a synthetic mic track (capture tests). */
function armTrackedRoom(): void {
  trackedRooms = [];
  setRoomFactory(async (url, token) => {
    const room = new MockRoom({
      localIdentity: "user-maya",
      localName: "Maya",
      microphoneTrack: fakeTrack(),
    });
    trackedRooms.push(room);
    await room.connect(url, token);
    return room;
  });
}

/** Joins live on a tracked mock room with the recognizer double armed. */
async function joinLiveTracked(): Promise<void> {
  armTrackedRoom();
  useTranscriptionDouble();
  await joinLive();
}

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
    expect(typeof hook?.setJoinTimeouts).toBe("function");
    hook?.setJoinTimeouts({ tokenMs: 1234, roomMs: 1234 });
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
    expect(screen.getByTestId("call-notice").textContent).toContain("was not saved by the server");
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

  it("opens approvals directly after a saved bar End (V2-3B.3)", async () => {
    const onOpen = vi.fn();
    window.addEventListener("commonplace:open-approvals", onOpen);
    try {
      await joinLive();
      useCaptions.getState().pushCaption({ name: "Maya", text: "bar words", final: true, ts: 1 });
      fireEvent.click(screen.getAllByRole("button", { name: "End meeting" })[0]);
      await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
      expect(useCalls.getState().phase).toBe("idle");
    } finally {
      window.removeEventListener("commonplace:open-approvals", onOpen);
    }
  });

  it("offers the non-ending participant direct review access once saved (V2-3B.3)", async () => {
    const onOpen = vi.fn();
    window.addEventListener("commonplace:open-approvals", onOpen);
    try {
      await joinLive();
      act(() => {
        useCalls.setState({ meetingEnded: true });
      });
      const review = await screen.findByTestId("review-meeting");
      fireEvent.click(review);
      expect(onOpen).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("commonplace:open-approvals", onOpen);
    }
  });

  it("refuses the bar End while final-caption delivery is unconfirmed (lead correction)", async () => {
    setEndFlushTimeoutForTests(30);
    await joinLive();
    act(() => {
      useCalls.setState({ sessionId: "live:bar-unconfirmed" });
    });
    useCaptions.getState().pushCaption({ name: "Maya", text: "bar words", final: true, ts: 1 });
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:bar-unconfirmed", trackId: "track-a" });
    expect(sendCaption(room, "unconfirmed bar words", true)).toBe(true);

    fireEvent.click(screen.getAllByRole("button", { name: "End meeting" })[0]);
    await waitFor(() =>
      expect(screen.getByTestId("call-notice").textContent).toContain("could not be confirmed"),
    );
    // No partial post; the call and its captions stay put, and the
    // snapshot is parked under its origin room for explicit review.
    expect(mockApi.processMeeting).not.toHaveBeenCalled();
    expect(useCalls.getState().phase).toBe("live");
    expect(useCaptions.getState().finals).toHaveLength(1);
    const parked = useRecoveries.getState().recoveries.find((e) => e.sessionId === "live:bar-unconfirmed");
    expect(parked).toMatchObject({
      zoneId: "acme_room",
      text: "Maya: bar words\nMaya: unconfirmed bar words",
    });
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
      liveEnd: { sessionId: "live:session-a" },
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

  it("fences a delayed bar-End success after leaving and re-entering the same zone", async () => {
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
    let resolvePost!: (value: { meetingId: string; proposedChanges: never[] }) => void;
    const pending = new Promise<{ meetingId: string; proposedChanges: never[] }>((resolve) => {
      resolvePost = resolve;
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
    useCaptions.getState().pushCaption({ name: "Maya", text: "old acme words", final: true, ts: 1 });

    // Bar End goes out and stays in flight...
    fireEvent.click(screen.getAllByRole("button", { name: "End meeting" })[0]);
    await waitFor(() => expect(mockApi.processMeeting).toHaveBeenCalledTimes(1));

    // ...the user walks out (last-out posts again, resolved here) and back
    // into the SAME zone as a new call, whose captions start arriving.
    moveSelfTo(null);
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    await waitFor(() => expect(useCalls.getState().sessionId).toBe("live:session-b"));
    useCaptions.getState().pushCaption({ name: "Arjun", text: "new acme words", final: true, ts: 7 });

    // The old bar-End success lands late: it must not clear the new call's
    // captions or leave the new meeting.
    resolvePost({ meetingId: SAVED_ID, proposedChanges: [] });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(useCalls.getState().phase).toBe("live");
    expect(useCalls.getState().sessionId).toBe("live:session-b");
    expect(useCaptions.getState().finals).toEqual([
      { name: "Arjun", text: "new acme words", ts: 7 },
    ]);
  });

  it("parks a delayed plain bar-End failure under the old room without disturbing the new call", async () => {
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

    fireEvent.click(screen.getAllByRole("button", { name: "End meeting" })[0]);
    await waitFor(() => expect(mockApi.processMeeting).toHaveBeenCalledTimes(1));

    // Walk A -> B while the bar End is in flight (last-out resolves here).
    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    await waitFor(() => expect(useCalls.getState().sessionId).toBe("live:session-b"));
    useCaptions.getState().pushCaption({ name: "Arjun", text: "project words", final: true, ts: 3 });

    rejectPost(new Error("could not reach the server"));
    await new Promise((resolve) => setTimeout(resolve, 50));

    const parked = useRecoveries.getState().recoveries.find((e) => e.sessionId === "live:session-a");
    expect(parked).toMatchObject({ zoneId: "acme_room", text: "Maya: acme words" });
    expect(useCalls.getState().phase).toBe("live");
    expect(useCalls.getState().sessionId).toBe("live:session-b");
    expect(useCalls.getState().notice).toBeNull();
    expect(useCaptions.getState().finals).toEqual([
      { name: "Arjun", text: "project words", ts: 3 },
    ]);
  });

  it("does not park a delayed bar-End failure after an identity change", async () => {
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (async () =>
        new Response(
          JSON.stringify({ url: "mock://livekit", token: jwtWithSession("live:session-a") }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as typeof fetch,
    });
    let rejectPost!: (error: unknown) => void;
    const pending = new Promise<never>((_resolve, reject) => {
      rejectPost = reject;
    });
    mockApi.processMeeting.mockReset();
    mockApi.processMeeting.mockImplementationOnce(() => pending);

    render(<CallPanel />);
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    await waitFor(() => expect(useCalls.getState().sessionId).toBe("live:session-a"));
    useCaptions.getState().pushCaption({ name: "Maya", text: "private words", final: true, ts: 1 });

    fireEvent.click(screen.getAllByRole("button", { name: "End meeting" })[0]);
    await waitFor(() => expect(mockApi.processMeeting).toHaveBeenCalledTimes(1));

    const net = useNet.getState();
    const self = net.players[net.selfId!];
    useNet.setState({ players: { self: { ...self, userId: "user-arjun" } } });
    rejectPost(new Error("could not reach the server"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(useRecoveries.getState().recoveries).toEqual([]);
  });

  it("offers explicit join choices in a prompt and publishes nothing before a choice (V2-3B.1)", async () => {
    const prompted: MockRoom[] = [];
    setRoomFactory(
      async (url, token) => {
        const room = new MockRoom({ localIdentity: "user-maya", localName: "Maya" });
        prompted.push(room);
        await room.connect(url, token);
        return room;
      },
      { explicitJoin: true },
    );
    render(<CallPanel />);
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(screen.getByTestId("call-prompt")).toBeTruthy());
    expect(screen.getByText(/microphone and camera are off/i)).toBeTruthy();
    // Nothing connected or published before the explicit choice.
    expect(prompted).toHaveLength(0);
    expect(useCalls.getState().phase).toBe("prompt");

    fireEvent.click(screen.getByRole("button", { name: "Join listen-only" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(prompted).toHaveLength(1);
    expect(prompted[0].micEnabled).toBe(false);
    // Transcription section explains itself and Start stays disabled listen-only.
    expect(screen.getByTestId("transcription-panel").textContent).toContain("Transcription is off");
    const start = screen.getByRole("button", { name: "Start transcription" }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
  });

  it("Not now dismisses the prompt and suppresses it for this visit", async () => {
    setRoomFactory(
      async (url, token) => {
        const room = new MockRoom({ localIdentity: "user-maya", localName: "Maya" });
        await room.connect(url, token);
        return room;
      },
      { explicitJoin: true },
    );
    render(<CallPanel />);
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(screen.getByTestId("call-prompt")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByTestId("call-panel")).toBeNull());
    expect(useCalls.getState().phase).toBe("idle");
    expect(useCalls.getState().suppressedZone).toBe("acme_room");
  });

  it("explains transcription consent honestly before starting capture", async () => {
    await joinLiveTracked();
    const panel = screen.getByTestId("transcription-panel");
    expect(panel.textContent).toContain("Transcription is off");
    expect(panel.textContent).toContain("may send that audio to your browser's speech service");
    expect(panel.textContent).toContain("workspace members can read it");
    expect(panel.textContent).toContain("doesn't mean everyone");
    expect(panel.textContent).toContain("No raw audio is stored");
    expect(useCalls.getState().transcription).toBe("off");
  });

  it("start/pause/resume/stop drives the recognizer and the collapsed tab shows state", async () => {
    await joinLiveTracked();
    fireEvent.click(screen.getByRole("button", { name: "Start transcription" }));
    await waitFor(() => expect(useCalls.getState().transcription).toBe("on"));
    expect(screen.getByText(/Transcription on/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pause transcription" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Collapse call panel" }));
    expect(screen.getByRole("button", { name: "Open call panel" }).textContent).toContain(
      "captions on",
    );
    fireEvent.click(screen.getByRole("button", { name: "Open call panel" }));

    fireEvent.click(screen.getByRole("button", { name: "Pause transcription" }));
    await waitFor(() => expect(useCalls.getState().transcription).toBe("paused"));
    expect(screen.getByText(/Transcription paused/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Resume transcription" }));
    await waitFor(() => expect(useCalls.getState().transcription).toBe("on"));

    fireEvent.click(screen.getByRole("button", { name: "Stop transcription" }));
    await waitFor(() => expect(useCalls.getState().transcription).toBe("off"));
    expect(screen.getByRole("button", { name: "Start transcription" })).toBeTruthy();
  });

  it("offers Cancel while joining and returns to the explicit choices in the same room (V2-3B.1)", async () => {
    let releaseToken!: (value: Response) => void;
    const gate = new Promise<Response>((resolve) => {
      releaseToken = resolve;
    });
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (() => gate) as unknown as typeof fetch,
    });
    setRoomFactory(
      async (url, token) => {
        const room = new MockRoom({ localIdentity: "user-maya", localName: "Maya" });
        await room.connect(url, token);
        return room;
      },
      { explicitJoin: true },
    );
    render(<CallPanel />);
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(screen.getByTestId("call-prompt")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Join with microphone" }));
    await waitFor(() => expect(screen.getByText("Joining the call…")).toBeTruthy());
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toBeTruthy();

    fireEvent.click(cancel);
    await waitFor(() => expect(screen.getByTestId("call-prompt")).toBeTruthy());
    expect(screen.getByTestId("call-notice").textContent).toBe(JOIN_CANCELLED_NOTICE);
    expect(screen.getByRole("button", { name: "Join listen-only" })).toBeTruthy();
    expect(useCalls.getState().zoneId).toBe("acme_room");
    expect(useCalls.getState().suppressedZone).toBeNull();

    // The stalled token resolving late must not join anything.
    releaseToken(
      new Response(JSON.stringify({ url: "mock://livekit", token: "mock-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(useCalls.getState().phase).toBe("prompt");
  });

  it("offers Try again after a join timeout and returns to the explicit choices (V2-3B.1)", async () => {
    render(<CallPanel />);
    act(() => {
      useCalls.setState({ phase: "unavailable", zoneId: "acme_room", notice: JOIN_TIMEOUT_NOTICE });
    });
    expect(screen.getByTestId("call-notice").textContent).toBe(JOIN_TIMEOUT_NOTICE);
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(useCalls.getState().phase).toBe("prompt");
    expect(useCalls.getState().zoneId).toBe("acme_room");
    expect(screen.getByTestId("call-prompt")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Join with microphone" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Join listen-only" })).toBeTruthy();
  });

  it("shows a visible unavailable state when the browser cannot bind the track", async () => {
    armTrackedRoom();
    await joinLive();
    fireEvent.click(screen.getByRole("button", { name: "Start transcription" }));
    await waitFor(() =>
      expect(screen.getByTestId("transcription-notice").textContent).toContain(
        "can't use your microphone track",
      ),
    );
    // The call itself stays usable.
    expect(useCalls.getState().phase).toBe("live");
    expect((screen.getByRole("button", { name: "Mute" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("waiting for camera shows pending feedback, blocks a duplicate click, and Leave stays available (V2-3B.1)", async () => {
    await joinLiveTracked();
    const room = trackedRooms[0];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: boolean[] = [];
    const original = room.setCameraEnabled.bind(room);
    room.setCameraEnabled = async (enabled: boolean) => {
      calls.push(enabled);
      if (enabled) await gate;
      return original(enabled);
    };

    fireEvent.click(screen.getByRole("button", { name: "Camera" }));
    const cameraBtn = screen.getByRole("button", { name: /Turning camera on/ }) as HTMLButtonElement;
    expect(cameraBtn.disabled).toBe(true);
    expect(cameraBtn.getAttribute("aria-busy")).toBe("true");
    const pending = screen.getByTestId("call-media-pending");
    expect(pending.textContent).toMatch(/waiting for your camera/i);
    expect(pending.textContent).toContain("Leave stays available");
    expect((screen.getByRole("button", { name: "Leave" }) as HTMLButtonElement).disabled).toBe(false);

    // The user leaves while the picker is still open; the late consent is
    // then released and must not resurrect anything in the successor state.
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(screen.queryByTestId("call-panel")).toBeNull());
    expect(useCalls.getState().phase).toBe("idle");
    release();
    await new Promise((resolve) => setTimeout(resolve, 80));
    const state = useCalls.getState();
    expect(state.phase).toBe("idle");
    expect(state.camOn).toBe(false);
    expect(state.camPending).toBe(false);
    expect(state.notice).toBeNull();
    expect(room.cameraEnabled).toBe(false);
    expect(calls).toEqual([true, false]);
  });

  it("a sharing user gets a clear Stop sharing control, and a browser-side stop flips it back (V2-3B.1)", async () => {
    await joinLive();
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Stop sharing" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Stop sharing" }).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(screen.queryByText("Your screen")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Stop sharing" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Share" })).toBeTruthy());
    expect(screen.queryByText("Your screen")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Stop sharing" })).toBeTruthy());

    // The browser's own stop (the mock's browser-stop seam) syncs the control.
    act(() => {
      debugBrowserStopShare();
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Share" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Share" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByText("Your screen")).toBeNull();
    expect(useCalls.getState().sharing).toBe(false);
  });
});

describe("CallPanel remote-camera visibility (V2-3B.1)", () => {
  function addCameras(count: number): void {
    for (let n = 1; n <= count; n += 1) {
      debugAddPeer(`user-peer${n}`, `Peer${n}`, { camera: true });
    }
  }
  const peerTiles = (): HTMLElement[] =>
    [...document.querySelectorAll("[data-testid^='call-tile-user-peer']")] as HTMLElement[];

  it("tiles only four cameras, pages the rest, and lists everyone else by state", async () => {
    await joinLive();
    addCameras(6);
    debugAddPeer("user-off", "OffPeer", { camera: false });
    await waitFor(() => expect(peerTiles()).toHaveLength(4));
    expect(screen.getByTestId("call-cameras-status").textContent).toBe("Cameras 1–4 of 6");
    expect(screen.getByTestId("call-tile-user-peer1")).toBeTruthy();
    expect(screen.queryByTestId("call-tile-user-peer5")).toBeNull();

    // Everyone stays discoverable: hidden cameras and the camera-off peer
    // are named in the roster with their distinct states.
    const roster = screen.getByTestId("call-roster");
    expect(roster.textContent).toContain("Peer5");
    expect(roster.textContent).toContain("camera hidden");
    expect(roster.textContent).toContain("OffPeer");
    expect(roster.textContent).toContain("camera off");

    fireEvent.click(screen.getByRole("button", { name: "Show next cameras" }));
    await waitFor(() => expect(peerTiles()).toHaveLength(2));
    expect(screen.getByTestId("call-cameras-status").textContent).toBe("Cameras 5–6 of 6");
    expect(screen.getByTestId("call-tile-user-peer5")).toBeTruthy();
    expect(screen.queryByTestId("call-tile-user-peer1")).toBeNull();

    // Wrapping from the last page returns to the first.
    fireEvent.click(screen.getByRole("button", { name: "Show next cameras" }));
    await waitFor(() => expect(peerTiles()).toHaveLength(4));
    expect(screen.getByTestId("call-cameras-status").textContent).toBe("Cameras 1–4 of 6");
  });

  it("collapsing pauses remote camera delivery (adapter decisions) and expanding restores it", async () => {
    await joinLive();
    addCameras(6);
    await waitFor(() => expect(peerTiles()).toHaveLength(4));
    const hook = (window as unknown as { __callsDebug?: CallsDebugHook }).__callsDebug;
    expect(hook?.cameraVisibility()?.visibleIdentities).toHaveLength(4);

    fireEvent.click(screen.getByRole("button", { name: "Collapse call panel" }));
    await waitFor(() => expect(hook?.cameraVisibility()?.paused).toBe(true));
    expect(hook?.cameraVisibility()?.visibleIdentities).toEqual([]);
    expect(hook?.cameraVisibility()?.decisions.every((d) => !d.subscribed)).toBe(true);
    // The collapsed tab says so, without losing the participant count.
    expect(screen.getByRole("button", { name: "Open call panel" }).textContent).toContain(
      "cameras paused",
    );

    fireEvent.click(screen.getByRole("button", { name: "Open call panel" }));
    await waitFor(() => expect(peerTiles()).toHaveLength(4));
    expect(hook?.cameraVisibility()?.paused).toBe(false);
  });

  it("does not count the local camera or a screen share against the remote limit", async () => {
    await joinLive();
    addCameras(6);
    await waitFor(() => expect(peerTiles()).toHaveLength(4));

    fireEvent.click(screen.getByRole("button", { name: "Camera" }));
    await waitFor(() => expect(screen.queryByTestId("call-tile-self")).toBeTruthy());
    expect(peerTiles()).toHaveLength(4);

    debugPeerScreen("user-peer5");
    await waitFor(() => expect(screen.queryByText("Peer5's screen")).toBeTruthy());
    expect(peerTiles()).toHaveLength(4);
  });
});
