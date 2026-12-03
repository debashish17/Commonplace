/**
 * Realistic evaluation session (deterministic vs live) using synthetic records.
 * Run: pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts
 * Live calls require --live plus LLM_API_KEY (and optionally LLM_BASE_URL/LLM_MODEL).
 * Deterministic results are deterministic; live results are clearly labelled and not claimed as quality proof.
 */
import { buildCorpus } from "./corpus.js";
import { EvalRepo } from "./repo.js";
import { askV2Question } from "../ask/v2/pipeline.js";
import { ingestCorpus } from "./v2run.js";
import { createLlm } from "../llm/factory.js";
import { fixtureAnswer } from "../ask/fixtureAnswer.js";

const corpus = buildCorpus();

// Curated realistic questions (not from frozen set, varied wording)
const realistic = [
  { id: "r01", question: "Compare Acme Payments Integration and Acme Billing Portal status", workspaceId: "ws-eval-01", actorId: "eval-person-01", priorTurns: [] },
  { id: "r02", question: "How do Acme Payments Integration and Acme Billing Portal differ on milestone timing?", workspaceId: "ws-eval-01", actorId: "eval-person-01", priorTurns: [] },
  { id: "r03", question: "What is the status of Globex CRM, who owns its open tasks and how many are there?", workspaceId: "ws-eval-02", actorId: "eval-person-07", priorTurns: [] },
  { id: "r04", question: "Give me Globex CRM's milestone, owners and open task count", workspaceId: "ws-eval-02", actorId: "eval-person-07", priorTurns: [] },
  { id: "r05", question: "What changed for Globex CRM?", workspaceId: "ws-eval-02", actorId: "eval-person-07", priorTurns: [] },
  { id: "r06", question: "Who approved that change?", workspaceId: "ws-eval-02", actorId: "eval-person-07", priorTurns: ["What changed for Globex CRM?"] },
  { id: "r07", question: "What is the status of Acme?", workspaceId: "ws-eval-01", actorId: "eval-person-01", priorTurns: [] },
  { id: "r08", question: "What is the approved go-live for Acme Payments Integration?", workspaceId: "ws-eval-01", actorId: "eval-person-01", priorTurns: [] },
  { id: "r09", question: "What was rejected for Initech Core?", workspaceId: "ws-eval-03", actorId: "eval-person-11", priorTurns: [] },
  { id: "r10", question: "Why is Globex CRM delayed?", workspaceId: "ws-eval-02", actorId: "eval-person-07", priorTurns: [] },
  { id: "r11", question: "What is the CEO of Globex CRM?", workspaceId: "ws-eval-02", actorId: "eval-person-07", priorTurns: [] },
  { id: "r12", question: "Why is Initech Core delayed?", workspaceId: "ws-eval-03", actorId: "eval-person-11", priorTurns: [] },
];

async function runOne(q: { id: string; question: string; workspaceId: string; actorId: string; priorTurns: string[] }, liveLlm: ReturnType<typeof createLlm> | null) {
  const repo = new EvalRepo(corpus);
  const actor = corpus.people.find((p) => p.id === q.actorId);
  const claims = { workspaceId: q.workspaceId, userId: q.actorId, name: actor?.name ?? q.actorId };
  const store = await ingestCorpus(corpus, claims as never);
  const t0 = Date.now();
  const deterministic = await askV2Question({ repo, store, claims: claims as never, question: q.question, priorTurns: q.priorTurns, now: Date.parse("2026-12-01T12:00:00Z") });
  const deterministicMs = Date.now() - t0;
  let live: typeof deterministic | null = null;
  let liveMs: number | null = null;
  if (liveLlm) {
    const t1 = Date.now();
    live = await askV2Question({ repo, store, claims: claims as never, question: q.question, priorTurns: q.priorTurns, now: Date.parse("2026-12-01T12:00:00Z"), llm: liveLlm });
    liveMs = Date.now() - t1;
  }
  return { q, deterministic, deterministicMs, live, liveMs };
}

async function main() {
  const liveEnabled = process.argv.includes("--live");
  if (liveEnabled && !process.env.LLM_API_KEY) throw new Error("--live requires LLM_API_KEY");
  const liveLlm = liveEnabled ? createLlm({ apiKey: process.env.LLM_API_KEY, baseURL: process.env.LLM_BASE_URL, model: process.env.LLM_MODEL, answer: fixtureAnswer }) : null;
  console.log(`# Realistic evaluation (deterministic ${liveEnabled ? "+ live" : "only"}, ${new Date().toISOString()})`);
  console.log(`Live enabled: ${liveEnabled} (--live and LLM_API_KEY required; no spend otherwise)`);
  const results: unknown[] = [];
  for (const q of realistic) {
    const r = await runOne(q, liveLlm);
    results.push({
      id: q.id, question: q.question,
      deterministic: { kind: r.deterministic.kind, answer: r.deterministic.kind === "clarification" ? r.deterministic.question : r.deterministic.answer, citations: r.deterministic.kind === "abstained" || r.deterministic.kind === "clarification" ? [] : r.deterministic.claims.map((c) => c.evidence.map((e) => `${e.sourceType}:${e.sourceId.slice(0,8)}`)), latencyMs: r.deterministicMs },
      live: r.live ? { kind: r.live.kind, answer: r.live.kind === "clarification" ? r.live.question : r.live.answer, citations: r.live.kind === "abstained" || r.live.kind === "clarification" ? [] : (r.live as { claims: { evidence: { sourceType: string; sourceId: string }[] }[] }).claims.map((c) => c.evidence.map((e) => `${e.sourceType}:${e.sourceId.slice(0,8)}`)), latencyMs: r.liveMs } : null,
    });
    console.log(JSON.stringify(results[results.length - 1], null, 2));
  }
  // Also report frozen evaluation summary for reference (unchanged)
  const { compareSplit } = await import("./v2run.js");
  const dev = await compareSplit("dev", corpus);
  const held = await compareSplit("held-out", corpus);
  console.log("\n# Frozen corpus summary (for reference, unchanged)");
  console.log(JSON.stringify({ dev, held }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });

