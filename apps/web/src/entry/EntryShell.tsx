import type { ReactNode } from "react";
import { PATHS } from "../app/route.js";
import { Link } from "./Link.js";
import "./entry.css";

/** The frame every account page shares: the brand home link, one card, and an optional aside. */
export function EntryShell({
  label,
  title,
  lead,
  children,
}: {
  /** The card's accessible name (tests and screen readers find the page by it). */
  label: string;
  title: string;
  lead?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="entry">
      <header className="entry-top">
        <Link className="entry-brand" href={PATHS.landing}>
          Commonplace
        </Link>
        <Link href={PATHS.demo}>Try the demo</Link>
      </header>
      <main className="entry-main">
        <section className="entry-card" aria-label={label}>
          <h1>{title}</h1>
          {lead && <p className="entry-lead">{lead}</p>}
          {children}
        </section>
      </main>
    </div>
  );
}

/** A request's failure, read out to screen readers. */
export function FormError({ message }: { message: string | null }) {
  return message ? (
    <p className="entry-error" role="alert">
      {message}
    </p>
  ) : null;
}
