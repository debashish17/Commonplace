import { PATHS } from "../app/route.js";
import { Link } from "./Link.js";
import "./entry.css";

/**
 * The front page: a deliberately minimal placeholder until the landing page is designed.
 * It only has to route people to the three ways in.
 */
export function Landing() {
  return (
    <div className="entry">
      <header className="entry-top">
        <Link className="entry-brand" href={PATHS.landing}>
          Commonplace
        </Link>
        <Link href={PATHS.login}>Sign in</Link>
      </header>
      <main className="landing-hero">
        <h1>The office that remembers.</h1>
        <p>
          Meet your team in a shared office. Meetings propose updates to your projects and customer
          records, a person approves them, and anyone can ask what changed, with sources.
        </p>
        <div className="entry-row">
          <Link className="entry-button" href={PATHS.demo}>
            Try the demo
          </Link>
          <Link className="entry-button secondary" href={PATHS.signup}>
            Create your office
          </Link>
        </div>
      </main>
    </div>
  );
}
