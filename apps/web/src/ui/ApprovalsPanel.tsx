import { useEffect, useState } from "react";
import {
  approvalBlockers,
  type Meeting,
  type ProposedChange,
  type UnresolvedField,
} from "@office/shared";
import type { ApprovalsTarget } from "../calls/reviewAccess.js";
import { api } from "../api/index.js";
import { useRecords } from "../api/records.js";
import MeetingAgenda from "../bookings/MeetingAgenda.js";
import { useReceipts } from "../receipts/store.js";
import { formatDecisionLine, formatReceiptLine } from "../receipts/format.js";
import { useOfficeUi } from "../office/state.js";
import { refetchAfterDecision } from "./actions.js";
import { changeRows, changeTitle } from "./format.js";

const KIND_LABELS: Record<string, string> = {
  suggestion: "Suggestion — not yet decided",
  decision: "Decision",
  commitment: "Commitment",
};

const UNRESOLVED_LABELS: Record<UnresolvedField, string> = {
  owner: "owner",
  date: "date",
  target: "target record",
  account: "account",
  project: "project",
  milestone: "milestone",
  evidence: "supporting evidence",
  conflict: "conflicting proposal",
};

function ChangeCard({
  change,
  busy,
  pendingIds,
  onDecide,
}: {
  change: ProposedChange;
  busy: boolean;
  pendingIds: ReadonlySet<string>;
  onDecide: (id: string, decision: "approve" | "reject") => void;
}) {
  const blockers = approvalBlockers(change, pendingIds);
  const blocked = blockers.length > 0;
  return (
    <li className="pan-item pan-change" data-change-id={change.id}>
      <div className="pan-change-head">
        <p className="pan-item-title">{changeTitle(change.type)}</p>
        <span>
          {change.kind && (
            <span className="pan-kind-badge" data-testid="change-kind">
              {KIND_LABELS[change.kind] ?? change.kind}
            </span>
          )}{" "}
          {change.needsReview && <span className="pan-review">Needs review</span>}
        </span>
      </div>
      <dl className="pan-rows">
        {changeRows(change).map((row) => (
          <div key={row.field} className="pan-row">
            <dt>{row.label}</dt>
            <dd>
              {row.before !== undefined ? (
                <>
                  <span className="pan-before">{row.before}</span>
                  <span className="pan-arrow" aria-hidden="true"> → </span>
                </>
              ) : (
                <span className="pan-new" aria-hidden="true">+ </span>
              )}
              <span className="pan-after">{row.after}</span>
            </dd>
          </div>
        ))}
      </dl>
      {change.evidence !== undefined && change.evidence.length > 0 && (
        <div className="pan-evidence" data-testid="change-evidence">
          <p className="pan-evidence-label">Supporting transcript</p>
          <ul>
            {change.evidence.map((span, i) => (
              <li key={i}>
                “{span.quote}”
                {span.speaker ? <span className="pan-evidence-speaker"> — {span.speaker}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      {change.unresolvedFields !== undefined && change.unresolvedFields.length > 0 && (
        <p className="pan-clarify" role="note">
          Needs clarification: {change.unresolvedFields.map((f) => UNRESOLVED_LABELS[f]).join(", ")}
        </p>
      )}
      {blocked && (
        <p className="pan-blocked" role="note">
          Cannot approve yet: {blockers.join("; ")}. Reject one side or clarify it in a later meeting.
        </p>
      )}
      <div className="pan-change-actions">
        <button
          type="button"
          className="pan-btn pan-btn-primary"
          disabled={busy || blocked}
          title={blocked ? `Cannot approve yet: ${blockers.join("; ")}` : undefined}
          onClick={() => onDecide(change.id, "approve")}
        >
          Approve
        </button>
        <button type="button" className="pan-btn" disabled={busy} onClick={() => onDecide(change.id, "reject")}>
          Reject
        </button>
      </div>
    </li>
  );
}

/**
 * Paste-a-transcript entry (Phase 3): posts the transcript to the meetings
 * pipeline in the room the avatar is in (Acme room by default), then the
 * proposals it creates appear in this drawer for review. One idempotency
 * key is kept per attempt text, so retrying after a network error replays
 * the same submission instead of creating the meeting twice; editing the
 * text starts a new attempt with a new key.
 */
function PasteTranscriptForm() {
  const zone = useOfficeUi((s) => s.zone);
  const zoneId = zone?.id ?? "acme_room";
  const [paste, setPaste] = useState("");
  const [pasteKey, setPasteKey] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);

  async function submit() {
    if (pending || paste.trim().length === 0) return;
    const key = pasteKey ?? crypto.randomUUID();
    if (pasteKey === null) setPasteKey(key);
    setPending(true);
    setOutcome(null);
    try {
      const result = await api.processMeeting({ zoneId, transcript: paste, idempotencyKey: key });
      await useRecords
        .getState()
        .refetch(["proposed_changes", "meetings", "tasks", "milestones", "commitments"])
        .catch(() => undefined);
      setPaste("");
      setPasteKey(null);
      setOutcome(
        `Meeting created with ${result.proposedChanges.length} proposed change${result.proposedChanges.length === 1 ? "" : "s"}.`,
      );
    } catch (err) {
      setOutcome(err instanceof Error ? err.message : "posting the transcript failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="pan-paste" aria-label="New meeting from transcript">
      <h3 className="pan-paste-title">New meeting from transcript</h3>
      <label htmlFor="pan-paste-text">Paste a transcript</label>
      <textarea
        id="pan-paste-text"
        className="pan-paste-text"
        value={paste}
        rows={4}
        disabled={pending}
        placeholder="Maya: go-live moves to 22 Nov…"
        onChange={(event) => {
          setPaste(event.target.value);
          setPasteKey(null);
        }}
      />
      <button
        type="button"
        className="pan-btn pan-btn-primary"
        disabled={pending || paste.trim().length === 0}
        onClick={() => void submit()}
      >
        {pending ? "Posting…" : "Create meeting from transcript"}
      </button>
      {outcome && (
        <p className="pan-notice" role="status">
          {outcome}
        </p>
      )}
    </section>
  );
}

/**
 * The approval drawer (DESIGN_SPEC 9): it replaces My day while changes are pending.
 * Each card shows before and after, the exact transcript evidence behind the
 * proposal (Phase 3), what still needs clarification, approve and reject; a
 * decision that conflicts (the change is no longer pending) refreshes the list
 * instead of failing silently. Proposals with approval blockers cannot be
 * approved until the conflict is resolved. Below the pending cards, the
 * decided history (P6-R) keeps every decision's receipt line — including
 * rejections, which never show as receipts anywhere else.
 */
export interface ApprovalsPanelProps {
  /**
   * Saved meeting a review action targeted (V2-3B.3 lead correction):
   * by meeting id when known, else by live session id (resolved via
   * the meeting's clientRequestId over participant-readable pending
   * meetings). Absent/null = the generic newest-first view.
   */
  target?: ApprovalsTarget | null;
  onClearTarget?: () => void;
}

export default function ApprovalsPanel({ target = null, onClearTarget }: ApprovalsPanelProps = {}) {
  const pendingAll = useRecords((s) => s.pending);
  const latestMeeting = useRecords((s) => s.meeting);
  const receipts = useReceipts({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const targetMeetingId = target?.meetingId;
  const targetSessionId = target?.sessionId;
  const focused = targetMeetingId !== undefined || targetSessionId !== undefined;
  const [focusedMeeting, setFocusedMeeting] = useState<Meeting | null>(null);
  const [focusState, setFocusState] = useState<"idle" | "resolving" | "resolved" | "failed">("idle");

  // Resolve the targeted meeting through the usual authorised reads
  // only (api.meeting is participant/workspace-filtered server-side):
  // a target the caller cannot read resolves to the failed state,
  // never to some other meeting.
  useEffect(() => {
    if (!focused) {
      setFocusedMeeting(null);
      setFocusState("idle");
      return;
    }
    let live = true;
    setFocusedMeeting(null);
    setFocusState("resolving");
    void (async () => {
      let found: Meeting | null = null;
      try {
        if (targetMeetingId !== undefined) {
          found = await api.meeting(targetMeetingId);
        } else if (targetSessionId !== undefined) {
          const list = await api.listPending().catch(() => [] as ProposedChange[]);
          for (const id of [...new Set(list.map((c) => c.sourceMeetingId))]) {
            const candidate = await api.meeting(id).catch(() => null);
            if (candidate && candidate.clientRequestId === targetSessionId) {
              found = candidate;
              break;
            }
          }
        }
      } catch {
        found = null;
      }
      if (!live) return;
      if (found) {
        setFocusedMeeting(found);
        setFocusState("resolved");
      } else {
        setFocusState("failed");
      }
    })();
    return () => {
      live = false;
    };
  }, [focused, targetMeetingId, targetSessionId]);

  const summaryMeeting = focused ? focusedMeeting : latestMeeting;
  const pending =
    focused && focusState === "resolved" && focusedMeeting
      ? pendingAll.filter((c) => c.sourceMeetingId === focusedMeeting.id)
      : focused
        ? []
        : pendingAll;
  const allPendingIds = new Set(pendingAll.map((c) => c.id));

  async function decide(id: string, decision: "approve" | "reject") {
    if (busy) return;
    setBusy(id);
    setNotice(null);
    try {
      await api[decision](id);
      await refetchAfterDecision();
    } catch (err) {
      const message = err instanceof Error ? err.message : "request failed";
      if (/no longer pending/.test(message)) {
        await useRecords.getState().refetch(["proposed_changes", "meetings"]).catch(() => undefined);
        setNotice("Already decided — the list was refreshed.");
      } else {
        setNotice(message);
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <PasteTranscriptForm />
      {focused && (
        <div className="pan-target" data-testid="approvals-target">
          <p role="status">
            {focusState === "resolving" && "Opening that meeting…"}
            {focusState === "failed" &&
              "That saved meeting is not available here — you may not have access to it, or it has not loaded. " +
                "Showing nothing instead of a different meeting."}
            {focusState === "resolved" && "Showing the meeting you just saved."}
          </p>
          <button type="button" className="pan-btn" onClick={() => onClearTarget?.()}>
            Show all pending changes
          </button>
        </div>
      )}
      {summaryMeeting && (
        <section className="pan-meeting-summary" aria-label="Meeting summary">
          <MeetingAgenda meetingId={summaryMeeting.id} />
          <h3>Meeting summary</h3>
          <p>{summaryMeeting.summary}</p>
          {summaryMeeting.decisions.length > 0 && (
            <ul>
              {summaryMeeting.decisions.map((d, i) => (
                <li key={i}>{d.text}</li>
              ))}
            </ul>
          )}
          {focused && focusState === "resolved" && pending.length === 0 && (
            <p className="pan-notice" role="status" data-testid="approvals-target-empty">
              No proposed changes are waiting for this meeting.
            </p>
          )}
        </section>
      )}
      {notice && (
        <p className="pan-notice" role="status">
          {notice}
        </p>
      )}
      <ul className="pan-list">
        {pending.map((change) => (
          <ChangeCard
            key={change.id}
            change={change}
            busy={busy !== null}
            pendingIds={allPendingIds}
            onDecide={(id, d) => void decide(id, d)}
          />
        ))}
      </ul>
      {receipts.length > 0 && (
        <section className="pan-decided" aria-label="Decided changes">
          <h3 className="pan-item-title">Decided</h3>
          <ul className="pan-list">
            {receipts.map((receipt) => (
              <li key={receipt.changeId} className="pan-item" data-testid="receipt-history">
                <p className="pan-item-title">{formatReceiptLine(receipt)}</p>
                <p className="pan-item-reason">{formatDecisionLine(receipt)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
