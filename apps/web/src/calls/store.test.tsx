// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { waitFor } from "@testing-library/react";
import { DEFAULT_LOOK, type PlayerView, type Status } from "@office/shared";
import { useNet } from "../net/store.js";
import { MockRoom } from "./mockRoom.js";
import { useCaptions } from "./captions/store.js";
import { LIVE_SESSION_EXPIRED_CODE, LIVE_SESSION_RECOVERY_NOTICE } from "./captions/endMeeting.js";
import { useRecoveries } from "./recovery.js";

// The last-person-out meeting post: controllable here so a delayed rejection
// can land after the user has done something else (walked rooms, switched
// identity). `listPending` serves the records refetch after a saved post.
const mockApi = vi.hoisted(() => ({
  processMeeting: vi.fn(),
  listPending: vi.fn(async () => []),
  myDay: vi.fn(async () => undefined),
  projectStatus: vi.fn(async () => undefined),
  accountStatus: vi.fn(async () => undefined),
  meeting: vi.fn(async () => undefined),
}));
vi.mock("../api/index.js", () => ({ api: mockApi }));

// Controlled livekit-client double for the real factory (lead-review follow-up
// to 3df733e): records SDK rooms so a test can prove the pending connect is
// disconnected on cancel — before the gated connect ever resolves.
interface FakeSdkRoom {
  connectCalls: number;
  disconnectCalls: number;
  removeAllListenersCalls: number;
  micEnableCalls: number;
  autoSubscribe: boolean | undefined;
}
const fakeLiveKit = vi.hoisted(() => ({
  instances: [] as FakeSdkRoom[],
  gate: null as Promise<void> | null,
  gateUsed: false,
  connectError: null as Error | null,
}));
vi.mock("livekit-client", () => {
  class FakeRoom {
    connectCalls = 0;
    disconnectCalls = 0;
    removeAllListenersCalls = 0;
    micEnableCalls = 0;
    autoSubscribe: boolean | undefined = undefined;
    localParticipant = {
      identity: "user-maya",
      isMicrophoneEnabled: false,
      getTrackPublication: () => undefined,
      setMicrophoneEnabled: async () => {
        this.micEnableCalls += 1;
      },
      setCameraEnabled: async () => undefined,
      setScreenShareEnabled: async () => undefined,
    };
    remoteParticipants = new Map();
    private handlers = new Map<string, unknown>();

    constructor() {
      fakeLiveKit.instances.push(this as unknown as FakeSdkRoom);
    }

    on(event: string, handler: unknown): void {
      this.handlers.set(event, handler);
    }

    removeAllListeners(): void {
      this.removeAllListenersCalls += 1;
      this.handlers.clear();
    }

    async connect(
      _url?: string,
      _token?: string,
      options?: { autoSubscribe?: boolean },
    ): Promise<void> {
      this.connectCalls += 1;
      this.autoSubscribe = options?.autoSubscribe;
      if (fakeLiveKit.connectError) {
        const err = fakeLiveKit.connectError;
        fakeLiveKit.connectError = null;
        throw err;
      }
      if (fakeLiveKit.gate && !fakeLiveKit.gateUsed) {
        fakeLiveKit.gateUsed = true;
        await fakeLiveKit.gate;
      }
    }

    async disconnect(): Promise<void> {
      this.disconnectCalls += 1;
    }
  }
  return {
    Room: FakeRoom,
    RoomEvent: {
      ParticipantConnected: "participantConnected",
      ParticipantDisconnected: "participantDisconnected",
      TrackSubscribed: "trackSubscribed",
      TrackUnsubscribed: "trackUnsubscribed",
      TrackMuted: "trackMuted",
      TrackUnmuted: "trackUnmuted",
      LocalTrackPublished: "localTrackPublished",
      LocalTrackUnpublished: "localTrackUnpublished",
      Disconnected: "disconnected",
    },
    Track: {
      Kind: { Audio: 1, Video: 2 },
      Source: {
        Microphone: "microphone",
        Camera: "camera",
        ScreenShare: "screen_share",
        ScreenShareAudio: "screen_share_audio",
      },
    },
  };
});
import { netSend } from "../net/connection.js";
import {
  handleCallEndRequestMessage,
  handleCallSessionMessage,
  handleCaptionAck,
  sendCaption,
  setCaptionSessionContext,
} from "./captions/index.js";
import {
  CALLS_UNAVAILABLE,
  JOIN_CANCELLED_NOTICE,
  LIVE_SESSION_ENDED_NOTICE,
  MEETING_ENDING_NOTICE,
  MEETING_SAVED_NOTICE,
  JOIN_TIMEOUT_NOTICE,
  debugAddPeer,
  debugCameraVisibility,
  debugEmitCaption,
  debugPeerScreen,
  debugRecognitionState,
  debugRemovePeer,
  debugSentCaptionCounts,
  resetCallsForTests,
  setEndFlushTimeoutForTests,
  setJoinTimeoutsForTests,
  setRoomFactory,
  setRecognizerFactory,
  setTokenDeps,
  startCallWatcher,
  useCalls,
  useTranscriptionDouble,
} from "./store.js";
import { createLiveRoom } from "./liveRoom.js";

/** A synthetic live microphone track for capture tests (V2-3B.1). */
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

let statusSent: Status[];
let rooms: MockRoom[];

function goOnline(self: PlayerView): void {
  useNet.setState({
    status: "online",
    selfId: self.id,
    players: { [self.id]: self },
    npcs: {},
    chat: [],
    send: {
      chat: () => undefined,
      // Records the send and echoes it into the snapshot, like the server does.
      status: ((s: Status) => {
        statusSent.push(s);
        const net = useNet.getState();
        const current = net.selfId ? net.players[net.selfId] : undefined;
        if (net.selfId && current) {
          useNet.setState({
            players: { ...net.players, [net.selfId]: { ...current, status: s } },
          });
        }
      }) as (s: Status) => void,
    },
  });
}

function moveSelfTo(zoneId: string | null, status?: Status): void {
  const net = useNet.getState();
  const self = net.selfId ? net.players[net.selfId] : undefined;
  if (!net.selfId || !self) throw new Error("not online in test");
  useNet.setState({
    players: { ...net.players, [net.selfId]: { ...self, zoneId, ...(status ? { status } : {}) } },
  });
}

function tokenOk(): void {
  setTokenDeps({
    baseUrl: "http://server:2567",
    getToken: async () => "dev:Maya",
    fetchFn: (async () =>
      new Response(JSON.stringify({ url: "mock://livekit", token: "mock-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch,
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

function armMockRoom(): void {
  setRoomFactory(async (url, token) => {
    const room = new MockRoom({ localIdentity: "user-maya", localName: "Maya" });
    rooms.push(room);
    await room.connect(url, token);
    return room;
  });
}

beforeEach(() => {
  statusSent = [];
  rooms = [];
  mockApi.processMeeting.mockReset();
  mockApi.processMeeting.mockResolvedValue({
    meetingId: "11111111-1111-4111-8111-111111111111",
    proposedChanges: [],
  });
  useRecoveries.getState().resetRecoveries();
  useCaptions.getState().clearCaptions();
  resetCallsForTests();
  useNet.setState({ status: "offline", selfId: null, players: {}, npcs: {}, chat: [] });
  armMockRoom();
  tokenOk();
  startCallWatcher();
});

afterEach(() => {
  resetCallsForTests();
  useNet.setState({ status: "offline", selfId: null, players: {}, npcs: {}, chat: [] });
  vi.restoreAllMocks();
});

describe("join and leave follow the avatar", () => {
  it("joins when the net-store zone becomes a meeting room", async () => {
    goOnline(selfPlayer({ zoneId: null }));
    expect(useCalls.getState().phase).toBe("idle");

    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(rooms).toHaveLength(1);
    expect(rooms[0].connected).toBe(true);
    expect(useCalls.getState().zoneId).toBe("acme_room");
    expect(useCalls.getState().micOn).toBe(true);
    expect(useCalls.getState().listenOnly).toBe(false);
    expect(statusSent).toEqual(["in_meeting"]);
  });

  it("carries the token's logical call session id into the call state", async () => {
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (async () =>
        new Response(
          JSON.stringify({ url: "mock://livekit", token: jwtWithSession("session-store-1") }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as typeof fetch,
    });
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(rooms[0].sessionId).toBe("session-store-1");
    expect(useCalls.getState().sessionId).toBe("session-store-1");

    // Leaving clears it again with the rest of the call state.
    useCalls.getState().leaveCall();
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(useCalls.getState().sessionId).toBeNull();
  });

  it("leaves when the avatar walks out, restoring the previous status", async () => {
    goOnline(selfPlayer({ zoneId: "acme_room", status: "away" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(statusSent).toEqual(["in_meeting"]);

    moveSelfTo(null);
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(rooms[0].connected).toBe(false);
    expect(statusSent).toEqual(["in_meeting", "away"]);
  });

  it("does not join the café, the open plan or unknown zones", async () => {
    goOnline(selfPlayer({ zoneId: null }));
    for (const zone of ["cafe", "library", "no_such_zone"]) {
      moveSelfTo(zone);
      await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    }
    expect(rooms).toHaveLength(0);
    expect(statusSent).toHaveLength(0);
  });

  it("does not join while offline", async () => {
    useNet.setState({
      status: "offline",
      selfId: "self",
      players: { self: selfPlayer({ zoneId: "acme_room" }) },
      npcs: {},
      chat: [],
    });
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(rooms).toHaveLength(0);
  });

  it("keeps the call across a reconnect blip, and leaves on a hard offline", async () => {
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    useNet.setState({ status: "reconnecting" });
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(rooms[0].connected).toBe(true);
    useNet.setState({ status: "online" });
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));

    useNet.setState({ status: "offline", selfId: null, players: {} });
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(rooms[0].connected).toBe(false);
  });

  it("moves the call when the avatar walks from one room into another", async () => {
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().zoneId).toBe("project_room"));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(rooms).toHaveLength(2);
    expect(rooms[0].connected).toBe(false);
    expect(rooms[1].connected).toBe(true);
  });

  it("room-to-room keeps the original status when the server echo lags", async () => {
    goOnline(selfPlayer({ zoneId: "acme_room", status: "away" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    // From here the echo lags behind the sends, like the real socket: without
    // the carry-over, the rejoin recaptures "in_meeting" and strands it.
    const send = useNet.getState().send;
    useNet.setState({
      send: {
        ...send,
        status: (s: Status) => {
          statusSent.push(s);
        },
      },
    });
    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().zoneId).toBe("project_room"));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    moveSelfTo(null);
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(statusSent).toEqual(["in_meeting", "in_meeting", "away"]);
  });

  it("room-to-room restores the original status when the second join fails", async () => {
    goOnline(selfPlayer({ zoneId: "acme_room", status: "away" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (async () =>
        new Response(JSON.stringify({ error: "calls_off", message: "calls are off" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch,
    });
    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(useCalls.getState().notice).toBe("Calls unavailable");
    expect(statusSent).toEqual(["in_meeting", "away"]);
  });

  it("ignores a join that resolves after the avatar already left", async () => {
    let release!: (value: Response) => void;
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (() => gate) as unknown as typeof fetch,
    });
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("joining"));
    moveSelfTo(null);
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    release(
      new Response(JSON.stringify({ url: "mock://livekit", token: "mock-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    // Let the stale continuation run: it must change nothing.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rooms).toHaveLength(0);
    expect(useCalls.getState().phase).toBe("idle");
    expect(statusSent).toHaveLength(0);
  });
});

describe("unavailable calls", () => {
  it("shows Calls unavailable on 503 calls_off and retries on re-entry", async () => {
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (async () =>
        new Response(JSON.stringify({ error: "calls_off", message: "calls are off" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch,
    });
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(useCalls.getState().notice).toBe("Calls unavailable");
    expect(rooms).toHaveLength(0);
    expect(statusSent).toHaveLength(0);

    moveSelfTo(null);
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(useCalls.getState().notice).toBeNull();
  });

  it("shows Calls unavailable when the room cannot connect", async () => {
    setRoomFactory(async () => {
      throw new Error("unreachable");
    });
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(useCalls.getState().notice).toBe("Calls unavailable");
    expect(statusSent).toHaveLength(0);
  });

  it("shows Calls unavailable on an unexpected disconnect", async () => {
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    rooms[0].drop();
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(useCalls.getState().notice).toBe("Calls unavailable");
  });

  it("dismissing suppresses retries until the avatar leaves and returns", async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "calls_off", message: "calls are off" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
    );
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(fetchFn).toHaveBeenCalledTimes(1);

    useCalls.getState().dismiss();
    expect(useCalls.getState().phase).toBe("idle");
    // Still in the room: no rejoin without leaving first.
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(fetchFn).toHaveBeenCalledTimes(1);

    moveSelfTo(null);
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});

describe("listen-only", () => {
  function denyMic(): void {
    setRoomFactory(async (url, token) => {
      const room = new MockRoom({
        localIdentity: "user-maya",
        localName: "Maya",
        acquireAudio: async () => {
          throw new DOMException("Permission denied", "NotAllowedError");
        },
      });
      rooms.push(room);
      await room.connect(url, token);
      return room;
    });
  }

  it("joins listen-only with a notice when the microphone is denied", async () => {
    denyMic();
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    const state = useCalls.getState();
    expect(state.listenOnly).toBe(true);
    expect(state.micOn).toBe(false);
    expect(state.notice).toBe("Microphone unavailable — you're listening only.");
    expect(statusSent).toEqual(["in_meeting"]);
  });

  it("stays listen-only when unmute is denied again, and recovers when allowed", async () => {
    let denied = true;
    setRoomFactory(async (url, token) => {
      const room = new MockRoom({
        localIdentity: "user-maya",
        localName: "Maya",
        acquireAudio: async () => {
          if (denied) throw new DOMException("Permission denied", "NotAllowedError");
        },
      });
      rooms.push(room);
      await room.connect(url, token);
      return room;
    });
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().listenOnly).toBe(true));

    await useCalls.getState().toggleMute();
    expect(useCalls.getState().listenOnly).toBe(true);
    expect(useCalls.getState().notice).toBe("Microphone unavailable — you're listening only.");

    denied = false;
    await useCalls.getState().toggleMute();
    expect(useCalls.getState().listenOnly).toBe(false);
    expect(useCalls.getState().micOn).toBe(true);
    expect(useCalls.getState().notice).toBeNull();
  });
});

describe("manual leave and the call bar", () => {
  it("leave suppresses auto-rejoin until the avatar leaves and returns", async () => {
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    useCalls.getState().leaveCall();
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(rooms[0].connected).toBe(false);
    expect(statusSent).toEqual(["in_meeting", "available"]);

    // Still in the room: no rejoin.
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(rooms).toHaveLength(1);

    moveSelfTo(null);
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(rooms).toHaveLength(2);
  });

  it("does not clobber a status the user changed mid-call", async () => {
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    moveSelfTo("acme_room", "away");
    moveSelfTo(null);
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(statusSent).toEqual(["in_meeting"]);
  });

  it("toggles camera and screen share through the room", async () => {
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));

    await useCalls.getState().toggleCamera();
    expect(useCalls.getState().camOn).toBe(true);
    expect(rooms[0].cameraEnabled).toBe(true);
    await waitFor(() => expect(useCalls.getState().selfCamera).not.toBeNull());

    await useCalls.getState().toggleShare();
    expect(useCalls.getState().sharing).toBe(true);
    await waitFor(() => expect(useCalls.getState().screen?.fromName).toBe("Maya"));

    await useCalls.getState().toggleShare();
    expect(useCalls.getState().sharing).toBe(false);
    await waitFor(() => expect(useCalls.getState().screen).toBeNull());

    await useCalls.getState().toggleCamera();
    expect(useCalls.getState().camOn).toBe(false);
    await waitFor(() => expect(useCalls.getState().selfCamera).toBeNull());
  });
});

describe("participants", () => {
  it("tracks remote peers and their cameras", async () => {
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));

    debugAddPeer("user-arjun", "Arjun", { camera: true });
    await waitFor(() => expect(useCalls.getState().peers).toHaveLength(1));
    expect(useCalls.getState().peers[0].name).toBe("Arjun");
    expect(useCalls.getState().peers[0].camera).not.toBeNull();
    expect(useCalls.getState().peers[0].micMuted).toBe(false);

    debugPeerScreen("user-arjun");
    await waitFor(() => expect(useCalls.getState().screen?.fromName).toBe("Arjun"));

    debugPeerScreen(null);
    await waitFor(() => expect(useCalls.getState().screen).toBeNull());

    debugRemovePeer("user-arjun");
    await waitFor(() => expect(useCalls.getState().peers).toHaveLength(0));
  });

  it("peer helpers are silent without a mock room", () => {
    resetCallsForTests();
    expect(() => debugAddPeer("u", "U", {})).not.toThrow();
    expect(() => debugRemovePeer("u")).not.toThrow();
    expect(() => debugPeerScreen("u")).not.toThrow();
  });
});

describe("call watcher", () => {
  it("joins a room the avatar is already in when the watcher starts", async () => {
    resetCallsForTests();
    goOnline(selfPlayer({ zoneId: "meeting_b" }));
    armMockRoom();
    tokenOk();
    startCallWatcher();
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(useCalls.getState().zoneId).toBe("meeting_b");
  });

  it("startCallWatcher is idempotent", async () => {
    const fetchFn = vi.fn(
      (async () =>
        new Response(JSON.stringify({ url: "mock://livekit", token: "mock-token" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })) as Mock,
    );
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    startCallWatcher();
    startCallWatcher();
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe("last-person-out recovery", () => {
  it("does not park a recovery whose callback arrives after an identity change", async () => {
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

    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    useCaptions.getState().pushCaption({ name: "Maya", text: "acme words", final: true, ts: 1 });

    // Walking out starts the last-out post; it stays in flight...
    moveSelfTo("project_room");
    await waitFor(() => expect(mockApi.processMeeting).toHaveBeenCalledTimes(1));
    expect(mockApi.processMeeting).toHaveBeenLastCalledWith({
      zoneId: "acme_room",
      liveEnd: { sessionId: "live:session-a" },
    });

    // ...meanwhile the signed-in user changes, then the delayed 409 lands.
    const net = useNet.getState();
    const self = net.players[net.selfId!];
    useNet.setState({ players: { self: { ...self, userId: "user-arjun" } } });
    rejectPost(
      Object.assign(new Error(LIVE_SESSION_RECOVERY_NOTICE), {
        status: 409,
        code: LIVE_SESSION_EXPIRED_CODE,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(useRecoveries.getState().recoveries).toEqual([]);
  });

  it("parks the last-out text under its origin room when the post fails outright", async () => {
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (async () =>
        new Response(
          JSON.stringify({ url: "mock://livekit", token: jwtWithSession("live:session-b") }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as typeof fetch,
    });
    let rejectPost!: (error: unknown) => void;
    const pending = new Promise<never>((_resolve, reject) => {
      rejectPost = reject;
    });
    mockApi.processMeeting.mockReset();
    mockApi.processMeeting.mockImplementationOnce(() => pending);

    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    useCaptions.getState().pushCaption({ name: "Maya", text: "acme words", final: true, ts: 1 });

    // Last person out: captions clear for the post, which then fails outright
    // (not the recoverable 409) — the text must not vanish with the call.
    moveSelfTo("project_room");
    await waitFor(() => expect(mockApi.processMeeting).toHaveBeenCalledTimes(1));
    rejectPost(new Error("could not reach the server"));
    await waitFor(() => expect(useRecoveries.getState().recoveries).toHaveLength(1));
    const [entry] = useRecoveries.getState().recoveries;
    expect(entry.zoneId).toBe("acme_room");
    expect(entry.sessionId).toBe("live:session-b");
    expect(entry.text).toBe("Maya: acme words");
    // Nothing was auto-submitted beyond the one failed attempt.
    expect(mockApi.processMeeting).toHaveBeenCalledTimes(1);
  });

  it("flushes a pending final before the last-out post (V2-3B.3)", async () => {
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (async () =>
        new Response(
          JSON.stringify({ url: "mock://livekit", token: jwtWithSession("live:session-flush") }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as typeof fetch,
    });

    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    await waitFor(() => expect(useCalls.getState().sessionId).toBe("live:session-flush"));
    useCaptions.getState().pushCaption({ name: "Maya", text: "spoken words", final: true, ts: 1 });

    // One scoped final is still pending its ack when the user walks out.
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:session-flush", trackId: "track-a" });
    expect(sendCaption(room, "pending words", true)).toBe(true);
    expect(room.send).toHaveBeenCalledTimes(1);
    const segmentId = (room.send.mock.calls[0][1] as { segmentId: string }).segmentId;

    moveSelfTo("project_room");

    // The flush resends the identical payload before the post goes out…
    await waitFor(() => expect(room.send).toHaveBeenCalledTimes(2));
    expect(room.send.mock.calls[1][1]).toEqual(room.send.mock.calls[0][1]);
    expect(mockApi.processMeeting).not.toHaveBeenCalled();

    // …and the post follows once the ack lands (bounded wait).
    handleCaptionAck({ sessionId: "live:session-flush", segmentId, status: "stored", serverSeq: 1 });
    await waitFor(() => expect(mockApi.processMeeting).toHaveBeenCalledTimes(1));
    expect(mockApi.processMeeting).toHaveBeenLastCalledWith({
      zoneId: "acme_room",
      liveEnd: { sessionId: "live:session-flush" },
    });
  });

  it("does not post the last-out end when the flush stays unconfirmed (lead correction)", async () => {
    setEndFlushTimeoutForTests(30);
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (async () =>
        new Response(
          JSON.stringify({ url: "mock://livekit", token: jwtWithSession("live:session-unconfirmed") }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as typeof fetch,
    });

    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    await waitFor(() => expect(useCalls.getState().sessionId).toBe("live:session-unconfirmed"));
    useCaptions.getState().pushCaption({ name: "Maya", text: "spoken words", final: true, ts: 1 });

    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:session-unconfirmed", trackId: "track-a" });
    expect(sendCaption(room, "unconfirmed words", true)).toBe(true);

    moveSelfTo("project_room");
    // No partial save: the post never happens; the copy is parked
    // under its origin binding for explicit review instead.
    await waitFor(() => expect(useRecoveries.getState().recoveries).toHaveLength(1));
    expect(mockApi.processMeeting).not.toHaveBeenCalled();
    const [entry] = useRecoveries.getState().recoveries;
    expect(entry.zoneId).toBe("acme_room");
    expect(entry.sessionId).toBe("live:session-unconfirmed");
    expect(entry.text).toBe("Maya: spoken words");
  });
});

describe("explicit join prompt (V2-3B.1 real path)", () => {
  it("prompts on zone entry without fetching a token, connecting, or publishing", async () => {
    const fetchFn = vi.fn(
      (async () =>
        new Response(JSON.stringify({ url: "mock://livekit", token: "mock-token" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })) as Mock,
    );
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    setRoomFactory(createLiveRoom); // the real factory: explicit join required
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("prompt"));
    expect(useCalls.getState().zoneId).toBe("acme_room");
    expect(fetchFn).not.toHaveBeenCalled();
    expect(rooms).toHaveLength(0);
    expect(statusSent).toEqual([]);
    expect(useCalls.getState().transcription).toBe("off");
  });

  it("listen-only choice joins without enabling the microphone", async () => {
    setRoomFactory(
      async (url, token) => {
        const room = new MockRoom({ localIdentity: "user-maya", localName: "Maya" });
        rooms.push(room);
        await room.connect(url, token);
        return room;
      },
      { explicitJoin: true },
    );
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("prompt"));
    expect(rooms).toHaveLength(0);

    await useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(rooms).toHaveLength(1);
    expect(rooms[0].micEnabled).toBe(false);
    expect(useCalls.getState().micOn).toBe(false);
    expect(useCalls.getState().listenOnly).toBe(true);
    expect(useCalls.getState().transcription).toBe("off");
    expect(statusSent).toEqual(["in_meeting"]);
  });

  it("microphone choice publishes the mic but transcription stays off until opt-in", async () => {
    const track = fakeTrack();
    setRoomFactory(
      async (url, token) => {
        const room = new MockRoom({
          localIdentity: "user-maya",
          localName: "Maya",
          microphoneTrack: track,
        });
        rooms.push(room);
        await room.connect(url, token);
        return room;
      },
      { explicitJoin: true },
    );
    useTranscriptionDouble();
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("prompt"));

    await useCalls.getState().chooseJoin("microphone");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(rooms[0].micEnabled).toBe(true);
    expect(useCalls.getState().micOn).toBe(true);
    expect(useCalls.getState().transcription).toBe("off");
    expect(debugRecognitionState().starts).toBe(0);

    // Dismissing the prompt suppresses it until the avatar leaves and returns.
    useCalls.getState().leaveCall();
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(rooms).toHaveLength(1);
    moveSelfTo(null);
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("prompt"));
  });
});

describe("transcription consent and fencing (V2-3B.1)", () => {
  let track: MediaStreamTrack;
  let captionSpy: ReturnType<typeof vi.spyOn>;

  function armTrackedRoom(): void {
    setRoomFactory(async (url, token) => {
      const room = new MockRoom({
        localIdentity: "user-maya",
        localName: "Maya",
        microphoneTrack: track,
      });
      rooms.push(room);
      await room.connect(url, token);
      return room;
    });
  }

  async function joinLiveTracked(): Promise<void> {
    useTranscriptionDouble();
    armTrackedRoom();
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
  }

  beforeEach(() => {
    track = fakeTrack();
    captionSpy = vi.spyOn(netSend, "caption").mockImplementation(() => undefined);
  });

  it("is silent before consent, then sends finals on explicit opt-in", async () => {
    await joinLiveTracked();
    expect(useCalls.getState().micOn).toBe(true);
    expect(useCalls.getState().transcription).toBe("off");
    expect(debugRecognitionState().starts).toBe(0);
    debugEmitCaption("too early", true);
    expect(captionSpy).not.toHaveBeenCalled();

    useCalls.getState().startTranscription();
    expect(useCalls.getState().transcription).toBe("on");
    expect(debugRecognitionState().starts).toBe(1);
    debugEmitCaption("go-live", true);
    expect(captionSpy).toHaveBeenCalledWith("go-live", true);
  });

  it("counts sent segments monotonically; fenced segments never count", async () => {
    // Trace counters (V2-3B.1 second-speaker): segments handed to the room
    // send path count exactly once; pre-consent, muted and paused segments
    // are fenced before counting, so mute exclusion is provable by deltas.
    await joinLiveTracked();
    const base = debugSentCaptionCounts();
    debugEmitCaption("too early", true);
    expect(debugSentCaptionCounts()).toEqual(base);

    useCalls.getState().startTranscription();
    debugEmitCaption("moving", false);
    debugEmitCaption("moving go-live", true);
    const on = debugSentCaptionCounts();
    expect(on.sentInterim - base.sentInterim).toBe(1);
    expect(on.sentFinal - base.sentFinal).toBe(1);

    await useCalls.getState().toggleMute();
    debugEmitCaption("while muted", true);
    expect(debugSentCaptionCounts()).toEqual(on);

    await useCalls.getState().toggleMute();
    debugEmitCaption("still paused", true);
    expect(debugSentCaptionCounts()).toEqual(on);

    useCalls.getState().resumeTranscription();
    debugEmitCaption("resumed", true);
    const done = debugSentCaptionCounts();
    expect(done.sentInterim - on.sentInterim).toBe(0);
    expect(done.sentFinal - on.sentFinal).toBe(1);
  });

  it("mute stops capture and fences late segments; unmute does not auto-resume", async () => {
    await joinLiveTracked();
    useCalls.getState().startTranscription();
    debugEmitCaption("first", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);
    useCaptions.getState().pushCaption({ name: "Maya", text: "kept final", final: true, ts: 5 });

    await useCalls.getState().toggleMute();
    expect(useCalls.getState().micOn).toBe(false);
    expect(useCalls.getState().transcription).toBe("paused");
    expect(debugRecognitionState().stops).toBeGreaterThanOrEqual(1);
    debugEmitCaption("while muted", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);
    // Previously accepted finals are safe across a pause.
    expect(useCaptions.getState().finals).toHaveLength(1);

    await useCalls.getState().toggleMute();
    expect(useCalls.getState().micOn).toBe(true);
    expect(useCalls.getState().transcription).toBe("paused");
    expect(debugRecognitionState().starts).toBe(1);
    debugEmitCaption("still paused", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);

    useCalls.getState().resumeTranscription();
    expect(useCalls.getState().transcription).toBe("on");
    expect(debugRecognitionState().starts).toBe(2);
    debugEmitCaption("resumed", true);
    expect(captionSpy).toHaveBeenCalledTimes(2);
    expect(captionSpy).toHaveBeenLastCalledWith("resumed", true);
  });

  it("a closed-session announcement stops capture immediately and fences late segments (V2-3B.2)", async () => {
    await joinLiveTracked();
    useCalls.setState({ sessionId: "live:closed-1" });
    useCalls.getState().startTranscription();
    debugEmitCaption("before close", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);

    handleCallSessionMessage({
      zoneId: "acme_room",
      sessionId: "live:closed-1",
      state: "closed",
    });
    expect(useCalls.getState().transcription).toBe("paused");
    expect(useCalls.getState().transcriptionNotice).toBe(LIVE_SESSION_ENDED_NOTICE);
    expect(debugRecognitionState().stops).toBeGreaterThanOrEqual(1);

    debugEmitCaption("after close", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);
  });

  it("a drained announcement shows the meeting is ending, then closed offers review (V2-3B.3)", async () => {
    await joinLiveTracked();
    useCalls.setState({ sessionId: "live:handoff-1" });
    useCalls.getState().startTranscription();
    debugEmitCaption("before end", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);

    // Another participant pressed End: processing is visible here too,
    // and local capture stops at once.
    handleCallSessionMessage({
      zoneId: "acme_room",
      sessionId: "live:handoff-1",
      state: "drained",
    });
    expect(useCalls.getState().notice).toBe(MEETING_ENDING_NOTICE);
    expect(useCalls.getState().transcription).toBe("paused");
    expect(useCalls.getState().meetingEnded).toBe(false);

    // The save completed: direct review access is offered.
    handleCallSessionMessage({
      zoneId: "acme_room",
      sessionId: "live:handoff-1",
      state: "closed",
    });
    expect(useCalls.getState().notice).toBe(MEETING_SAVED_NOTICE);
    expect(useCalls.getState().meetingEnded).toBe(true);
    expect(useCalls.getState().endedSessionId).toBe("live:handoff-1");
  });

  it("a drained announcement flushes retained peer pending finals (lead correction)", async () => {
    await joinLiveTracked();
    useCalls.setState({ sessionId: "live:peer-drain" });
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:peer-drain", trackId: "track-a" });
    expect(sendCaption(room, "peer last words", true)).toBe(true);
    const segmentId = (room.send.mock.calls[0][1] as { segmentId: string }).segmentId;

    handleCallSessionMessage({
      zoneId: "acme_room",
      sessionId: "live:peer-drain",
      state: "drained",
    });
    // The handler flushes the retained pending final (identical resend)…
    await waitFor(() => expect(room.send).toHaveBeenCalledTimes(2));
    expect(room.send.mock.calls[1][1]).toEqual(room.send.mock.calls[0][1]);
    // …and a confirmed ack leaves nothing parked for review.
    handleCaptionAck({ sessionId: "live:peer-drain", segmentId, status: "stored", serverSeq: 1 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(useRecoveries.getState().recoveries).toEqual([]);
  });

  it("an unconfirmed peer final after drained is parked for explicit review (lead correction)", async () => {
    setEndFlushTimeoutForTests(30);
    await joinLiveTracked();
    useCalls.setState({ sessionId: "live:peer-drop" });
    useCaptions.getState().pushCaption({ name: "Maya", text: "earlier words", final: true, ts: 1 });
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:peer-drop", trackId: "track-a" });
    expect(sendCaption(room, "dropped last line", true)).toBe(true);

    handleCallSessionMessage({
      zoneId: "acme_room",
      sessionId: "live:peer-drop",
      state: "drained",
    });
    await waitFor(() => expect(useRecoveries.getState().recoveries).toHaveLength(1));
    const [entry] = useRecoveries.getState().recoveries;
    expect(entry.zoneId).toBe("acme_room");
    expect(entry.sessionId).toBe("live:peer-drop");
    expect(entry.text).toContain("earlier words");
    expect(entry.text).toContain("dropped last line");
  });

  it("peer recovery snapshots before the wait: a delayed switch/close cannot inject or lose words (lead correction)", async () => {
    setEndFlushTimeoutForTests(80);
    await joinLiveTracked();
    useCalls.setState({ sessionId: "live:peer-switch" });
    useCaptions.getState().pushCaption({ name: "Maya", text: "earlier words", final: true, ts: 1 });
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:peer-switch", trackId: "track-a" });
    expect(sendCaption(room, "dropped last line", true)).toBe(true);

    handleCallSessionMessage({
      zoneId: "acme_room",
      sessionId: "live:peer-switch",
      state: "drained",
    });

    // During the flush wait the user switches rooms (captions cleared,
    // sender context replaced) and the origin session closes. None of
    // that may leak into — or erase words from — the parked recovery:
    // it was snapshotted, scoped to the drained session, beforehand.
    useCaptions.getState().clearCaptions();
    useCaptions.getState().pushCaption({
      name: "Zed",
      text: "new meeting words",
      final: true,
      ts: 99,
      sessionId: "live:other-session",
    });
    setCaptionSessionContext({ sessionId: "live:other-session", trackId: "track-zed" });
    handleCallSessionMessage({
      zoneId: "acme_room",
      sessionId: "live:peer-switch",
      state: "closed",
    });

    await waitFor(() => expect(useRecoveries.getState().recoveries).toHaveLength(1));
    const [entry] = useRecoveries.getState().recoveries;
    expect(entry.zoneId).toBe("acme_room");
    expect(entry.sessionId).toBe("live:peer-switch");
    expect(entry.text).toContain("earlier words");
    expect(entry.text).toContain("dropped last line");
    expect(entry.text).not.toContain("new meeting words");
  });

  it("answers a scoped end request ready after flushing pending finals (completion)", async () => {
    await joinLiveTracked();
    useCalls.setState({ sessionId: "live:confirm-1" });
    const confirmSpy = vi.spyOn(netSend, "callEndConfirm").mockImplementation(() => undefined);
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:confirm-1", trackId: "track-a" });
    expect(sendCaption(room, "confirm words", true)).toBe(true);
    const segmentId = (room.send.mock.calls[0][1] as { segmentId: string }).segmentId;

    handleCallEndRequestMessage({
      zoneId: "acme_room",
      sessionId: "live:confirm-1",
      attemptId: "attempt-1",
    });
    await waitFor(() => expect(room.send).toHaveBeenCalledTimes(2));
    handleCaptionAck({
      sessionId: "live:confirm-1",
      segmentId,
      trackId: "track-a",
      clientSeq: 1,
      status: "stored",
      serverSeq: 1,
    });
    await waitFor(() =>
      expect(confirmSpy).toHaveBeenCalledWith({
        zoneId: "acme_room",
        sessionId: "live:confirm-1",
        attemptId: "attempt-1",
        status: "ready",
        pendingCount: 0,
      }),
    );
    expect(useRecoveries.getState().recoveries).toEqual([]);
  });

  it("answers unresolved when delivery stays unconfirmed, and parks the copy (completion)", async () => {
    setEndFlushTimeoutForTests(30);
    await joinLiveTracked();
    useCalls.setState({ sessionId: "live:confirm-2" });
    const confirmSpy = vi.spyOn(netSend, "callEndConfirm").mockImplementation(() => undefined);
    useCaptions.getState().pushCaption({ name: "Maya", text: "earlier words", final: true, ts: 1 });
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:confirm-2", trackId: "track-a" });
    expect(sendCaption(room, "unconfirmed words", true)).toBe(true);

    handleCallEndRequestMessage({
      zoneId: "acme_room",
      sessionId: "live:confirm-2",
      attemptId: "attempt-2",
    });
    await waitFor(() =>
      expect(confirmSpy).toHaveBeenCalledWith({
        zoneId: "acme_room",
        sessionId: "live:confirm-2",
        attemptId: "attempt-2",
        status: "unresolved",
        pendingCount: 1,
      }),
    );
    const parked = useRecoveries.getState().recoveries.find((e) => e.sessionId === "live:confirm-2");
    expect(parked?.text).toContain("unconfirmed words");
  });

  it("listen-only scope confirms ready immediately (completion)", async () => {
    await joinLiveTracked();
    useCalls.setState({ sessionId: "live:confirm-3" });
    const confirmSpy = vi.spyOn(netSend, "callEndConfirm").mockImplementation(() => undefined);
    handleCallEndRequestMessage({
      zoneId: "acme_room",
      sessionId: "live:confirm-3",
      attemptId: "attempt-3",
    });
    await waitFor(() =>
      expect(confirmSpy).toHaveBeenCalledWith({
        zoneId: "acme_room",
        sessionId: "live:confirm-3",
        attemptId: "attempt-3",
        status: "ready",
        pendingCount: 0,
      }),
    );
  });

  it("ignores end requests for another session/zone and malformed ones (completion)", async () => {
    await joinLiveTracked();
    useCalls.setState({ sessionId: "live:confirm-4" });
    const confirmSpy = vi.spyOn(netSend, "callEndConfirm").mockImplementation(() => undefined);
    handleCallEndRequestMessage({
      zoneId: "acme_room",
      sessionId: "live:other-session",
      attemptId: "attempt-x",
    });
    handleCallEndRequestMessage({
      zoneId: "project_room",
      sessionId: "live:confirm-4",
      attemptId: "attempt-x",
    });
    expect(handleCallEndRequestMessage({ attemptId: 42 })).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("pause fences, stop withdraws consent and never auto-restarts", async () => {
    await joinLiveTracked();
    useCalls.getState().startTranscription();
    useCalls.getState().pauseTranscription();
    expect(useCalls.getState().transcription).toBe("paused");
    debugEmitCaption("while paused", true);
    expect(captionSpy).not.toHaveBeenCalled();

    useCalls.getState().resumeTranscription();
    expect(useCalls.getState().transcription).toBe("on");
    useCalls.getState().stopTranscription();
    expect(useCalls.getState().transcription).toBe("off");
    debugEmitCaption("after stop", true);
    expect(captionSpy).not.toHaveBeenCalled();

    const starts = debugRecognitionState().starts;
    await useCalls.getState().toggleMute();
    await useCalls.getState().toggleMute();
    expect(debugRecognitionState().starts).toBe(starts);
    expect(useCalls.getState().transcription).toBe("off");
  });

  it("leave fences late segments and a new call needs fresh opt-in", async () => {
    await joinLiveTracked();
    useCalls.getState().startTranscription();
    debugEmitCaption("first call", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);

    useCalls.getState().leaveCall();
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    debugEmitCaption("from the left call", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);

    moveSelfTo(null);
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(useCalls.getState().transcription).toBe("off");
    const starts = debugRecognitionState().starts;
    debugEmitCaption("before fresh opt-in", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);
    useCalls.getState().startTranscription();
    expect(debugRecognitionState().starts).toBe(starts + 1);
    debugEmitCaption("second call", true);
    expect(captionSpy).toHaveBeenCalledTimes(2);
  });

  it("rebinds on track replacement and pauses when the track is lost", async () => {
    await joinLiveTracked();
    useCalls.getState().startTranscription();
    expect(debugRecognitionState().starts).toBe(1);

    const replacement = fakeTrack("mic-2");
    rooms[0].replaceMicrophoneTrack(replacement);
    await waitFor(() => expect(debugRecognitionState().starts).toBe(2));
    expect(useCalls.getState().transcription).toBe("on");
    debugEmitCaption("on the new track", true);
    expect(captionSpy).toHaveBeenCalledWith("on the new track", true);

    rooms[0].replaceMicrophoneTrack(null);
    await waitFor(() => expect(useCalls.getState().transcription).toBe("paused"));
    expect(useCalls.getState().transcriptionNotice).toContain("No live microphone track");
    const sent = captionSpy.mock.calls.length;
    debugEmitCaption("after track loss", true);
    expect(captionSpy.mock.calls.length).toBe(sent);
  });

  it("unexpected disconnect fences capture", async () => {
    await joinLiveTracked();
    useCalls.getState().startTranscription();
    debugEmitCaption("before drop", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);
    rooms[0].drop();
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(useCalls.getState().transcription).toBe("off");
    debugEmitCaption("after drop", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);
  });

  it("fails closed visibly when the browser recognizer is unsupported", async () => {
    armTrackedRoom();
    setRecognizerFactory(() => ({
      supported: false,
      start: () => undefined,
      stop: () => undefined,
    }));
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));

    useCalls.getState().startTranscription();
    expect(useCalls.getState().transcription).toBe("unavailable");
    expect(useCalls.getState().transcriptionNotice).toContain("can't use your microphone track");
    // The call itself stays usable.
    expect(useCalls.getState().phase).toBe("live");
    expect(useCalls.getState().micOn).toBe(true);
    expect(captionSpy).not.toHaveBeenCalled();
  });

  it("fails closed with no live microphone track", async () => {
    setRoomFactory(
      async (url, token) => {
        const room = new MockRoom({ localIdentity: "user-maya", localName: "Maya" });
        rooms.push(room);
        await room.connect(url, token);
        return room;
      },
      { explicitJoin: true },
    );
    useTranscriptionDouble();
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("prompt"));
    await useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));

    useCalls.getState().startTranscription();
    expect(useCalls.getState().transcription).toBe("unavailable");
    expect(useCalls.getState().transcriptionNotice).toContain("No live microphone track");
    expect(debugRecognitionState().starts).toBe(0);
  });

  it("mute fences capture immediately, before the async disable completes", async () => {
    await joinLiveTracked();
    useCalls.getState().startTranscription();
    debugEmitCaption("before mute", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);

    const room = rooms[0];
    const original = room.setMicrophoneEnabled.bind(room);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    room.setMicrophoneEnabled = async (enabled: boolean) => {
      if (!enabled) await gate;
      return original(enabled);
    };
    const pending = useCalls.getState().toggleMute();
    // The disable is still in flight, but capture is already fenced.
    expect(useCalls.getState().transcription).toBe("paused");
    expect(debugRecognitionState().stops).toBeGreaterThanOrEqual(1);
    debugEmitCaption("during mute", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);

    release();
    await pending;
    expect(useCalls.getState().micOn).toBe(false);
    room.setMicrophoneEnabled = original;
  });

  it("a stale mute completion after leaving does not resurrect call state", async () => {
    await joinLiveTracked();
    useCalls.getState().startTranscription();
    const room = rooms[0];
    const original = room.setMicrophoneEnabled.bind(room);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    room.setMicrophoneEnabled = async (enabled: boolean) => {
      if (!enabled) await gate;
      return original(enabled);
    };
    const pending = useCalls.getState().toggleMute();
    useCalls.getState().leaveCall();
    expect(useCalls.getState().phase).toBe("idle");
    release();
    await pending;
    // The obsolete completion changed nothing: still idle, mic flags reset.
    const state = useCalls.getState();
    expect(state.phase).toBe("idle");
    expect(state.micOn).toBe(false);
    expect(state.transcription).toBe("off");
    room.setMicrophoneEnabled = original;
  });

  it("a disabled event naming the bound track pauses capture (no same-track bypass)", async () => {
    await joinLiveTracked();
    useCalls.getState().startTranscription();
    debugEmitCaption("live words", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);

    rooms[0].publishLocalMic(track, false);
    await waitFor(() => expect(useCalls.getState().transcription).toBe("paused"));
    debugEmitCaption("after disable", true);
    expect(captionSpy).toHaveBeenCalledTimes(1);
  });
});

describe("join recovery: timeout, cancel and same-room retry (V2-3B.1)", () => {
  function okTokenResponse(): Response {
    return new Response(JSON.stringify({ url: "mock://livekit", token: "mock-token" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  function armExplicitMock(created: MockRoom[]): void {
    setRoomFactory(
      async (url, token) => {
        const room = new MockRoom({ localIdentity: "user-maya", localName: "Maya" });
        created.push(room);
        await room.connect(url, token);
        return room;
      },
      { explicitJoin: true },
    );
  }

  async function toPrompt(zone = "acme_room"): Promise<void> {
    goOnline(selfPlayer({ zoneId: null }));
    moveSelfTo(zone);
    await waitFor(() => expect(useCalls.getState().phase).toBe("prompt"));
    expect(useCalls.getState().zoneId).toBe(zone);
  }

  it("bounds a stalled token wait, then retries in the same room into listen-only", async () => {
    setJoinTimeoutsForTests({ tokenMs: 40, roomMs: 40 });
    const created: MockRoom[] = [];
    armExplicitMock(created);
    let tokenCalls = 0;
    let releaseFirst!: (value: Response) => void;
    const first = new Promise<Response>((resolve) => {
      releaseFirst = resolve;
    });
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (() => {
        tokenCalls += 1;
        return tokenCalls === 1 ? first : Promise.resolve(okTokenResponse());
      }) as unknown as typeof fetch,
    });
    await toPrompt();
    void useCalls.getState().chooseJoin("microphone");
    await waitFor(() => expect(useCalls.getState().phase).toBe("joining"));
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(useCalls.getState().notice).toBe(JOIN_TIMEOUT_NOTICE);
    expect(tokenCalls).toBe(1);
    expect(created).toHaveLength(0);
    expect(statusSent).toEqual([]);
    // No silent retry: waiting past the timeout changes nothing.
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(useCalls.getState().phase).toBe("unavailable");
    expect(tokenCalls).toBe(1);

    // Try again returns to the explicit choice in the same room, fetching nothing yet.
    useCalls.getState().retryJoin();
    expect(useCalls.getState().phase).toBe("prompt");
    expect(useCalls.getState().zoneId).toBe("acme_room");
    expect(useCalls.getState().suppressedZone).toBeNull();
    expect(tokenCalls).toBe(1);

    // The stalled token finally resolves: fenced, no room, no status, no join.
    releaseFirst(okTokenResponse());
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(useCalls.getState().phase).toBe("prompt");
    expect(created).toHaveLength(0);
    expect(statusSent).toEqual([]);
    expect(tokenCalls).toBe(1);

    await useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    const state = useCalls.getState();
    expect(state.listenOnly).toBe(true);
    expect(state.micOn).toBe(false);
    expect(state.transcription).toBe("off");
    expect(created).toHaveLength(1);
    expect(created[0].micEnabled).toBe(false);
    expect(statusSent).toEqual(["in_meeting"]);
    expect(tokenCalls).toBe(2);
  });

  it("bounds a stalled room connection and disconnects its late room without touching the retry", async () => {
    setJoinTimeoutsForTests({ tokenMs: 40, roomMs: 40 });
    tokenOk();
    useTranscriptionDouble();
    const created: MockRoom[] = [];
    let factoryCalls = 0;
    let releaseRoom!: () => void;
    const roomGate = new Promise<void>((resolve) => {
      releaseRoom = resolve;
    });
    setRoomFactory(
      async (url, token) => {
        factoryCalls += 1;
        const room = new MockRoom({ localIdentity: "user-maya", localName: "Maya" });
        created.push(room);
        if (factoryCalls === 1) await roomGate;
        await room.connect(url, token);
        return room;
      },
      { explicitJoin: true },
    );
    await toPrompt();
    void useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(useCalls.getState().notice).toBe(JOIN_TIMEOUT_NOTICE);
    expect(factoryCalls).toBe(1);
    expect(statusSent).toEqual([]);

    useCalls.getState().retryJoin();
    expect(useCalls.getState().phase).toBe("prompt");
    await useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(created).toHaveLength(2);
    expect(created[1].connected).toBe(true);

    // The first room connects late: it is disconnected and the live retry is untouched.
    releaseRoom();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(created[0].connected).toBe(false);
    expect(created[1].connected).toBe(true);
    const state = useCalls.getState();
    expect(state.phase).toBe("live");
    expect(state.zoneId).toBe("acme_room");
    expect(state.listenOnly).toBe(true);
    expect(state.micOn).toBe(false);
    expect(state.transcription).toBe("off");
    expect(debugRecognitionState().starts).toBe(0);
    expect(statusSent).toEqual(["in_meeting"]);
  });

  it("cancels a stalled join back to the choice in the same room, without suppression", async () => {
    const created: MockRoom[] = [];
    armExplicitMock(created);
    let tokenCalls = 0;
    let releaseFirst!: (value: Response) => void;
    const first = new Promise<Response>((resolve) => {
      releaseFirst = resolve;
    });
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (() => {
        tokenCalls += 1;
        return tokenCalls === 1 ? first : Promise.resolve(okTokenResponse());
      }) as unknown as typeof fetch,
    });
    await toPrompt();
    void useCalls.getState().chooseJoin("microphone");
    await waitFor(() => expect(useCalls.getState().phase).toBe("joining"));

    useCalls.getState().cancelJoin();
    const cancelled = useCalls.getState();
    expect(cancelled.phase).toBe("prompt");
    expect(cancelled.zoneId).toBe("acme_room");
    expect(cancelled.notice).toBe(JOIN_CANCELLED_NOTICE);
    expect(cancelled.suppressedZone).toBeNull();
    expect(statusSent).toEqual([]);

    releaseFirst(okTokenResponse());
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(useCalls.getState().phase).toBe("prompt");
    expect(created).toHaveLength(0);
    expect(tokenCalls).toBe(1);
    expect(statusSent).toEqual([]);

    await useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(useCalls.getState().listenOnly).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0].micEnabled).toBe(false);
  });

  it("keeps a pending microphone permission cancellable and cleans up its late track", async () => {
    tokenOk();
    useTranscriptionDouble();
    const micTrack = fakeTrack("pending-mic");
    let releaseMic!: () => void;
    const micGate = new Promise<void>((resolve) => {
      releaseMic = resolve;
    });
    const created: MockRoom[] = [];
    setRoomFactory(
      async (url, token) => {
        const room = new MockRoom({
          localIdentity: "user-maya",
          localName: "Maya",
          microphoneTrack: micTrack,
          acquireAudio: async () => {
            await micGate;
          },
        });
        created.push(room);
        await room.connect(url, token);
        return room;
      },
      { explicitJoin: true },
    );
    await toPrompt();
    void useCalls.getState().chooseJoin("microphone");
    await waitFor(() => expect(useCalls.getState().phase).toBe("joining"));
    await waitFor(() => expect(created).toHaveLength(1));

    useCalls.getState().cancelJoin();
    expect(useCalls.getState().phase).toBe("prompt");
    expect(useCalls.getState().zoneId).toBe("acme_room");

    releaseMic();
    await waitFor(() => expect(micTrack.stop).toHaveBeenCalled());
    expect(created[0].connected).toBe(false);
    const state = useCalls.getState();
    expect(state.phase).toBe("prompt");
    expect(state.micOn).toBe(false);
    expect(state.transcription).toBe("off");
    expect(debugRecognitionState().starts).toBe(0);
    expect(statusSent).toEqual([]);

    // Same-room retry into listen-only never publishes the late microphone.
    await useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(created).toHaveLength(2);
    expect(created[1].micEnabled).toBe(false);
    expect(useCalls.getState().listenOnly).toBe(true);
  });

  it("fences a stale completion after a zone change and leaves the new room's prompt untouched", async () => {
    const created: MockRoom[] = [];
    armExplicitMock(created);
    let tokenCalls = 0;
    let releaseFirst!: (value: Response) => void;
    const first = new Promise<Response>((resolve) => {
      releaseFirst = resolve;
    });
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (() => {
        tokenCalls += 1;
        return tokenCalls === 1 ? first : Promise.resolve(okTokenResponse());
      }) as unknown as typeof fetch,
    });
    await toPrompt("acme_room");
    void useCalls.getState().chooseJoin("microphone");
    await waitFor(() => expect(useCalls.getState().phase).toBe("joining"));

    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("prompt"));
    expect(useCalls.getState().zoneId).toBe("project_room");

    releaseFirst(okTokenResponse());
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(useCalls.getState().phase).toBe("prompt");
    expect(useCalls.getState().zoneId).toBe("project_room");
    expect(created).toHaveLength(0);
    expect(tokenCalls).toBe(1);
    expect(statusSent).toEqual([]);

    await useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(useCalls.getState().zoneId).toBe("project_room");
    expect(useCalls.getState().listenOnly).toBe(true);
    expect(statusSent).toEqual(["in_meeting"]);
  });

  it("restores the pre-call status when a room-to-room join times out, then retries", async () => {
    setJoinTimeoutsForTests({ tokenMs: 40, roomMs: 40 });
    goOnline(selfPlayer({ zoneId: "acme_room", status: "away" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(statusSent).toEqual(["in_meeting"]);

    let tokenCalls = 0;
    let releaseFirst!: (value: Response) => void;
    const first = new Promise<Response>((resolve) => {
      releaseFirst = resolve;
    });
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (() => {
        tokenCalls += 1;
        return tokenCalls === 1 ? first : Promise.resolve(okTokenResponse());
      }) as unknown as typeof fetch,
    });
    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(useCalls.getState().notice).toBe(JOIN_TIMEOUT_NOTICE);
    expect(useCalls.getState().zoneId).toBe("project_room");
    expect(statusSent).toEqual(["in_meeting", "away"]);

    useCalls.getState().retryJoin();
    expect(useCalls.getState().phase).toBe("prompt");
    releaseFirst(okTokenResponse());
    await useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(useCalls.getState().zoneId).toBe("project_room");
    expect(statusSent).toEqual(["in_meeting", "away", "in_meeting"]);
  });

  it("keeps Calls unavailable for missing credentials and retries only on an explicit choice", async () => {
    const created: MockRoom[] = [];
    armExplicitMock(created);
    let tokenCalls = 0;
    setTokenDeps({
      baseUrl: "http://server:2567",
      getToken: async () => "dev:Maya",
      fetchFn: (async () => {
        tokenCalls += 1;
        return new Response(JSON.stringify({ error: "calls_off", message: "calls are off" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }) as unknown as typeof fetch,
    });
    await toPrompt();
    void useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(useCalls.getState().notice).toBe(CALLS_UNAVAILABLE);
    expect(created).toHaveLength(0);
    expect(tokenCalls).toBe(1);

    useCalls.getState().retryJoin();
    expect(useCalls.getState().phase).toBe("prompt");
    expect(tokenCalls).toBe(1);
    void useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(tokenCalls).toBe(2));
    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(useCalls.getState().notice).toBe(CALLS_UNAVAILABLE);
  });

  it("cancelJoin is a no-op outside the joining phase", async () => {
    const created: MockRoom[] = [];
    armExplicitMock(created);
    tokenOk();
    await toPrompt();
    useCalls.getState().cancelJoin();
    expect(useCalls.getState().phase).toBe("prompt");
    expect(useCalls.getState().notice).toBeNull();

    await useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    useCalls.getState().cancelJoin();
    expect(useCalls.getState().phase).toBe("live");
    expect(created[0].connected).toBe(true);
  });

  // Lead-review follow-up to 3df733e: cancellation must reach the real factory
  // while its SDK connect is still pending, not after it resolves.
  function resetFakeLiveKit(): void {
    fakeLiveKit.instances.length = 0;
    fakeLiveKit.gate = null;
    fakeLiveKit.gateUsed = false;
    fakeLiveKit.connectError = null;
  }

  it("real factory: cancel disconnects the pending SDK room before its connect resolves; retry stays live", async () => {
    resetFakeLiveKit();
    let releaseConnect!: () => void;
    fakeLiveKit.gate = new Promise<void>((resolve) => {
      releaseConnect = resolve;
    });
    tokenOk();
    setRoomFactory(createLiveRoom);
    await toPrompt("acme_room");
    void useCalls.getState().chooseJoin("microphone");
    await waitFor(() => expect(useCalls.getState().phase).toBe("joining"));
    await waitFor(() => expect(fakeLiveKit.instances[0]?.connectCalls).toBe(1));
    const first = fakeLiveKit.instances[0];
    // Selective subscription from connect (V2-3B.1 lead correction): the
    // factory must connect with autoSubscribe off so a full room never
    // bursts every camera; all later requests are explicit.
    expect(first.autoSubscribe).toBe(false);

    useCalls.getState().cancelJoin();
    // Promptly disconnected (and unwired) while the old connect is still gated.
    expect(first.disconnectCalls).toBeGreaterThanOrEqual(1);
    expect(first.removeAllListenersCalls).toBeGreaterThanOrEqual(1);
    expect(useCalls.getState().phase).toBe("prompt");
    expect(useCalls.getState().zoneId).toBe("acme_room");

    releaseConnect();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(useCalls.getState().phase).toBe("prompt");
    expect(first.micEnableCalls).toBe(0);
    expect(statusSent).toEqual([]);

    await useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(fakeLiveKit.instances).toHaveLength(2);
    expect(fakeLiveKit.instances[1].connectCalls).toBe(1);
    expect(fakeLiveKit.instances[1].autoSubscribe).toBe(false);
    expect(fakeLiveKit.instances[1].disconnectCalls).toBe(0);
    expect(fakeLiveKit.instances[1].micEnableCalls).toBe(0);
    expect(first.disconnectCalls).toBeGreaterThanOrEqual(1);
    const state = useCalls.getState();
    expect(state.listenOnly).toBe(true);
    expect(state.micOn).toBe(false);
    expect(state.transcription).toBe("off");
    expect(statusSent).toEqual(["in_meeting"]);
  });

  it("real factory: a signal cancelled before the lazy import resolves never constructs or connects; a connect rejection cleans up", async () => {
    resetFakeLiveKit();
    const controller = new AbortController();
    controller.abort();
    await expect(
      createLiveRoom("mock://livekit", "mock-token", controller.signal),
    ).rejects.toThrow(/cancelled/i);
    expect(fakeLiveKit.instances).toHaveLength(0);

    fakeLiveKit.connectError = new Error("unreachable room");
    await expect(createLiveRoom("mock://livekit", "mock-token")).rejects.toThrow(
      "unreachable room",
    );
    expect(fakeLiveKit.instances).toHaveLength(1);
    expect(fakeLiveKit.instances[0].disconnectCalls).toBeGreaterThanOrEqual(1);
    expect(fakeLiveKit.instances[0].removeAllListenersCalls).toBeGreaterThanOrEqual(1);
  });

  it("aborts the pending join signal on timeout, before the gated factory resolves", async () => {
    // 500ms (not 40ms) so the pre-abort assertion below runs before the bound fires.
    setJoinTimeoutsForTests({ tokenMs: 500, roomMs: 500 });
    tokenOk();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const signalBox: { signal: AbortSignal | null } = { signal: null };
    const created: MockRoom[] = [];
    setRoomFactory(
      async (url, token, signal) => {
        signalBox.signal = signal ?? null;
        const room = new MockRoom({ localIdentity: "user-maya", localName: "Maya" });
        created.push(room);
        await gate;
        await room.connect(url, token);
        return room;
      },
      { explicitJoin: true },
    );
    await toPrompt();
    void useCalls.getState().chooseJoin("listen-only");
    await waitFor(() => expect(signalBox.signal).not.toBeNull());
    expect(signalBox.signal?.aborted).toBe(false);

    await waitFor(() => expect(useCalls.getState().phase).toBe("unavailable"));
    expect(useCalls.getState().notice).toBe(JOIN_TIMEOUT_NOTICE);
    // The timeout aborted the signal while the factory was still gated.
    expect(signalBox.signal?.aborted).toBe(true);

    release();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(created[0].connected).toBe(false);
    expect(useCalls.getState().phase).toBe("unavailable");
    expect(statusSent).toEqual([]);
  });

  it("aborts the pending join signal on a zone change", async () => {
    tokenOk();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const signalBox: { signal: AbortSignal | null } = { signal: null };
    const created: MockRoom[] = [];
    setRoomFactory(
      async (url, token, signal) => {
        signalBox.signal = signal ?? null;
        const room = new MockRoom({ localIdentity: "user-maya", localName: "Maya" });
        created.push(room);
        await gate;
        await room.connect(url, token);
        return room;
      },
      { explicitJoin: true },
    );
    await toPrompt("acme_room");
    void useCalls.getState().chooseJoin("microphone");
    await waitFor(() => expect(signalBox.signal).not.toBeNull());
    expect(signalBox.signal?.aborted).toBe(false);

    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("prompt"));
    expect(useCalls.getState().zoneId).toBe("project_room");
    expect(signalBox.signal?.aborted).toBe(true);

    release();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(created[0].connected).toBe(false);
    expect(useCalls.getState().phase).toBe("prompt");
    expect(useCalls.getState().zoneId).toBe("project_room");
    expect(statusSent).toEqual([]);
  });
});

describe("camera and screen-share media controls (V2-3B.1): fencing, pending, stale release", () => {
  async function joinLiveAcme(): Promise<void> {
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
  }

  /**
   * Gates the NEXT enable on one mock room (the simulated browser picker /
   * permission prompt): release() either lets it through to the real setter
   * or rejects it, exactly as a late consent/denial would land.
   */
  function gateNextEnable(
    room: MockRoom,
    kind: "camera" | "share",
    outcome: "resolve" | "reject",
    error?: Error,
  ): { calls: boolean[]; release: () => void } {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: boolean[] = [];
    const original =
      kind === "camera"
        ? room.setCameraEnabled.bind(room)
        : room.setScreenShareEnabled.bind(room);
    const patched = async (enabled: boolean): Promise<void> => {
      calls.push(enabled);
      if (enabled && calls.filter(Boolean).length === 1) {
        await gate;
        if (outcome === "reject") throw error ?? new Error("denied by controlled device");
      }
      return original(enabled);
    };
    if (kind === "camera") room.setCameraEnabled = patched;
    else room.setScreenShareEnabled = patched;
    return { calls, release };
  }

  it("prevents duplicate pending camera and share requests", async () => {
    await joinLiveAcme();

    const camGate = gateNextEnable(rooms[0], "camera", "resolve");
    const cam1 = useCalls.getState().toggleCamera();
    const cam2 = useCalls.getState().toggleCamera();
    expect(useCalls.getState().camPending).toBe(true);
    expect(camGate.calls).toEqual([true]);
    camGate.release();
    await cam1;
    await cam2;
    expect(useCalls.getState().camOn).toBe(true);
    expect(useCalls.getState().camPending).toBe(false);
    expect(rooms[0].cameraEnabled).toBe(true);

    const shareGate = gateNextEnable(rooms[0], "share", "resolve");
    const share1 = useCalls.getState().toggleShare();
    const share2 = useCalls.getState().toggleShare();
    expect(useCalls.getState().sharePending).toBe(true);
    expect(shareGate.calls).toEqual([true]);
    shareGate.release();
    await share1;
    await share2;
    expect(useCalls.getState().sharing).toBe(true);
    expect(useCalls.getState().sharePending).toBe(false);
    expect(rooms[0].sharing).toBe(true);
  });

  it("releases stale camera media when consent lands after leaving, then re-enters clean", async () => {
    await joinLiveAcme();
    const gate = gateNextEnable(rooms[0], "camera", "resolve");
    const pending = useCalls.getState().toggleCamera();
    expect(useCalls.getState().camPending).toBe(true);

    useCalls.getState().leaveCall();
    expect(useCalls.getState().phase).toBe("idle");

    gate.release();
    await pending;
    const left = useCalls.getState();
    expect(left.phase).toBe("idle");
    expect(left.camOn).toBe(false);
    expect(left.camPending).toBe(false);
    expect(left.notice).toBeNull();
    // The late consent was turned back off on the room it landed on.
    expect(gate.calls).toEqual([true, false]);
    expect(rooms[0].cameraEnabled).toBe(false);

    moveSelfTo(null);
    moveSelfTo("acme_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(rooms).toHaveLength(2);
    expect(useCalls.getState().camOn).toBe(false);
    expect(useCalls.getState().camPending).toBe(false);
    expect(rooms[1].cameraEnabled).toBe(false);
    await useCalls.getState().toggleCamera();
    expect(useCalls.getState().camOn).toBe(true);
    expect(rooms[1].cameraEnabled).toBe(true);
  });

  it("fences a late screen-share consent after a room switch and releases the stale share", async () => {
    await joinLiveAcme();
    const gate = gateNextEnable(rooms[0], "share", "resolve");
    const pending = useCalls.getState().toggleShare();

    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    await waitFor(() => expect(useCalls.getState().zoneId).toBe("project_room"));
    expect(useCalls.getState().sharing).toBe(false);
    expect(useCalls.getState().sharePending).toBe(false);

    gate.release();
    await pending;
    const state = useCalls.getState();
    expect(state.zoneId).toBe("project_room");
    expect(state.sharing).toBe(false);
    expect(state.sharePending).toBe(false);
    expect(state.notice).toBeNull();
    expect(state.screen).toBeNull();
    expect(gate.calls).toEqual([true, false]);
    expect(rooms[0].sharing).toBe(false);
    expect(rooms[1].sharing).toBe(false);
  });

  it("fences a late camera denial after a room switch: no notice or state leaks into the new room", async () => {
    await joinLiveAcme();
    const gate = gateNextEnable(rooms[0], "camera", "reject");
    const pending = useCalls.getState().toggleCamera();

    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    await waitFor(() => expect(useCalls.getState().zoneId).toBe("project_room"));

    gate.release();
    await pending;
    const state = useCalls.getState();
    expect(state.zoneId).toBe("project_room");
    expect(state.camOn).toBe(false);
    expect(state.camPending).toBe(false);
    expect(state.notice).toBeNull();
    expect(rooms[0].cameraEnabled).toBe(false);
    expect(rooms[1].cameraEnabled).toBe(false);
  });

  it("a stale share completion does not clear the successor room's pending request", async () => {
    await joinLiveAcme();
    const firstGate = gateNextEnable(rooms[0], "share", "resolve");
    const first = useCalls.getState().toggleShare();

    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    const secondGate = gateNextEnable(rooms[1], "share", "resolve");
    const second = useCalls.getState().toggleShare();
    expect(useCalls.getState().sharePending).toBe(true);

    firstGate.release();
    await first;
    // Successor still waiting on its own picker; the stale room was released.
    expect(useCalls.getState().sharePending).toBe(true);
    expect(useCalls.getState().sharing).toBe(false);
    expect(rooms[0].sharing).toBe(false);

    secondGate.release();
    await second;
    expect(useCalls.getState().sharing).toBe(true);
    expect(useCalls.getState().sharePending).toBe(false);
    expect(rooms[1].sharing).toBe(true);
  });

  it("keeps controls accurate when the browser stops the camera or the share itself", async () => {
    await joinLiveAcme();
    await useCalls.getState().toggleCamera();
    await useCalls.getState().toggleShare();
    expect(useCalls.getState().camOn).toBe(true);
    expect(useCalls.getState().sharing).toBe(true);

    rooms[0].stopShareFromBrowser();
    await waitFor(() => expect(useCalls.getState().sharing).toBe(false));
    expect(useCalls.getState().screen).toBeNull();
    expect(useCalls.getState().camOn).toBe(true);

    rooms[0].stopCameraFromBrowser();
    await waitFor(() => expect(useCalls.getState().camOn).toBe(false));
    expect(useCalls.getState().selfCamera).toBeNull();

    // Fresh toggles still work from the browser-stopped state.
    await useCalls.getState().toggleShare();
    expect(useCalls.getState().sharing).toBe(true);
    await useCalls.getState().toggleCamera();
    expect(useCalls.getState().camOn).toBe(true);
  });

  it("stopSharing explicitly stops a share and is a no-op when not sharing", async () => {
    await joinLiveAcme();
    await useCalls.getState().toggleShare();
    expect(useCalls.getState().sharing).toBe(true);

    await useCalls.getState().stopSharing();
    expect(useCalls.getState().sharing).toBe(false);
    expect(rooms[0].sharing).toBe(false);

    const calls: boolean[] = [];
    const original = rooms[0].setScreenShareEnabled.bind(rooms[0]);
    rooms[0].setScreenShareEnabled = async (enabled: boolean) => {
      calls.push(enabled);
      return original(enabled);
    };
    await useCalls.getState().stopSharing();
    expect(calls).toEqual([]);
    expect(useCalls.getState().sharing).toBe(false);
  });

  it("keeps the current room's error notices and clears pending on failure", async () => {
    await joinLiveAcme();
    rooms[0].setCameraEnabled = async () => {
      throw new Error("no camera device");
    };
    await useCalls.getState().toggleCamera();
    expect(useCalls.getState().camOn).toBe(false);
    expect(useCalls.getState().camPending).toBe(false);
    expect(useCalls.getState().notice).toBe("Couldn't change the camera.");

    rooms[0].setScreenShareEnabled = async () => {
      throw new Error("share failed");
    };
    await useCalls.getState().toggleShare();
    expect(useCalls.getState().sharing).toBe(false);
    expect(useCalls.getState().sharePending).toBe(false);
    expect(useCalls.getState().notice).toBe("Couldn't start the screen share.");
  });

  it("picker cancellation (NotAllowedError) stays silent and clears pending", async () => {
    await joinLiveAcme();
    rooms[0].setScreenShareEnabled = async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    };
    await useCalls.getState().toggleShare();
    expect(useCalls.getState().sharing).toBe(false);
    expect(useCalls.getState().sharePending).toBe(false);
    expect(useCalls.getState().notice).toBeNull();
  });
});

describe("remote camera visibility (V2-3B.1): bound, paging, pause, cleanup", () => {
  async function joinLive(): Promise<MockRoom> {
    goOnline(selfPlayer({ zoneId: "acme_room" }));
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    return rooms[rooms.length - 1];
  }

  function addCameras(count: number): void {
    for (let n = 1; n <= count; n += 1) {
      debugAddPeer(`user-peer${n}`, `Peer${n}`, { camera: true });
    }
  }

  const deliveredIds = (): string[] =>
    useCalls.getState().peers.filter((p) => p.camera !== null).map((p) => p.identity);
  const peer = (identity: string) =>
    useCalls.getState().peers.find((p) => p.identity === identity);

  it("delivers only four of six cameras and distinguishes hidden from off", async () => {
    const room = await joinLive();
    addCameras(6);
    debugAddPeer("user-off", "OffPeer", { camera: false });
    await waitFor(() => expect(deliveredIds()).toHaveLength(4));
    expect(deliveredIds()).toEqual(["user-peer1", "user-peer2", "user-peer3", "user-peer4"]);
    // Hidden (on, not delivered) reads differently from off — in the store
    // snapshots and in the adapter's own decision state alike.
    expect(peer("user-peer5")).toMatchObject({ camera: null, cameraOn: true });
    expect(peer("user-peer6")).toMatchObject({ camera: null, cameraOn: true });
    expect(peer("user-off")).toMatchObject({ camera: null, cameraOn: false });
    const state = room.cameraVisibilityState();
    expect(state.visibleIdentities).toHaveLength(4);
    expect(state.hiddenIdentities).toEqual(["user-peer5", "user-peer6"]);
    expect(state.offIdentities).toEqual(["user-off"]);
    expect(state.decisions.filter((d) => d.subscribed)).toHaveLength(4);
    expect(debugCameraVisibility()?.page).toBe(0);
  });

  it("browses pages with wrap-around and clamps when peers leave", async () => {
    await joinLive();
    addCameras(6);
    await waitFor(() => expect(deliveredIds()).toHaveLength(4));

    useCalls.getState().browseCameras(1);
    expect(useCalls.getState().cameraPage).toBe(1);
    expect(deliveredIds()).toEqual(["user-peer5", "user-peer6"]);

    useCalls.getState().browseCameras(1);
    expect(useCalls.getState().cameraPage).toBe(0);
    expect(deliveredIds()).toEqual(["user-peer1", "user-peer2", "user-peer3", "user-peer4"]);

    useCalls.getState().browseCameras(-1);
    expect(useCalls.getState().cameraPage).toBe(1);
    expect(deliveredIds()).toEqual(["user-peer5", "user-peer6"]);

    // Removing the paged-in peers strands page 2: it clamps back to page 1.
    debugRemovePeer("user-peer5");
    debugRemovePeer("user-peer6");
    await waitFor(() => expect(useCalls.getState().cameraPage).toBe(0));
    expect(deliveredIds()).toHaveLength(4);
  });

  it("pauses all remote cameras while collapsed and restores the same page", async () => {
    const room = await joinLive();
    addCameras(6);
    await waitFor(() => expect(deliveredIds()).toHaveLength(4));
    useCalls.getState().browseCameras(1);
    expect(deliveredIds()).toEqual(["user-peer5", "user-peer6"]);

    useCalls.getState().setCollapsed(true);
    expect(room.cameraVisibilityState().paused).toBe(true);
    expect(room.cameraVisibilityState().visibleIdentities).toEqual([]);
    expect(useCalls.getState().peers.filter((p) => p.cameraOn)).toHaveLength(6);
    expect(deliveredIds()).toEqual([]);

    useCalls.getState().setCollapsed(false);
    expect(deliveredIds()).toEqual(["user-peer5", "user-peer6"]);
    expect(useCalls.getState().cameraPage).toBe(1);
  });

  it("pauses while the page is hidden (real visibilitychange) and restores", async () => {
    const room = await joinLive();
    addCameras(6);
    await waitFor(() => expect(deliveredIds()).toHaveLength(4));
    try {
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      expect(useCalls.getState().pageHidden).toBe(true);
      expect(room.cameraVisibilityState().paused).toBe(true);
      expect(deliveredIds()).toEqual([]);

      Object.defineProperty(document, "hidden", { value: false, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      expect(useCalls.getState().pageHidden).toBe(false);
      expect(deliveredIds()).toHaveLength(4);
    } finally {
      // Remove the own-property stub so later tests see jsdom's getter again.
      delete (document as unknown as Record<string, unknown>).hidden;
    }
  });

  it("slides the window on join/leave and carries no paging state across rooms", async () => {
    const room = await joinLive();
    addCameras(6);
    await waitFor(() => expect(deliveredIds()).toHaveLength(4));
    useCalls.getState().browseCameras(1);
    expect(deliveredIds()).toEqual(["user-peer5", "user-peer6"]);

    // A non-visible peer leaving pulls the window: peer6's page now also
    // shows peer5 alone (page 2 of peer2..peer6 is just peer6).
    debugRemovePeer("user-peer1");
    await waitFor(() => expect(deliveredIds()).toEqual(["user-peer6"]));

    useCalls.getState().leaveCall();
    await waitFor(() => expect(useCalls.getState().phase).toBe("idle"));
    expect(debugCameraVisibility()).toBeNull();
    expect(room.cameraVisibilityState().decisions).toEqual([]);

    moveSelfTo("project_room");
    await waitFor(() => expect(useCalls.getState().phase).toBe("live"));
    expect(useCalls.getState().cameraPage).toBe(0);
    addCameras(6);
    await waitFor(() => expect(deliveredIds()).toHaveLength(4));
    expect(deliveredIds()).toEqual(["user-peer1", "user-peer2", "user-peer3", "user-peer4"]);
  });
});
