// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRecords } from "../api/records.js";
import { useAuth } from "../auth/session.js";
import AppNav from "./AppNav.js";
import AppPage from "./AppPage.js";
import RightDrawer from "./RightDrawer.js";

// The look editor drives the 3D camera; the profile page's own behaviour is what is tested here.
vi.mock("../office/LookEditor.js", () => ({ default: () => <section aria-label="Your look" /> }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

function accounts() {
  vi.stubEnv("VITE_AUTH_MODE", "supabase");
  vi.stubEnv("VITE_SUPABASE_URL", "https://xyz.supabase.co");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon");
}

describe("app navigation", () => {
  it("offers the office and its pages, marking the current one; Team only with accounts", () => {
    render(<AppNav current="customers" collapsed={false} onToggle={() => {}} />);
    const nav = screen.getByRole("navigation", { name: "App" });
    expect([...nav.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Office", "Customers", "Notes", "Profile"]);
    expect(screen.getByRole("link", { name: "Customers" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Profile" }).getAttribute("href")).toBe("/app/profile");
    cleanup();
    accounts();
    render(<AppNav current="office" collapsed={false} onToggle={() => {}} />);
    expect(screen.getByRole("link", { name: "Team" }).getAttribute("href")).toBe("/app/team");
  });

  it("collapses to icons that keep their names, and says which way it toggles", () => {
    const onToggle = vi.fn();
    render(<AppNav current="notes" collapsed onToggle={onToggle} />);
    expect(screen.getByRole("link", { name: "Notes" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Customers" }).textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("closes a page back to the office with × or Escape", () => {
    window.history.replaceState(null, "", "/app/notes");
    render(<AppPage page="notes" />);
    expect(screen.getByRole("heading", { name: "Notes" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(window.location.pathname).toBe("/app");
    window.history.replaceState(null, "", "/app/customers");
    cleanup();
    render(<AppPage page="customers" />);
    fireEvent.click(screen.getByRole("button", { name: "Back to the office" }));
    expect(window.location.pathname).toBe("/app");
  });
});

describe("the right drawer", () => {
  it("holds only Approvals and My day, and points an empty office at Customers", () => {
    useRecords.setState({ loaded: true, accounts: [], projects: [], pending: [] });
    render(<RightDrawer />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Approvals", "My day"]);
    expect(screen.getByRole("link", { name: "Set them up" }).getAttribute("href")).toBe("/app/customers");
  });
});

describe("the profile page", () => {
  it("shows the account and signs out from there", async () => {
    accounts();
    const signOut = vi.fn(async () => true);
    useAuth.setState({
      me: { userId: "u1", displayName: "Ada", workspace: { id: "w1", name: "Brightside", role: "owner" } },
      signOut,
    } as never);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    try {
      render(<AppPage page="profile" />);
      expect(screen.getByText("Ada")).toBeTruthy();
      expect(screen.getByText("Owner · Brightside")).toBeTruthy();
      expect(screen.getByRole("region", { name: "Your look" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
