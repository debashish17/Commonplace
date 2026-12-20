import "./entry.css";

/** Shown while the session or the office bundle loads; no three.js, so it paints at once. */
export function Waiting({ label = "Opening your office…" }: { label?: string }) {
  return (
    <div className="entry entry-waiting" data-testid="entry-waiting">
      <p role="status">{label}</p>
    </div>
  );
}
