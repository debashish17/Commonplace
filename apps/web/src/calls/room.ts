/**
 * The call-room seam (P5-B): everything the calls store needs from a LiveKit room,
 * as a narrow interface. `liveRoom.ts` adapts the real `livekit-client` Room and
 * `mockRoom.ts` is the in-memory double the unit tests (and, DEV-only through
 * `__callsDebug`, the e2e spec) drive. The store never imports livekit-client.
 */

/** One subscribed video track: the tile or wall display attaches its own element. */
export interface CallVideo {
  attach(): HTMLVideoElement;
  detach(el: HTMLVideoElement): void;
}

export interface CallPeerSnapshot {
  identity: string;
  name: string;
  /**
   * The peer's camera video, or null. Null conflates three states the UI
   * must tell apart, so read it with `cameraOn`: a tile exists only when
   * the camera is on AND in the visible set AND delivery is not paused.
   */
  camera: CallVideo | null;
  /**
   * The peer has a live (unmuted) camera publication (V2-3B.1). True with
   * `camera: null` means the camera is on but currently hidden (outside
   * the visible set, or delivery paused because the panel is collapsed /
   * the page hidden); false means the camera is off — never conflated.
   */
  cameraOn: boolean;
  micMuted: boolean;
}

/** One remote camera's delivery decision (V2-3B.1 camera visibility). */
export interface CameraPeerDecision {
  identity: string;
  cameraOn: boolean;
  /** The adapter currently wants this camera subscribed/delivered. */
  subscribed: boolean;
}

/**
 * The adapter's current remote-camera visibility state (V2-3B.1): the
 * bounded visible set, the published-but-hidden cameras, and the peers
 * whose camera is off — plus the per-peer subscription decisions behind
 * them. `paused` means no remote camera is delivered (panel collapsed or
 * page hidden); audio and screen share are never part of this state.
 */
export interface CameraVisibilityState {
  paused: boolean;
  visibleIdentities: string[];
  hiddenIdentities: string[];
  offIdentities: string[];
  decisions: CameraPeerDecision[];
}

export interface ScreenShareSnapshot {
  from: string;
  fromName: string;
  video: CallVideo;
}

export type CallRoomEvent =
  | { type: "peers"; peers: CallPeerSnapshot[] }
  | { type: "screen"; screen: ScreenShareSnapshot | null }
  | { type: "selfCamera"; video: CallVideo | null }
  /**
   * The local microphone publication changed (V2-3B.1): `track` is the live
   * MediaStreamTrack now published for the local participant, or null when no
   * microphone is live/enabled. Emitted on publish/unpublish/mute/unmute so
   * transcription capture can stop or rebind instead of captioning a dead or
   * replaced track.
   */
  | { type: "localMic"; track: MediaStreamTrack | null; enabled: boolean }
  /**
   * The local camera / screen-share publication state (V2-3B.1 media
   * controls): emitted whenever either changes — including when the browser
   * itself stops a share or the device ends — so the store's `camOn` /
   * `sharing` controls track reality instead of only their own last toggle.
   */
  | { type: "localDevices"; camera: boolean; sharing: boolean }
  /** The room dropped unexpectedly (an intentional `disconnect()` never emits this). */
  | { type: "disconnected" };

export type CallRoomHandler = (event: CallRoomEvent) => void;

/**
 * The server-issued logical call session id carried in the LiveKit
 * token's `metadata` claim (Phase 4A.3 live-end fix), or null when the
 * token carries none (mock tokens in unit tests). Every participant of
 * one logical meeting reads the same id from their own token; it is NOT
 * derived from the LiveKit room SID, which identifies the media room and
 * can outlive the logical meeting. The token is the caller's own scoped
 * credential: read it, never log it.
 */
export function sessionIdFromToken(token: string): string | null {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
    const claims = JSON.parse(globalThis.atob(padded)) as { metadata?: unknown };
    const metadata = claims.metadata;
    return typeof metadata === "string" && metadata.trim().length > 0 && metadata.length <= 120
      ? metadata
      : null;
  } catch {
    return null;
  }
}

export interface CallRoom {
  readonly localIdentity: string;
  /** The logical call session id from the join token's metadata, or null. */
  readonly sessionId: string | null;
  onEvent(handler: CallRoomHandler): void;
  /**
   * The local microphone publication's live MediaStreamTrack (V2-3B.1), or null
   * when the microphone is not published/live/enabled. This is the only audio
   * source transcription may bind to — never a remote track, a screen-share
   * track, or a second getUserMedia request.
   */
  localMicrophoneTrack(): MediaStreamTrack | null;
  setMicrophoneEnabled(enabled: boolean): Promise<void>;
  setCameraEnabled(enabled: boolean): Promise<void>;
  setScreenShareEnabled(enabled: boolean): Promise<void>;
  /**
   * Bounds remote-camera delivery (V2-3B.1): only the named camera-on
   * identities stay subscribed/delivered (never more than the store's
   * visible set), or none at all while `paused` (panel collapsed or page
   * hidden). Enforced at the adapter — the LiveKit adapter unsubscribes
   * the rest — never by hiding DOM tiles alone. Audio, screen share and
   * the local camera are unaffected. State is per-room: a new room starts
   * from the default (first page, unpaused) until the store syncs its own.
   */
  setCameraVisibility(visibleIdentities: readonly string[], paused: boolean): void;
  /** The adapter's current visibility decisions (see CameraVisibilityState). */
  cameraVisibilityState(): CameraVisibilityState;
  disconnect(): Promise<void>;
}

/**
 * Creates and connects a room; rejects when the URL cannot be reached.
 * `signal` aborts a pending creation (lazy SDK import or connect): the
 * factory must promptly disconnect the pending SDK room and clean its
 * listeners instead of letting it finish connecting into a call the user
 * has already cancelled, timed out of, or zoned away from (V2-3B.1
 * lead-review follow-up). Optional so simple test doubles need not take it.
 */
export type RoomFactory = (
  url: string,
  token: string,
  signal?: AbortSignal,
) => Promise<CallRoom>;
