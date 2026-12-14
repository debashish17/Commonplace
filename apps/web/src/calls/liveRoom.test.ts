import { describe, expect, it, vi } from "vitest";
import { LiveCallRoom } from "./liveRoom.js";
import type { CallRoomEvent } from "./room.js";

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
