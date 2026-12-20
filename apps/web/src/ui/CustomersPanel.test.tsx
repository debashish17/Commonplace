// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useRecords } from "../api/records.js";
import CustomersPanel from "./CustomersPanel.js";

const GLOBEX = { id: "11111111-1111-4111-8111-111111111111", name: "Globex", dealStage: "Prospect", ownerId: "u1" };
const ROLLOUT = { id: "22222222-2222-4222-8222-222222222222", accountId: GLOBEX.id, name: "Rollout", ownerId: "u1" };

let addAccount: ReturnType<typeof vi.fn>;
let addProject: ReturnType<typeof vi.fn>;

beforeEach(() => {
  addAccount = vi.fn(async () => {
    useRecords.setState({ accounts: [GLOBEX] });
    return GLOBEX;
  });
  addProject = vi.fn(async () => {
    useRecords.setState({ projects: [ROLLOUT] });
    return ROLLOUT;
  });
  useRecords.setState({ loaded: true, accounts: [], projects: [], addAccount, addProject } as never);
});

afterEach(cleanup);

describe("CustomersPanel", () => {
  it("walks an empty office through a customer, then a project, then lists them", async () => {
    const onInvite = vi.fn();
    render(<CustomersPanel onInvite={onInvite} />);
    const setup = screen.getByRole("region", { name: "Set up your office" });
    expect(within(setup).getByText(/Add a customer first/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Customer name"), { target: { value: " Globex " } });
    fireEvent.click(within(screen.getByRole("form", { name: "Add a customer" })).getByRole("button", { name: "Add" }));
    await screen.findByRole("listitem", { name: "Add your first customer, done" });
    expect(addAccount).toHaveBeenCalledWith({ name: "Globex", dealStage: "Prospect" });

    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Rollout" } });
    fireEvent.click(within(screen.getByRole("form", { name: "Add a project" })).getByRole("button", { name: "Add" }));
    await screen.findByRole("region", { name: "Customers and projects" });
    expect(addProject).toHaveBeenCalledWith({ name: "Rollout", accountId: GLOBEX.id });
    expect(screen.getByText("Rollout")).toBeTruthy();
  });

  it("offers the Team tab only when invitations exist, and shows server refusals", async () => {
    addAccount.mockRejectedValueOnce(new Error('a customer named "Globex" already exists'));
    const onInvite = vi.fn();
    const view = render(<CustomersPanel />);
    expect(screen.queryByRole("button", { name: "Open the Team tab" })).toBeNull();
    view.unmount();

    render(<CustomersPanel onInvite={onInvite} />);
    fireEvent.click(screen.getByRole("button", { name: "Open the Team tab" }));
    expect(onInvite).toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Customer name"), { target: { value: "Globex" } });
    fireEvent.click(within(screen.getByRole("form", { name: "Add a customer" })).getByRole("button", { name: "Add" }));
    expect((await screen.findByRole("alert")).textContent).toContain("already exists");
  });
});
