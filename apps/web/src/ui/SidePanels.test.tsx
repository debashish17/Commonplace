// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRecords } from "../api/records.js";
import { useAuth } from "../auth/session.js";
import { useNet } from "../net/store.js";
import { useMe } from "../office/me.js";
import AppNav, { DEMO_PAGES, OFFICE_PAGES } from "./AppNav.js";
import SidePanels from "./SidePanels.js";

// The look editor drives the 3D camera; the profile page's own behaviour is what is tested here.
vi.mock("../office/LookEditor.js", () => ({ default: () => <section aria-label="Your look" /> }));
vi.mock("../auth/profile.js", () => ({
  PASSWORD_MIN: 8,
  accountEmail: async () => "ada@example.org",
  renameMe: vi.fn(async () => null),
  changePassword: vi.fn(async () => null),
}));

beforeEach(() => {
  localStorage.clear();
  useRecords.setState({ loaded: true, accounts: [], projects: [], pending: [] });
});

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

const noop = () => {};

describe("the rail", () => {
  it("links every page, marking the open one, whose tile closes it back to the office", () => {
    render(<AppNav pages={OFFICE_PAGES} current="customers" linked onOpen={noop} collapsed={false} onToggle={noop} pending={0} />);
    const nav = screen.getByRole("navigation", { name: "App" });
    expect([...nav.querySelectorAll("a")].map((a) => a.textContent)).toEqual([
      "My day", "Approvals", "Customers", "Notes", "Team", "Profile",
    ]);
    expect(screen.getByRole("link", { name: "Customers" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Customers" }).getAttribute("href")).toBe("/app");
    expect(screen.getByRole("link", { name: "My day" }).getAttribute("href")).toBe("/app/my-day");
  });

  it("badges Approvals with what is waiting, and collapses to named icons", () => {
    const onToggle = vi.fn();
    render(<AppNav pages={OFFICE_PAGES} current={null} linked onOpen={noop} collapsed onToggle={onToggle} pending={3} />);
    expect(screen.getByRole("link", { name: "Approvals, 3 pending" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "App" }).querySelector("[aria-current]")).toBeNull();
    expect(screen.getByRole("link", { name: "Notes" }).textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
    expect(onToggle).toHaveBeenCalledOnce();
  });
});

describe("the side panels", () => {
  it("open one at a time beside the rail, all in the same panel, and close to the office", () => {
    render(<SidePanels pages={DEMO_PAGES} />);
    expect(screen.getByRole("heading", { name: "My day" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Notes" }));
    expect(document.querySelectorAll(".pan-drawer")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Notes" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.querySelector(".pan-drawer")).toBeNull();
    expect(screen.getByRole("navigation", { name: "App" }).querySelector("[aria-current]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Notes" }));
    fireEvent.click(screen.getByRole("button", { name: "Notes" }));
    expect(document.querySelector(".pan-drawer")).toBeNull();
  });

  it("give an organisation's pages addresses", () => {
    window.history.replaceState(null, "", "/app/notes");
    render(<SidePanels pages={OFFICE_PAGES} routed={{ current: "notes" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Collapse panel" }));
    expect(window.location.pathname).toBe("/app");
  });

  it("point an empty office at Customers from My day", () => {
    render(<SidePanels pages={OFFICE_PAGES} routed={{ current: "myday" }} />);
    expect(within(screen.getByRole("note")).getByRole("link", { name: "Set them up" }).getAttribute("href")).toBe("/app/customers");
  });

  it("show who is in the office, with statuses, on Team", () => {
    useMe.setState({ name: "Maya" });
    useNet.setState({
      status: "online",
      selfId: "s1",
      players: {
        s1: { id: "s1", userId: "dev-maya", name: "Maya", status: "working" },
        s2: { id: "s2", userId: "dev-arjun", name: "Arjun", status: "on_break" },
      } as never,
    });
    render(<SidePanels pages={OFFICE_PAGES} routed={{ current: "team" }} />);
    const presence = screen.getByRole("region", { name: "In the office" });
    expect(presence.textContent).toContain("Maya (you)");
    expect(presence.textContent).toContain("Working");
    expect(presence.textContent).toContain("On a break");
    expect(screen.queryByLabelText("Your status")).toBeNull();
  });
});

describe("the profile", () => {
  it("shows the account like any app: avatar, name, email, role, password, look, sign out", async () => {
    accounts();
    const signOut = vi.fn(async () => true);
    useAuth.setState({
      me: { userId: "u1", displayName: "Ada Lovelace", workspace: { id: "w1", name: "Brightside", role: "owner" } },
      signOut,
    } as never);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    try {
      render(<SidePanels pages={OFFICE_PAGES} routed={{ current: "profile" }} />);
      expect(await screen.findByText("AL")).toBeTruthy();
      expect(screen.getByText("Owner · Brightside")).toBeTruthy();
      await waitFor(() => expect(screen.getByText("ada@example.org")).toBeTruthy());
      expect(screen.getByRole("region", { name: "Your look" })).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Ada Lovelace");
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      fireEvent.click(screen.getByRole("button", { name: "Change" }));
      fireEvent.change(screen.getByLabelText("New password"), { target: { value: "longenough" } });
      fireEvent.change(screen.getByLabelText("Repeat it"), { target: { value: "different1" } });
      fireEvent.click(screen.getByRole("button", { name: "Save password" }));
      expect(screen.getByRole("alert").textContent).toBe("The two passwords do not match.");

      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
