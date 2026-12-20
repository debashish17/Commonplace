import { useEffect, useRef, useState, type ReactNode } from "react";
import { DEMO_QUESTIONS } from "@office/shared";
import { useRecords } from "../api/records.js";
import { PATHS } from "../app/route.js";
import { demoPersonKey, useDemo } from "../auth/demo.js";
import { stopNet, startNet } from "../net/connection.js";
import { useLoading } from "../office/loading.js";
import { useMe } from "../office/me.js";
import { ASKED_EVENT } from "../ui/AskPanel.js";
import { EntryShell } from "./EntryShell.js";
import { Link } from "./Link.js";
import { Waiting } from "./Waiting.js";
import "./demo.css";

function minutesLeft(expiresAt: number, now: number): number {
  return Math.max(0, Math.ceil((expiresAt - now) / 60_000));
}

/** Plays the other demo person: a fresh room join and fresh records, as that person. */
function playAs(name: string): void {
  useMe.setState({ name });
  stopNet();
  startNet();
  void useRecords.getState().load().catch(() => undefined);
}

/**
 * The guided tour over the guest office: the demo script in four steps, each ticked from
 * what the visitor actually did, plus who they are playing and how long the demo lasts.
 */
function DemoGuide() {
  const session = useDemo((s) => s.session)!;
  const name = useMe((s) => s.name);
  const pending = useRecords((s) => s.pending.length);
  const [open, setOpen] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const seen = useRef({ proposals: false });
  const [asked, setAsked] = useState(false);
  const [switched, setSwitched] = useState(false);
  // Shown once the office has loaded, never over the loading screen.
  const loaded = useLoading((s) => s.gone);
  if (pending > 0) seen.current.proposals = true;
  const processed = seen.current.proposals;
  const decided = processed && pending === 0;
  const playing = demoPersonKey(session);
  const other = session.people.find((p) => p.key !== playing);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    const onAsked = () => setAsked(true);
    window.addEventListener(ASKED_EVENT, onAsked);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener(ASKED_EVENT, onAsked);
    };
  }, []);

  const steps: { done: boolean; text: ReactNode }[] = [
    { done: processed, text: <>Walk into the Acme room and press <b>Process meeting</b>.</> },
    { done: decided, text: <>Approve or reject each proposed update under <b>Approvals</b>.</> },
    { done: asked, text: <>Ask the office: “{DEMO_QUESTIONS[0]!.question}”</> },
    { done: switched, text: <>Switch to {other?.name ?? "the other person"} and see the same office from their side.</> },
  ];

  // Centred on arrival; once the demo gets going it steps aside to the pill, out of the panels' way.
  const started = useRef(false);
  useEffect(() => {
    if (processed && !started.current) {
      started.current = true;
      setOpen(false);
    }
  }, [processed]);

  if (!loaded) return null;
  if (!open) {
    return (
      <button type="button" className="demo-guide-tab" onClick={() => setOpen(true)}>
        Demo guide ({steps.filter((s) => s.done).length}/{steps.length})
      </button>
    );
  }
  return (
    <aside className="demo-guide" aria-label="Demo guide">
      <header className="demo-guide-head">
        <h2>Guest demo</h2>
        <button type="button" className="pan-collapse" aria-label="Hide the demo guide" onClick={() => setOpen(false)}>
          ×
        </button>
      </header>
      <p className="demo-guide-note">
        A private copy for you, with sample data and a scripted AI. Nothing is saved; it ends in{" "}
        {minutesLeft(session.expiresAt, now)} min.
      </p>
      <ol className="demo-guide-steps">
        {steps.map((step, i) => (
          <li key={i} className={step.done ? "done" : undefined} aria-label={step.done ? "done" : undefined}>
            <span aria-hidden="true">{step.done ? "✓" : i + 1}</span>
            <p>{step.text}</p>
          </li>
        ))}
      </ol>
      <div className="demo-guide-row">
        <span>
          You are <b>{name}</b>
        </span>
        {other && (
          <button
            type="button"
            className="pan-btn"
            onClick={() => {
              setSwitched(true);
              playAs(other.name);
            }}
          >
            Switch to {other.name}
          </button>
        )}
      </div>
      <Link className="pan-btn pan-btn-primary demo-guide-cta" href={PATHS.signup}>
        Create your own office
      </Link>
    </aside>
  );
}

/**
 * `/demo` with a server API (user-flow step 4): starts or resumes this tab's private guest
 * copy, then shows the office (`children`) with the tour. When the copy runs out, or the
 * server is full, it says so and offers to start again.
 */
export function GuestDemo({ children }: { children: ReactNode }) {
  const status = useDemo((s) => s.status);
  const error = useDemo((s) => s.error);
  const expiresAt = useDemo((s) => s.session?.expiresAt);

  useEffect(() => {
    void useDemo.getState().start();
    return () => useDemo.getState().leave();
  }, []);

  useEffect(() => {
    if (expiresAt === undefined) return;
    const timer = window.setTimeout(() => {
      stopNet();
      useDemo.getState().end();
    }, Math.max(0, expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiresAt]);

  if (status === "ready") {
    return (
      <>
        {children}
        <DemoGuide />
      </>
    );
  }
  if (status === "failed" || status === "ended") {
    return (
      <EntryShell
        label="Demo"
        title={status === "ended" ? "Your demo has ended" : "The demo couldn't start"}
        lead={status === "ended" ? "Demo offices last an hour and keep nothing. Start a fresh one any time." : error ?? undefined}
      >
        <div className="entry-row">
          <button type="button" className="entry-button" onClick={() => void useDemo.getState().start()}>
            {status === "ended" ? "Start a new demo" : "Try again"}
          </button>
          <Link className="entry-button secondary" href={PATHS.signup}>
            Create your office
          </Link>
        </div>
      </EntryShell>
    );
  }
  return <Waiting label="Preparing your demo office…" />;
}
