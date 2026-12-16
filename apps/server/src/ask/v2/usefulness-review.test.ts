import { expect, it } from "vitest";
import { buildCorpus } from "../../eval/corpus.js";
import { EvalRepo } from "../../eval/repo.js";
import { askV2Question } from "./pipeline.js";

it("preserves separate project identities when two projects share a blocker", async () => {
  const corpus = buildCorpus();
  const projects = corpus.projects.filter((p) => p.workspaceId === "ws-eval-02").slice(0, 2);
  expect(projects).toHaveLength(2);
  for (const project of projects) {
    const task = corpus.tasks.find((t) => t.projectId === project.id)!;
    task.blockedReason = "vendor contract unsigned";
  }
  const response = await askV2Question({ repo: new EvalRepo(corpus), claims: { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" }, question: "Which projects are blocked and why?" });
  expect(response.kind).toBe("answer");
  if (response.kind !== "answer") throw new Error("Expected workspace blockers");
  for (const project of projects) expect(response.answer).toContain(project.name);
});
