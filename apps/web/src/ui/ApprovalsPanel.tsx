import { useState } from "react";
import { approvalBlockers, type ProposedChange, type UnresolvedField } from "@office/shared";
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
export default function ApprovalsPanel() {
  const pending = useRecords((s) => s.pending);
  const meeting = useRecords((s) => s.meeting);
  const receipts = useReceipts({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
      {meeting && (
        <section className="pan-meeting-summary" aria-label="Meeting summary">
          <MeetingAgenda meetingId={meeting.id} />
          <h3>Meeting summary</h3>
          <p>{meeting.summary}</p>
          {meeting.decisions.length > 0 && (
            <ul>
              {meeting.decisions.map((d, i) => (
                <li key={i}>{d.text}</li>
              ))}
            </ul>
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
            pendingIds={new Set(pending.map((c) => c.id))}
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
