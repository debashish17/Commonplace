import type { Room, Track, TrackPublication } from "livekit-client";
import type {
  CallPeerSnapshot,
  CallRoom,
  CallRoomHandler,
  CallVideo,
  CameraVisibilityState,
  RoomFactory,
  ScreenShareSnapshot,
} from "./room.js";
import { sessionIdFromToken } from "./room.js";
import { VISIBLE_REMOTE_CAMERA_LIMIT } from "./cameraVisibility.js";

/** The part of a remote publication the visibility bound drives. */
interface SubscribablePublication {
  trackSid?: string;
  /** Observed: a track is actually subscribed/delivered right now. */
  isSubscribed?: boolean;
  /** Desired at the SDK: the last subscription the SDK was told to want. */
  isDesired?: boolean;
  setSubscribed?: (subscribed: boolean) => void;
}

type LivekitSdk = typeof import("livekit-client");

let sdkPromise: Promise<LivekitSdk> | null = null;

/**
 * The LiveKit SDK, loaded on the first real join only: unit tests and the
 * fixture demo never fetch it. (`import("livekit-client")` also code-splits it
 * out of the main bundle.)
 */
function sdk(): Promise<LivekitSdk> {
  sdkPromise ??= import("livekit-client");
  return sdkPromise;
}

/** A subscribed LiveKit video track behind the `CallVideo` seam. */
class LiveKitVideo implements CallVideo {
  constructor(private readonly track: Track) {}

  attach(): HTMLVideoElement {
    return this.track.attach() as HTMLVideoElement;
  }

  detach(el: HTMLVideoElement): void {
    this.track.detach(el);
  }
}

/**
 * A connected LiveKit room behind the `CallRoom` seam: LiveKit events become
 * store snapshots (peers, self camera, screen share), remote audio plays
 * through a hidden element box, and an unexpected drop reports
 * `disconnected` (an intentional `disconnect()` never does).
 */
export class LiveCallRoom implements CallRoom {
  private handler: CallRoomHandler | null = null;
  private readonly videos = new Map<Track, LiveKitVideo>();
  private readonly audioElements = new Map<Track, HTMLElement[]>();
  private audioBox: HTMLDivElement | null = null;
  private closed = false;
  /**
   * Remote-camera visibility bound (V2-3B.1; one-office plan): the store's
   * visible identities, or null before the store first syncs — the adapter
   * then defaults to the first VISIBLE_REMOTE_CAMERA_LIMIT camera-on peers
   * so a large call is bounded from the first refresh, never unbounded.
   * `desiredSubscribed` remembers the last subscription sent per camera
   * publication (keyed by trackSid/identity) so refreshes only call
   * `setSubscribed` on an actual change; it is per-room and cleared on
   * disconnect, so no state crosses rooms.
   */
  private visibleCameraIds: Set<string> | null = null;
  private camerasPaused = false;
  private readonly desiredSubscribed = new Map<string, boolean>();
  private lastVisibility: CameraVisibilityState = {
    paused: false,
    visibleIdentities: [],
    hiddenIdentities: [],
    offIdentities: [],
    decisions: [],
  };

  constructor(
    private readonly room: Room,
    private readonly lk: LivekitSdk,
    /** Logical call session id read from the join token's metadata claim. */
    readonly sessionId: string | null,
  ) {}

  /** The LiveKit identity, assigned on connect: read live, never cached. */
  get localIdentity(): string {
    return this.room.localParticipant.identity;
  }

  onEvent(handler: CallRoomHandler): void {
    this.handler = handler;
    this.refresh();
  }

  /**
   * The local microphone publication's MediaStreamTrack (V2-3B.1). Only the
   * Microphone-source publication qualifies — remote audio and screen-share
   * audio are never returned — and only while it is live and unmuted.
   */
  localMicrophoneTrack(): MediaStreamTrack | null {
    const publication = this.room.localParticipant.getTrackPublication(this.lk.Track.Source.Microphone);
    const track = publication?.track;
    if (!track || track.kind !== this.lk.Track.Kind.Audio) return null;
    if (publication?.isMuted) return null;
    const mediaStreamTrack = (track as { mediaStreamTrack?: MediaStreamTrack }).mediaStreamTrack;
    if (!mediaStreamTrack || mediaStreamTrack.kind !== "audio") return null;
    if (mediaStreamTrack.readyState !== "live" || mediaStreamTrack.muted) return null;
    if (mediaStreamTrack.enabled === false) return null;
    return mediaStreamTrack;
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<void> {
    await this.room.localParticipant.setMicrophoneEnabled(enabled);
  }

  async setCameraEnabled(enabled: boolean): Promise<void> {
    await this.room.localParticipant.setCameraEnabled(enabled);
    this.refresh();
  }

  async setScreenShareEnabled(enabled: boolean): Promise<void> {
    await this.room.localParticipant.setScreenShareEnabled(enabled);
    this.refresh();
  }

  /**
   * The visibility bound (V2-3B.1): remembers the store's visible set (or
   * the paused state) and re-applies it to every remote camera publication
   * via `setSubscribed` in `refresh`. Only camera-source publications of
   * remote participants are ever unsubscribed here — audio and screen
   * share keep flowing exactly as before.
   */
  setCameraVisibility(visibleIdentities: readonly string[], paused: boolean): void {
    if (this.closed) return;
    const next = new Set(visibleIdentities);
    const unchanged =
      this.camerasPaused === paused &&
      this.visibleCameraIds !== null &&
      this.visibleCameraIds.size === next.size &&
      [...next].every((id) => this.visibleCameraIds?.has(id));
    this.visibleCameraIds = next;
    this.camerasPaused = paused;
    if (!unchanged) this.refresh();
  }

  cameraVisibilityState(): CameraVisibilityState {
    return {
      paused: this.lastVisibility.paused,
      visibleIdentities: [...this.lastVisibility.visibleIdentities],
      hiddenIdentities: [...this.lastVisibility.hiddenIdentities],
      offIdentities: [...this.lastVisibility.offIdentities],
      decisions: this.lastVisibility.decisions.map((d) => ({ ...d })),
    };
  }

  /**
   * Sends one subscription change, once: a camera that stays hidden across
   * refreshes is not re-sent. The first application compares against what
   * the SDK already wants (`isDesired`, falling back to observed
   * `isSubscribed`): with `autoSubscribe: false` (see `createLiveRoom`)
   * every publication starts undesired, so excess cameras are never
   * requested at all — no `setSubscribed(false)` noise and no startup
   * burst — while an auto-subscribed excess camera (older rooms/fakes)
   * is actively unsubscribed. Publications without `setSubscribed`
   * (older fakes) are still honoured in snapshots by the visible-set
   * check. Returns the publication's key for stale-entry pruning.
   */
  private applyCameraSubscription(
    publication: SubscribablePublication,
    identity: string,
    desired: boolean,
  ): string {
    const key = publication.trackSid ?? identity;
    const previous = this.desiredSubscribed.get(key);
    const sdkDesired =
      typeof publication.isDesired === "boolean"
        ? publication.isDesired
        : publication.isSubscribed === true;
    if (desired && previous !== true) {
      this.desiredSubscribed.set(key, true);
      if (previous === undefined && sdkDesired) return key;
      try {
        publication.setSubscribed?.(true);
      } catch {
        // A publication that died between refreshes; the next one re-applies.
      }
    } else if (!desired && previous !== false) {
      this.desiredSubscribed.set(key, false);
      if (previous === undefined && !sdkDesired) return key;
      try {
        publication.setSubscribed?.(false);
      } catch {
        // Already gone with its participant.
      }
    }
    return key;
  }

  async disconnect(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.visibleCameraIds = null;
    this.camerasPaused = false;
    this.desiredSubscribed.clear();
    this.lastVisibility = {
      paused: false,
      visibleIdentities: [],
      hiddenIdentities: [],
      offIdentities: [],
      decisions: [],
    };
    try {
      this.room.removeAllListeners();
    } catch {
      // Already torn down.
    }
    for (const elements of this.audioElements.values()) {
      for (const el of elements) el.remove();
    }
    this.audioElements.clear();
    this.audioBox?.remove();
    this.audioBox = null;
    await this.room.disconnect();
  }

  wire(): void {
    const { RoomEvent, Track } = this.lk;
    this.room.on(RoomEvent.ParticipantConnected, this.refresh);
    this.room.on(RoomEvent.ParticipantDisconnected, this.refresh);
    this.room.on(RoomEvent.TrackSubscribed, (track: Track) => {
      if (track.kind === Track.Kind.Audio) this.playAudio(track);
      else this.refresh();
    });
    this.room.on(RoomEvent.TrackUnsubscribed, (track: Track) => {
      try {
        track.detach();
      } catch {
        // Already detached.
      }
      this.videos.delete(track);
      this.dropAudio(track);
      this.refresh();
    });
    this.room.on(RoomEvent.TrackMuted, this.refresh);
    this.room.on(RoomEvent.TrackUnmuted, this.refresh);
    // A camera published after joining (or after being paged away) must
    // re-run the visibility bound even though no track is subscribed yet —
    // without this, a late camera-on could slip past the limit. Guarded:
    // SDK doubles predating the event simply skip it.
    const trackPublished = (RoomEvent as Record<string, unknown>).TrackPublished;
    if (typeof trackPublished === "string") {
      this.room.on(trackPublished as never, this.refresh as never);
    }
    // A hidden camera may vanish by unpublished alone (it was never
    // subscribed, so no TrackUnsubscribed ever fires for it): without
    // this refresh its snapshot would keep reporting cameraOn with a
    // stale desired entry. Same guard for older SDK doubles.
    const trackUnpublished = (RoomEvent as Record<string, unknown>).TrackUnpublished;
    if (typeof trackUnpublished === "string") {
      this.room.on(trackUnpublished as never, this.refresh as never);
    }
    this.room.on(RoomEvent.LocalTrackPublished, this.refresh);
    this.room.on(RoomEvent.LocalTrackUnpublished, this.refresh);
    this.room.on(RoomEvent.Disconnected, () => {
      if (!this.closed) this.handler?.({ type: "disconnected" });
    });
  }

  private readonly refresh = (): void => {
    if (this.closed) return;
    // Remote-camera bound (V2-3B.1), applied here — at the adapter — every
    // refresh: a camera publication delivers only while its peer is in the
    // visible set and delivery is not paused; all others are unsubscribed
    // (`setSubscribed`, so the server stops sending them — not DOM hiding).
    // `cameraOn` (a live, unmuted publication exists) stays reported either
    // way, so the UI can tell "hidden" from a camera that is off.
    const participants = [...this.room.remoteParticipants.values()];
    const cameraPublications = participants.map((p) =>
      p.getTrackPublication(this.lk.Track.Source.Camera),
    );
    const cameraOnOf = (index: number): boolean => {
      const publication = cameraPublications[index];
      return publication !== undefined && !publication.isMuted;
    };
    const cameraOnIdentities = participants
      .filter((_, i) => cameraOnOf(i))
      .map((p) => p.identity);
    const visibleIds = this.camerasPaused
      ? new Set<string>()
      : (this.visibleCameraIds ??
        new Set(cameraOnIdentities.slice(0, VISIBLE_REMOTE_CAMERA_LIMIT)));
    const cameraDesired = participants.map(
      (p, i) => cameraOnOf(i) && visibleIds.has(p.identity),
    );
    // Two phases, so the requested camera set is bounded at every instant
    // while paging in EITHER direction: first release every camera leaving
    // the window, only then request the cameras entering it. (A single
    // in-order pass would briefly request the new window before releasing
    // the old one whenever paging backwards.) Audio and screen-share
    // publications are then (re)requested unconditionally — with
    // `autoSubscribe: false` they exist but deliver nothing until asked,
    // including publications already present at join and late ones;
    // that preserves exactly what auto-subscribe used to deliver.
    const liveKeys = new Set<string>();
    participants.forEach((p, i) => {
      const publication = cameraPublications[i];
      if (publication && !cameraDesired[i]) {
        liveKeys.add(
          this.applyCameraSubscription(
            publication as unknown as SubscribablePublication,
            p.identity,
            false,
          ),
        );
      }
    });
    participants.forEach((p, i) => {
      const publication = cameraPublications[i];
      if (publication && cameraDesired[i]) {
        liveKeys.add(
          this.applyCameraSubscription(
            publication as unknown as SubscribablePublication,
            p.identity,
            true,
          ),
        );
      }
    });
    for (const p of participants) {
      for (const source of [
        this.lk.Track.Source.Microphone,
        this.lk.Track.Source.ScreenShare,
        this.lk.Track.Source.ScreenShareAudio,
      ]) {
        const publication = p.getTrackPublication(source);
        if (publication) {
          liveKeys.add(
            this.applyCameraSubscription(
              publication as unknown as SubscribablePublication,
              p.identity,
              true,
            ),
          );
        }
      }
    }
    // Forget publications that are gone (peer left, camera unpublished):
    // a stale entry must never resurrect a subscription for a later
    // publication that happens to reuse the key.
    for (const key of [...this.desiredSubscribed.keys()]) {
      if (!liveKeys.has(key)) this.desiredSubscribed.delete(key);
    }
    const peers: CallPeerSnapshot[] = participants.map((p, i) => {
      const publication = cameraPublications[i];
      return {
        identity: p.identity,
        name: p.name || p.identity,
        camera: cameraDesired[i] ? this.subscribedVideo(publication) : null,
        cameraOn: cameraOnOf(i),
        micMuted: !p.isMicrophoneEnabled,
      };
    });
    this.lastVisibility = {
      paused: this.camerasPaused,
      visibleIdentities: participants
        .filter((p, i) => cameraOnOf(i) && visibleIds.has(p.identity))
        .map((p) => p.identity),
      hiddenIdentities: participants
        .filter((_, i) => cameraOnOf(i) && !visibleIds.has(participants[i].identity))
        .map((p) => p.identity),
      offIdentities: participants
        .filter((_, i) => !cameraOnOf(i))
        .map((p) => p.identity),
      decisions: participants.map((p, i) => ({
        identity: p.identity,
        cameraOn: cameraOnOf(i),
        subscribed: cameraOnOf(i) && visibleIds.has(p.identity),
      })),
    };
    this.handler?.({ type: "peers", peers });
    this.handler?.({ type: "selfCamera", video: this.localCamera() });
    this.handler?.({ type: "screen", screen: this.screenShare() });
    const devices = this.localDeviceState();
    this.handler?.({ type: "localDevices", camera: devices.camera, sharing: devices.sharing });
    const micTrack = this.localMicrophoneTrack();
    this.handler?.({
      type: "localMic",
      track: micTrack,
      enabled: micTrack !== null && this.room.localParticipant.isMicrophoneEnabled,
    });
  };

  /**
   * The local camera / screen-share state from the actual publications
   * (V2-3B.1 media controls): a publication counts only while its video
   * track is present, unmuted and (when it exposes one) backed by a live,
   * unmuted MediaStreamTrack — so a share the browser stops itself (track
   * muted/ended/unpublished, all of which refresh) reads as off here.
   */
  private localDeviceState(): { camera: boolean; sharing: boolean } {
    const live = (source: string): boolean => {
      const publication = this.room.localParticipant.getTrackPublication(source as Track.Source);
      const track = publication?.track;
      if (!track || publication.isMuted) return false;
      if (track.kind !== this.lk.Track.Kind.Video) return false;
      const mediaStreamTrack = (track as { mediaStreamTrack?: MediaStreamTrack }).mediaStreamTrack;
      if (mediaStreamTrack && (mediaStreamTrack.readyState !== "live" || mediaStreamTrack.muted)) {
        return false;
      }
      return true;
    };
    return {
      camera: live(this.lk.Track.Source.Camera),
      sharing: live(this.lk.Track.Source.ScreenShare),
    };
  }

  private videoFor(track: Track): LiveKitVideo {
    let video = this.videos.get(track);
    if (!video) {
      video = new LiveKitVideo(track);
      this.videos.set(track, video);
    }
    return video;
  }

  private subscribedVideo(publication: TrackPublication | undefined): LiveKitVideo | null {
    const track = publication?.isSubscribed === true ? publication.track : undefined;
    if (!track || track.kind !== this.lk.Track.Kind.Video) return null;
    return this.videoFor(track);
  }

  private localCamera(): CallVideo | null {
    return this.subscribedVideo(
      this.room.localParticipant.getTrackPublication(this.lk.Track.Source.Camera),
    );
  }

  private screenShare(): ScreenShareSnapshot | null {
    for (const p of this.room.remoteParticipants.values()) {
      const video = this.subscribedVideo(
        p.getTrackPublication(this.lk.Track.Source.ScreenShare),
      );
      if (video) return { from: p.identity, fromName: p.name || p.identity, video };
    }
    const local = this.subscribedVideo(
      this.room.localParticipant.getTrackPublication(this.lk.Track.Source.ScreenShare),
    );
    if (local) {
      const me = this.room.localParticipant;
      return { from: me.identity, fromName: me.name || me.identity, video: local };
    }
    return null;
  }

  private playAudio(track: Track): void {
    if (!this.audioBox) {
      this.audioBox = document.createElement("div");
      this.audioBox.style.display = "none";
      this.audioBox.setAttribute("aria-hidden", "true");
      document.body.appendChild(this.audioBox);
    }
    const el = track.attach();
    this.audioBox.appendChild(el);
    this.audioElements.set(track, [...(this.audioElements.get(track) ?? []), el]);
  }

  private dropAudio(track: Track): void {
    for (const el of this.audioElements.get(track) ?? []) el.remove();
    this.audioElements.delete(track);
  }
}

/** The rejection a cancelled pending join surfaces as (never a live room). */
function joinCancelledError(): Error {
  const err = new Error("join cancelled");
  err.name = "AbortError";
  return err;
}

/**
 * Connects a real LiveKit room. v2 never captures devices on connect: the
 * store enables the microphone explicitly afterwards, so a denial joins
 * listen-only instead of failing the join.
 *
 * Selective subscription from connect (V2-3B.1 lead correction):
 * `autoSubscribe: false`, so joining a full room never requests every
 * camera and then un-requests the excess in the first refresh (the
 * startup burst). The adapter's refresh — wired before connect and run
 * again when the store registers — then explicitly requests exactly:
 * every remote microphone and screen-share publication (existing at
 * join and late alike, preserving prior auto-subscribe behaviour) and
 * only the visible-set remote cameras. Excess cameras are never
 * requested in the first place.
 *
 * Cancellation (V2-3B.1 lead-review follow-up): the store's `signal` aborts
 * a pending join at either wait. Before the lazy SDK import lands there is
 * no room to connect; once wired, an abort disconnects the pending SDK room
 * immediately (listeners and audio elements cleaned via `disconnect()`), so
 * a cancelled/timed-out/zoned-away attempt cannot finish connecting — and
 * attaching restarted audio — alongside the retry that reuses the same
 * user identity. A connect that rejects for any reason gets the same
 * cleanup before the error propagates.
 */
export const createLiveRoom: RoomFactory = async (url, token, signal) => {
  const lk = await sdk();
  if (signal?.aborted) throw joinCancelledError();
  const room = new lk.Room();
  // The session id comes from our own token's metadata claim, read before
  // connect: `room.getSid()` identifies the LiveKit media room instead
  // (async, server-assigned) and can outlive the logical meeting, and
  // participant metadata propagation is not needed to decide the key.
  const call = new LiveCallRoom(room, lk, sessionIdFromToken(token));
  call.wire();
  const onAbort = (): void => {
    void call.disconnect().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    await room.connect(url, token, { autoSubscribe: false });
  } catch (err) {
    signal?.removeEventListener("abort", onAbort);
    await call.disconnect().catch(() => undefined);
    throw err;
  }
  signal?.removeEventListener("abort", onAbort);
  if (signal?.aborted) {
    // The connect resolved anyway (e.g. disconnect raced it): tear the room
    // down instead of handing the store a call it has already abandoned.
    await call.disconnect().catch(() => undefined);
    throw joinCancelledError();
  }
  return call;
};
