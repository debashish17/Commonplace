import { useState } from "react";
import {
  AskRequest,
  AskResult,
  type AskResult as AskResultData,
  type AskSource,
  type AskV2Response as AskV2ResponseData,
  type EvidenceClaim,
} from "@office/shared";
import { api } from "../api/index.js";
import { askV2Api } from "../api/v2.js";
import { ApiError } from "../api/http.js";
import { formatReceiptLine } from "../receipts/format.js";
import { useReceipts } from "../receipts/store.js";

/**
 * Ask-the-office (DESIGN_SPEC 9): a single-line input at the bottom centre; the answer
 * renders above it so the panel expands upwards. Answers show their sources; an
 * abstention shows the no-record state. Reads through `api` (the mock until P3-C).
 * When the server offers V2 (`V2_ENABLED`), the panel prefers the grounded V2
 * answer (claims with authority citations, clarification choices, follow-ups);
 * a `v2_disabled` answer (server off, or the mock) falls back to the legacy
 * answer so the demo never breaks.
 *
 * Sources with a receipt (P6-R) render as chips — record, source meeting and approver —
 * that open the receipt or the meeting on click. The cite-or-abstain rules are unchanged.
 */

const MAX_TURNS = 3;

/** Fired on window after every answered question (the guest demo tour ticks its step). */
export const ASKED_EVENT = "office:asked";

export default function AskPanel() {
  const [open, setOpen] = useState(true);
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<AskResultData | null>(null);
  const [v2, setV2] = useState<AskV2ResponseData | null>(null);
  const [turns, setTurns] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openSource, setOpenSource] = useState<string | null>(null);
  const [meetingText, setMeetingText] = useState<Record<string, string>>({});
  const receipts = useReceipts({});

  function sourceKey(source: AskSource): string {
    return `${source.type}:${source.id}`;
  }

  /** The latest approved receipt behind a source: the record's own, or the meeting's. */
  function receiptFor(source: AskSource) {
    if (source.type === "meeting") {
      return receipts.find(
        (receipt) => receipt.meetingId === source.id && receipt.decision === "approved",
      );
    }
    return receipts.find(
      (receipt) => receipt.recordId === source.id && receipt.decision === "approved",
    );
  }

  function close() {
    setOpen(false);
    setResult(null);
    setV2(null);
    setTurns([]);
    setError(null);
    setOpenSource(null);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    await ask(question);
  }

  async function ask(raw: string) {
    const text = raw.trim();
    const parsed = AskRequest.safeParse({ question: text });
    if (!parsed.success || pending) return;
    setPending(true);
    setError(null);
    setOpenSource(null);
    const priorTurns = turns;
    try {
      const answer = await askV2Api.askV2({ question: parsed.data.question, priorTurns });
      setV2(answer);
      setResult(null);
      window.dispatchEvent(new Event(ASKED_EVENT));
    } catch (err) {
      if (err instanceof ApiError && err.code === "v2_disabled") {
        // Legacy path (server flag off or mock): same answer as before.
        try {
          setResult(AskResult.parse(await api.ask(parsed.data.question)));
          setV2(null);
          window.dispatchEvent(new Event(ASKED_EVENT));
        } catch (legacyErr) {
          setResult(null);
          setV2(null);
          setError(legacyErr instanceof Error ? legacyErr.message : "asking failed");
        }
      } else {
        setResult(null);
        setV2(null);
        setError(err instanceof Error ? err.message : "asking failed");
      }
    } finally {
      setPending(false);
      setTurns((t) => [...t.slice(-(MAX_TURNS - 1)), parsed.data.question]);
    }
  }

  function choose(candidate: { name: string }) {
    const followUp = `What is the status of ${candidate.name}?`;
    setQuestion(followUp);
    void ask(followUp);
  }

  async function toggle(source: AskSource) {
    const key = sourceKey(source);
    if (openSource === key) {
      setOpenSource(null);
      return;
    }
    setOpenSource(key);
    if (source.type === "meeting" && meetingText[source.id] === undefined) {
      try {
        const meeting = await api.meeting(source.id);
        setMeetingText((texts) => ({ ...texts, [source.id]: meeting.summary }));
      } catch {
        setMeetingText((texts) => ({ ...texts, [source.id]: "Could not load the meeting." }));
      }
    }
  }

  if (!open) {
    return (
      <button type="button" className="pan-mini pan-mini-ask" aria-expanded="false" onClick={() => setOpen(true)}>
        Ask the office
      </button>
    );
  }
  return (
    <section className="pan-ask" aria-label="Ask the office">
      {result && (
        <div className="pan-ask-result" role="status">
          <p>{result.answer}</p>
          {result.abstained ? (
            <p className="pan-muted">No record found — try the Acme integration status.</p>
          ) : (
            <ul className="pan-sources">
              {result.sources.map((s) => {
                const receipt = receiptFor(s);
                const meeting = s.meetingLabel ?? receipt?.meetingLabel;
                const approver = s.approverName ?? receipt?.deciderName;
                const chip = receipt !== undefined || meeting !== undefined || s.type === "meeting";
                const key = sourceKey(s);
                return (
                  <li key={key}>
                    {chip ? (
                      <button
                        type="button"
                        className="pan-btn"
                        aria-label="Show receipt details"
                        aria-expanded={openSource === key}
                        onClick={() => void toggle(s)}
                      >
                        <span className="pan-source-type">{s.type}</span> {s.label}
                        {s.type !== "meeting" && meeting !== undefined && approver !== undefined
                          ? ` · ${meeting} · ${approver}`
                          : ""}
                      </button>
                    ) : (
                      <>
                        <span className="pan-source-type">{s.type}</span> {s.label}
                      </>
                    )}
                    {openSource === key && (
                      <p className="pan-item-reason">
                        {s.type === "meeting"
                          ? (meetingText[s.id] ?? "Loading…")
                          : receipt
                            ? formatReceiptLine(receipt)
                            : ""}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      {v2 && (
        <V2Result
          answer={v2}
          openSource={openSource}
          toggle={(key) => setOpenSource((cur) => (cur === key ? null : key))}
          choose={choose}
        />
      )}
      {error && (
        <p className="pan-error" role="alert">
          {error}
        </p>
      )}
      <form className="pan-ask-form" onSubmit={(e) => void submit(e)}>
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask the office…"
          aria-label="Your question"
          maxLength={500}
        />
        <button type="submit" className="pan-btn" disabled={pending || question.trim().length === 0}>
          {pending ? "Asking…" : "Ask"}
        </button>
        <button type="button" className="pan-collapse pan-ask-close" aria-label="Close" title="Close" onClick={close}>
          ×
        </button>
      </form>
    </section>
  );
}

function authorityTag(authority: string): string {
  if (authority === "approved") return "approved";
  if (authority === "pending") return "pending";
  if (authority === "rejected") return "rejected";
  if (authority === "statement") return "said";
  return "current";
}

function V2Result({
  answer,
  openSource,
  toggle,
  choose,
}: {
  answer: AskV2ResponseData;
  openSource: string | null;
  toggle: (key: string) => void;
  choose: (candidate: { name: string }) => void;
}) {
  if (answer.kind === "abstained") {
    return (
      <div className="pan-ask-result" role="status">
        <p>{answer.answer}</p>
        <p className="pan-muted">No record found — try the Acme integration status.</p>
      </div>
    );
  }
  if (answer.kind === "clarification") {
    return (
      <div className="pan-ask-result" role="status">
        <p>{answer.question}</p>
        <ul className="pan-sources">
          {answer.candidates.map((c) => (
            <li key={`${c.kind}:${c.id}`}>
              <button
                type="button"
                className="pan-btn"
                aria-label={`Choose ${c.name}`}
                onClick={() => choose(c)}
              >
                <span className="pan-source-type">{c.kind}</span> {c.name}
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="pan-ask-result" role="status">
      <p>{answer.answer}</p>
      {(answer.interval || answer.coverage) && (
        <p className="pan-muted">
          {answer.interval ? `Interval ${answer.interval.start} to ${answer.interval.end}. ` : ""}
          {answer.coverage?.gaps.length
            ? `History coverage has ${answer.coverage.gaps.length} gap(s). `
            : ""}
        </p>
      )}
      <ul className="pan-sources">
        {answer.claims.map((claim: EvidenceClaim, i: number) => {
          const key = `claim-${i}`;
          return (
            <li key={key}>
              <button
                type="button"
                className="pan-btn"
                aria-label={`Citations for claim ${i + 1}`}
                aria-expanded={openSource === key}
                onClick={() => toggle(key)}
              >
                {claim.text}
              </button>
              {openSource === key && (
                <p className="pan-item-reason">
                  {claim.evidence
                    .map((e) => [
                      `${authorityTag(e.authority)} ${e.label}`,
                      e.approverName ? `approved by ${e.approverName}` : null,
                      e.meetingLabel ? `in ${e.meetingLabel}` : null,
                      e.excerpt ? `"${e.excerpt}"` : null,
                    ]
                      .filter(Boolean)
                      .join(" · "))
                    .join("\n")}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {answer.kind === "partial" && answer.missing.length > 0 && (
        <p className="pan-muted">Missing evidence: {answer.missing.join(" ")}</p>
      )}
    </div>
  );
}
