// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Meeting, ProposedChange } from "@office/shared";
import { api } from "../api/index.js";
import { useRecords } from "../api/records.js";
import ApprovalsPanel from "./ApprovalsPanel.js";

/**
 * V2-3B.3 lead correction: the review action targets the saved
 * meeting (by id, or by live session id resolved via clientRequestId)
 * even when a different meeting is newest; unresolvable targets show
 * an explicit failed state instead of another meeting's proposals.
 */

const MEETING_A: Meeting = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  zoneId: "acme_room",
  startedAt: 1000,
  transcript: "Maya: older meeting words",
  summary: "OLDER meeting summary",
  decisions: [],
  clientRequestId: "live:session-a",
};
const MEETING_B: Meeting = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  zoneId: "project_room",
  startedAt: 2000,
  transcript: "Maya: newer meeting words",
  summary: "NEWER meeting summary",
  decisions: [],
  clientRequestId: "live:session-b",
};

function change(id: string, meetingId: string, quote: string, speaker: string): ProposedChange {
  return {
    id,
    type: "task_create",
    status: "pending",
    targetId: null,
    before: null,
    after: { title: `Task from ${quote}` },
    needsReview: false,
    sourceMeetingId: meetingId,
    evidence: [{ quote, speaker }],
  } as ProposedChange;
}

const CHANGE_A = change("c1", MEETING_A.id, "older meeting words", "Maya");
const CHANGE_B = change("c2", MEETING_B.id, "newer meeting words", "Arjun");

beforeEach(() => {
  useRecords.setState({
    myDay: null,
    pending: [CHANGE_A, CHANGE_B],
    project: null,
    account: null,
    meeting: MEETING_B,
  });
  vi.spyOn(api, "meeting").mockImplementation(async (id: string) => {
    if (id === MEETING_A.id) return MEETING_A;
    if (id === MEETING_B.id) return MEETING_B;
    throw new Error("unknown meeting");
  });
  vi.spyOn(api, "listPending").mockResolvedValue([CHANGE_A, CHANGE_B]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useRecords.setState({ myDay: null, pending: [], project: null, account: null, meeting: null });
});

describe("ApprovalsPanel targeted review (V2-3B.3 lead correction)", () => {
  it("targets the older saved meeting by id even though a newer meeting exists", async () => {
    render(<ApprovalsPanel target={{ meetingId: MEETING_A.id }} />);
    await waitFor(() => expect(screen.getByText("OLDER meeting summary")).toBeTruthy());
    expect(screen.queryByText("NEWER meeting summary")).toBeNull();
    const evidences = screen.getAllByTestId("change-evidence");
    expect(evidences).toHaveLength(1);
    expect(evidences[0].textContent).toContain("older meeting words");
    expect(document.body.textContent).not.toContain("newer meeting words");
    expect(screen.getByTestId("approvals-target").textContent).toContain(
      "Showing the meeting you just saved.",
    );
  });

  it("resolves a live session id target via the meeting's clientRequestId", async () => {
    render(<ApprovalsPanel target={{ sessionId: "live:session-a" }} />);
    await waitFor(() => expect(screen.getByText("OLDER meeting summary")).toBeTruthy());
    const evidences = screen.getAllByTestId("change-evidence");
    expect(evidences).toHaveLength(1);
    expect(evidences[0].textContent).toContain("older meeting words");
  });

  it("shows an explicit failed state for an unreadable target, never another meeting", async () => {
    const onClearTarget = vi.fn();
    render(<ApprovalsPanel target={{ meetingId: "missing-meeting" }} onClearTarget={onClearTarget} />);
    await waitFor(() =>
      expect(screen.getByTestId("approvals-target").textContent).toContain("not available here"),
    );
    expect(screen.queryByTestId("change-evidence")).toBeNull();
    expect(screen.queryByText("NEWER meeting summary")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show all pending changes" }));
    expect(onClearTarget).toHaveBeenCalledTimes(1);
  });

  it("shows the empty state when the targeted meeting has no waiting proposals", async () => {
    const meetingC: Meeting = {
      ...MEETING_B,
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      summary: "EMPTY meeting summary",
      clientRequestId: "live:session-c",
    };
    vi.spyOn(api, "meeting").mockImplementation(async () => meetingC);
    render(<ApprovalsPanel target={{ meetingId: meetingC.id }} />);
    await waitFor(() => expect(screen.getByText("EMPTY meeting summary")).toBeTruthy());
    expect(screen.getByTestId("approvals-target-empty").textContent).toContain(
      "No proposed changes are waiting for this meeting.",
    );
    expect(screen.queryByTestId("change-evidence")).toBeNull();
  });

  it("without a target keeps the generic newest-first view", async () => {
    render(<ApprovalsPanel />);
    expect(screen.getAllByTestId("change-evidence")).toHaveLength(2);
    expect(screen.queryByTestId("approvals-target")).toBeNull();
    expect(within(document.body).getByText("NEWER meeting summary")).toBeTruthy();
  });
});
