// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEMO_PROJECT } from "@office/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { api } from "../api/index.js";
import { useRecords } from "../api/records.js";
import { DEMO_PAGES } from "./AppNav.js";
import SidePanels from "./SidePanels.js";

afterEach(cleanup);

beforeEach(async () => {
  useRecords.setState({ myDay: null, pending: [], project: null, account: null, meeting: null });
  await useRecords.getState().load();
});

const CONFLICT_TRANSCRIPT = [
  "Maya: move go-live to 2026-12-01",
  "Arjun: move go-live to 2026-12-08",
].join("\n");

describe("ApprovalsPanel Phase 3 (mock api)", () => {
  it("shows exact evidence and blocks both conflicting approvals until one is rejected", async () => {
    await api.processMeeting({ zoneId: "acme_room", transcript: CONFLICT_TRANSCRIPT });
    await useRecords.getState().refetch(["proposed_changes", "meetings"]);
    render(<SidePanels pages={DEMO_PAGES} />);

    const drawer = screen.getByLabelText("Approvals");
    const evidence = within(drawer).getAllByTestId("change-evidence");
    expect(evidence).toHaveLength(2);
    expect(evidence[0].textContent).toContain("move go-live to 2026-12-01");
    expect(evidence[0].textContent).toContain("Maya");
    expect(within(drawer).getAllByTestId("change-kind")[0].textContent).toContain("Decision");
    expect(drawer.textContent).toContain("Needs clarification: conflicting proposal");
    expect(drawer.textContent).toContain("Cannot approve yet");

    const approves = within(drawer).getAllByRole("button", { name: "Approve" });
    expect((approves[0] as HTMLButtonElement).disabled).toBe(true);
    expect((approves[1] as HTMLButtonElement).disabled).toBe(true);

    // Rejecting one side resolves the conflict: the other becomes approvable.
    fireEvent.click(within(drawer).getAllByRole("button", { name: "Reject" })[0]);
    await waitFor(() => expect(within(drawer).queryAllByTestId("change-evidence")).toHaveLength(1));
    const remainingApprove = within(drawer).getByRole("button", { name: "Approve" });
    expect((remainingApprove as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(remainingApprove);
    await waitFor(
      () => expect(within(drawer).queryAllByTestId("change-evidence")).toHaveLength(0),
      { timeout: 15_000 },
    );
  }, 30_000);

  it("pastes a transcript into pending suggestions with evidence, then approval applies it", async () => {
    render(<SidePanels pages={DEMO_PAGES} />);
    fireEvent.click(screen.getByRole("button", { name: /^Approvals/ }));
    const paste = screen.getByLabelText("Paste a transcript");
    fireEvent.change(paste, {
      target: { value: "Arjun: I'll write up the status page idea by 2026-12-05.\nMaya: We could add a customer status page next quarter." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create meeting from transcript" }));

    await waitFor(() => expect(screen.queryByText(/Meeting created with/)).toBeTruthy());
    const drawer = screen.getByLabelText("Approvals");
    await waitFor(() => expect(within(drawer).getAllByTestId("change-evidence").length).toBeGreaterThan(0));

    // The hedged line stays a suggestion, with its exact quote and speaker.
    const badges = within(drawer).getAllByTestId("change-kind");
    expect(badges.some((b) => b.textContent?.includes("Suggestion"))).toBe(true);
    const evidenceText = within(drawer).getAllByTestId("change-evidence").map((e) => e.textContent).join(" ");
    expect(evidenceText).toContain("write up the status page idea by 2026-12-05");
    expect(evidenceText).toContain("Arjun");

    // Approving the suggestion card creates the task in My day / project records.
    const suggestionCard = within(drawer)
      .getAllByTestId("change-evidence")
      .find((e) => e.textContent?.includes("status page idea"));
    const card = suggestionCard?.closest("li");
    expect(card).toBeTruthy();
    fireEvent.click(within(card as HTMLElement).getByRole("button", { name: "Approve" }));
    await waitFor(
      () =>
        expect(
          within(drawer)
            .queryAllByTestId("change-evidence")
            .some((e) => e.textContent?.includes("status page idea")),
        ).toBe(false),
      { timeout: 15_000 },
    );
    const project = await api.projectStatus(DEMO_PROJECT.id);
    expect(project.tasks.some((t) => t.title === "Write up the status page idea")).toBe(true);
  }, 30_000);
});
