// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { askV2Mock } = vi.hoisted(() => ({ askV2Mock: vi.fn() }));
vi.mock("../api/v2.js", () => ({
  askV2Api: { askV2: askV2Mock },
}));

const { default: AskPanel } = await import("./AskPanel.js");

afterEach(() => {
  cleanup();
  askV2Mock.mockReset();
});

async function ask(question: string) {
  render(<AskPanel />);
  fireEvent.change(screen.getByLabelText("Your question"), { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  return screen.findByRole("status");
}

describe("AskPanel", () => {
  it("shows a cited answer to the status question", async () => {
    const { ApiError } = await import("../api/http.js");
    askV2Mock.mockRejectedValue(new ApiError(503, "v2_disabled", "V2 ask is disabled (V2_ENABLED)"));
    const status = await ask("What's the status of the Acme integration?");
    expect(status.textContent).toContain("go-live");
    expect(status.querySelectorAll(".pan-sources li").length).toBeGreaterThan(0);
  });

  it("shows the no-record state when the office abstains", async () => {
    const { ApiError } = await import("../api/http.js");
    askV2Mock.mockRejectedValue(new ApiError(503, "v2_disabled", "V2 ask is disabled (V2_ENABLED)"));
    const status = await ask("Who is Acme's CEO?");
    expect(status.textContent).toContain("I don't have a record of that.");
    expect(status.textContent).toContain("No record found");
    expect(status.querySelector(".pan-sources")).toBeNull();
  });

  it("never submits a blank question", () => {
    render(<AskPanel />);
    expect((screen.getByRole("button", { name: "Ask" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes to a small button and reopens without the old answer", async () => {
    const { ApiError } = await import("../api/http.js");
    askV2Mock.mockRejectedValue(new ApiError(503, "v2_disabled", "V2 ask is disabled (V2_ENABLED)"));
    await ask("What's the status of the Acme integration?");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByLabelText("Your question")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ask the office" }));
    expect(screen.getByLabelText("Your question")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders V2 claims with citations when V2 answers", async () => {
    askV2Mock.mockResolvedValue({
      kind: "answer",
      answer: "Acme Payments Integration Go-live is 2026-11-22",
      claims: [{
        text: "Acme Payments Integration Go-live is 2026-11-22",
        evidence: [{
          sourceType: "milestone",
          sourceId: "00000000-0000-4000-8000-000000000001",
          revision: 2,
          authority: "current",
          label: "Go-live",
        }],
      }],
    });
    const status = await ask("What's the status of the Acme integration?");
    expect(status.textContent).toContain("Acme Payments Integration");
    fireEvent.click(screen.getByRole("button", { name: "Citations for claim 1" }));
    expect(status.textContent).toContain("current Go-live");
  });

  it("offers clarification choices and follows up with the choice", async () => {
    askV2Mock
      .mockResolvedValueOnce({
        kind: "clarification",
        question: "Which one do you mean?",
        candidates: [
          { id: "00000000-0000-4000-8000-000000000002", name: "Acme Corp", kind: "account" },
          { id: "00000000-0000-4000-8000-000000000003", name: "Acme Holdings", kind: "account" },
        ],
      })
      .mockResolvedValueOnce({
        kind: "answer",
        answer: "Acme Corp is in stage qualified",
        claims: [{
          text: "Acme Corp is in stage qualified",
          evidence: [{
            sourceType: "account",
            sourceId: "00000000-0000-4000-8000-000000000002",
            revision: 1,
            authority: "current",
            label: "Acme Corp",
          }],
        }],
      });
    render(<AskPanel />);
    fireEvent.change(screen.getByLabelText("Your question"), { target: { value: "What is the status of Acme?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Which one do you mean?");
    fireEvent.click(screen.getByRole("button", { name: "Choose Acme Corp" }));
    const after = await screen.findByRole("status");
    expect(after.textContent).toContain("Acme Corp");
    expect(askV2Mock).toHaveBeenCalledTimes(2);
  });

  it("sends user turns as prior turns for follow-ups", async () => {
    askV2Mock
      .mockResolvedValueOnce({ kind: "abstained", answer: "I don't have a record of that." })
      .mockResolvedValueOnce({ kind: "abstained", answer: "I don't have a record of that." });
    render(<AskPanel />);
    fireEvent.change(screen.getByLabelText("Your question"), { target: { value: "What changed for Quality?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("status");
    fireEvent.change(screen.getByLabelText("Your question"), { target: { value: "Who approved that change?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findAllByRole("status");
    expect(askV2Mock).toHaveBeenLastCalledWith(
      expect.objectContaining({ question: "Who approved that change?" }),
    );
    expect(askV2Mock.mock.calls[1]?.[0]).toMatchObject({ priorTurns: ["What changed for Quality?"] });
  });
});
