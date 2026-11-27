import { describe, expect, it } from "vitest";
import { Account, Project, Task } from "@office/shared";
import type { AuthClaims } from "@office/shared";
import { buildCorpus } from "./corpus.js";
import { EvalRepo, toUuid } from "./repo.js";

const CLAIMS: AuthClaims = { userId: "eval-person-01", name: "Maya Chen", workspaceId: "ws-eval-01" };

describe("EvalRepo (read-only corpus adapter)", () => {
  it("serves shared-shaped records that parse", async () => {
    const repo = new EvalRepo(buildCorpus());
    const accounts = await repo.accounts(CLAIMS);
    expect(accounts.length).toBeGreaterThan(0);
    for (const a of accounts) {
      expect(Account.safeParse(a).success).toBe(true);
    }
    const projects = await repo.projects(CLAIMS);
    for (const p of projects) {
      expect(Project.safeParse(p).success).toBe(true);
    }
    const tasks = await repo.tasks(CLAIMS);
    expect(tasks.length).toBeGreaterThan(0);
    for (const t of tasks) {
      expect(Task.safeParse(t).success).toBe(true);
    }
  });

  it("scopes by workspace and maps IDs both ways", async () => {
    const corpus = buildCorpus();
    const repo = new EvalRepo(corpus);
    expect(repo.toCorpusId(toUuid("eval-project-01"))).toBe("eval-project-01");
    expect(repo.toCorpusId("00000000-0000-0000-0000-000000000000")).toBeNull();
    const otherWs: AuthClaims = { ...CLAIMS, workspaceId: "ws-eval-02" };
    const projects = await repo.projects(otherWs);
    expect(projects.length).toBeGreaterThan(0);
    expect(await repo.projects({ ...CLAIMS, workspaceId: "ws-eval-99" })).toEqual([]);
    expect(await repo.meetings(otherWs)).toHaveLength(
      corpus.meetings.filter((m) => m.workspaceId === "ws-eval-02").length,
    );
  });

  it("is read-only and never exposes private notes", async () => {
    const repo = new EvalRepo(buildCorpus());
    await expect(repo.approveChange(CLAIMS, toUuid("eval-change-01"))).rejects.toThrow();
    await expect(repo.saveChanges(CLAIMS, [])).rejects.toThrow();
    const meetings = await repo.meetings(CLAIMS);
    expect(meetings.some((m) => m.transcript.includes("Private:"))).toBe(false);
  });
});
