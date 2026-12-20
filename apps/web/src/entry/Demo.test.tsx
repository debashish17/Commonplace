// @vitest-environment jsdom
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { demoToken } from "@office/shared";
import { useRecords } from "../api/records.js";
import { useDemo } from "../auth/demo.js";
import { currentWorkspaceId, getAuthToken } from "../auth/session.js";
import { useLoading } from "../office/loading.js";
import { useMe } from "../office/me.js";
import { ASKED_EVENT } from "../ui/AskPanel.js";
import { GuestDemo } from "./Demo.js";

const net = vi.hoisted(() => ({ starts: 0, stops: 0 }));
vi.mock("../net/connection.js", () => ({
  startNet: () => void net.starts++,
  stopNet: () => void net.stops++,
}));

const SECRET = "s".repeat(43);
const PEOPLE = [
  { key: "maya", name: "Maya" },
  { key: "arjun", name: "Arjun" },
];

let replies: { status: number; json: unknown }[];
let posts: number;

beforeEach(() => {
  useLoading.setState({ shown: true, gone: true }); // the office has loaded
  sessionStorage.clear();
  useDemo.setState({ status: "idle", session: null, error: null, active: false });
  useMe.setState({ name: "Maya" });
  useRecords.setState({ pending: [], load: async () => undefined } as never);
  net.starts = net.stops = 0;
  posts = 0;
  replies = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    expect(new URL(url).pathname).toBe("/demo/sessions");
    expect(init.method).toBe("POST");
    posts += 1;
    const reply = replies.shift() ?? {
      status: 201,
      json: { secret: SECRET, workspaceId: "demo-1", expiresAt: Date.now() + 3_600_000, people: PEOPLE },
    };
    return new Response(JSON.stringify(reply.json), { status: reply.status });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("GuestDemo", () => {
  it("opens a private copy and speaks for it only while the page is open", async () => {
    const view = render(<GuestDemo><p>office here</p></GuestDemo>);
    expect(screen.getByRole("status").textContent).toContain("Preparing");
    await screen.findByText("office here");
    expect(await getAuthToken()).toBe(demoToken(SECRET, "maya"));
    expect(currentWorkspaceId()).toBe("demo-1");
    expect(screen.getByRole("complementary", { name: "Demo guide" }).textContent).toContain("ends in 60 min");

    view.unmount();
    expect(await getAuthToken()).toBe("dev:Maya");
    expect(currentWorkspaceId()).not.toBe("demo-1");
  });

  it("starts one copy when React mounts the page twice", async () => {
    render(<StrictMode><GuestDemo><p>office here</p></GuestDemo></StrictMode>);
    await screen.findByText("office here");
    expect(posts).toBe(1);
    expect(currentWorkspaceId()).toBe("demo-1");
  });

  it("resumes the same copy after a reload instead of starting another", async () => {
    const first = render(<GuestDemo><p>office here</p></GuestDemo>);
    await screen.findByText("office here");
    first.unmount();
    render(<GuestDemo><p>office here</p></GuestDemo>);
    await screen.findByText("office here");
    expect(posts).toBe(1);
  });

  it("ticks the tour from what the visitor does, and switches person with a fresh join", async () => {
    render(<GuestDemo><p>office here</p></GuestDemo>);
    await screen.findByText("office here");
    const done = () => screen.getAllByRole("listitem").filter((li) => li.className === "done").length;
    expect(done()).toBe(0);

    act(() => useRecords.setState({ pending: [{ id: "c1" }] as never }));
    // The first step done, the guide steps aside to its pill; the pill brings it back.
    fireEvent.click(screen.getByRole("button", { name: "Demo guide (1/4)" }));
    expect(done()).toBe(1);
    act(() => useRecords.setState({ pending: [] }));
    expect(done()).toBe(2);
    act(() => void window.dispatchEvent(new Event(ASKED_EVENT)));
    expect(done()).toBe(3);

    fireEvent.click(screen.getByRole("button", { name: "Switch to Arjun" }));
    expect(done()).toBe(4);
    expect(useMe.getState().name).toBe("Arjun");
    expect(net).toEqual({ starts: 1, stops: 1 });
    expect(await getAuthToken()).toBe(demoToken(SECRET, "arjun"));
    expect(screen.getByRole("button", { name: "Switch to Maya" })).toBeTruthy();
  });

  it("waits for the office to load before showing the guide", async () => {
    useLoading.setState({ shown: false, gone: false });
    render(<GuestDemo><p>office here</p></GuestDemo>);
    await screen.findByText("office here");
    expect(screen.queryByRole("complementary", { name: "Demo guide" })).toBeNull();
    act(() => useLoading.setState({ shown: true, gone: true }));
    expect(screen.getByRole("complementary", { name: "Demo guide" })).toBeTruthy();
  });

  it("explains a full server and starts on retry", async () => {
    replies.push({ status: 503, json: { error: "demo_full", message: "Every demo office is in use." } });
    render(<GuestDemo><p>office here</p></GuestDemo>);
    await screen.findByRole("heading", { name: "The demo couldn't start" });
    expect(screen.getByText("Every demo office is in use.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("office here");
  });

  it("ends when the copy runs out and offers a new one", async () => {
    replies.push({ status: 201, json: { secret: SECRET, workspaceId: "demo-2", expiresAt: Date.now() + 50, people: PEOPLE } });
    render(<GuestDemo><p>office here</p></GuestDemo>);
    await screen.findByText("office here");
    await screen.findByRole("heading", { name: "Your demo has ended" });
    expect(net.stops).toBe(1);
    expect(sessionStorage.getItem("commonplace.demo")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start a new demo" }));
    await screen.findByText("office here");
  });
});
