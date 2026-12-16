// @vitest-environment jsdom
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
    isDesired?: boolean;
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
      isDesired: options.subscribed ?? true,
      track: {
        kind: VIDEO,
        attach: vi.fn(() => ({})),
        detach: vi.fn(),
      },
    };
    if (options.setter !== false) {
      publication.setSubscribed = vi.fn((subscribed: boolean) => {
        publication.isSubscribed = subscribed;
        publication.isDesired = subscribed;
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
        TrackUnpublished: "trackUnpublished",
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
    const { specs } = nineteenCameras();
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

/**
 * Selective subscription from connect (V2-3B.1 lead correction): the
 * controlled SDK double starts every publication UNSUBSCRIBED and
 * UNDESIRED — the `autoSubscribe: false` world `createLiveRoom` now
 * connects in — so joining a full room must never request the excess
 * cameras at all (no startup burst of request-then-unsubscribe).
 * Desired (what the adapter asked for via `setSubscribed`, tracked in
 * the request log) is kept distinct from observed (`isSubscribed`,
 * flipped only when the test simulates the server delivering/removing
 * the track). Peak DESIRED camera count is folded from the request log
 * in call order, so an intra-refresh release/request order is visible.
 */
describe("LiveCallRoom selective subscription, autoSubscribe:false (V2-3B.1 correction)", () => {
  interface SubRequest {
    trackSid: string;
    source: string;
    subscribed: boolean;
  }
  interface SelectivePub {
    trackSid: string;
    kind: number;
    source: string;
    isMuted: boolean;
    isDesired: boolean;
    isSubscribed: boolean;
    track: { kind: number; attach: Mock; detach: Mock };
    setSubscribed: Mock;
  }
  interface SelectiveSpec {
    identity: string;
    camera?: SelectivePub | null;
    mic?: SelectivePub | null;
    screen?: SelectivePub | null;
    screenAudio?: SelectivePub | null;
  }

  function selectivePub(
    log: SubRequest[],
    identity: string,
    source: string,
    kind: number,
  ): SelectivePub {
    const pub: SelectivePub = {
      trackSid: `${identity}-${source}`,
      kind,
      source,
      isMuted: false,
      isDesired: false,
      isSubscribed: false,
      track: {
        kind,
        attach: vi.fn(() => {
          const el = document.createElement(kind === AUDIO ? "audio" : "video");
          el.dataset.trackSid = pub.trackSid;
          return el;
        }),
        detach: vi.fn(),
      },
      setSubscribed: vi.fn((subscribed: boolean) => {
        pub.isDesired = subscribed;
        log.push({ trackSid: pub.trackSid, source, subscribed });
      }),
    };
    return pub;
  }

  function selectiveRoom(specs: SelectiveSpec[]) {
    const log: SubRequest[] = [];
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
        TrackUnpublished: "trackUnpublished",
        LocalTrackPublished: "localTrackPublished",
        LocalTrackUnpublished: "localTrackUnpublished",
        Disconnected: "disconnected",
      },
    };
    const handlers = new Map<string, (arg?: unknown) => void>();
    const participants = new Map<string, unknown>();
    const addParticipant = (spec: SelectiveSpec): void => {
      participants.set(spec.identity, {
        identity: spec.identity,
        name: spec.identity,
        isMicrophoneEnabled: true,
        getTrackPublication: (source: string) =>
          source === "camera"
            ? (spec.camera ?? undefined)
            : source === "microphone"
              ? (spec.mic ?? undefined)
              : source === "screen_share"
                ? (spec.screen ?? undefined)
                : source === "screen_share_audio"
                  ? (spec.screenAudio ?? undefined)
                  : undefined,
      });
    };
    for (const spec of specs) addParticipant(spec);
    const room = {
      localParticipant: {
        identity: "user-maya",
        isMicrophoneEnabled: true,
        getTrackPublication: () => undefined,
      },
      remoteParticipants: participants,
      on: vi.fn((event: string, handler: (arg?: unknown) => void) => {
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
    /** Simulates the server delivering a requested track (observed=true). */
    const deliver = (pub: SelectivePub): void => {
      pub.isSubscribed = true;
      handlers.get("trackSubscribed")?.(pub.track);
    };
    const undeliver = (pub: SelectivePub): void => {
      pub.isSubscribed = false;
      handlers.get("trackUnsubscribed")?.(pub.track);
    };
    return { call, log, handlers, participants, addParticipant, lastPeers, events, deliver, undeliver };
  }

  const cameraSids = (specs: SelectiveSpec[]): Set<string> =>
    new Set(
      specs.flatMap((s) => (s.camera ? [s.camera.trackSid] : [])),
    );
  /** Folds the request log: final desired camera set + its peak size. */
  function desiredCameras(log: SubRequest[], sids: Set<string>): { final: Set<string>; peak: number } {
    const current = new Set<string>();
    let peak = 0;
    for (const r of log) {
      if (!sids.has(r.trackSid)) continue;
      if (r.subscribed) current.add(r.trackSid);
      else current.delete(r.trackSid);
      peak = Math.max(peak, current.size);
    }
    return { final: current, peak };
  }
  const requestsFor = (log: SubRequest[], trackSid: string): boolean[] =>
    log.filter((r) => r.trackSid === trackSid).map((r) => r.subscribed);
  const observedCameras = (specs: SelectiveSpec[]): string[] =>
    specs.filter((s) => s.camera?.isSubscribed).map((s) => s.identity);

  function specsWith(log: SubRequest[], count: number, withMic: boolean): SelectiveSpec[] {
    const specs: SelectiveSpec[] = [];
    for (let n = 1; n <= count; n += 1) {
      const identity = `peer-${String(n).padStart(2, "0")}`;
      specs.push({
        identity,
        camera: selectivePub(log, identity, "camera", VIDEO),
        mic: withMic ? selectivePub(log, identity, "microphone", AUDIO) : null,
      });
    }
    return specs;
  }

  it("at join requests only four cameras but every microphone and screen publication", async () => {
    const log: SubRequest[] = [];
    const specs = specsWith(log, 19, true);
    const peer05Screen = selectivePub(log, "peer-05", "screen_share", VIDEO);
    specs[4].screen = peer05Screen;
    const peer01ScreenAudio = selectivePub(log, "peer-01", "screen_share_audio", AUDIO);
    specs[0].screenAudio = peer01ScreenAudio;
    const { call, lastPeers, events, deliver } = selectiveRoom(specs);

    // Desired: exactly the first four cameras requested, excess never
    // requested at all (not even an unsubscribe) — no startup burst.
    const sids = cameraSids(specs);
    const desired = desiredCameras(log, sids);
    expect(desired.final).toEqual(new Set(["peer-01-camera", "peer-02-camera", "peer-03-camera", "peer-04-camera"]));
    expect(desired.peak).toBe(4);
    expect(specs.slice(4).every((s) => requestsFor(log, s.camera!.trackSid).length === 0)).toBe(true);
    // Audio/screen preserved: every microphone plus both screen pubs asked once.
    expect(specs.every((s) => requestsFor(log, s.mic!.trackSid).join() === "true")).toBe(true);
    expect(requestsFor(log, peer05Screen.trackSid)).toEqual([true]);
    expect(requestsFor(log, peer01ScreenAudio.trackSid)).toEqual([true]);
    // Desired is not observed: nothing has been delivered yet.
    expect(observedCameras(specs)).toEqual([]);
    expect(call.cameraVisibilityState().decisions.filter((d) => d.subscribed)).toHaveLength(4);

    // Deliveries land: observed catches up, snapshots expose only the window.
    for (const spec of specs.slice(0, 4)) deliver(spec.camera!);
    expect(observedCameras(specs)).toEqual(["peer-01", "peer-02", "peer-03", "peer-04"]);
    const peers = lastPeers();
    expect(peers.slice(0, 4).every((p) => p.camera !== null && p.cameraOn)).toBe(true);
    expect(peers.slice(4).every((p) => p.camera === null && p.cameraOn)).toBe(true);

    // Late delivery of audio/screen for the hidden peer works as before.
    deliver(specs[4].mic!);
    expect(document.querySelector('audio[data-track-sid="peer-05-microphone"]')).toBeTruthy();
    deliver(peer05Screen);
    const screenEvents = events.filter(
      (e): e is Extract<CallRoomEvent, { type: "screen" }> => e.type === "screen",
    );
    expect(screenEvents[screenEvents.length - 1]?.screen?.from).toBe("peer-05");
    await call.disconnect();
  });

  it("bounds peak desired cameras and releases before requesting when paging either way", () => {
    const log: SubRequest[] = [];
    const specs = specsWith(log, 8, false);
    const sids = cameraSids(specs);
    const { call, deliver, undeliver } = selectiveRoom(specs);
    const segmentAfter = (mark: number): SubRequest[] => log.slice(mark);
    const assertReleaseBeforeRequest = (
      segment: SubRequest[],
      oldSids: string[],
      newSids: string[],
    ): void => {
      const lastRelease = Math.max(
        ...segment.flatMap((r, i) => (!r.subscribed && oldSids.includes(r.trackSid) ? [i] : [])),
      );
      const firstRequest = Math.min(
        ...segment.flatMap((r, i) => (r.subscribed && newSids.includes(r.trackSid) ? [i] : [])),
      );
      expect(lastRelease).toBeGreaterThanOrEqual(0);
      expect(firstRequest).toBeGreaterThan(lastRelease);
    };
    const page1 = ["peer-01-camera", "peer-02-camera", "peer-03-camera", "peer-04-camera"];
    const page2 = ["peer-05-camera", "peer-06-camera", "peer-07-camera", "peer-08-camera"];
    expect(desiredCameras(log, sids).peak).toBe(4);
    for (const spec of specs.slice(0, 4)) deliver(spec.camera!);

    // Forward: release page 1 before requesting page 2.
    let mark = log.length;
    call.setCameraVisibility(["peer-05", "peer-06", "peer-07", "peer-08"], false);
    assertReleaseBeforeRequest(segmentAfter(mark), page1, page2);
    expect(desiredCameras(log, sids).peak).toBe(4);
    expect(desiredCameras(log, sids).final).toEqual(new Set(page2));
    for (const spec of specs.slice(0, 4)) undeliver(spec.camera!);
    for (const spec of specs.slice(4)) deliver(spec.camera!);
    expect(observedCameras(specs)).toEqual(["peer-05", "peer-06", "peer-07", "peer-08"]);

    // Backward: release page 2 before re-requesting page 1 (the order a
    // single in-order pass would get wrong, peaking at eight desired).
    mark = log.length;
    call.setCameraVisibility(["peer-01", "peer-02", "peer-03", "peer-04"], false);
    assertReleaseBeforeRequest(segmentAfter(mark), page2, page1);
    expect(desiredCameras(log, sids).peak).toBe(4);
    expect(desiredCameras(log, sids).final).toEqual(new Set(page1));

    // Pause: releases only, desired set empties, peak never grows.
    mark = log.length;
    call.setCameraVisibility([], true);
    expect(segmentAfter(mark).every((r) => !r.subscribed)).toBe(true);
    expect(desiredCameras(log, sids).final.size).toBe(0);
    expect(desiredCameras(log, sids).peak).toBe(4);
  });

  it("requests late-joining participants' audio/screen but not their excess camera", async () => {
    const log: SubRequest[] = [];
    const specs = specsWith(log, 4, true);
    const { call, handlers, addParticipant, deliver } = selectiveRoom(specs);
    expect(desiredCameras(log, cameraSids(specs)).final.size).toBe(4);

    // A fifth participant joins already publishing mic + screen + camera.
    const late: SelectiveSpec = {
      identity: "peer-05",
      camera: selectivePub(log, "peer-05", "camera", VIDEO),
      mic: selectivePub(log, "peer-05", "microphone", AUDIO),
      screen: selectivePub(log, "peer-05", "screen_share", VIDEO),
    };
    addParticipant(late);
    const mark = log.length;
    handlers.get("participantConnected")?.();
    const segment = log.slice(mark);
    expect(requestsFor(segment, late.mic!.trackSid)).toEqual([true]);
    expect(requestsFor(segment, late.screen!.trackSid)).toEqual([true]);
    expect(requestsFor(segment, late.camera!.trackSid)).toEqual([]);

    // Its screen still becomes the shared screen once delivered.
    deliver(late.screen!);
    expect(call.cameraVisibilityState().hiddenIdentities).toContain("peer-05");
    await call.disconnect();
  });

  it("bounds a late camera-on: visible window releases before the new camera is requested", () => {
    const log: SubRequest[] = [];
    const specs = specsWith(log, 6, false);
    specs[1].camera = null; // peer-02 starts camera-off
    const { handlers, lastPeers } = selectiveRoom(specs);
    // Default window over camera-on [01,03,04,05]: peer-05 was requested.
    expect(requestsFor(log, "peer-05-camera")).toEqual([true]);

    const mark = log.length;
    specs[1].camera = selectivePub(log, "peer-02", "camera", VIDEO);
    handlers.get("trackPublished")?.();
    const segment = log.slice(mark);
    // peer-02 joins the window at its join-order slot; peer-05 (now fifth)
    // is released BEFORE peer-02 is requested, so desired never exceeds 4.
    const releaseIdx = segment.findIndex((r) => r.trackSid === "peer-05-camera" && !r.subscribed);
    const requestIdx = segment.findIndex((r) => r.trackSid === "peer-02-camera" && r.subscribed);
    expect(releaseIdx).toBeGreaterThanOrEqual(0);
    expect(requestIdx).toBeGreaterThan(releaseIdx);
    expect(desiredCameras(log, cameraSids(specs)).peak).toBe(4);
    expect(lastPeers().find((p) => p.identity === "peer-02")).toMatchObject({ cameraOn: true });
    expect(lastPeers().find((p) => p.identity === "peer-05")).toMatchObject({ camera: null, cameraOn: true });
  });

  it("refreshes on TrackUnpublished: a hidden camera goes off, a visible one slides the window", () => {
    const log: SubRequest[] = [];
    const specs = specsWith(log, 6, false);
    const { handlers, lastPeers } = selectiveRoom(specs);
    expect(requestsFor(log, "peer-05-camera")).toEqual([]);
    expect(requestsFor(log, "peer-06-camera")).toEqual([]);

    // Hidden peer-05 unpublishes: no TrackUnsubscribed can fire for a
    // never-subscribed track, so the unpublished refresh must reclassify
    // it off (not stale-hidden) and forget its desired entry.
    const pub05 = specs[4].camera!;
    specs[4].camera = null;
    handlers.get("trackUnpublished")?.();
    expect(lastPeers().find((p) => p.identity === "peer-05")).toMatchObject({
      camera: null,
      cameraOn: false,
    });

    // Republishing the same hidden camera does not resurrect a request.
    specs[4].camera = pub05;
    let mark = log.length;
    handlers.get("trackPublished")?.();
    expect(requestsFor(log.slice(mark), pub05.trackSid)).toEqual([]);
    expect(lastPeers().find((p) => p.identity === "peer-05")).toMatchObject({
      camera: null,
      cameraOn: true,
    });

    // A visible camera unpublishing slides the next camera into the window.
    specs[0].camera = null;
    mark = log.length;
    handlers.get("trackUnpublished")?.();
    expect(lastPeers().find((p) => p.identity === "peer-01")).toMatchObject({ cameraOn: false });
    expect(requestsFor(log.slice(mark), "peer-05-camera")).toEqual([true]);
    expect(desiredCameras(log, cameraSids(specs)).peak).toBe(4);
  });
});
