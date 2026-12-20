import { useEffect } from "react";
import { navigate, PATHS, type AppPageName } from "../app/route.js";
import { authMode } from "../auth/session.js";
import NotesPanel from "../notes/NotesPanel.js";
import { PAGE_TITLE } from "./AppNav.js";
import CustomersPanel from "./CustomersPanel.js";
import ProfilePage from "./ProfilePage.js";
import TeamPanel from "./TeamPanel.js";

function Body({ page }: { page: AppPageName }) {
  const accounts = authMode() === "supabase";
  switch (page) {
    case "customers":
      return <CustomersPanel onInvite={accounts ? () => navigate(PATHS.team) : undefined} />;
    case "notes":
      return <NotesPanel />;
    case "team":
      return accounts ? <TeamPanel /> : <p className="pan-muted">Teams need accounts, which this build does not have.</p>;
    case "profile":
      return <ProfilePage />;
  }
}

/**
 * A page inside the app (customers, notes, team, profile): a sheet on the right, over the
 * office, which stays mounted and connected underneath. Closing it (×, Escape) returns to
 * the office; the profile page handles Escape itself, with the look editor.
 */
export default function AppPage({ page }: { page: AppPageName }) {
  useEffect(() => {
    if (page === "profile") return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") navigate(PATHS.office);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [page]);

  return (
    <section className="app-page" aria-label={PAGE_TITLE[page]}>
      <header className="app-page-head">
        <h1>{PAGE_TITLE[page]}</h1>
        <button type="button" className="pan-collapse" aria-label="Back to the office" onClick={() => navigate(PATHS.office)}>
          ×
        </button>
      </header>
      <div className="app-page-body">
        <Body page={page} />
      </div>
    </section>
  );
}
