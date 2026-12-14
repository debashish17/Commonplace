import { describe, expect, it, vi, type Mock } from "vitest";
import { LiveCallRoom } from "./liveRoom.js";
import type { CallPeerSnapshot, CallRoomEvent } from "./room.js";

/**
 * Exact microphone-track selection in the real adapter (V2-3B.1): only the
 * local Microphone-source publication's live, unmuted MediaStreamTrack may
 * be returned — never screen audio, remote audio, or a dead/muted track.
 * The fake SDK/room below mirrors the livekit-client shapes the adapter reads.
 */

const AUDIO = 1;
const VIDEO = 2;

function fakeMediaTrack(overrides: Record<string, unknown> = {}): MediaStreamTrack {
  return {
    kind: "audio",
    readyState: "live",
    enabled: true,
    muted: false,
    ...overrides,
  } as unknown as MediaStreamTrack;
}

function publication(
  track: { kind: number; mediaStreamTrack?: MediaStreamTrack } | undefined,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> | undefined {
  if (!track) return undefined;
  return { track, isMuted: false, isSubscribed: true, ...overrides };
}

/** Builds a LiveCallRoom over fakes; `bySource` maps Track.Source -> publication. */
function roomWith(bySource: Record<string, Record<string, unknown> | undefined>): LiveCallRoom {
  const lk = {
    Track: {
      Kind: { Audio: AUDIO, Video: VIDEO },
      Source: {
        Microphone: "microphone",
        Camera: "camera",
        ScreenShare: "screen_share",
        ScreenShareAudio: "screen_share_audio",
      },
    },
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
  };
  const room = {
    localParticipant: {
      identity: "user-maya",
      isMicrophoneEnabled: true,
      getTrackPublication: vi.fn((source: string) => bySource[source]),
    },
    remoteParticipants: new Map(),
    on: vi.fn(),
    removeAllListeners: vi.fn(),
    disconnect: vi.fn(async () => undefined),
  };
  return new LiveCallRoom(room as never, lk as never, "session-1");
}

describe("LiveCallRoom.localMicrophoneTrack (V2-3B.1)", () => {
  it("returns the local microphone publication's MediaStreamTrack", () => {
    const media = fakeMediaTrack();
    const room = roomWith({
      microphone: publication({ kind: AUDIO, mediaStreamTrack: media }),
    });
    expect(room.localMicrophoneTrack()).toBe(media);
  });

  it("never returns screen-share audio or a remote track", () => {
    const screenMedia = fakeMediaTrack({ label: "screen-audio" });
    const room = roomWith({
      screen_share_audio: publication({ kind: AUDIO, mediaStreamTrack: screenMedia }),
    });
    expect(room.localMicrophoneTrack()).toBeNull();
  });

  it("returns null when the microphone publication is muted or absent", () => {
    const muted = roomWith({
      microphone: publication(
        { kind: AUDIO, mediaStreamTrack: fakeMediaTrack() },
        { isMuted: true },
      ),
    });
    expect(muted.localMicrophoneTrack()).toBeNull();
    expect(roomWith({}).localMicrophoneTrack()).toBeNull();
  });

  it("returns null for ended, muted-by-device, or non-audio media tracks", () => {
    const ended = roomWith({
      microphone: publication({
        kind: AUDIO,
        mediaStreamTrack: fakeMediaTrack({ readyState: "ended" }),
      }),
    });
    expect(ended.localMicrophoneTrack()).toBeNull();

    const deviceMuted = roomWith({
      microphone: publication({
        kind: AUDIO,
        mediaStreamTrack: fakeMediaTrack({ muted: true }),
      }),
    });
    expect(deviceMuted.localMicrophoneTrack()).toBeNull();

    const disabled = roomWith({
      microphone: publication({
        kind: AUDIO,
        mediaStreamTrack: fakeMediaTrack({ enabled: false }),
      }),
    });
    expect(disabled.localMicrophoneTrack()).toBeNull();

    const wrongKind = roomWith({
      microphone: publication({
        kind: AUDIO,
        mediaStreamTrack: fakeMediaTrack({ kind: "video" }),
      }),
    });
    expect(wrongKind.localMicrophoneTrack()).toBeNull();
  });
});

describe("LiveCallRoom local device state (V2-3B.1 media controls)", () => {
  function localDevicesOf(room: LiveCallRoom): { camera: boolean; sharing: boolean }[] {
    const events: CallRoomEvent[] = [];
    room.onEvent((event) => events.push(event));
    return events.flatMap((event) => (event.type === "localDevices" ? [event] : []));
  }

  const videoTrack = () => ({
    kind: VIDEO,
    mediaStreamTrack: fakeMediaTrack({ kind: "video" }),
  });

  it("reports live camera and screen-share publications as on", () => {
    const room = roomWith({
      camera: publication(videoTrack()),
      screen_share: publication(videoTrack()),
    });
    expect(localDevicesOf(room)).toContainEqual({ type: "localDevices", camera: true, sharing: true });
  });

  it("reports a muted or ended screen share as not sharing (browser-side stop)", () => {
    const mutedShare = roomWith({
      camera: publication(videoTrack()),
      screen_share: publication(videoTrack(), { isMuted: true }),
    });
    expect(localDevicesOf(mutedShare)).toContainEqual({
      type: "localDevices",
      camera: true,
      sharing: false,
    });

    const endedShare = roomWith({
      screen_share: publication({
        kind: VIDEO,
        mediaStreamTrack: fakeMediaTrack({ kind: "video", readyState: "ended" }),
      }),
    });
    expect(localDevicesOf(endedShare)).toContainEqual({
      type: "localDevices",
      camera: false,
      sharing: false,
    });
  });

  it("reports no publications as camera and sharing off", () => {
    expect(localDevicesOf(roomWith({}))).toContainEqual({
      type: "localDevices",
      camera: false,
      sharing: false,
    });
  });
});

/**
 * Remote-camera visibility bound (V2-3B.1) in the real adapter: controlled
 * remote publications record every `setSubscribed` decision, so the bound
 * is proven at the subscription seam — not by DOM hiding. Publications
 * start auto-subscribed (as a fresh LiveKit room would deliver them); the
 * adapter must unsubscribe everything beyond the visible set.
 */
describe("LiveCallRoom remote camera visibility (V2-3B.1)", () => {
  interface FakePublication {
    trackSid: string;
    kind: number;
    isMuted: boolean;
    isSubscribed: boolean;
    track?: { kind: number; attach: Mock; detach: Mock };
    setSubscribed?: Mock;
  }

  function cameraPublication(
    identity: string,
    options: { muted?: boolean; subscribed?: boolean; setter?: boolean } = {},
  ): FakePublication {
    const publication: FakePublication = {
      trackSid: `${identity}-camera`,
      kind: VIDEO,
      isMuted: options.muted ?? false,
      isSubscribed: options.subscribed ?? true,
      track: {
        kind: VIDEO,
        attach: vi.fn(() => ({})),
        detach: vi.fn(),
      },
    };
    if (options.setter !== false) {
      publication.setSubscribed = vi.fn((subscribed: boolean) => {
        publication.isSubscribed = subscribed;
      });
    }
    return publication;
  }

  interface RemoteSpec {
    identity: string;
    camera?: FakePublication | null;
    screen?: FakePublication;
    mic?: FakePublication;
  }

  function remoteRoom(specs: RemoteSpec[]) {
    const lk = {
      Track: {
        Kind: { Audio: AUDIO, Video: VIDEO },
        Source: {
          Microphone: "microphone",
          Camera: "camera",
          ScreenShare: "screen_share",
          ScreenShareAudio: "screen_share_audio",
        },
      },
      RoomEvent: {
        ParticipantConnected: "participantConnected",
        ParticipantDisconnected: "participantDisconnected",
        TrackSubscribed: "trackSubscribed",
        TrackUnsubscribed: "trackUnsubscribed",
        TrackMuted: "trackMuted",
        TrackUnmuted: "trackUnmuted",
        TrackPublished: "trackPublished",
        LocalTrackPublished: "localTrackPublished",
        LocalTrackUnpublished: "localTrackUnpublished",
        Disconnected: "disconnected",
      },
    };
    const handlers = new Map<string, () => void>();
    const participants = new Map<string, unknown>();
    for (const spec of specs) {
      participants.set(spec.identity, {
        identity: spec.identity,
        name: spec.identity,
        isMicrophoneEnabled: true,
        getTrackPublication: (source: string) =>
          source === "camera"
            ? (spec.camera ?? undefined)
            : source === "screen_share"
              ? spec.screen
              : source === "microphone"
                ? spec.mic
                : undefined,
      });
    }
    const room = {
      localParticipant: {
        identity: "user-maya",
        isMicrophoneEnabled: true,
        getTrackPublication: () => undefined,
      },
      remoteParticipants: participants,
      on: vi.fn((event: string, handler: () => void) => {
        handlers.set(event, handler);
      }),
      removeAllListeners: vi.fn(),
      disconnect: vi.fn(async () => undefined),
    };
    const call = new LiveCallRoom(room as never, lk as never, "session-1");
    call.wire();
    const events: CallRoomEvent[] = [];
    call.onEvent((event) => events.push(event));
    const lastPeers = (): CallPeerSnapshot[] => {
      const peerEvents = events.filter(
        (e): e is Extract<CallRoomEvent, { type: "peers" }> => e.type === "peers",
      );
      return peerEvents[peerEvents.length - 1]?.peers ?? [];
    };
    return { call, handlers, participants, lastPeers, events };
  }

  const nineteenCameras = (): { specs: RemoteSpec[]; cameras: FakePublication[] } => {
    const specs: RemoteSpec[] = [];
    const cameras: FakePublication[] = [];
    for (let n = 1; n <= 19; n += 1) {
      const identity = `peer-${String(n).padStart(2, "0")}`;
      const camera = cameraPublication(identity);
      cameras.push(camera);
      specs.push({ identity, camera });
    }
    return { specs, cameras };
  };
  const falseCalls = (pub: FakePublication): number =>
    (pub.setSubscribed?.mock.calls ?? []).filter(([v]) => v === false).length;
  const trueCalls = (pub: FakePublication): number =>
    (pub.setSubscribed?.mock.calls ?? []).filter(([v]) => v === true).length;

  it("bounds a 19-camera call to the first four subscriptions at the adapter", () => {
    const { specs, cameras } = nineteenCameras();
    const { call, lastPeers } = remoteRoom(specs);
    const peers = lastPeers();
    expect(peers).toHaveLength(19);
    expect(peers.slice(0, 4).every((p) => p.camera !== null && p.cameraOn)).toBe(true);
    // Hidden is not off: cameraOn stays true while delivery is unsubscribed.
    expect(peers.slice(4).every((p) => p.camera === null && p.cameraOn)).toBe(true);
    expect(cameras.slice(0, 4).every((c) => falseCalls(c) === 0)).toBe(true);
    expect(cameras.slice(4).every((c) => falseCalls(c) === 1)).toBe(true);
    const state = call.cameraVisibilityState();
    expect(state.visibleIdentities).toHaveLength(4);
    expect(state.hiddenIdentities).toHaveLength(15);
    expect(state.offIdentities).toEqual([]);
    expect(state.decisions.filter((d) => d.subscribed)).toHaveLength(4);
  });

  it("re-subscribes the paged-in set and unsubscribes the paged-out set, once each", () => {
    const { specs, cameras } = nineteenCameras();
    const { call, lastPeers } = remoteRoom(specs);
    call.setCameraVisibility(["peer-05", "peer-06", "peer-07", "peer-08"], false);
    const peers = lastPeers();
    expect(peers.slice(4, 8).every((p) => p.camera !== null)).toBe(true);
    expect(peers.slice(0, 4).every((p) => p.camera === null && p.cameraOn)).toBe(true);
    expect(cameras.slice(4, 8).every((c) => trueCalls(c) === 1)).toBe(true);
    expect(cameras.slice(0, 4).every((c) => falseCalls(c) === 1)).toBe(true);
    // Re-applying the same window sends nothing new.
    call.setCameraVisibility(["peer-05", "peer-06", "peer-07", "peer-08"], false);
    expect(cameras.slice(4, 8).every((c) => trueCalls(c) === 1)).toBe(true);
  });

  it("pauses every remote camera while collapsed/hidden and restores the set", () => {
    const { specs, cameras } = nineteenCameras();
    const { call, lastPeers } = remoteRoom(specs);
    call.setCameraVisibility([], true);
    let peers = lastPeers();
    expect(peers.every((p) => p.camera === null && p.cameraOn)).toBe(true);
    expect(cameras.slice(0, 4).every((c) => falseCalls(c) === 1)).toBe(true);
    expect(call.cameraVisibilityState().paused).toBe(true);
    expect(call.cameraVisibilityState().visibleIdentities).toEqual([]);

    call.setCameraVisibility(["peer-01", "peer-02", "peer-03", "peer-04"], false);
    peers = lastPeers();
    expect(peers.slice(0, 4).every((p) => p.camera !== null)).toBe(true);
    expect(cameras.slice(0, 4).every((c) => trueCalls(c) === 1)).toBe(true);
    // Peers that stayed hidden were unsubscribed exactly once, at the pause.
    expect(falseCalls(cameras[10])).toBe(1);
  });

  it("never unsubscribes a hidden peer's screen share or microphone", () => {
    const { specs, cameras } = nineteenCameras();
    const screen = cameraPublication("peer-05-screen");
    const mic: FakePublication = {
      trackSid: "peer-05-mic",
      kind: AUDIO,
      isMuted: false,
      isSubscribed: true,
      setSubscribed: vi.fn(),
    };
    specs[4].screen = screen;
    specs[4].mic = mic;
    const { events } = remoteRoom(specs);
    const screenEvents = events.filter(
      (e): e is Extract<CallRoomEvent, { type: "screen" }> => e.type === "screen",
    );
    expect(screenEvents[screenEvents.length - 1]?.screen?.from).toBe("peer-05");
    expect(screen.setSubscribed?.mock.calls ?? []).toEqual([]);
    expect(mic.setSubscribed?.mock.calls ?? []).toEqual([]);
    expect(falseCalls(cameras[4])).toBe(1); // its camera is hidden, nothing else touched
  });

  it("distinguishes a muted or absent camera (off) from a hidden one", () => {
    const muted = cameraPublication("peer-muted", { muted: true });
    const { specs } = nineteenCameras();
    const { call, lastPeers } = remoteRoom([
      ...specs.slice(0, 2),
      { identity: "peer-muted", camera: muted },
      { identity: "peer-nocam", camera: null },
    ]);
    const byId = new Map(lastPeers().map((p) => [p.identity, p]));
    expect(byId.get("peer-muted")).toMatchObject({ camera: null, cameraOn: false });
    expect(byId.get("peer-nocam")).toMatchObject({ camera: null, cameraOn: false });
    expect(trueCalls(muted)).toBe(0);
    expect(call.cameraVisibilityState().offIdentities).toEqual(["peer-muted", "peer-nocam"]);
  });

  it("slides the next camera in when a visible peer leaves (default window)", () => {
    const { specs, cameras } = nineteenCameras();
    const { handlers, participants, lastPeers } = remoteRoom(specs);
    participants.delete("peer-01");
    handlers.get("participantDisconnected")?.();
    const peers = lastPeers();
    expect(peers).toHaveLength(18);
    expect(peers.slice(0, 4).map((p) => p.identity)).toEqual([
      "peer-02",
      "peer-03",
      "peer-04",
      "peer-05",
    ]);
    expect(trueCalls(cameras[4])).toBe(1);
  });

  it("bounds a camera published late, beyond the visible set", () => {
    const { specs } = nineteenCameras();
    const late = cameraPublication("peer-20", { subscribed: false });
    const { participants, handlers, lastPeers } = remoteRoom([
      ...specs,
      { identity: "peer-20", camera: null },
    ]);
    // The peer joins camera-off; turning the camera on publishes late.
    const participant = participants.get("peer-20") as {
      getTrackPublication: (source: string) => unknown;
    };
    participant.getTrackPublication = (source: string) =>
      source === "camera" ? late : undefined;
    handlers.get("trackPublished")?.();
    const peer = lastPeers().find((p) => p.identity === "peer-20");
    expect(peer).toMatchObject({ camera: null, cameraOn: true });
    expect(trueCalls(late)).toBe(0);
  });

  it("stays bounded in snapshots when a publication has no setSubscribed", () => {
    const legacy = cameraPublication("peer-06", { setter: false });
    const { specs, cameras } = nineteenCameras();
    specs[5].camera = legacy;
    const { call, lastPeers } = remoteRoom(specs);
    expect(lastPeers()[5]).toMatchObject({ camera: null, cameraOn: true });
    expect(specs[5].camera).toBe(legacy);
    expect(call.cameraVisibilityState().hiddenIdentities).toContain("peer-06");
  });

  it("clears all visibility state on disconnect and ignores later syncs", async () => {
    const { specs, cameras } = nineteenCameras();
    const { call } = remoteRoom(specs);
    await call.disconnect();
    expect(call.cameraVisibilityState()).toEqual({
      paused: false,
      visibleIdentities: [],
      hiddenIdentities: [],
      offIdentities: [],
      decisions: [],
    });
    const before = cameras.map((c) => (c.setSubscribed?.mock.calls.length ?? 0));
    call.setCameraVisibility(["peer-01"], false);
    expect(cameras.map((c) => c.setSubscribed?.mock.calls.length ?? 0)).toEqual(before);
  });
});
