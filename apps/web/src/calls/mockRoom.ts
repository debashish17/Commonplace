import type {
  CallPeerSnapshot,
  CallRoom,
  CallRoomHandler,
  CallVideo,
  CameraVisibilityState,
  ScreenShareSnapshot,
} from "./room.js";
import { sessionIdFromToken } from "./room.js";
import { VISIBLE_REMOTE_CAMERA_LIMIT } from "./cameraVisibility.js";

/** A mock peer's published state, before the visibility bound is applied. */
interface MockPeerBase {
  identity: string;
  name: string;
  /** The published camera (camera on), or null when the camera is off. */
  cameraVideo: MockVideo | null;
  micMuted: boolean;
}

/** A fake camera frame source: a canvas stream when the browser has one, else a bare element. */
function fakeStream(kind: "camera" | "screen"): MediaStream | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 120;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = kind === "camera" ? "#3f7f7a" : "#c9803f";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const capture = (
      canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }
    ).captureStream;
    if (typeof capture !== "function") return null;
    return capture.call(canvas, 5) ?? null;
  } catch {
    return null;
  }
}

/** The mock's video track: `attach()` behaves like LiveKit's (element, playing, muted). */
export class MockVideo implements CallVideo {
  constructor(private readonly kind: "camera" | "screen") {}

  attach(): HTMLVideoElement {
    const el = document.createElement("video");
    el.dataset.mockVideo = this.kind;
    el.muted = true;
    el.playsInline = true;
    const stream = fakeStream(this.kind);
    if (stream) {
      try {
        el.srcObject = stream;
      } catch {
        el.srcObject = null;
      }
    }
    try {
      const played = el.play() as unknown as Promise<void> | undefined;
      played?.catch?.(() => undefined);
    } catch {
      // jsdom has no media engine; the element is still a usable tile child.
    }
    return el;
  }

  detach(el: HTMLVideoElement): void {
    try {
      el.pause();
    } catch {
      // Already paused or never played.
    }
    try {
      el.srcObject = null;
    } catch {
      // Never attached.
    }
  }
}

export interface MockRoomOptions {
  localIdentity: string;
  localName?: string;
  /**
   * The logical call session id this room carries. When omitted, `connect`
   * reads it from the join token's metadata claim exactly like the real
   * room, so two mock clients issued tokens for one server session share it.
   */
  sessionId?: string | null;
  /**
   * How enabling the microphone acquires audio. The default uses the real
   * `getUserMedia` when the browser has one (so the e2e denial test exercises
   * the real permission path) and succeeds silently otherwise (jsdom); tests
   * inject a stub to allow or deny. A stub may resolve with a MediaStream or
   * its audio tracks, which become the room's held microphone track.
   */
  acquireAudio?: () => Promise<MediaStream | MediaStreamTrack[] | void>;
  /**
   * A synthetic microphone track to publish on enable (V2-3B.1 tests): becomes
   * the held audio track, so `localMicrophoneTrack()` returns exactly it.
   */
  microphoneTrack?: MediaStreamTrack | null;
  /** When set, `connect()` rejects with this error. */
  failConnect?: Error | null;
}

export interface MockPeerOptions {
  camera?: boolean;
  micMuted?: boolean;
}

/**
 * The in-memory `CallRoom` double: unit tests drive joins, peers and screen
 * shares through it, and the DEV-only `__callsDebug.useMockRoom()` arms it for
 * the e2e spec. Only the microphone path is real (see `acquireAudio`).
 */
export class MockRoom implements CallRoom {
  readonly localIdentity: string;
  readonly localName: string;
  sessionId: string | null;
  connected = false;
  micEnabled = false;
  cameraEnabled = false;
  sharing = false;

  private readonly acquireAudio: () => Promise<MediaStream | MediaStreamTrack[] | void>;
  private readonly syntheticTrack: MediaStreamTrack | null;
  private readonly failConnect: Error | null;
  private handler: CallRoomHandler | null = null;
  private readonly peers = new Map<string, MockPeerBase>();
  /**
   * Remote-camera visibility bound (V2-3B.1), mirroring the live adapter:
   * the store's visible identities (null until first synced — then the
   * first VISIBLE_REMOTE_CAMERA_LIMIT camera-on peers), the paused flag,
   * and the last subscription sent per peer. Every change of the desired
   * subscription is appended to `cameraSubscriptionLog` in order, so a
   * browser check can prove the adapter's actual decisions (the mock's
   * stand-in for LiveKit `setSubscribed` calls).
   */
  private visibleCameraIds: Set<string> | null = null;
  private camerasPaused = false;
  /** Set on disconnect (cleared on connect): visibility reads empty after exit. */
  private roomClosed = false;
  private readonly desiredSubscribed = new Map<string, boolean>();
  readonly cameraSubscriptionLog: { identity: string; subscribed: boolean }[] = [];
  private selfCameraVideo: MockVideo | null = null;
  private localScreenVideo: MockVideo | null = null;
  private remoteScreen: ScreenShareSnapshot | null = null;
  private heldAudio: MediaStreamTrack[] = [];

  constructor(options: MockRoomOptions) {
    this.localIdentity = options.localIdentity;
    this.localName = options.localName ?? options.localIdentity;
    this.sessionId = options.sessionId ?? null;
    this.failConnect = options.failConnect ?? null;
    this.syntheticTrack = options.microphoneTrack ?? null;
    this.acquireAudio =
      options.acquireAudio ??
      (async () => {
        const media = globalThis.navigator?.mediaDevices;
        if (media?.getUserMedia) {
          const stream = await media.getUserMedia({ audio: true });
          this.heldAudio = stream.getTracks();
        }
      });
  }

  onEvent(handler: CallRoomHandler): void {
    this.handler = handler;
    this.emitPeers();
    this.emitScreen();
    this.emitSelfCamera();
    this.emitLocalDevices();
  }

  async connect(url: string, token: string): Promise<void> {
    if (this.failConnect) throw this.failConnect;
    if (!url || !token) throw new Error("the mock room needs a url and token");
    this.sessionId ??= sessionIdFromToken(token);
    this.connected = true;
    this.roomClosed = false;
    this.emitPeers();
    this.emitScreen();
    this.emitSelfCamera();
  }

  /**
   * The visibility bound (V2-3B.1), exactly as the live adapter applies
   * it: only the named camera-on peers keep a delivered camera; while
   * paused none do. Camera-off peers report `cameraOn: false` either way.
   */
  setCameraVisibility(visibleIdentities: readonly string[], paused: boolean): void {
    const next = new Set(visibleIdentities);
    const unchanged =
      this.camerasPaused === paused &&
      this.visibleCameraIds !== null &&
      this.visibleCameraIds.size === next.size &&
      [...next].every((id) => this.visibleCameraIds?.has(id));
    this.visibleCameraIds = next;
    this.camerasPaused = paused;
    if (!unchanged) this.emitPeers();
  }

  cameraVisibilityState(): CameraVisibilityState {
    if (this.roomClosed) {
      return { paused: false, visibleIdentities: [], hiddenIdentities: [], offIdentities: [], decisions: [] };
    }
    const visible = this.visibleIds();
    const decisions = [...this.peers.values()].map((peer) => ({
      identity: peer.identity,
      cameraOn: peer.cameraVideo !== null,
      subscribed: peer.cameraVideo !== null && visible.has(peer.identity),
    }));
    return {
      paused: this.camerasPaused,
      visibleIdentities: decisions.filter((d) => d.subscribed).map((d) => d.identity),
      hiddenIdentities: decisions
        .filter((d) => d.cameraOn && !d.subscribed)
        .map((d) => d.identity),
      offIdentities: decisions.filter((d) => !d.cameraOn).map((d) => d.identity),
      decisions,
    };
  }

  /** The currently delivered camera-on identities (never while paused). */
  private visibleIds(): Set<string> {
    if (this.camerasPaused) return new Set();
    if (this.visibleCameraIds) return this.visibleCameraIds;
    return new Set(
      [...this.peers.values()]
        .filter((peer) => peer.cameraVideo !== null)
        .slice(0, VISIBLE_REMOTE_CAMERA_LIMIT)
        .map((peer) => peer.identity),
    );
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.roomClosed = true;
    this.cameraEnabled = false;
    this.sharing = false;
    this.visibleCameraIds = null;
    this.camerasPaused = false;
    this.desiredSubscribed.clear();
    this.selfCameraVideo = null;
    this.localScreenVideo = null;
    for (const track of this.heldAudio) {
      try {
        track.stop();
      } catch {
        // Already stopped.
      }
    }
    this.heldAudio = [];
  }

  /** Drops the room unexpectedly (the test double for a network failure). */
  drop(): void {
    this.connected = false;
    this.handler?.({ type: "disconnected" });
  }

  /** The held microphone track (V2-3B.1): exactly what capture may bind to. */
  localMicrophoneTrack(): MediaStreamTrack | null {
    if (!this.micEnabled) return null;
    const track = this.heldAudio.find((t) => t.kind === "audio") ?? null;
    return track && track.readyState === "live" ? track : null;
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<void> {
    if (enabled) {
      const acquired = await this.acquireAudio();
      if (typeof MediaStream !== "undefined" && acquired instanceof MediaStream)
        this.heldAudio = acquired.getAudioTracks();
      else if (Array.isArray(acquired)) this.heldAudio = acquired;
      if (this.syntheticTrack) this.heldAudio = [this.syntheticTrack];
      this.micEnabled = true;
      this.emitLocalMic();
      return;
    }
    for (const track of this.heldAudio) {
      try {
        track.stop();
      } catch {
        // Already stopped.
      }
    }
    this.heldAudio = [];
    this.micEnabled = false;
    this.emitLocalMic();
  }

  /**
   * Test hook (V2-3B.1): replace the held microphone track (or end it with
   * null) and notify the store exactly as a LiveKit republish would.
   */
  replaceMicrophoneTrack(track: MediaStreamTrack | null): void {
    this.heldAudio = track ? [track] : [];
    this.emitLocalMic();
  }

  /**
   * Test hook (V2-3B.1 mute race): emit a raw localMic event without changing
   * the held track — e.g. the bound track reported disabled/muted.
   */
  publishLocalMic(track: MediaStreamTrack | null, enabled: boolean): void {
    this.handler?.({ type: "localMic", track, enabled });
  }

  private emitLocalMic(): void {
    this.handler?.({
      type: "localMic",
      track: this.localMicrophoneTrack(),
      enabled: this.micEnabled,
    });
  }

  async setCameraEnabled(enabled: boolean): Promise<void> {
    this.cameraEnabled = enabled;
    if (enabled && !this.selfCameraVideo) this.selfCameraVideo = new MockVideo("camera");
    if (!enabled) this.selfCameraVideo = null;
    this.emitSelfCamera();
    this.emitLocalDevices();
  }

  async setScreenShareEnabled(enabled: boolean): Promise<void> {
    this.sharing = enabled;
    this.localScreenVideo = enabled ? new MockVideo("screen") : null;
    this.emitScreen();
    this.emitLocalDevices();
  }

  /**
   * Test/DEV seam (V2-3B.1): the browser itself stops the camera (its own
   * "stop sharing" UI or the device going away) without the app calling a
   * setter — the store must learn this from the room event alone.
   */
  stopCameraFromBrowser(): void {
    this.cameraEnabled = false;
    this.selfCameraVideo = null;
    this.emitSelfCamera();
    this.emitLocalDevices();
  }

  /** Test/DEV seam (V2-3B.1): the browser's own stop-sharing control. */
  stopShareFromBrowser(): void {
    this.sharing = false;
    this.localScreenVideo = null;
    this.emitScreen();
    this.emitLocalDevices();
  }

  addPeer(identity: string, name: string, options: MockPeerOptions = {}): void {
    this.peers.set(identity, {
      identity,
      name,
      cameraVideo: options.camera ? new MockVideo("camera") : null,
      micMuted: options.micMuted ?? false,
    });
    this.emitPeers();
  }

  removePeer(identity: string): void {
    this.peers.delete(identity);
    this.desiredSubscribed.delete(identity);
    if (this.remoteScreen?.from === identity) {
      this.remoteScreen = null;
      this.emitScreen();
    }
    this.emitPeers();
  }

  /** A remote peer starts (or, with null, stops) sharing its screen. */
  publishPeerScreen(identity: string | null): void {
    if (identity === null) {
      this.remoteScreen = null;
      this.emitScreen();
      return;
    }
    const peer = this.peers.get(identity);
    this.remoteScreen = {
      from: identity,
      fromName: peer?.name ?? identity,
      video: new MockVideo("screen"),
    };
    this.emitScreen();
  }

  private emitPeers(): void {
    const visible = this.visibleIds();
    const peers: CallPeerSnapshot[] = [...this.peers.values()].map((peer) => {
      const cameraOn = peer.cameraVideo !== null;
      const subscribed = cameraOn && visible.has(peer.identity);
      // Record each actual subscription decision once (the mock's
      // setSubscribed stand-in), mirroring the live adapter's guard.
      const previous = this.desiredSubscribed.get(peer.identity);
      if (subscribed && previous !== true) {
        this.desiredSubscribed.set(peer.identity, true);
        this.cameraSubscriptionLog.push({ identity: peer.identity, subscribed: true });
      } else if (!subscribed && previous === true) {
        this.desiredSubscribed.set(peer.identity, false);
        this.cameraSubscriptionLog.push({ identity: peer.identity, subscribed: false });
      }
      return {
        identity: peer.identity,
        name: peer.name,
        camera: subscribed ? peer.cameraVideo : null,
        cameraOn,
        micMuted: peer.micMuted,
      };
    });
    this.handler?.({ type: "peers", peers });
  }

  private emitSelfCamera(): void {
    this.handler?.({ type: "selfCamera", video: this.selfCameraVideo });
  }

  private emitLocalDevices(): void {
    this.handler?.({ type: "localDevices", camera: this.cameraEnabled, sharing: this.sharing });
  }

  private emitScreen(): void {
    const screen: ScreenShareSnapshot | null =
      this.remoteScreen ??
      (this.localScreenVideo
        ? { from: this.localIdentity, fromName: this.localName, video: this.localScreenVideo }
        : null);
    this.handler?.({ type: "screen", screen });
  }
}
