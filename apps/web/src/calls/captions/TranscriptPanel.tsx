import { useState } from "react";
import { api } from "../../api/index.js";
import { useRecords } from "../../api/records.js";
import {
  endMeeting,
  postPastedTranscript,
  type EndMeetingDeps,
} from "./endMeeting.js";
import { assembleTranscript } from "./assembly.js";
import { isSpeechRecognitionSupported } from "./recognizer.js";
import { captureRecoveryBinding, preserveRecovery } from "../recovery.js";
import { clearCaptions, finalSegments, useCaptions } from "./store.js";
import "./captions.css";

/**
 * The transcript panel (P5-C tasks 2 and 3): the call's live captions, "End meeting"
 * (which posts the assembled transcript to the meetings pipeline), and the
 * paste-a-transcript box — the no-microphone route that stays for the static demo.
 * P5-B mounts this beside the call bar (see report R3); until then it is exported but
 * unmounted, and the fixture demo is untouched.
 */
export interface TranscriptPanelProps {
  zoneId: string;
  zoneName?: string;
  /** Logical call session id for the live end; pasting stays keyless here. */
  sessionId?: string | null;
  deps?: EndMeetingDeps;
  onMeeting?: (meetingId: string) => void;
  /** Fires before an End post starts, so live capture can stop/fence first (V2-3B.1). */
  onBeforeEnd?: () => void;
  /**
   * Call-instance generation fence (CallPanel passes its calls-store
   * generation; standalone mounts omit both props and are unfenced). The
   * End handler snapshots `callGeneration` before awaiting and applies its
   * UI effects (outcome, caption clear, `onMeeting`) only while
   * `isCurrentCall(snapshot)` still holds — a delayed result from a
   * previous call, even a same-zone re-entry, must not mutate this one.
   * Recovery parking is not fenced by generation (it is bound to the
   * origin call and stale-checked by identity instead).
   */
  callGeneration?: number;
  isCurrentCall?: (generation: number) => boolean;
}

export default function TranscriptPanel({ zoneId, zoneName, sessionId, deps, onMeeting, onBeforeEnd, callGeneration, isCurrentCall }: TranscriptPanelProps) {
  const captions = useCaptions((state) => state.captions);
  const finalsOmitted = useCaptions((state) => state.finalsOmitted);
  const [paste, setPaste] = useState("");
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);
  const live: EndMeetingDeps = deps ?? {
    api,
    refetch: (kinds) => useRecords.getState().refetch(kinds),
  };

  async function run(kind: "end" | "paste"): Promise<void> {
    if (pending) return;
    // Snapshot the original segments and binding before awaiting: a delayed
    // result must describe (and, on failure, preserve) THIS call's text even
    // if the user has since walked into another call, and its success
    // effects must not clear or announce into that newer call.
    const segmentsSnapshot = kind === "end" ? [...finalSegments()] : null;
    const generationSnapshot = callGeneration;
    const checkCurrent = isCurrentCall;
    const stillCurrent = (): boolean =>
      kind !== "end" ||
      checkCurrent === undefined ||
      generationSnapshot === undefined ||
      checkCurrent(generationSnapshot);
    // End stops live capture first (V2-3B.1): no late segment joins this post.
    if (kind === "end") onBeforeEnd?.();
    setPending(true);
    setOutcome(null);
    // Bind any recovery to this room/call/user now, at request time: the
    // rejection may land after the user has walked into another room.
    const binding =
      kind === "end"
        ? captureRecoveryBinding(zoneId, sessionId ?? null, useCaptions.getState().finalsOmitted)
        : null;
    try {
      const result =
        kind === "end"
          ? await endMeeting(live, { zoneId, segments: segmentsSnapshot ?? [], sessionId })
          : await postPastedTranscript(live, { zoneId, text: paste });
      if ("recoveryNotice" in result) {
        // The server saved nothing (session unavailable or capture incomplete).
        // Park the attempted text in the recovery store under its origin
        // binding for explicit review in the recovered-meetings card;
        // captions and any paste draft here stay exactly as they are, and
        // nothing is submitted. (Room recovery, Phase 4A.3 follow-up.)
        if (binding && result.recoveredTranscript) {
          preserveRecovery(binding, result.recoveredTranscript);
        }
        if (stillCurrent()) setOutcome(result.recoveryNotice);
        return;
      }
      if ("notice" in result) {
        if (stillCurrent()) setOutcome(result.notice);
        return;
      }
      // Success effects are fenced to the originating call: a late success
      // must not clear a newer call's captions or fire its onMeeting.
      if (!stillCurrent()) return;
      const count = result.proposedChanges.length;
      setOutcome(
        `Meeting created with ${count} proposed change${count === 1 ? "" : "s"}.`,
      );
      if (kind === "end") {
        clearCaptions();
      } else {
        setPaste("");
      }
      onMeeting?.(result.meetingId);
    } catch (err) {
      // Plain failure: preserve the snapshot under the old binding for
      // explicit review (never auto-retried; identity-stale parks drop in
      // the recovery store). The outcome message stays with the old call.
      if (binding && segmentsSnapshot) {
        const text = assembleTranscript(segmentsSnapshot);
        if (text.trim().length > 0) preserveRecovery(binding, text);
      }
      if (stillCurrent()) {
        setOutcome(err instanceof Error ? err.message : "posting the transcript failed");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="cap-panel" aria-label="Meeting transcript">
      <h3 className="cap-title">Meeting transcript{zoneName ? ` — ${zoneName}` : ""}</h3>
      <div className="cap-live" role="log" aria-label="Live captions" aria-live="polite">
        {captions.length === 0 ? (
          <p className="cap-empty">No captions yet.</p>
        ) : (
          <ol className="cap-list">
            {captions.map((caption, index) => (
              <li
                // `ts` repeats across speakers and retries; the index keeps keys unique.
                key={`${caption.ts}-${index}`}
                className={caption.final ? "cap-line" : "cap-line cap-interim"}
              >
                <span className="cap-name">{caption.name}:</span> {caption.text}
              </li>
            ))}
          </ol>
        )}
      </div>
      {finalsOmitted > 0 && (
        <p className="cap-hint" data-testid="captions-omitted-warning">
          Some later speech was not kept for the end-of-meeting copy: this browser keeps the first
          1,000 final captions / 100,000 characters, and {finalsOmitted} later final caption
          {finalsOmitted === 1 ? "" : "s"} arrived after that limit and{" "}
          {finalsOmitted === 1 ? "was" : "were"} not kept. A recovered copy starts at the beginning
          but may be missing later speech — it is not the whole meeting. The list above only shows
          recent captions.
        </p>
      )}
      {!isSpeechRecognitionSupported() && (
        <p className="cap-hint">Live captions need a browser that can bind speech recognition to your microphone track; pasting a transcript works everywhere.</p>
      )}
      <button
        type="button"
        className="pan-btn pan-btn-primary"
        disabled={pending}
        onClick={() => void run("end")}
      >
        {pending ? "Posting…" : "End meeting"}
      </button>
      <label className="cap-paste-label" htmlFor="cap-paste">
        Paste a transcript
      </label>
      <textarea
        id="cap-paste"
        className="cap-paste"
        value={paste}
        rows={4}
        placeholder="Maya: go-live moves to 22 Nov…"
        onChange={(event) => setPaste(event.target.value)}
      />
      <button
        type="button"
        className="pan-btn"
        disabled={pending || paste.trim().length === 0}
        onClick={() => void run("paste")}
      >
        Create meeting from transcript
      </button>
      {outcome && (
        <p className="cap-outcome" role="status">
          {outcome}
        </p>
      )}
    </section>
  );
}
