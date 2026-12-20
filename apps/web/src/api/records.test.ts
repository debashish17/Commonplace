import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_ACCOUNT, DEMO_MILESTONE, DEMO_PROJECT } from "@office/shared";
import { api } from "./index.js";
import { focusOf, onRecordsChanged, recordName, useRecords } from "./records.js";

describe("records store", () => {
  beforeEach(async () => {
    useRecords.setState({ myDay: null, pending: [], project: null, account: null, meeting: null });
    await useRecords.getState().load();
  });

  it("loads my day and the demo statuses", () => {
    const state = useRecords.getState();
    expect(state.myDay?.items.length).toBeGreaterThan(0);
    expect(state.project?.milestones.map((m) => m.id)).toContain(DEMO_MILESTONE.id);
    expect(state.account?.commitments.length).toBe(1);
    expect(state.pending).toEqual([]);
    expect(state.meeting).toBeNull();
  });

  it("refetches the slices its kinds name", async () => {
    const { meetingId } = await api.processMeeting({ zoneId: "acme_room", fixture: "acme-sync" });
    await useRecords.getState().refetch(["proposed_changes", "meetings"]);
    const state = useRecords.getState();
    expect(state.pending).toHaveLength(4);
    expect(state.meeting?.id).toBe(meetingId);

    const change = state.pending.find((c) => c.type === "milestone_date")!;
    await api.approve(change.id);
    await useRecords.getState().refetch(["milestones"]);
    expect(
      useRecords.getState().project?.milestones.find((m) => m.id === DEMO_MILESTONE.id)?.targetDate,
    ).toBe("2026-11-22");
  });
});

describe("onRecordsChanged", () => {
  it("notifies only the refetched kind's listeners", async () => {
    const seen: string[] = [];
    const offBoard = onRecordsChanged("board", () => {
      seen.push("board");
    });
    const offTasks = onRecordsChanged("tasks", () => {
      seen.push("tasks");
    });
    await useRecords.getState().refetch(["board"]);
    expect(seen).toEqual(["board"]);
    offBoard();
    offTasks();
    await useRecords.getState().refetch(["tasks", "board"]);
    expect(seen).toEqual(["board"]);
  });

  it("skips a throwing listener and still notifies the rest", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const seen: string[] = [];
      const offBad = onRecordsChanged("bookings", () => {
        throw new Error("lane bug");
      });
      const offGood = onRecordsChanged("bookings", () => {
        seen.push("bookings");
      });
      await useRecords.getState().refetch(["bookings"]);
      expect(seen).toEqual(["bookings"]);
      expect(warn).toHaveBeenCalledOnce();
      offBad();
      offGood();
    } finally {
      warn.mockRestore();
    }
  });
});

describe("customers and projects (user-flow step 3)", () => {
  const account = (id: string, name: string) => ({ id, name, dealStage: "Live", ownerId: "maya" });
  const project = (id: string, accountId: string, name: string) => ({ id, accountId, name, ownerId: "maya" });

  it("focuses the demo project when present, else the first project and its customer", () => {
    const a = account("a1", "Alpha");
    const b = account("b1", "Beta");
    expect(focusOf([a, b], [project("p1", "b1", "Beta launch")])).toEqual({
      project: project("p1", "b1", "Beta launch"),
      account: b,
    });
    expect(focusOf([a], [])).toEqual({ project: null, account: a });
    expect(focusOf([], [])).toEqual({ project: null, account: null });
    expect(focusOf([DEMO_ACCOUNT], [project("p0", DEMO_ACCOUNT.id, "Aardvark"), DEMO_PROJECT]).project?.id).toBe(DEMO_PROJECT.id);
  });

  it("loads an empty organisation without asking for any status", async () => {
    const spy = vi.spyOn(api, "records").mockResolvedValue({ accounts: [], projects: [] });
    const status = vi.spyOn(api, "projectStatus");
    try {
      useRecords.setState({ loaded: false });
      await useRecords.getState().load();
      expect(useRecords.getState()).toMatchObject({ loaded: true, accounts: [], projects: [], project: null, account: null });
      expect(status).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      status.mockRestore();
    }
  });

  it("never reports an office with projects as empty while two loads overlap", async () => {
    // Opening the demo starts several loads at once; the one that is overtaken must not mark the
    // records loaded with the empty initial lists (the drawer would open the setup checklist).
    const seen: boolean[] = [];
    const unsubscribe = useRecords.subscribe((s) => seen.push(s.loaded && s.projects.length === 0));
    try {
      useRecords.setState({ loaded: false, accounts: [], projects: [] });
      await Promise.all([useRecords.getState().load(), useRecords.getState().load()]);
      expect(useRecords.getState().projects.length).toBeGreaterThan(0);
      expect(seen).not.toContain(true);
    } finally {
      unsubscribe();
    }
  });

  it("adds a customer and a project, then shows the new project's name on cards", async () => {
    const name = `Globex ${Date.now()}`;
    const added = await useRecords.getState().addAccount({ name, dealStage: "Prospect" });
    const proj = await useRecords.getState().addProject({ name: `${name} rollout`, accountId: added.id });
    expect(useRecords.getState().accounts.map((a) => a.name)).toContain(name);
    expect(recordName(proj.id)).toBe(`${name} rollout`);
  });
});
