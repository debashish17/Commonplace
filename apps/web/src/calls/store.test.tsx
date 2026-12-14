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
import { netSend } from "../net/connection.js";
import {
  debugAddPeer,
  debugEmitCaption,
  debugPeerScreen,
  debugRecognitionState,
  debugRemovePeer,
  debugSentCaptionCounts,
  resetCallsForTests,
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
      transcript: "Maya: acme words",
      idempotencyKey: "live:session-a",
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
