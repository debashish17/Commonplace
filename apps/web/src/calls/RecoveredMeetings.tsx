import { useState } from "react";
import { api } from "../api/index.js";
import { useRecords } from "../api/records.js";
import {
  LIVE_SESSION_RECOVERY_NOTICE,
  postTranscriptAsMeeting,
  type EndMeetingDeps,
} from "./captions/endMeeting.js";
import { zoneName } from "./zones.js";
import {
  discardRecovery,
  isStaleBinding,
  pruneStaleRecoveries,
  useRecoveries,
  updateRecoveryText,
  type RecoveredMeeting,
  type RecoveryBinding,
} from "./recovery.js";

export interface RecoveredMeetingsProps {
  /** Test seam; the app posts through the real api (see TranscriptPanel). */
  deps?: EndMeetingDeps;
}

/**
 * Explicit review of recovered live-meeting transcripts (Phase 4A.3 room
 * recovery). Rendered by the call panel in every phase, including idle after
 * leaving the room: each recovery keeps its origin room, its own editable
 * copy and its own Save/Discard, entirely separate from the paste box and
 * from any current call. Saving posts under the origin room only; nothing
 * here ever submits on its own. Text lives in the in-memory recovery store
 * (`recovery.ts`), so edits survive collapse and room changes.
 */
export default function RecoveredMeetings({ deps }: RecoveredMeetingsProps) {
  const recoveries = useRecoveries((state) => state.recoveries);
  const notice = useRecoveries((state) => state.notice);
  const setNotice = useRecoveries((state) => state.setNotice);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const live: EndMeetingDeps = deps ?? {
    api,
    refetch: (kinds) => useRecords.getState().refetch(kinds),
  };
  const visible = recoveries.filter((entry) => !isStaleBinding(entry));

  if (visible.length === 0 && !notice) return null;

  async function save(entry: RecoveredMeeting): Promise<void> {
    if (savingId) return;
    if (isStaleBinding(entry)) {
      pruneStaleRecoveries();
      return;
    }
    // Re-check the request-time binding when the post settles: a callback
    // landing after an identity change is ignored, never saved or cleared
    // under the new identity.
    const binding: RecoveryBinding = {
      workspaceId: entry.workspaceId,
      userId: entry.userId,
      zoneId: entry.zoneId,
      sessionId: entry.sessionId,
    };
    setOutcome(null);
    setSavingId(entry.id);
    try {
      const result = await postTranscriptAsMeeting(live, {
        zoneId: entry.zoneId,
        transcript: entry.text,
      });
      if (isStaleBinding(binding)) return;
      if ("meetingId" in result) {
        discardRecovery(entry.id);
        setNotice(`Recovered meeting saved to ${zoneName(entry.zoneId)}.`);
      } else if ("recoveryNotice" in result) {
        setOutcome(result.recoveryNotice);
      } else {
        setOutcome(result.notice);
      }
    } catch (err) {
      if (!isStaleBinding(binding)) {
        setOutcome(err instanceof Error ? err.message : "saving the recovered transcript failed");
      }
    } finally {
      setSavingId(null);
    }
  }

  return (
    <section className="recovery-panel" aria-label="Recovered meeting transcripts" data-testid="recovered-meetings">
      <h3 className="recovery-title">Recovered meeting transcripts</h3>
      {notice && (
        <div className="recovery-notice-row">
          <p className="recovery-notice" role="status">
            {notice}
          </p>
          <button
            type="button"
            className="recovery-dismiss"
            aria-label="Dismiss saved confirmation"
            onClick={() => setNotice(null)}
          >
            ×
          </button>
        </div>
      )}
      {visible.map((entry, index) => {
        const origin = zoneName(entry.zoneId);
        const fieldId = `recovered-transcript-${index}`;
        return (
          <div
            className="recovery-card"
            data-testid="recovered-meeting"
            data-zone-id={entry.zoneId}
            key={entry.id}
          >
            <h4 className="recovery-origin">Recovered from {origin}</h4>
            <p className="recovery-note">{LIVE_SESSION_RECOVERY_NOTICE}</p>
            <p className="recovery-note">
              This copy may be incomplete and is kept separately from any paste or new call. Review
              and edit it, then save it under {origin} or discard it.
            </p>
            {entry.omittedFinals > 0 && (
              <p className="recovery-note" data-testid="recovery-omitted-warning">
                {entry.omittedFinals} later final caption{entry.omittedFinals === 1 ? "" : "s"}{" "}
                arrived after this copy reached its limit (first 1,000 finals / 100,000 characters)
                and {entry.omittedFinals === 1 ? "was" : "were"} not kept. This copy starts at the
                beginning of the meeting but may be missing later speech — do not treat it as the
                whole meeting.
              </p>
            )}
            <label className="recovery-label" htmlFor={fieldId}>
              Recovered transcript from {origin}
            </label>
            <textarea
              id={fieldId}
              className="recovery-text"
              value={entry.text}
              rows={4}
              onChange={(event) => updateRecoveryText(entry.id, event.target.value)}
            />
            <div className="recovery-actions">
              <button
                type="button"
                className="recovery-btn"
                disabled={savingId === entry.id || entry.text.trim().length === 0}
                onClick={() => void save(entry)}
              >
                {savingId === entry.id ? "Saving…" : "Save recovered meeting"}
              </button>
              <button
                type="button"
                className="recovery-btn"
                disabled={savingId === entry.id}
                onClick={() => discardRecovery(entry.id)}
              >
                Discard recovered transcript
              </button>
            </div>
          </div>
        );
      })}
      {outcome && (
        <p className="recovery-outcome" role="status" data-testid="recovered-outcome">
          {outcome}
        </p>
      )}
    </section>
  );
}
