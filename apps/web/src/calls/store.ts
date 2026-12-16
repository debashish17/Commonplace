import { create } from "zustand";
import type { Status } from "@office/shared";
import { api } from "../api/index.js";
import { useRecords } from "../api/records.js";
import { netSend } from "../net/connection.js";
import { useNet } from "../net/store.js";
import { useMe } from "../office/me.js";
import {
  assembleTranscript,
  clearCaptionSession,
  clearCaptions,
  createCaptionRecognizer,
  END_FLUSH_TIMEOUT_MS,
  endMeeting,
  finalSegments,
  flushPendingCaptions,
  pendingFinalPayloads,
  setCaptionSessionContext,
  subscribeCallEndRequest,
  subscribeCallSession,
  useCaptions,
  NO_AUDIO_TRACK,
  RECOGNIZER_UNSUPPORTED,
  TRACK_BINDING_UNSUPPORTED,
  type CaptionListener,
  type CaptionRecognizer,
} from "./captions/index.js";
import {
  captureRecoveryBinding,
  composeRecoveryText,
  currentRecoverySelfName,
  preserveRecovery,
  useRecoveries,
} from "./recovery.js";
import { createLiveRoom } from "./liveRoom.js";
import { MockRoom, type MockPeerOptions } from "./mockRoom.js";
import type {
  CallPeerSnapshot,
  CallRoom,
  CallRoomEvent,
  CallVideo,
  RoomFactory,
  ScreenShareSnapshot,
} from "./room.js";
import { fetchCallToken, type TokenFetchDeps } from "./tokens.js";
import { isCallableZone } from "./zones.js";
import {
  clampCameraPage,
  pageWindow,
  VISIBLE_REMOTE_CAMERA_LIMIT,
  wrapCameraPage,
} from "./cameraVisibility.js";
import type { CameraVisibilityState } from "./room.js";

export { VISIBLE_REMOTE_CAMERA_LIMIT };

export type CallPhase = "idle" | "prompt" | "joining" | "live" | "unavailable";

/**
 * The local transcription state (V2-3B.1): "off" = no consent given (or
 * withdrawn); "on" = consent held and capture live (or suspended by a mute,
 * shown paused by the panel via mic state); "paused" = consent held but the
 * engine stopped by the user, a mute, or a lost track — resume requires an
 * explicit click, never an automatic restart; "unavailable" = an attempt
 * failed closed with a visible reason.
 */
export type TranscriptionState = "off" | "on" | "paused" | "unavailable";

/** Every token or connection failure maps to this one notice. */
export const CALLS_UNAVAILABLE = "Calls unavailable";
/**
 * Join recovery (V2-3B.1): a stalled token fetch or room connection stops at
 * its bound instead of stranding the user on "Joining…", and the failure
 * panel offers Try again back to the explicit join choice in the same room.
 */
export const JOIN_TOKEN_TIMEOUT_MS = 10_000;
export const JOIN_ROOM_TIMEOUT_MS = 15_000;
export const JOIN_TIMEOUT_NOTICE =
  "Joining timed out — the call took too long to connect. You haven't joined and your " +
  "microphone wasn't published. Try again to choose how to join.";
/** Shown on the returned join prompt after the user cancels a pending join. */
export const JOIN_CANCELLED_NOTICE =
  "Join cancelled. Nothing was published — choose how to join when you're ready.";
/** A failed microphone enable never blocks the call: the user listens only. */
export const LISTEN_ONLY_NOTICE = "Microphone unavailable — you're listening only.";
/** Track binding could not be established: fail closed, call stays usable. */
export const TRANSCRIPTION_UNAVAILABLE_NOTICE =
  "Live transcription can't use your microphone track in this browser, so captions are off. " +
  "The call still works — you can paste a transcript instead.";
/** No live microphone track to bind to right now. */
export const NO_MIC_TRACK_NOTICE =
  "No live microphone track is available for transcription, so captions are off.";
/** The browser denied speech recognition. */
export const TRANSCRIPTION_DENIED_NOTICE =
  "The browser denied speech recognition, so captions are off. The call still works.";
/** The server closed/drained this call session: capture stops at once (V2-3B.2). */
export const LIVE_SESSION_ENDED_NOTICE =
  "This live meeting session has ended, so transcription stopped. You can resume it explicitly if a new session starts.";
/**
 * Another participant is ending this meeting (V2-3B.3): the server
 * announced `drained` while it collects the final captions before the
 * authoritative snapshot. Shown to every other participant, not only
 * the one who pressed End.
 */
export const MEETING_ENDING_NOTICE =
  "This meeting is ending — final captions are being collected, then it will be saved for review.";
/**
 * The meeting was ended and saved by another participant (V2-3B.3):
 * the proposals are in the approvals drawer with their cited speaker
 * evidence; nothing changes until a reviewer approves.
 */
export const MEETING_SAVED_NOTICE =
  "Meeting saved. Open Approvals to review the proposed changes with their speaker evidence — nothing changes until someone approves.";
/* END_FLUSH_UNCONFIRMED_NOTICE lives in captions/endMeeting.ts (leaf
 * module, so the transcript panel can import it without a cycle). */

export interface CallsState {
  phase: CallPhase;
  /** The zone of the current call or attempt (null when idle). */
  zoneId: string | null;
  notice: string | null;
  listenOnly: boolean;
  micOn: boolean;
  camOn: boolean;
  sharing: boolean;
  /** A camera toggle is awaiting device consent (V2-3B.1): duplicates are refused. */
  camPending: boolean;
  /** A screen-share toggle is awaiting the browser picker (V2-3B.1). */
  sharePending: boolean;
  selfCamera: CallVideo | null;
  peers: CallPeerSnapshot[];
  screen: ScreenShareSnapshot | null;
  /** The LiveKit identity of the local participant (null when idle). */
  localIdentity: string | null;
  /**
   * The server-issued logical call session id from the join token (null
   * when idle or the token carried none). Every end path for this call
   * posts it as the meeting idempotency key; leaving alone posts nothing.
   */
  sessionId: string | null;
  /**
   * Monotonic call-instance generation, bumped at every live join and
   * preserved across idle resets (deliberately not part of IDLE). Explicit
   * End handlers snapshot it before awaiting and fence their UI effects
   * (clear captions, leave, notices, onMeeting) to it, so a delayed result
   * from a previous call — including a same-zone re-entry with a null or
   * reused session id — can never mutate the current call.
   */
  callGeneration: number;
  /** Local transcription state; off until the user explicitly opts in. */
  transcription: TranscriptionState;
  transcriptionNotice: string | null;
  /**
   * The server closed this call's session after a saved meeting
   * (V2-3B.3): the call panel offers direct review access. Reset with
   * every call (part of IDLE) — no state crosses rooms.
   */
  meetingEnded: boolean;
  /**
   * Session id of the meeting that just saved under this call
   * (V2-3B.3 lead correction): lets the review action target THAT
   * meeting (resolved via its clientRequestId) instead of whichever
   * meeting is newest. Reset with every call (part of IDLE).
   */
  endedSessionId: string | null;
  /**
   * Remote-camera paging (V2-3B.1): index into the camera-on peers of the
   * page currently delivered (VISIBLE_REMOTE_CAMERA_LIMIT at a time).
   * Reset with every call (part of IDLE) — no state crosses rooms.
   */
  cameraPage: number;
  /** The page is hidden (document hidden): remote camera delivery pauses. */
  pageHidden: boolean;
  collapsed: boolean;
  /**
   * The zone the user left or dismissed the call in: no auto-rejoin until the
   * avatar leaves and returns.
   */
  suppressedZone: string | null;
  setCollapsed(collapsed: boolean): void;
  /** Browses the delivered remote cameras by one page (wraps at both ends). */
  browseCameras(direction: 1 | -1): void;
  /** Hides "Calls unavailable" or the join prompt for this visit (re-entry retries). */
  dismiss(): void;
  /** Explicit join choice from the prompt: publish the mic, or listen only. */
  chooseJoin(choice: "microphone" | "listen-only"): void;
  /**
   * Cancels a pending join (token wait, room connect, or microphone
   * permission) and returns to the explicit choice in the same room without
   * suppressing a later re-entry. Late completions are fenced and cleaned
   * up; nothing is published, transcribed or rejoined after exit.
   */
  cancelJoin(): void;
  /**
   * Try again after a failed or timed-out join: back to the explicit
   * microphone / listen-only choice in the same room. Never re-joins by
   * itself — the next attempt needs its own explicit choice click.
   */
  retryJoin(): void;
  /** Explicit local opt-in: start captioning your own microphone speech. */
  startTranscription(): void;
  /** Stop the engine but keep consent; resume needs a fresh explicit click. */
  pauseTranscription(): void;
  /** Restart capture after a pause (explicit click only). */
  resumeTranscription(): void;
  /** Withdraw consent: stop capture; it never auto-restarts afterwards. */
  stopTranscription(): void;
  /**
   * End-of-meeting capture drain (V2-3B.3): stop new capture locally,
   * then flush this session's pending finals and wait (bounded) for
   * their acks before the caller posts the end. Resolves with the
   * unacked remainder at the bound; never throws.
   */
  drainCaptionsForEnd(): Promise<{ remaining: number }>;
  toggleMute(): Promise<void>;
  toggleCamera(): Promise<void>;
  toggleShare(): Promise<void>;
  /** Explicitly stops the local screen share (no-op when not sharing). */
  stopSharing(): Promise<void>;
  /** Leaves the call without leaving the room (re-entry rejoins). */
  leaveCall(): void;
}

const IDLE: Pick<
  CallsState,
  | "phase"
  | "zoneId"
  | "notice"
  | "listenOnly"
  | "micOn"
  | "camOn"
  | "sharing"
  | "camPending"
  | "sharePending"
  | "selfCamera"
  | "peers"
  | "screen"
  | "localIdentity"
  | "sessionId"
  | "transcription"
  | "transcriptionNotice"
  | "cameraPage"
  | "meetingEnded"
  | "endedSessionId"
> = {
  phase: "idle",
  zoneId: null,
  notice: null,
  listenOnly: false,
  micOn: false,
  camOn: false,
  sharing: false,
  camPending: false,
  sharePending: false,
  selfCamera: null,
  peers: [],
  screen: null,
  localIdentity: null,
  sessionId: null,
  transcription: "off",
  transcriptionNotice: null,
  cameraPage: 0,
  meetingEnded: false,
  endedSessionId: null,
};

/** How the store builds the speech recognizer (tests inject a double). */
export type RecognizerFactory = (
  onSegment: CaptionListener,
  onError: (code: string) => void,
) => CaptionRecognizer;

const defaultRecognizerFactory: RecognizerFactory = (onSegment, onError) =>
  createCaptionRecognizer(onSegment, { onError });

export const useCalls = create<CallsState>()((set, get) => ({
  ...IDLE,
  callGeneration: 0,
  collapsed: false,
  pageHidden: false,
  suppressedZone: null,
  setCollapsed: (collapsed) => {
    set({ collapsed });
    // Collapsing pauses remote camera delivery at the adapter; expanding
    // restores the same visible set (V2-3B.1). Audio/screen are untouched.
    syncCameraVisibility();
  },
  browseCameras: (direction) => {
    const state = get();
    const cameraOnCount = state.peers.filter((p) => p.cameraOn).length;
    const page = wrapCameraPage(state.cameraPage, direction, cameraOnCount);
    if (page !== state.cameraPage) set({ cameraPage: page });
    syncCameraVisibility();
  },
  dismiss: () => {
    const phase = get().phase;
    if (phase !== "unavailable" && phase !== "prompt") return;
    set({ ...IDLE, suppressedZone: get().zoneId, collapsed: get().collapsed });
  },
  chooseJoin: (choice) => {
    const state = get();
    if (state.phase !== "prompt" || !state.zoneId) return;
    void joinCall(state.zoneId, { microphone: choice === "microphone" });
  },
  cancelJoin: () => cancelJoin(),
  retryJoin: () => retryJoin(),
  startTranscription: () => startCapture(),
  pauseTranscription: () => {
    if (get().transcription !== "on") return;
    disposeRecognizer();
    set({ transcription: "paused", transcriptionNotice: null });
  },
  resumeTranscription: () => {
    if (get().transcription !== "paused") return;
    startCapture();
  },
  stopTranscription: () => {
    disposeRecognizer();
    set({ transcription: "off", transcriptionNotice: null });
  },
  drainCaptionsForEnd: () => drainCaptionsForEnd(),
  toggleMute: () => toggleMute(),
  toggleCamera: () => toggleCamera(),
  toggleShare: () => toggleShare(),
  stopSharing: () => stopSharing(),
  leaveCall: () => {
    const { zoneId } = get();
    cancelCall();
    set({ suppressedZone: zoneId });
  },
}));

// --- module state (never rendered) -------------------------------------------

let roomFactory: RoomFactory = createLiveRoom;
/**
 * Whether zone entry joins immediately. True only for test/DEV mock rooms
 * (the retained test-only mock flow); the real LiveKit path prompts first so
 * walking into a room never silently publishes a microphone (V2-3B.1).
 */
let explicitJoin = true;
let recognizerFactory: RecognizerFactory = defaultRecognizerFactory;
let tokenDeps: TokenFetchDeps = {};
/** Bounds for the two waits a join can stall on (V2-3B.1); tests shorten them. */
let joinTimeouts = { tokenMs: JOIN_TOKEN_TIMEOUT_MS, roomMs: JOIN_ROOM_TIMEOUT_MS };

/** Tests shorten the join bounds; the product defaults above are restored on reset. */
export function setJoinTimeoutsForTests(patch: Partial<typeof joinTimeouts>): void {
  if (patch.tokenMs !== undefined && Number.isFinite(patch.tokenMs) && patch.tokenMs > 0) {
    joinTimeouts.tokenMs = patch.tokenMs;
  }
  if (patch.roomMs !== undefined && Number.isFinite(patch.roomMs) && patch.roomMs > 0) {
    joinTimeouts.roomMs = patch.roomMs;
  }
}

/** A bounded join wait elapsed before the underlying promise settled. */
class JoinTimeoutError extends Error {
  constructor() {
    super("join timed out");
    this.name = "JoinTimeoutError";
  }
}

/**
 * Races `promise` against `ms`. When the timeout wins, a late resolution is
 * handed to `onLate` (the room-connect path disconnects that stale room)
 * and the caller sees a `JoinTimeoutError`; the generation fence in the
 * caller additionally stops any stale continuation from touching newer
 * state. Late rejections are always handled here, never unhandled.
 */
function bounded<T>(
  promise: Promise<T>,
  ms: number,
  onLate: (value: T) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      promise.then(onLate, () => undefined).catch(() => undefined);
      reject(new JoinTimeoutError());
    }, ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
let watcherStarted = false;
/**
 * The last visibility sync sent to the active room (V2-3B.1), keyed by room
 * so a new room always receives its own first sync: the adapter answers a
 * sync with a fresh peers event, whose handler would sync again — this
 * cache (set before the call) makes that second sync a no-op. Cleared on
 * every call exit so no visibility state crosses rooms.
 */
let lastCameraSync: { room: CallRoom; key: string } | null = null;
/** The registered page-visibility listener (removed by test resets). */
let pageVisibilityListener: (() => void) | null = null;

/**
 * Tells the active room which remote cameras to deliver (V2-3B.1): the
 * current page window while expanded and visible, or a full pause while
 * the panel is collapsed or the page is hidden. Enforced by the adapter's
 * subscriptions, not by the panel hiding tiles. No-op without a live room.
 */
function syncCameraVisibility(): void {
  const room = activeRoom;
  const state = useCalls.getState();
  if (!room || state.phase !== "live") return;
  const paused = state.collapsed || state.pageHidden;
  const cameraOnIds = state.peers.filter((p) => p.cameraOn).map((p) => p.identity);
  const page = clampCameraPage(state.cameraPage, cameraOnIds.length);
  const visible = paused ? [] : pageWindow(cameraOnIds, page);
  const key = paused ? "paused" : visible.join(",");
  if (lastCameraSync?.room === room && lastCameraSync.key === key) return;
  lastCameraSync = { room, key };
  room.setCameraVisibility(visible, paused);
}

/** Forgets the last sync (call exit / room change): next room syncs afresh. */
function forgetCameraSync(): void {
  lastCameraSync = null;
}

function handleVisibilityChange(): void {
  const hidden =
    typeof document !== "undefined" &&
    (document.hidden === true || document.visibilityState === "hidden");
  if (useCalls.getState().pageHidden === hidden) return;
  useCalls.setState({ pageHidden: hidden });
  syncCameraVisibility();
}

function ensurePageVisibilityListener(): void {
  if (pageVisibilityListener || typeof document === "undefined") return;
  pageVisibilityListener = handleVisibilityChange;
  document.addEventListener("visibilitychange", pageVisibilityListener);
  handleVisibilityChange();
}
/** Counts join attempts; a stale continuation (leave before resolve) exits quietly. */
let generation = 0;
let activeRoom: CallRoom | null = null;
/**
 * The pending join attempt's abort signal (V2-3B.1 lead-review follow-up):
 * passed to the room factory so cancel/timeout/zone-change disconnects a
 * still-connecting SDK room promptly instead of letting it resolve into a
 * later retry. Null once the room is live (disconnect then owns cleanup).
 */
let activeJoinController: AbortController | null = null;
/** Our speech recognizer while capturing; null unless transcription is on/paused. */
let activeRecognizer: CaptionRecognizer | null = null;
/** The track the live recognizer is bound to (fences stale segments). */
let activeTrack: MediaStreamTrack | null = null;
/** Fences capture callbacks: bumped whenever capture stops or rebinds. */
let captureGeneration = 0;
let trackCleanup: (() => void) | null = null;
let lastZone: string | null = null;
/** The self status to restore when the call ends (null when none was set). */
let restoreStatus: Status | null = null;

// --- DEV/test transcription double (controlled recognizer) --------------------

let debugStarts = 0;
let debugStops = 0;
let debugListener: CaptionListener | null = null;
/**
 * Monotonic sent-segment counters (V2-3B.1 second-speaker trace): every
 * segment the capture listener hands to `netSend.caption`, by finality, for
 * the page's lifetime — including empty results the sender then drops (see
 * `acceptedSendCounts` in captions/sender.ts for server-bound segments).
 * Fenced segments (mute/stop/leave) never reach the listener body, so they
 * never count — mute exclusion is provable by deltas. Counts only — never text.
 */
let sentInterim = 0;
let sentFinal = 0;
/**
 * The armed DEV picker gate (see `debugGateNextMedia` at the bottom): the
 * next camera/share enable on the active mock room waits on it.
 */
let mediaGate: { promise: Promise<void>; release: () => void } | null = null;

/** Snapshot of the monotonic sent-segment counters (see above). */
export function debugSentCaptionCounts(): { sentInterim: number; sentFinal: number } {
  return { sentInterim, sentFinal };
}

export function setRecognizerFactory(factory: RecognizerFactory | null): void {
  recognizerFactory = factory ?? defaultRecognizerFactory;
}

/**
 * Arms a controlled recognizer double (DEV-only `__callsDebug` and tests):
 * records starts/stops and lets the harness emit segments through the exact
 * store listener, so fencing after mute/stop/leave is provable without a
 * browser speech service.
 */
export function useTranscriptionDouble(): void {
  setRecognizerFactory((onSegment) => {
    debugListener = onSegment;
    return {
      supported: true,
      start: () => {
        debugStarts += 1;
      },
      stop: () => {
        debugStops += 1;
      },
    };
  });
}

export function debugEmitCaption(text: string, final: boolean): void {
  debugListener?.(text, final);
}

export function debugRecognitionState(): { starts: number; stops: number } {
  return { starts: debugStarts, stops: debugStops };
}

/** Tests and the DEV-only `__callsDebug` mock arm a different room factory. */
export function setRoomFactory(factory: RoomFactory, options?: { explicitJoin?: boolean }): void {
  roomFactory = factory;
  explicitJoin = options?.explicitJoin ?? factory === createLiveRoom;
}

/** Tests inject a stubbed token fetch; the app always uses the real one. */
export function setTokenDeps(deps: TokenFetchDeps): void {
  tokenDeps = deps;
}

/** The avatar's zone from the net store, or null when it cannot be in a call. */
function selfZone(): string | null {
  const net = useNet.getState();
  if ((net.status !== "online" && net.status !== "reconnecting") || !net.selfId) return null;
  return net.players[net.selfId]?.zoneId ?? null;
}

function sendStatus(status: Status): void {
  useNet.getState().send.status(status);
}

/** Restores the pre-call status, unless the user changed it mid-call. */
function restorePreviousStatus(): void {
  if (restoreStatus === null) return;
  const next = restoreStatus;
  restoreStatus = null;
  const net = useNet.getState();
  const self = net.selfId ? net.players[net.selfId] : undefined;
  if (self?.status === "in_meeting") sendStatus(next);
}

// --- capture lifecycle ---------------------------------------------------------

/** Unsubscribe for the call-session watcher (registered once, see startCallWatcher). */
let callSessionUnsub: (() => void) | null = null;
/** Unsubscribe for the end-confirmation watcher (V2-3B.3 completion). */
let callEndRequestUnsub: (() => void) | null = null;

/**
 * Sync the caption sender's durable context (V2-3B.2): the effective
 * session id (explicit token response preferred, token metadata
 * fallback) plus the bound track id when capture binds one. Without a
 * session the sender falls back to exact legacy payloads.
 */
function syncCaptionContext(trackId?: string | null): void {
  const sessionId = useCalls.getState().sessionId;
  if (!sessionId) {
    setCaptionSessionContext(null);
    return;
  }
  setCaptionSessionContext({
    sessionId,
    ...(trackId ? { trackId } : {}),
  });
}

function clearCaptionContext(): void {
  setCaptionSessionContext(null);
  clearCaptionSession();
}

/**
 * End-of-meeting drain (V2-3B.3): stop new capture first (the same
 * local stop both explicit End controls used), then flush this
 * session's pending finals and wait, bounded, for their post-commit
 * acks. The caller posts the end only after this resolves, so pending
 * finals captured just before End are in the server's authoritative
 * snapshot instead of racing it. Never throws.
 */
/** Tests shorten the end-flush bound; the product default is restored on reset. */
let endFlushTimeoutMs = END_FLUSH_TIMEOUT_MS;

export function setEndFlushTimeoutForTests(timeoutMs: number): void {
  if (Number.isFinite(timeoutMs) && timeoutMs >= 0) endFlushTimeoutMs = timeoutMs;
}

async function drainCaptionsForEnd(): Promise<{ remaining: number }> {
  const sessionId = useCalls.getState().sessionId;
  disposeRecognizer();
  const state = useCalls.getState();
  if (state.transcription === "on" || state.transcription === "paused") {
    useCalls.setState({ transcription: "off", transcriptionNotice: null });
  }
  const { remaining } = await flushPendingCaptions(
    sessionId ? { sessionId, timeoutMs: endFlushTimeoutMs } : { timeoutMs: endFlushTimeoutMs },
  ).catch(() => ({
    // A flush exception can never mean "all confirmed" (lead
    // correction): fall back to the still-pending count for this
    // session so the caller refuses to post a partial copy.
    flushed: 0,
    remaining: pendingFinalPayloads(sessionId).length,
  }));
  return { remaining };
}

/**
 * Peer drain for an ending this participant did not start
 * (V2-3B.3 completion): snapshot origin-bound recovery data FIRST
 * (binding, this session's finals, pending payloads, self name),
 * then flush pending finals. Unresolved delivery parks the snapshot
 * copy for explicit review. Used by both the `drained` announcement
 * and the scoped `call_end_request` — the caller then confirms
 * ready/unresolved back to the server from the returned count.
 * Never throws.
 */
async function flushPeerPendingDrain(
  zoneId: string,
  sessionId: string,
): Promise<{ remaining: number }> {
  const binding = captureRecoveryBinding(
    zoneId,
    sessionId,
    useCaptions.getState().finalsOmitted,
  );
  const scopedFinals = finalSegments().filter(
    (f) => f.sessionId === undefined || f.sessionId === sessionId,
  );
  const pendingSnapshot = pendingFinalPayloads(sessionId);
  const selfName = currentRecoverySelfName();
  const parkUnresolved = (): void => {
    const text = composeRecoveryText(scopedFinals, pendingSnapshot, selfName);
    if (text.trim().length > 0) preserveRecovery(binding, text);
  };
  try {
    const { remaining } = await flushPendingCaptions({
      sessionId,
      timeoutMs: endFlushTimeoutMs,
    });
    if (remaining > 0) parkUnresolved();
    return { remaining };
  } catch {
    parkUnresolved();
    return { remaining: pendingSnapshot.length };
  }
}

function disposeRecognizer(): void {
  captureGeneration += 1;
  if (trackCleanup) {
    try {
      trackCleanup();
    } catch {
      // Listener removal is best-effort; generation fencing still applies.
    }
    trackCleanup = null;
  }
  activeTrack = null;
  if (activeRecognizer) {
    try {
      activeRecognizer.stop();
    } catch {
      // Already stopped.
    }
    activeRecognizer = null;
  }
}

function watchTrack(track: MediaStreamTrack, gen: number): void {
  const target = track as MediaStreamTrack & {
    addEventListener?: MediaStreamTrack["addEventListener"];
    removeEventListener?: MediaStreamTrack["removeEventListener"];
  };
  if (typeof target.addEventListener !== "function") return;
  const lost = (): void => {
    if (gen !== captureGeneration) return;
    disposeRecognizer();
    const state = useCalls.getState();
    if (state.phase === "live" && state.transcription === "on") {
      useCalls.setState({ transcription: "paused", transcriptionNotice: NO_MIC_TRACK_NOTICE });
    }
  };
  target.addEventListener("ended", lost);
  target.addEventListener("mute", lost);
  trackCleanup = () => {
    try {
      target.removeEventListener?.("ended", lost);
      target.removeEventListener?.("mute", lost);
    } catch {
      // Best-effort.
    }
  };
}

function handleRecognitionError(code: string): void {
  disposeRecognizer();
  const notice =
    code === "not-allowed" || code === "service-not-allowed"
      ? TRANSCRIPTION_DENIED_NOTICE
      : code === NO_AUDIO_TRACK
        ? NO_MIC_TRACK_NOTICE
        : code === TRACK_BINDING_UNSUPPORTED || code === RECOGNIZER_UNSUPPORTED
          ? TRANSCRIPTION_UNAVAILABLE_NOTICE
          : `Live transcription stopped (${code}), so captions are off. The call still works.`;
  useCalls.setState({ transcription: "unavailable", transcriptionNotice: notice });
}

/**
 * Starts (or restarts) capture on the room's current microphone track. Fails
 * closed: no live enabled track, an unsupported recognizer, or a denied
 * recognition all leave transcription off with a visible notice while the
 * call stays usable. The segment listener is fenced by generation, call
 * phase and transcription state, so late events from a stopped or replaced
 * recognizer can never reach the successor call.
 */
function startCapture(force = false): void {
  const room = activeRoom;
  const state = useCalls.getState();
  if (!room || state.phase !== "live" || (state.transcription === "on" && !force)) return;
  if (!state.micOn || state.listenOnly) {
    useCalls.setState({ transcription: "unavailable", transcriptionNotice: NO_MIC_TRACK_NOTICE });
    return;
  }
  const track = room.localMicrophoneTrack();
  if (!track || track.kind !== "audio" || track.readyState !== "live") {
    useCalls.setState({ transcription: "unavailable", transcriptionNotice: NO_MIC_TRACK_NOTICE });
    return;
  }
  disposeRecognizer();
  const gen = captureGeneration;
  const recognizer = recognizerFactory(
    (text, final) => {
      if (gen !== captureGeneration) return;
      const now = useCalls.getState();
      if (now.phase !== "live" || now.transcription !== "on") return;
      if (final) sentFinal += 1;
      else sentInterim += 1;
      netSend.caption(text, final);
    },
    (code) => {
      if (gen !== captureGeneration) return;
      handleRecognitionError(code);
    },
  );
  activeRecognizer = recognizer;
  if (!recognizer.supported) {
    disposeRecognizer();
    useCalls.setState({
      transcription: "unavailable",
      transcriptionNotice: TRANSCRIPTION_UNAVAILABLE_NOTICE,
    });
    return;
  }
  // Scoped durable sends bind to this exact track (V2-3B.2).
  syncCaptionContext(track.id);
  recognizer.start(track);
  if (gen !== captureGeneration) return; // fenced during start (error/teardown)
  activeTrack = track;
  watchTrack(track, gen);
  useCalls.setState({ transcription: "on", transcriptionNotice: null });
}

/** Aborts the pending join's factory signal, if any (idempotent). */
function abortActiveJoin(): void {
  const controller = activeJoinController;
  activeJoinController = null;
  if (controller && !controller.signal.aborted) controller.abort();
}

/**
 * Ends any call or attempt silently (the notice, if any, is cleared too).
 * `restore` is false only for a room-to-room walk, where the pre-call status
 * carries over to the next join instead of being restored and recaptured.
 */
function cancelCall(restore = true): void {
  generation += 1;
  abortActiveJoin();
  forgetCameraSync();
  disposeRecognizer();
  // Last-person-out flush (V2-3B.3): decide before anything is cleared.
  // If this leave ends the shared session, resend its pending finals
  // NOW — synchronously, before the leave revokes admission and the
  // caption context clears — and post the end only after their acks
  // settle (bounded). With nothing pending the flush resolves at once
  // and the post stays prompt, exactly as before.
  const departingEarly = useCalls.getState();
  const willPostLastOut =
    departingEarly.phase === "live" &&
    departingEarly.zoneId !== null &&
    departingEarly.peers.length === 0 &&
    finalSegments().length > 0;
  // Snapshot the pending count BEFORE the flush (and before the
  // context clear below): if the flush ever throws, the fallback
  // remaining is that count — never a false zero (lead correction).
  const pendingBeforeFlush = willPostLastOut
    ? pendingFinalPayloads(departingEarly.sessionId).length
    : 0;
  const lastOutFlush: Promise<{ flushed: number; remaining: number }> | null = willPostLastOut
    ? flushPendingCaptions(
        departingEarly.sessionId
          ? { sessionId: departingEarly.sessionId, timeoutMs: endFlushTimeoutMs }
          : { timeoutMs: endFlushTimeoutMs },
      ).catch(() => ({ flushed: 0, remaining: pendingBeforeFlush }))
    : null;
  // Leaving the call (or switching rooms) revokes live admission for
  // this connection; participant history for saved records remains.
  const departing = useCalls.getState();
  if (departing.phase === "live" && departing.zoneId && departing.sessionId) {
    netSend.callLeave(departing.zoneId, departing.sessionId);
  }
  clearCaptionContext();
  // Last one out posts the transcript (P5-C R3): peers remaining means the meeting
  // continues. Silent when nothing was captured — leaving a quiet call must not nag.
  const leaving = useCalls.getState();
  const segments = [...finalSegments()];
  const omittedFinals = useCaptions.getState().finalsOmitted;
  clearCaptions();
  // Note: a zero-local-finals last-out does not post the session-only
  // sentinel here — after an explicit End the captions are already
  // cleared and this guard is what stops the leave reposting. The
  // sentinel path is for explicit End buttons only.
  if (leaving.phase === "live" && leaving.zoneId && leaving.peers.length === 0 && segments.length > 0) {
    const zoneId = leaving.zoneId;
    // Bind the recovery to this room/call/user at request time: walking on
    // to another room (or out entirely) must not re-file it under wherever
    // the user ends up when the delayed rejection lands.
    const binding = captureRecoveryBinding(zoneId, leaving.sessionId, omittedFinals);
    // Last-person-out is an end of the shared session, not a plain leave:
    // it presents the same session key as any participant's explicit end.
    // The post waits for the bounded pending-final flush started above.
    void (lastOutFlush ?? Promise.resolve({ flushed: 0, remaining: 0 }))
      .then((flush) => {
        // Unconfirmed delivery (lead correction): never post a partial
        // copy as the complete record. Park the snapshot under its
        // origin binding for explicit review instead — the meeting is
        // recoverable, and no partial meeting is silently saved.
        if (flush.remaining > 0) {
          const text = assembleTranscript(segments);
          if (text.trim().length > 0) preserveRecovery(binding, text);
          return null;
        }
        return endMeeting(
          { api, refetch: (kinds) => useRecords.getState().refetch(kinds) },
          { zoneId, segments, sessionId: leaving.sessionId },
        );
      })
      .then((result) => {
        // Live recovery: the server saved nothing (session unavailable or
        // capture incomplete) and this path has already left the call, so
        // park the attempted text in the recovery store under its origin
        // binding. The call panel shows it for explicit review while
        // idle — never in another room's paste box and never auto-submitted.
        if (result && "recoveryNotice" in result && result.recoveredTranscript) {
          preserveRecovery(binding, result.recoveredTranscript);
        }
      })
      .catch(() => {
        // The post failed outright (not the recoverable 409) after the
        // captions were cleared above: park the segments under the same
        // origin binding instead of losing them with the call. Explicit
        // review decides; nothing is auto-submitted.
        const text = assembleTranscript(segments);
        if (text.trim().length > 0) preserveRecovery(binding, text);
      });
  }
  const room = activeRoom;
  activeRoom = null;
  if (restore) restorePreviousStatus();
  if (room) void room.disconnect().catch(() => undefined);
  useCalls.setState({ ...IDLE, collapsed: useCalls.getState().collapsed });
}

function failJoin(gen: number, notice: string = CALLS_UNAVAILABLE): void {
  if (gen !== generation) return;
  // Fence every late completion of this attempt (a token or room that
  // settles after its timeout) before it can touch newer state.
  generation += 1;
  // Timeout (or terminal failure): abort the factory signal so a pending
  // SDK connect is disconnected now, not when it eventually resolves.
  abortActiveJoin();
  forgetCameraSync();
  disposeRecognizer();
  clearCaptionContext();
  const room = activeRoom;
  activeRoom = null;
  // A fresh join never sent a status, so this only clears; a carried-over
  // room-to-room status is restored, since no call is live now.
  restorePreviousStatus();
  if (room) void room.disconnect().catch(() => undefined);
  useCalls.setState({ phase: "unavailable", notice });
}

/**
 * Cancels a pending join and returns to the explicit choice in the same
 * room (V2-3B.1). The generation bump fences the token wait, the room
 * connection and a pending microphone permission alike: whichever settles
 * late finds its generation obsolete, disconnects its room and tracks, and
 * can neither publish a microphone, start transcription nor rejoin.
 * Suppression is deliberately untouched — retrying here needs no walk-out.
 */
function cancelJoin(): void {
  const state = useCalls.getState();
  if (state.phase !== "joining" || !state.zoneId) return;
  const zoneId = state.zoneId;
  generation += 1;
  abortActiveJoin();
  forgetCameraSync();
  disposeRecognizer();
  clearCaptionContext();
  const room = activeRoom;
  activeRoom = null;
  restorePreviousStatus();
  if (room) void room.disconnect().catch(() => undefined);
  useCalls.setState({
    ...IDLE,
    phase: "prompt",
    zoneId,
    notice: JOIN_CANCELLED_NOTICE,
    collapsed: false,
    suppressedZone: state.suppressedZone,
  });
}

/**
 * Try again from the unavailable panel: back to the explicit microphone /
 * listen-only choice in the same room (V2-3B.1). No token is fetched and
 * nothing joins until the user makes that choice — never a silent retry.
 */
function retryJoin(): void {
  const state = useCalls.getState();
  if (state.phase !== "unavailable" || !state.zoneId) return;
  generation += 1;
  abortActiveJoin();
  forgetCameraSync();
  disposeRecognizer();
  const room = activeRoom;
  activeRoom = null;
  if (room) void room.disconnect().catch(() => undefined);
  useCalls.setState({
    ...IDLE,
    phase: "prompt",
    zoneId: state.zoneId,
    collapsed: false,
    suppressedZone: state.suppressedZone,
  });
}

async function joinCall(zoneId: string, options: { microphone: boolean }): Promise<void> {
  const gen = generation + 1;
  generation = gen;
  // This attempt's cancellation signal: cancel/timeout/zone-change aborts
  // it, and the room factory disconnects a still-pending SDK connect.
  // Abort any orphaned predecessor first so its SDK room cannot linger.
  abortActiveJoin();
  const controller = new AbortController();
  activeJoinController = controller;
  disposeRecognizer();
  // A room-to-room walk carries the original pre-call status over: the
  // snapshot still shows "in_meeting" until the server echo arrives, so
  // recapturing here would strand the status on "in_meeting" at leave.
  if (restoreStatus === null) {
    const net = useNet.getState();
    restoreStatus = net.selfId ? (net.players[net.selfId]?.status ?? "available") : "available";
  }
  useCalls.setState({
    ...IDLE,
    phase: "joining",
    zoneId,
    collapsed: false,
    suppressedZone: useCalls.getState().suppressedZone,
  });

  // Both waits are bounded (V2-3B.1): a stall stops at its timeout with a
  // Try again path instead of stranding the user on "Joining…". The status
  // stays unrestored until a live join actually sends "in_meeting".
  let creds: Awaited<ReturnType<typeof fetchCallToken>>;
  try {
    creds = await bounded(fetchCallToken(zoneId, tokenDeps), joinTimeouts.tokenMs, () => undefined);
  } catch (err) {
    failJoin(gen, err instanceof JoinTimeoutError ? JOIN_TIMEOUT_NOTICE : CALLS_UNAVAILABLE);
    return;
  }
  if (gen !== generation) return;

  let room: CallRoom;
  const roomPromise = (async () => roomFactory(creds.url, creds.token, controller.signal))();
  try {
    // A room that connects after its timeout is disconnected on arrival:
    // it was never registered, so it cannot publish or reach newer state.
    room = await bounded(roomPromise, joinTimeouts.roomMs, (lateRoom) => {
      void lateRoom.disconnect().catch(() => undefined);
    });
  } catch (err) {
    failJoin(gen, err instanceof JoinTimeoutError ? JOIN_TIMEOUT_NOTICE : CALLS_UNAVAILABLE);
    return;
  }
  if (gen !== generation) {
    void room.disconnect().catch(() => undefined);
    return;
  }
  // The connect is live now: the factory's abort listener is gone, and
  // later cancellations own cleanup through `activeRoom` instead.
  if (activeJoinController === controller) activeJoinController = null;
  activeRoom = room;
  room.onEvent((event) => handleRoomEvent(gen, event));

  // The microphone is published only for an explicit microphone join. A
  // denial there joins listen-only with a notice; listen-only joins never
  // ask. Transcription never starts here — it needs its own explicit opt-in.
  let micOn = false;
  let listenOnly = false;
  if (options.microphone) {
    try {
      await room.setMicrophoneEnabled(true);
      micOn = true;
    } catch {
      listenOnly = true;
    }
  } else {
    listenOnly = true;
  }
  if (gen !== generation) {
    // Cancelled or superseded while the microphone permission was pending:
    // the late enable (and any track it acquired) is torn down here so it
    // can never publish into a room the user has already left behind.
    if (activeRoom === room) activeRoom = null;
    void room.disconnect().catch(() => undefined);
    return;
  }
  sendStatus("in_meeting");
  // The explicit token-response session id wins over token metadata
  // (V2-3B.2); the sender context follows the same effective id. The
  // track id joins the context when capture binds the microphone.
  const effectiveSessionId = creds.sessionId ?? room.sessionId;
  useCalls.setState({
    phase: "live",
    // A new live call instance (even a same-zone re-entry): delayed results
    // from the previous instance are fenced by this generation.
    callGeneration: useCalls.getState().callGeneration + 1,
    localIdentity: room.localIdentity,
    sessionId: effectiveSessionId,
    micOn,
    listenOnly,
    notice: listenOnly && options.microphone ? LISTEN_ONLY_NOTICE : null,
    transcription: "off",
    transcriptionNotice: null,
  });
  syncCaptionContext(room.localMicrophoneTrack()?.id ?? null);
  // Explicit admission, bound to this office connection (listen-only
  // included): movement/token alone never grants live delivery.
  if (effectiveSessionId) netSend.callAdmit(zoneId, effectiveSessionId);
  // Bound remote cameras from the first live moment (V2-3B.1): page one
  // delivers, everything beyond the visible set is unsubscribed upstream.
  syncCameraVisibility();
}

function handleRoomEvent(gen: number, event: CallRoomEvent): void {
  if (gen !== generation) return;
  switch (event.type) {
    case "peers": {
      // A peer leaving (or a camera turning off) can strand the paged
      // window past the end: clamp in the same write, then tell the
      // adapter the (possibly slid) visible set. The adapter answers with
      // a peers event whose sync is a cache-hit no-op (V2-3B.1).
      const cameraOnCount = event.peers.filter((p) => p.cameraOn).length;
      const page = clampCameraPage(useCalls.getState().cameraPage, cameraOnCount);
      useCalls.setState(
        page === useCalls.getState().cameraPage
          ? { peers: event.peers }
          : { peers: event.peers, cameraPage: page },
      );
      syncCameraVisibility();
      break;
    }
    case "screen":
      useCalls.setState({ screen: event.screen });
      break;
    case "selfCamera":
      useCalls.setState({ selfCamera: event.video });
      break;
    case "localDevices":
      // Room-reported truth (V2-3B.1): also covers the browser stopping a
      // share/camera itself, which no toggle promise ever sees. Generation
      // fencing above keeps a stale room from touching a successor call.
      useCalls.setState({ camOn: event.camera, sharing: event.sharing });
      break;
    case "localMic": {
      const state = useCalls.getState();
      if (state.phase !== "live" || state.transcription !== "on") break;
      // Disabled/absent first (V2-3B.1 mute race): a muted or device-disabled
      // publication must fence capture even when it names the bound track.
      if (!event.track || !event.enabled || event.track.enabled === false) {
        // Muted, unpublished, replaced-away or ended: stop and fence.
        disposeRecognizer();
        useCalls.setState({ transcription: "paused", transcriptionNotice: NO_MIC_TRACK_NOTICE });
      } else if (event.track === activeTrack) {
        // The bound track, still enabled: nothing to do.
        break;
      } else {
        // A replacement track while consent is held: rebind capture to it.
        startCapture(true);
      }
      break;
    }
    case "disconnected": {
      // An unexpected drop ends the call but keeps the bar with the notice.
      generation += 1;
      forgetCameraSync();
      disposeRecognizer();
      const dropped = useCalls.getState();
      if (dropped.zoneId && dropped.sessionId) {
        netSend.callLeave(dropped.zoneId, dropped.sessionId);
      }
      clearCaptionContext();
      const room = activeRoom;
      activeRoom = null;
      restorePreviousStatus();
      if (room) void room.disconnect().catch(() => undefined);
      useCalls.setState({
        ...IDLE,
        phase: "unavailable",
        zoneId: useCalls.getState().zoneId,
        notice: CALLS_UNAVAILABLE,
        collapsed: useCalls.getState().collapsed,
        suppressedZone: useCalls.getState().suppressedZone,
      });
      break;
    }
  }
}

/**
 * Enters a callable zone (V2-3B.1): the real path shows the explicit join
 * prompt without fetching a token, connecting, publishing a microphone or
 * starting recognition; test/DEV mock rooms keep the automatic mock entry.
 */
function enterZone(zone: string): void {
  if (explicitJoin) {
    generation += 1;
    disposeRecognizer();
    useCalls.setState({
      ...IDLE,
      phase: "prompt",
      zoneId: zone,
      collapsed: false,
      suppressedZone: useCalls.getState().suppressedZone,
    });
    return;
  }
  void joinCall(zone, { microphone: true });
}

function onZone(zone: string | null): void {
  if (zone === lastZone) {
    // Snapshots arrive constantly; only an idle watcher already inside a room
    // (it mounted late, or the socket just came back) has anything to do.
    const state = useCalls.getState();
    if (
      zone &&
      state.phase === "idle" &&
      state.suppressedZone !== zone &&
      isCallableZone(zone)
    ) {
      enterZone(zone);
    }
    return;
  }
  lastZone = zone;
  const state = useCalls.getState();
  if (state.phase === "live" || state.phase === "joining" || state.phase === "unavailable") {
    // Room-to-room: the pre-call status carries over to the next join (no
    // intermediate restore whose echo would arrive after the recapture).
    const keepStatus = !!zone && isCallableZone(zone) && state.suppressedZone !== zone;
    cancelCall(!keepStatus);
  } else if (state.phase === "prompt") {
    // The prompt owns no room or status; leaving just clears it.
    useCalls.setState({
      ...IDLE,
      collapsed: useCalls.getState().collapsed,
      suppressedZone: useCalls.getState().suppressedZone,
    });
  }
  if (zone !== useCalls.getState().suppressedZone) {
    useCalls.setState({ suppressedZone: null });
  }
  if (zone && isCallableZone(zone) && useCalls.getState().suppressedZone !== zone) {
    enterZone(zone);
  }
}

/**
 * Follows the avatar: entering a meeting-room zone offers a call (explicit
 * prompt on the real path, automatic for test mocks), leaving disconnects.
 * Idempotent; the call panel mounts it once. Offline (or never connected)
 * the watcher stays idle, so the fixture demo is untouched.
 */
export function startCallWatcher(): void {
  if (watcherStarted) return;
  watcherStarted = true;
  // Stop stale capture the moment the server closes/drains this call's
  // session (V2-3B.2): another participant's End must silence our
  // recognizer immediately, not at the next segment boundary.
  if (!callSessionUnsub) {
    callSessionUnsub = subscribeCallSession((message) => {
      if (message.state !== "closed" && message.state !== "drained") return;
      const state = useCalls.getState();
      if (state.phase !== "live" || state.sessionId !== message.sessionId) return;
      // Processing visibility for every participant (V2-3B.3): drained =
      // someone is ending it now (finals being collected); closed = the
      // meeting saved and awaits human review. Capture stops either way.
      const patch: Partial<CallsState> =
        message.state === "drained"
          ? { notice: MEETING_ENDING_NOTICE }
          : { notice: MEETING_SAVED_NOTICE, meetingEnded: true, endedSessionId: message.sessionId };
      if (state.transcription === "on") {
        disposeRecognizer();
        patch.transcription = "paused";
        patch.transcriptionNotice = LIVE_SESSION_ENDED_NOTICE;
      }
      useCalls.setState(patch);
      if (message.state === "drained") {
        // Peer drain: new capture stopped above; pending finals are
        // retained and flushed snapshot-first (see the helper).
        void flushPeerPendingDrain(message.zoneId, message.sessionId).catch(() => undefined);
      }
    });
  }
  // Participant confirmation (V2-3B.3 completion): the server's scoped
  // end request for THIS live call — stop capture (already stopped by
  // the drained announcement in the normal order), flush pending
  // finals snapshot-first, then reply ready/unresolved for this
  // attempt. Requests for any other session/zone, or while not live,
  // are ignored; the server validates attempt + snapshot membership.
  if (!callEndRequestUnsub) {
    callEndRequestUnsub = subscribeCallEndRequest((message) => {
      const state = useCalls.getState();
      if (state.phase !== "live") return;
      if (state.sessionId !== message.sessionId || state.zoneId !== message.zoneId) return;
      // Stop new capture defensively (the drained announcement normally
      // beats this request; never start a flush with the mic live).
      if (state.transcription === "on") {
        disposeRecognizer();
        useCalls.setState({
          transcription: "paused",
          transcriptionNotice: LIVE_SESSION_ENDED_NOTICE,
        });
      }
      void (async () => {
        const { remaining } = await flushPeerPendingDrain(message.zoneId, message.sessionId).catch(
          () => ({ remaining: 1 }),
        );
        netSend.callEndConfirm({
          zoneId: message.zoneId,
          sessionId: message.sessionId,
          attemptId: message.attemptId,
          status: remaining === 0 ? "ready" : "unresolved",
          pendingCount: remaining,
        });
      })();
    });
  }
  ensurePageVisibilityListener();
  lastZone = selfZone();
  if (lastZone && isCallableZone(lastZone)) enterZone(lastZone);
  useNet.subscribe(() => onZone(selfZone()));
}

/** Silence a room the store no longer owns (tests). */
function silence(room: CallRoom | null): void {
  if (room) void room.disconnect().catch(() => undefined);
}

export function resetCallsForTests(): void {
  generation += 1;
  abortActiveJoin();
  forgetCameraSync();
  callSessionUnsub?.();
  callSessionUnsub = null;
  callEndRequestUnsub?.();
  callEndRequestUnsub = null;
  clearCaptionContext();
  if (pageVisibilityListener && typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", pageVisibilityListener);
  }
  pageVisibilityListener = null;
  disposeRecognizer();
  useRecoveries.getState().resetRecoveries();
  silence(activeRoom);
  activeRoom = null;
  restoreStatus = null;
  lastZone = null;
  tokenDeps = {};
  joinTimeouts = { tokenMs: JOIN_TOKEN_TIMEOUT_MS, roomMs: JOIN_ROOM_TIMEOUT_MS };
  endFlushTimeoutMs = END_FLUSH_TIMEOUT_MS;
  roomFactory = createLiveRoom;
  explicitJoin = true;
  recognizerFactory = defaultRecognizerFactory;
  debugStarts = 0;
  debugStops = 0;
  debugListener = null;
  mediaGate?.release();
  mediaGate = null;
  sentInterim = 0;
  sentFinal = 0;
  watcherStarted = false;
  useCalls.setState({ ...IDLE, collapsed: false, pageHidden: false, suppressedZone: null });
}

async function toggleMute(): Promise<void> {
  const room = activeRoom;
  if (!room || useCalls.getState().phase !== "live") return;
  // Guard every async completion: if the user leaves, switches rooms or the
  // call drops while the mic request is in flight, the stale completion must
  // not resurrect mic state for a successor call (V2-3B.1 mute race).
  const gen = generation;
  const obsolete = (): boolean =>
    gen !== generation || activeRoom !== room || useCalls.getState().phase !== "live";
  const { micOn, listenOnly } = useCalls.getState();
  if (micOn && !listenOnly) {
    // Fence capture IMMEDIATELY on the mute request, before the async disable
    // resolves: no segment may slip out between request and completion.
    if (useCalls.getState().transcription === "on") {
      disposeRecognizer();
      useCalls.setState({ transcription: "paused", transcriptionNotice: null });
    }
    try {
      await room.setMicrophoneEnabled(false);
    } catch {
      if (obsolete()) return;
      useCalls.setState({ notice: "Couldn't mute the microphone." });
      return;
    }
    if (obsolete()) return;
    useCalls.setState({ micOn: false });
    return;
  }
  // Unmuting (or retrying after a denial) asks for the microphone again.
  // Capture never auto-resumes here — resume needs an explicit click.
  try {
    await room.setMicrophoneEnabled(true);
  } catch {
    if (obsolete()) return;
    useCalls.setState({ listenOnly: true, micOn: false, notice: LISTEN_ONLY_NOTICE });
    return;
  }
  if (obsolete()) return;
  useCalls.setState({ micOn: true, listenOnly: false, notice: null });
}

type MediaKind = "camera" | "share";

/**
 * The camera / screen-share toggles (V2-3B.1 media controls), fenced exactly
 * like `toggleMute`: the room and generation are captured before the await,
 * and a completion that lands after the user left, switched rooms or the
 * call dropped writes nothing into the successor call — neither the device
 * flag, the error notice, nor the pending flag. A late consent that did
 * acquire media on the abandoned room is turned back off on that room only
 * (stale-media release). While a request is pending, duplicates are refused
 * outright; `forceOff` (stopSharing) is a no-op when not sharing.
 */
async function runMediaToggle(kind: MediaKind, forceOff = false): Promise<void> {
  const room = activeRoom;
  if (!room || useCalls.getState().phase !== "live") return;
  const state = useCalls.getState();
  if (kind === "camera" ? state.camPending : state.sharePending) return;
  const next = forceOff
    ? false
    : kind === "camera"
      ? !state.camOn
      : !state.sharing;
  if (forceOff && kind === "share" && !state.sharing) return;

  const gen = generation;
  const obsolete = (): boolean =>
    gen !== generation || activeRoom !== room || useCalls.getState().phase !== "live";
  const pendingPatch = kind === "camera" ? { camPending: true } : { sharePending: true };
  useCalls.setState(pendingPatch);

  const releaseStaleMedia = async (): Promise<void> => {
    try {
      if (kind === "camera") await room.setCameraEnabled(false);
      else await room.setScreenShareEnabled(false);
    } catch {
      // The abandoned room is already disconnected; its tracks are gone.
    }
  };

  try {
    if (kind === "camera") await room.setCameraEnabled(next);
    else await room.setScreenShareEnabled(next);
  } catch (err) {
    if (obsolete()) {
      if (next) await releaseStaleMedia();
      return;
    }
    // Cancelling the browser's share picker rejects with NotAllowedError:
    // that is a no, not a failure, so it stays silent.
    const pickerCancelled =
      kind === "share" && err instanceof DOMException && err.name === "NotAllowedError";
    useCalls.setState({
      ...(kind === "camera" ? { camPending: false } : { sharePending: false }),
      ...(pickerCancelled
        ? {}
        : {
            notice:
              kind === "camera"
                ? "Couldn't change the camera."
                : "Couldn't start the screen share.",
          }),
    });
    return;
  }
  if (obsolete()) {
    if (next) await releaseStaleMedia();
    return;
  }
  useCalls.setState(
    kind === "camera" ? { camOn: next, camPending: false } : { sharing: next, sharePending: false },
  );
}

async function toggleCamera(): Promise<void> {
  return runMediaToggle("camera");
}

async function toggleShare(): Promise<void> {
  return runMediaToggle("share");
}

async function stopSharing(): Promise<void> {
  return runMediaToggle("share", true);
}

// --- DEV-only test doubles ----------------------------------------------------

function activeMock(): MockRoom | null {
  return activeRoom instanceof MockRoom ? activeRoom : null;
}

/** Arms the in-memory room for the next join (DEV-only `__callsDebug`, and e2e). */
export function useMockRoom(): void {
  setRoomFactory(async (url, token) => {
    const room = new MockRoom({
      localIdentity: `mock-${useMe.getState().name.trim() || "Maya"}`,
      localName: useMe.getState().name.trim() || "Maya",
    });
    await room.connect(url, token);
    return room;
  });
  // A prompt already showing (real factory was armed) joins automatically
  // once the test-only mock flow is armed — test entry stays automatic.
  const state = useCalls.getState();
  if (state.phase === "prompt" && state.zoneId) {
    void joinCall(state.zoneId, { microphone: true });
  }
}

/** Adds a remote peer to the active mock room; silent without one. */
export function debugAddPeer(identity: string, name: string, options: MockPeerOptions = {}): void {
  activeMock()?.addPeer(identity, name, options);
}

/** Removes a remote peer from the active mock room; silent without one. */
export function debugRemovePeer(identity: string): void {
  activeMock()?.removePeer(identity);
}

/** A mock peer shares its screen (null stops it); silent without a mock room. */
export function debugPeerScreen(identity: string | null): void {
  activeMock()?.publishPeerScreen(identity);
}

// --- DEV media-controls double (V2-3B.1): a gated browser picker -------------

/**
 * The currently armed picker gate (DEV browser checks only): the next
 * enable on the active mock room waits on it, then either proceeds
 * ("resolve" — late consent) or rejects ("reject" — late denial), exactly
 * as a real getDisplayMedia/camera prompt settling after a room switch
 * would. The release is harness-controlled, so the pending UI can be
 * screenshotted at a stable state.
 */

/** Arms the picker gate on the active mock room; silent without one. */
export function debugGateNextMedia(
  kind: "camera" | "share",
  outcome: "resolve" | "reject" = "resolve",
): void {
  const room = activeMock();
  if (!room) return;
  mediaGate?.release();
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  mediaGate = { promise, release };
  const gate = mediaGate;
  const denied = (): Error =>
    kind === "share"
      ? new DOMException("Permission denied", "NotAllowedError")
      : new Error("camera permission denied (harness)");
  if (kind === "camera") {
    const original = room.setCameraEnabled.bind(room);
    let armed = true;
    room.setCameraEnabled = async (enabled: boolean) => {
      if (enabled && armed) {
        armed = false;
        await gate.promise;
        if (outcome === "reject") throw denied();
      }
      return original(enabled);
    };
  } else {
    const original = room.setScreenShareEnabled.bind(room);
    let armed = true;
    room.setScreenShareEnabled = async (enabled: boolean) => {
      if (enabled && armed) {
        armed = false;
        await gate.promise;
        if (outcome === "reject") throw denied();
      }
      return original(enabled);
    };
  }
}

/** Releases the armed picker gate (late consent or denial); no-op when none. */
export function debugReleaseMediaGate(): void {
  mediaGate?.release();
}

/**
 * DEV seam (V2-3B.1 camera visibility): drives the same pageHidden state
 * the real visibilitychange listener drives, so a harness without CDP
 * page-visibility emulation can still prove pause/restore end to end.
 */
export function debugSetPageHidden(hidden: boolean): void {
  useCalls.setState({ pageHidden: hidden });
  syncCameraVisibility();
}

/**
 * The active room's camera-visibility decisions plus paging state (DEV
 * checks), or null when no room is live — the browser-proof surface for
 * "actual adapter decisions": subscribed/visible/hidden/off per peer.
 */
export function debugCameraVisibility(): (CameraVisibilityState & {
  page: number;
  limit: number;
}) | null {
  const room = activeRoom;
  if (!room) return null;
  return {
    ...room.cameraVisibilityState(),
    page: useCalls.getState().cameraPage,
    limit: VISIBLE_REMOTE_CAMERA_LIMIT,
  };
}

/** The browser stops the camera itself on the active mock room (DEV checks). */
export function debugBrowserStopCamera(): void {
  activeMock()?.stopCameraFromBrowser();
}

/** The browser's own stop-sharing control on the active mock room (DEV checks). */
export function debugBrowserStopShare(): void {
  activeMock()?.stopShareFromBrowser();
}
