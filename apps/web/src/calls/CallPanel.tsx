import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api/index.js";
import { useRecords } from "../api/records.js";
import type { CallVideo } from "./room.js";
import TranscriptPanel from "./captions/TranscriptPanel.js";
import RecoveredMeetings from "./RecoveredMeetings.js";
import {
  acceptedSendCounts,
  captionStats,
  clearCaptions,
  END_FLUSH_UNCONFIRMED_NOTICE,
  endMeeting,
  pendingFinalPayloads,
  finalSegments,
  useCaptions,
} from "./captions/index.js";
import {
  captureRecoveryBinding,
  composeRecoveryText,
  currentRecoverySelfName,
  isStaleBinding,
  preserveRecovery,
  useRecoveries,
} from "./recovery.js";
import {
  debugAddPeer,
  debugBrowserStopCamera,
  debugBrowserStopShare,
  debugCameraVisibility,
  debugEmitCaption,
  debugGateNextMedia,
  debugPeerScreen,
  debugRecognitionState,
  debugReleaseMediaGate,
  debugSentCaptionCounts,
  debugRemovePeer,
  debugSetPageHidden,
  setJoinTimeoutsForTests,
  startCallWatcher,
  useCalls,
  useMockRoom,
  useTranscriptionDouble,
  VISIBLE_REMOTE_CAMERA_LIMIT,
  type CallPhase,
  type TranscriptionState,
} from "./store.js";
import { clampCameraPage } from "./cameraVisibility.js";
import type { CameraVisibilityState } from "./room.js";
import { zoneName } from "./zones.js";
import { openApprovalsDrawer } from "./reviewAccess.js";
import "./calls.css";

/** DEV-only hook for manual checks and the e2e spec (never installed in production). */
export interface CallsDebugHook {
  state(): {
    phase: CallPhase;
    zoneId: string | null;
    notice: string | null;
    listenOnly: boolean;
    micOn: boolean;
    camOn: boolean;
    sharing: boolean;
    camPending: boolean;
    sharePending: boolean;
    peers: string[];
    screen: string | null;
    collapsed: boolean;
    cameraPage: number;
    pageHidden: boolean;
    camerasPaused: boolean;
    recoveries: number;
    transcription: TranscriptionState;
    transcriptionNotice: string | null;
  };
  /**
   * The active room's remote-camera decisions (V2-3B.1, DEV checks):
   * visible/hidden/off identities and per-peer subscription decisions,
   * plus the current page — or null when no room is live.
   */
  cameraVisibility(): (CameraVisibilityState & { page: number; limit: number }) | null;
  /** DEV seam: drives page-hidden camera pausing without a real tab hide. */
  setPageHidden(hidden: boolean): void;
  useMockRoom(): void;
  /**
   * Shortens or lengthens the join bounds (DEV browser checks): lets a
   * harness click Cancel inside a generous bound, while the timeout
   * scenario still exercises the product defaults in a fresh page.
   */
  setJoinTimeouts(timeouts: { tokenMs?: number; roomMs?: number }): void;
  /** Arms the controlled recognizer double (browser checks, DEV only). */
  useTranscriptionDouble(): void;
  /** Emits a segment through the armed double's store listener (DEV checks). */
  emitCaption(text: string, final: boolean): void;
  recognitionState(): { starts: number; stops: number };
  /**
   * Monotonic per-speaker caption counters (V2-3B.1 second-speaker trace):
   * segments this page sent to the room and broadcasts it received, split by
   * speaker and finality. Counts only — never transcript text.
   */
  captionStats(): {
    /** Recognizer segments handed to the send path (blank results included). */
    sentInterim: number;
    sentFinal: number;
    /** Segments that passed sender validation and reached the room socket. */
    acceptedInterim: number;
    acceptedFinal: number;
    receivedInterim: number;
    receivedFinal: number;
    receivedBySpeaker: Record<string, { interim: number; final: number }>;
  };
  addPeer(identity: string, name: string, options?: { camera?: boolean }): void;
  removePeer(identity: string): void;
  peerScreen(identity: string | null): void;
  /**
   * Gates the next camera/share enable on the active mock room behind a
   * harness-released promise — the simulated browser picker/permission
   * prompt (DEV browser checks, V2-3B.1 media controls).
   */
  gateNextMedia(kind: "camera" | "share", outcome?: "resolve" | "reject"): void;
  /** Releases the armed media gate (late consent or denial lands). */
  releaseMediaGate(): void;
  /** The browser stops the camera itself on the mock room (DEV checks). */
  browserStopCamera(): void;
  /** The browser's own stop-sharing control on the mock room (DEV checks). */
  browserStopShare(): void;
  /** Park a synthetic recovery under the current identity (browser checks). */
  seedRecovery(input: {
    zoneId: string;
    sessionId?: string | null;
    text: string;
    omittedFinals?: number;
  }): void;
}

declare global {
  interface Window {
    __callsDebug?: CallsDebugHook;
  }
}

/** One camera tile: the track's element is attached for as long as the tile lives. */
function Tile({ testid, label, video, muted }: { testid: string; label: string; video: CallVideo; muted: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const div = host.current;
    if (!div) return;
    const el = video.attach();
    div.prepend(el);
    return () => {
      video.detach(el);
      el.remove();
    };
  }, [video]);
  return (
    <div className="call-tile" data-testid={testid}>
      <div className="call-video" ref={host} />
      <span className="call-name">
        {label}
        {muted && (
          <span className="call-muted" aria-label="muted">
            {" "}· muted
          </span>
        )}
      </span>
    </div>
  );
}

/**
 * The call UI (P5-B task 2): a call bar (mute, camera, screen share, leave)
 * with camera tiles, docked bottom-right in the drawer column, collapsible,
 * never over the centre of the floor. Idle renders nothing — unless a
 * recovered transcript awaits review (Phase 4A.3 room recovery) — so the
 * office and the fixture demo are unchanged until the avatar enters a
 * meeting-room zone.
 *
 * The panel portals to `document.body`: inside the panels root its z-index is
 * trapped by a fixed-position ancestor and the dev name chip (same corner)
 * would eat the Share and Leave clicks. From 1280 px the overlay frame gives it
 * its own slot in the left column, clear of the chip, so it portals there.
 */
function portalTarget(): Element {
  const wide = typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1280px)").matches;
  return (wide && document.querySelector(".pan-call-slot")) || document.body;
}

export default function CallPanel() {
  const phase = useCalls((s) => s.phase);
  const zoneId = useCalls((s) => s.zoneId);
  const notice = useCalls((s) => s.notice);
  const listenOnly = useCalls((s) => s.listenOnly);
  const micOn = useCalls((s) => s.micOn);
  const camOn = useCalls((s) => s.camOn);
  const sharing = useCalls((s) => s.sharing);
  const camPending = useCalls((s) => s.camPending);
  const sharePending = useCalls((s) => s.sharePending);
  const selfCamera = useCalls((s) => s.selfCamera);
  const peers = useCalls((s) => s.peers);
  const screenShare = useCalls((s) => s.screen);
  const localIdentity = useCalls((s) => s.localIdentity);
  const sessionId = useCalls((s) => s.sessionId);
  const meetingEnded = useCalls((s) => s.meetingEnded);
  const endedSessionId = useCalls((s) => s.endedSessionId);
  const callGeneration = useCalls((s) => s.callGeneration);
  /** This panel's bar End is in flight (drain + post); disables a second click. */
  const [endingMeeting, setEndingMeeting] = useState(false);
  const collapsed = useCalls((s) => s.collapsed);
  const cameraPage = useCalls((s) => s.cameraPage);
  const pageHidden = useCalls((s) => s.pageHidden);
  const browseCameras = useCalls((s) => s.browseCameras);
  const setCollapsed = useCalls((s) => s.setCollapsed);
  const dismiss = useCalls((s) => s.dismiss);
  const toggleMute = useCalls((s) => s.toggleMute);
  const toggleCamera = useCalls((s) => s.toggleCamera);
  const toggleShare = useCalls((s) => s.toggleShare);
  const stopSharing = useCalls((s) => s.stopSharing);
  const leaveCall = useCalls((s) => s.leaveCall);
  const chooseJoin = useCalls((s) => s.chooseJoin);
  const cancelJoin = useCalls((s) => s.cancelJoin);
  const retryJoin = useCalls((s) => s.retryJoin);
  const transcription = useCalls((s) => s.transcription);
  const transcriptionNotice = useCalls((s) => s.transcriptionNotice);
  const startTranscription = useCalls((s) => s.startTranscription);
  const pauseTranscription = useCalls((s) => s.pauseTranscription);
  const resumeTranscription = useCalls((s) => s.resumeTranscription);
  const stopTranscription = useCalls((s) => s.stopTranscription);
  const recoveries = useRecoveries((s) => s.recoveries);
  const recoveryNotice = useRecoveries((s) => s.notice);
  const visibleRecoveries = recoveries.filter((entry) => !isStaleBinding(entry)).length;
  // Remote-camera paging (V2-3B.1): tiles already carry only the delivered
  // visible set (the adapter enforces it); this drives the same window and
  // keeps every other participant listed by name with their camera state.
  const cameraOnCount = peers.filter((p) => p.cameraOn).length;
  const shownPage = clampCameraPage(cameraPage, cameraOnCount);
  const pageStart = shownPage * VISIBLE_REMOTE_CAMERA_LIMIT;
  const pageEnd = Math.min(pageStart + VISIBLE_REMOTE_CAMERA_LIMIT, cameraOnCount);
  const notShownPeers = peers.filter((p) => !p.camera);

  useEffect(() => {
    startCallWatcher();
  }, []);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    window.__callsDebug = {
      state: () => {
        const s = useCalls.getState();
        return {
          phase: s.phase,
          zoneId: s.zoneId,
          notice: s.notice,
          listenOnly: s.listenOnly,
          micOn: s.micOn,
          camOn: s.camOn,
          sharing: s.sharing,
          camPending: s.camPending,
          sharePending: s.sharePending,
          peers: s.peers.map((p) => p.name),
          screen: s.screen?.fromName ?? null,
          collapsed: s.collapsed,
          cameraPage: s.cameraPage,
          pageHidden: s.pageHidden,
          camerasPaused: s.phase === "live" && (s.collapsed || s.pageHidden),
          recoveries: useRecoveries.getState().recoveries.length,
          transcription: s.transcription,
          transcriptionNotice: s.transcriptionNotice,
        };
      },
      useMockRoom,
      setJoinTimeouts: (timeouts) => setJoinTimeoutsForTests(timeouts),
      useTranscriptionDouble,
      emitCaption: (text, final) => debugEmitCaption(text, final),
      recognitionState: () => debugRecognitionState(),
      captionStats: () => {
        const received = captionStats();
        return {
          ...debugSentCaptionCounts(),
          ...acceptedSendCounts(),
          receivedInterim: received.receivedInterim,
          receivedFinal: received.receivedFinal,
          receivedBySpeaker: received.bySpeaker,
        };
      },
      cameraVisibility: () => debugCameraVisibility(),
      setPageHidden: (hidden) => debugSetPageHidden(hidden),
      addPeer: (identity, name, options) => debugAddPeer(identity, name, options),
      removePeer: (identity) => debugRemovePeer(identity),
      peerScreen: (identity) => debugPeerScreen(identity),
      gateNextMedia: (kind, outcome) => debugGateNextMedia(kind, outcome),
      releaseMediaGate: () => debugReleaseMediaGate(),
      browserStopCamera: () => debugBrowserStopCamera(),
      browserStopShare: () => debugBrowserStopShare(),
      seedRecovery: (input) => {
        preserveRecovery(
          captureRecoveryBinding(
            input.zoneId,
            input.sessionId ?? null,
            input.omittedFinals ?? 0,
          ),
          input.text,
        );
      },
    };
    return () => {
      delete window.__callsDebug;
    };
  }, []);

  async function endMeetingFromBar(): Promise<void> {
    if (!zoneId || endingMeeting) return;
    setEndingMeeting(true);
    // Explicit "End meeting" (P5-C R3): post, then leave. Empty stays with the
    // notice visible so it can be seen; failures do the same.
    // Snapshot zone/session/generation and segments before awaiting: a
    // delayed result must describe THIS call, and its UI effects (notice,
    // caption clear, leave) are fenced to it — a late success must never
    // clear or leave a newer call, even a same-zone re-entry.
    const origin = useCalls.getState();
    const originZoneId = origin.zoneId ?? zoneId;
    const originSessionId = origin.sessionId;
    const originGeneration = origin.callGeneration;
    let segments = [...finalSegments()];
    // Snapshot pending payloads + self name BEFORE the drain wait too
    // (lead correction): after the await the sender context may have
    // switched sessions, and only the origin session's unconfirmed
    // words belong in this call's recovery copy.
    const pendingSnapshot = pendingFinalPayloads(originSessionId);
    const selfNameSnapshot = currentRecoverySelfName();
    const stillCurrent = (): boolean => {
      const now = useCalls.getState();
      return (
        now.callGeneration === originGeneration &&
        now.phase === "live" &&
        now.zoneId === originZoneId &&
        now.sessionId === originSessionId
      );
    };
    // Bind any recovery to this room/call/user at request time, before the
    // post goes out: the rejection may land after a walk to another room.
    const binding = captureRecoveryBinding(
      originZoneId,
      originSessionId,
      useCaptions.getState().finalsOmitted,
    );
    // End stops capture and drains pending finals first (V2-3B.3): no
    // late segment joins after the stop, and finals captured just
    // before End are committed server-side before the post snapshots.
    const drain = await useCalls
      .getState()
      .drainCaptionsForEnd()
      .catch(() => ({ remaining: pendingSnapshot.length }));
    if (drain.remaining > 0) {
      // Unconfirmed delivery (lead correction): never post a partial
      // copy as the complete record. Park the snapshot under its
      // origin binding and stay in the call; pressing End again
      // retries the flush (pending finals are retained).
      const text = composeRecoveryText(segments, pendingSnapshot, selfNameSnapshot);
      if (text.trim().length > 0) preserveRecovery(binding, text);
      setEndingMeeting(false);
      if (stillCurrent()) {
        useCalls.setState({ notice: END_FLUSH_UNCONFIRMED_NOTICE });
      }
      return;
    }
    // Re-snapshot while still this call so the recovery copy includes
    // finals that echoed back during the drain; a changed call keeps
    // the original snapshot (fencing below decides what may apply).
    if (stillCurrent()) segments = [...finalSegments()];
    const result = await endMeeting(
      { api, refetch: (kinds) => useRecords.getState().refetch(kinds) },
      { zoneId: originZoneId, segments, sessionId: originSessionId },
    ).catch((): null => null);
    setEndingMeeting(false);
    if (!result) {
      // Plain failure: preserve the snapshot under the old binding for
      // explicit review (never auto-retried; identity-stale drops happen
      // in the recovery store) and keep the notice with the old call.
      const text = composeRecoveryText(segments, pendingSnapshot, selfNameSnapshot);
      if (text.trim().length > 0) preserveRecovery(binding, text);
      if (stillCurrent()) {
        useCalls.setState({ notice: "Could not post the transcript." });
      }
      return;
    }
    if ("recoveryNotice" in result) {
      // The server saved nothing (session unavailable or capture incomplete).
      // Stay in the call with captions intact and park the attempted text
      // in the recovery store: the recovered-meetings card below (with its
      // origin room) is where it is reviewed — never the paste box.
      if (result.recoveredTranscript) {
        preserveRecovery(binding, result.recoveredTranscript);
      }
      if (stillCurrent()) {
        useCalls.setState({ notice: result.recoveryNotice });
      }
      return;
    }
    if ("notice" in result) {
      if (stillCurrent()) {
        useCalls.setState({ notice: result.notice });
      }
      return;
    }
    // Success is fenced to the originating call (generation + live phase):
    // a late success clears nothing and leaves nobody.
    if (!stillCurrent()) return;
    clearCaptions();
    leaveCall();
    // Direct access to human review (V2-3B.3): open the approvals
    // drawer on THIS meeting's summary and proposed changes now
    // (targeted by meeting id, even if another meeting is newest),
    // instead of relying on the user finding pending proposals.
    openApprovalsDrawer({ meetingId: result.meetingId });
  }

  // Idle renders nothing — except recovered transcripts awaiting review,
  // which stay reachable after leaving the room (Phase 4A.3 room recovery).
  if (phase === "idle" && visibleRecoveries === 0 && !recoveryNotice) return null;

  if (collapsed) {
    const tabText =
      phase === "idle"
        ? `Recovered transcript${visibleRecoveries > 1 ? ` (${visibleRecoveries})` : ""}`
        : `Call${phase === "live" ? ` (${peers.length + 1})` : ""}${
            phase === "live"
              ? transcription === "on"
                ? " · captions on"
                : transcription === "paused"
                  ? " · captions paused"
                  : transcription === "unavailable"
                    ? " · captions unavailable"
                    : ""
              : ""}${phase === "live" ? " · cameras paused" : ""}
          }${visibleRecoveries > 0 ? " · recovered transcript" : ""}`;
    return createPortal(
      <button
        type="button"
        className="call-tab"
        aria-expanded="false"
        aria-label="Open call panel"
        onClick={() => setCollapsed(false)}
      >
        {tabText}
      </button>,
      portalTarget(),
    );
  }

  const title = phase === "idle" ? "Recovered meeting" : zoneName(zoneId);
  return createPortal(
    <section className="call-panel" aria-label="Call" data-testid="call-panel">
      <header className="call-head">
        <h2>
          {title}
          {phase === "live" && listenOnly && <span className="call-sub"> · listening only</span>}
        </h2>
        <button
          type="button"
          className="call-collapse"
          aria-label="Collapse call panel"
          onClick={() => setCollapsed(true)}
        >
          ×
        </button>
      </header>

      {phase === "joining" && (
        <div className="call-joining" data-testid="call-joining">
          <p className="call-status" role="status">
            Joining the call…
          </p>
          <p className="call-status">
            If this stalls, it will stop and offer Try again. Cancelling returns you to the join
            choice here — nothing is published yet, and a microphone permission you haven't
            answered yet won't publish after you cancel.
          </p>
          <div className="call-join-actions">
            <button
              type="button"
              className="call-btn"
              data-testid="call-join-cancel"
              onClick={cancelJoin}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {phase === "prompt" && (
        <div className="call-prompt" data-testid="call-prompt">
          {notice && (
            <p className="call-notice" role="status" data-testid="call-notice">
              {notice}
            </p>
          )}
          <p className="call-status">
            You're in {title}. Your microphone and camera are off — nothing is published until you
            choose. Transcription also stays off until you turn it on yourself after joining.
          </p>
          <div className="call-prompt-actions">
            <button
              type="button"
              className="call-btn"
              onClick={() => void chooseJoin("microphone")}
            >
              Join with microphone
            </button>
            <button
              type="button"
              className="call-btn"
              onClick={() => void chooseJoin("listen-only")}
            >
              Join listen-only
            </button>
            <button type="button" className="call-btn" onClick={dismiss}>
              Not now
            </button>
          </div>
        </div>
      )}

      {phase === "unavailable" && (
        <div className="call-status" role="status">
          <p data-testid="call-notice">{notice}</p>
          <div className="call-unavailable-actions">
            <button
              type="button"
              className="call-btn"
              data-testid="call-join-retry"
              onClick={retryJoin}
            >
              Try again
            </button>
            <button type="button" className="call-btn" onClick={dismiss}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {phase === "live" && (
        <>
          {notice && (
            <p className="call-notice" role="status" data-testid="call-notice">
              {notice}
            </p>
          )}
          {endingMeeting && (
            <p className="call-status" role="status" data-testid="meeting-ending">
              Ending meeting — sending final captions and processing for review…
            </p>
          )}
          {meetingEnded && (
            <button
              type="button"
              className="call-btn"
              data-testid="review-meeting"
              onClick={() =>
                openApprovalsDrawer(
                  endedSessionId ? { sessionId: endedSessionId } : undefined,
                )
              }
            >
              Review proposed changes
            </button>
          )}
          <div className="call-tiles">
            {selfCamera && <Tile testid="call-tile-self" label="You" video={selfCamera} muted={!micOn} />}
            {screenShare && (
              <Tile
                testid="call-tile-screen"
                label={
                  screenShare.from === localIdentity
                    ? "Your screen"
                    : `${screenShare.fromName}'s screen`
                }
                video={screenShare.video}
                muted={false}
              />
            )}
            {peers.map((peer) =>
              peer.camera ? (
                <Tile
                  key={peer.identity}
                  testid={`call-tile-${peer.identity}`}
                  label={peer.name}
                  video={peer.camera}
                  muted={peer.micMuted}
                />
              ) : null,
            )}
          </div>
          {cameraOnCount > VISIBLE_REMOTE_CAMERA_LIMIT && (
            <div className="call-cameras" data-testid="call-cameras-pager">
              <button
                type="button"
                className="call-btn"
                data-testid="call-cameras-prev"
                aria-label="Show previous cameras"
                onClick={() => browseCameras(-1)}
              >
                Previous
              </button>
              <span className="call-cameras-status" data-testid="call-cameras-status">
                Cameras {pageStart + 1}–{pageEnd} of {cameraOnCount}
                {collapsed || pageHidden ? " · paused" : ""}
              </span>
              <button
                type="button"
                className="call-btn"
                data-testid="call-cameras-next"
                aria-label="Show next cameras"
                onClick={() => browseCameras(1)}
              >
                Next
              </button>
            </div>
          )}
          {notShownPeers.length > 0 && (
            <section
              className="call-roster"
              aria-label="Other participants"
              data-testid="call-roster"
            >
              <h3>Other participants</h3>
              <ul>
                {notShownPeers.map((peer) => (
                  <li key={peer.identity}>
                    {peer.name}
                    {peer.micMuted ? " · muted" : ""} ·{" "}
                    {peer.cameraOn ? "camera hidden" : "camera off"}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="call-bar" role="toolbar" aria-label="Call controls">
            <button
              type="button"
              className={micOn && !listenOnly ? "call-btn on" : "call-btn"}
              aria-pressed={micOn && !listenOnly}
              onClick={() => void toggleMute()}
            >
              {micOn && !listenOnly ? "Mute" : "Unmute"}
            </button>
            <button
              type="button"
              className={camOn ? "call-btn on" : "call-btn"}
              data-testid="call-camera"
              aria-pressed={camOn}
              aria-busy={camPending}
              disabled={camPending}
              onClick={() => void toggleCamera()}
            >
              {camPending ? (camOn ? "Turning camera off…" : "Turning camera on…") : "Camera"}
            </button>
            <button
              type="button"
              className={sharing ? "call-btn on" : "call-btn"}
              data-testid="call-share"
              aria-pressed={sharing}
              aria-busy={sharePending}
              disabled={sharePending}
              onClick={() => void (sharing ? stopSharing() : toggleShare())}
            >
              {sharePending
                ? sharing
                  ? "Stopping share…"
                  : "Starting share…"
                : sharing
                  ? "Stop sharing"
                  : "Share"}
            </button>
            <button
              type="button"
              className="call-btn danger"
              data-testid="call-leave"
              onClick={leaveCall}
            >
              Leave
            </button>
            <button
              type="button"
              className="call-btn"
              disabled={!zoneId || endingMeeting}
              onClick={() => void endMeetingFromBar()}
            >
              {endingMeeting ? "Ending meeting…" : "End meeting"}
            </button>
          </div>
          {(camPending || sharePending) && (
            <p className="call-status" role="status" data-testid="call-media-pending">
              {camPending ? "Waiting for your camera permission… " : ""}
              {sharePending
                ? sharing
                  ? "Stopping your screen share… "
                  : "Waiting for your screen choice… "
                : ""}
              Leave stays available.
            </p>
          )}
          <section className="transcription-panel" data-testid="transcription-panel" aria-label="Transcription">
            {transcription === "on" && (
              <>
                <p className="call-status" role="status">
                  Transcription on — this browser is captioning your speech. Captions appear in the
                  meeting transcript below.
                </p>
                <div className="transcription-actions">
                  <button type="button" className="call-btn" onClick={pauseTranscription}>
                    Pause transcription
                  </button>
                  <button type="button" className="call-btn" onClick={stopTranscription}>
                    Stop transcription
                  </button>
                </div>
              </>
            )}
            {transcription === "paused" && (
              <>
                <p className="call-status" role="status">
                  Transcription paused — captions are off. Captions captured so far stay in the
                  transcript.
                </p>
                <div className="transcription-actions">
                  <button
                    type="button"
                    className="call-btn"
                    disabled={!micOn || listenOnly}
                    onClick={resumeTranscription}
                  >
                    Resume transcription
                  </button>
                  <button type="button" className="call-btn" onClick={stopTranscription}>
                    Stop transcription
                  </button>
                </div>
              </>
            )}
            {transcription === "unavailable" && (
              <>
                <p className="call-notice" role="status" data-testid="transcription-notice">
                  {transcriptionNotice}
                </p>
                <div className="transcription-actions">
                  <button
                    type="button"
                    className="call-btn"
                    disabled={!micOn || listenOnly}
                    onClick={startTranscription}
                  >
                    Start transcription
                  </button>
                </div>
              </>
            )}
            {transcription === "off" && (
              <>
                <p className="call-status">
                  Transcription is off. If you start it, this browser captions only your microphone
                  speech and may send that audio to your browser's speech service. Live captions
                  appear in the meeting transcript for people in this call. If the meeting is ended
                  and saved, its text is stored in this workspace and workspace members can read it.
                  Other participants are captioned only if they choose it themselves — this doesn't
                  mean everyone has consented. No raw audio is stored.
                </p>
                {!micOn || listenOnly ? (
                  <p className="call-status">Turn your microphone on to start transcription.</p>
                ) : null}
                <div className="transcription-actions">
                  <button
                    type="button"
                    className="call-btn"
                    disabled={!micOn || listenOnly}
                    onClick={startTranscription}
                  >
                    Start transcription
                  </button>
                </div>
              </>
            )}
          </section>
          {zoneId ? (
            <TranscriptPanel
              zoneId={zoneId}
              zoneName={title}
              sessionId={sessionId}
              callGeneration={callGeneration}
              isCurrentCall={(gen) => {
                const now = useCalls.getState();
                return (
                  now.callGeneration === gen &&
                  now.phase === "live" &&
                  now.zoneId === zoneId &&
                  now.sessionId === sessionId
                );
              }}
              onBeforeEnd={async () =>
                useCalls.getState().drainCaptionsForEnd().catch(() => undefined)
              }
            />
          ) : null}
        </>
      )}

      {/* Recovered transcripts sit below any live call, labelled by their
          origin room; while idle they are the panel's only content. */}
      <RecoveredMeetings />
    </section>,
    portalTarget(),
  );
}
