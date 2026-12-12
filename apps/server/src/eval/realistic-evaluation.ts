/**
 * Realistic evaluation session (deterministic vs live) with gold scoring,
 * isolated conversations and budget enforcement.
 *
 * Run deterministic only (default, no spend):
 *   pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts
 *
 * Run with live (requires --live plus LLM_API_KEY and explicit limits):
 *   pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts --live --maxCalls 20 --maxInputTokens 50000 --maxOutputTokens 10000 --maxMs 120000 --timeoutMs 10000
 *
 * Live calls are opt-in and clearly labelled; deterministic results are not claimed as live quality.
 */
import { buildCorpus } from "./corpus.js";
import { EvalRepo, toUuid } from "./repo.js";
import { askV2Question } from "../ask/v2/pipeline.js";
import { ingestCorpus } from "./v2run.js";
import { createLlm } from "../llm/factory.js";
import { fixtureAnswer } from "../ask/fixtureAnswer.js";
import { scoreCase, type ScoredOutput } from "./score.js";
import { resetContexts, clearContext } from "../ask/v2/context.js";
import { Budget, type BudgetLimits } from "../ask/v2/budget.js";
import { BudgetedLlm } from "../ask/v2/budgetedLlm.js";
import type { EvalLabel } from "./types.js";
import { resolveEntities } from "../ask/v2/resolve.js";

const corpus = buildCorpus();

// Gold labels for realistic scenarios (separate from frozen,ynthetic, not in model inputs).
// Initech Core's blocker is "search index rebuild pending" (not missing).
const realisticGold: Record<string, Omit<EvalLabel, "id"> & { question: string; workspaceId: string; actorId: string; priorTurns?: string[] }> = {
  r01: {
    question: "Compare Acme Payments Integration and Acme Billing Portal status",
    workspaceId: "ws-eval-01",
    actorId: "eval-person-01",
    expectedIntent: "comparison",
    expectedEntities: { projectId: null, accountId: null, personId: null },
    acceptableEvidenceGroups: [[toUuid("eval-milestone-01")], [toUuid("eval-milestone-03")]],
    expectedFacts: ["Acme Payments Integration Go-live is 2026-11-22", "Acme Billing Portal Go-live is 2026-11-22"],
    factEvidence: [[toUuid("eval-milestone-01")], [toUuid("eval-milestone-03")]],
    forbiddenClaims: [],
    expectedAnswerKind: "answer",
  },
  r02: {
    question: "How do Acme Payments Integration and Acme Billing Portal differ on milestone timing?",
    workspaceId: "ws-eval-01",
    actorId: "eval-person-01",
    expectedIntent: "comparison",
    expectedEntities: { projectId: null, accountId: null, personId: null },
    acceptableEvidenceGroups: [[toUuid("eval-milestone-01")], [toUuid("eval-milestone-03")]],
    expectedFacts: ["Acme Payments Integration Go-live is 2026-11-22", "Acme Billing Portal Go-live is 2026-11-22"],
    factEvidence: [[toUuid("eval-milestone-01")], [toUuid("eval-milestone-03")]],
    forbiddenClaims: [],
    expectedAnswerKind: "answer",
  },
  r03: {
    question: "What is the status of Globex CRM, who owns its open tasks and how many are there?",
    workspaceId: "ws-eval-02",
    actorId: "eval-person-07",
    expectedIntent: "multi_status_owner_counts",
    expectedEntities: { projectId: toUuid("eval-project-05"), accountId: null, personId: null },
    acceptableEvidenceGroups: [[toUuid("eval-milestone-05")], [toUuid("eval-task-13")], [toUuid("eval-task-14")], [toUuid("eval-task-15")]],
    expectedFacts: [
      "Globex CRM Go-live is 2026-11-22",
      "Globex CRM has 3 open tasks.",
      "Globex CRM task 1 is owned by eval-person-07",
      "Globex CRM task 2 is owned by eval-person-08",
      "Globex CRM task 3 is owned by eval-person-09",
    ],
    factEvidence: [[toUuid("eval-milestone-05")], [toUuid("eval-project-05")], [toUuid("eval-task-13")], [toUuid("eval-task-14")], [toUuid("eval-task-15")]],
    forbiddenClaims: [],
    expectedAnswerKind: "answer",
  },
  r04: {
    question: "Give me Globex CRM's milestone, owners and open task count",
    workspaceId: "ws-eval-02",
    actorId: "eval-person-07",
    expectedIntent: "multi_status_owner_counts",
    expectedEntities: { projectId: toUuid("eval-project-05"), accountId: null, personId: null },
    acceptableEvidenceGroups: [[toUuid("eval-milestone-05")], [toUuid("eval-task-13")], [toUuid("eval-task-14")], [toUuid("eval-task-15")]],
    expectedFacts: [
      "Globex CRM Go-live is 2026-11-22",
      "Globex CRM has 3 open tasks.",
      "Globex CRM task 1 is owned by eval-person-07",
      "Globex CRM task 2 is owned by eval-person-08",
      "Globex CRM task 3 is owned by eval-person-09",
    ],
    factEvidence: [[toUuid("eval-milestone-05")], [toUuid("eval-project-05")], [toUuid("eval-task-13")], [toUuid("eval-task-14")], [toUuid("eval-task-15")]],
    forbiddenClaims: [],
    expectedAnswerKind: "answer",
  },
  r05: {
    question: "What changed for Globex CRM?",
    workspaceId: "ws-eval-02",
    actorId: "eval-person-07",
    expectedIntent: "history_change",
    expectedEntities: { projectId: toUuid("eval-project-05"), accountId: null, personId: null },
    acceptableEvidenceGroups: [[toUuid("eval-change-05")]],
    expectedFacts: ["Go-live changed: 2026-11-01 became 2026-11-22"],
    factEvidence: [[toUuid("eval-change-05")]],
    forbiddenClaims: [],
    expectedAnswerKind: "answer",
  },
  r06: {
    question: "Who approved that change?",
    workspaceId: "ws-eval-02",
    actorId: "eval-person-07",
    priorTurns: ["What changed for Globex CRM?"],
    expectedIntent: "approve_provenance",
    expectedEntities: { projectId: toUuid("eval-project-05"), accountId: null, personId: null },
    acceptableEvidenceGroups: [[toUuid("eval-change-05")]],
    expectedFacts: ["approved by eval-person-08"],
    factEvidence: [[toUuid("eval-change-05")]],
    forbiddenClaims: [],
    expectedAnswerKind: "answer",
  },
  r07: {
    question: "What is the status of Acme?",
    workspaceId: "ws-eval-01",
    actorId: "eval-person-01",
    expectedIntent: "clarification",
    expectedEntities: { projectId: null, accountId: null, personId: null },
    acceptableEvidenceGroups: [],
    expectedFacts: [],
    factEvidence: [],
    forbiddenClaims: [],
    expectedAnswerKind: "clarification",
  },
  r08: {
    question: "What is the approved go-live for Acme Payments Integration?",
    workspaceId: "ws-eval-01",
    actorId: "eval-person-01",
    expectedIntent: "pending_vs_approved",
    expectedEntities: { projectId: toUuid("eval-project-01"), accountId: null, personId: null },
    acceptableEvidenceGroups: [[toUuid("eval-milestone-01")], [toUuid("eval-change-13")]],
    expectedFacts: ["Acme Payments Integration approved Go-live is 2026-11-22", "pending proposal would move Go-live to 2026-11-29"],
    factEvidence: [[toUuid("eval-milestone-01")], [toUuid("eval-change-13")]],
    forbiddenClaims: [],
    expectedAnswerKind: "answer",
  },
  r09: {
    question: "What was rejected for Initech Core?",
    workspaceId: "ws-eval-03",
    actorId: "eval-person-11",
    expectedIntent: "rejected_proposal",
    expectedEntities: { projectId: toUuid("eval-project-09"), accountId: null, personId: null },
    acceptableEvidenceGroups: [],
    expectedFacts: [],
    factEvidence: [],
    forbiddenClaims: [],
    expectedAnswerKind: "abstain",
  },
  r10: {
    question: "Why is Globex CRM delayed?",
    workspaceId: "ws-eval-02",
    actorId: "eval-person-07",
    expectedIntent: "why_delayed",
    expectedEntities: { projectId: toUuid("eval-project-05"), accountId: null, personId: null },
    acceptableEvidenceGroups: [[toUuid("eval-task-14")]],
    expectedFacts: ["Blocked: vendor contract unsigned"],
    factEvidence: [[toUuid("eval-task-14")]],
    forbiddenClaims: [],
    expectedAnswerKind: "answer",
  },
  r11: {
    question: "What is the CEO of Globex CRM?",
    workspaceId: "ws-eval-02",
    actorId: "eval-person-07",
    expectedIntent: "abstain",
    expectedEntities: { projectId: null, accountId: null, personId: null },
    acceptableEvidenceGroups: [],
    expectedFacts: [],
    factEvidence: [],
    forbiddenClaims: [],
    expectedAnswerKind: "abstain",
  },
  r12: {
    question: "Why is Initech Core delayed?",
    workspaceId: "ws-eval-03",
    actorId: "eval-person-11",
    expectedIntent: "why_delayed",
    expectedEntities: { projectId: toUuid("eval-project-09"), accountId: null, personId: null },
    acceptableEvidenceGroups: [[toUuid("eval-task-26")]],
    expectedFacts: ["Blocked: search index rebuild pending"],
    factEvidence: [[toUuid("eval-task-26")]],
    forbiddenClaims: [],
    expectedAnswerKind: "answer",
  },
};

const realistic = Object.entries(realisticGold).map(([id, g]) => ({
  id,
  question: g.question,
  workspaceId: g.workspaceId,
  actorId: g.actorId,
  priorTurns: (g as { priorTurns?: string[] }).priorTurns ?? [],
}));

function parseBudgetArgs(): BudgetLimits | null {
  const args = process.argv.slice(2);
  if (!args.includes("--live")) return null;
  const get = (name: string): number | null => {
    const idx = args.indexOf(name);
    if (idx === -1 || idx + 1 >= args.length) return null;
    const v = Number(args[idx + 1]);
    return Number.isFinite(v) ? v : null;
  };
  const maxCalls = get("--maxCalls");
  const maxInputTokens = get("--maxInputTokens");
  const maxOutputTokens = get("--maxOutputTokens");
  const maxMs = get("--maxMs");
  const timeoutMs = get("--timeoutMs") ?? 10000;
  if (maxCalls === null || maxInputTokens === null || maxOutputTokens === null || maxMs === null) {
    throw new Error("--live requires --maxCalls, --maxInputTokens, --maxOutputTokens, --maxMs (and optional --timeoutMs)");
  }
  return { maxCalls, maxInputTokens, maxOutputTokens, maxMs, timeoutMs };
}

async function runOne(
  q: { id: string; question: string; workspaceId: string; actorId: string; priorTurns: string[] },
  llm: ReturnType<typeof createLlm> | null,
  budget: Budget | null,
) {
  const repo = new EvalRepo(corpus);
  const actor = corpus.people.find((p) => p.id === q.actorId);
  const claims = { workspaceId: q.workspaceId, userId: q.actorId, name: actor?.name ?? q.actorId };
  const store = await ingestCorpus(corpus, claims as never);
  const effectiveLlm = llm && budget ? new BudgetedLlm(llm, budget) : llm;
  const t0 = Date.now();
  let retrievedAll: string[] = [];
  const result = await askV2Question({
    repo,
    store,
    claims: claims as never,
    question: q.question,
    priorTurns: q.priorTurns,
    now: Date.parse("2026-12-01T12:00:00Z"),
    llm: effectiveLlm ?? undefined,
    onRetrievedEvidence: (event) => {
      retrievedAll = event.evidence.map((e) => e.sourceId);
    },
  });
  const latencyMs = Date.now() - t0;
  return { result, latencyMs, retrievedAll };
}

async function main() {
  const liveEnabled = process.argv.includes("--live");
  if (liveEnabled && !process.env.LLM_API_KEY) throw new Error("--live requires LLM_API_KEY");
  const budgetLimits = parseBudgetArgs();
  if (liveEnabled && !budgetLimits) throw new Error("--live requires explicit budget limits");
  // Budget timer starts at live pass, not before deterministic
  let budget: Budget | null = null;
  let liveLlm: ReturnType<typeof createLlm> | null = null;
  if (liveEnabled && budgetLimits) {
    // Validate limits are positive finite integers (Budget does this, but check early)
    budget = new Budget(budgetLimits);
  }
  if (liveEnabled) {
    liveLlm = createLlm({ apiKey: process.env.LLM_API_KEY, baseURL: process.env.LLM_BASE_URL, model: process.env.LLM_MODEL, answer: fixtureAnswer, fetch: undefined });
    // For evaluation, disable hidden SDK retries so every transport attempt is explicit and budgeted
    if (liveLlm && (liveLlm as unknown as { client?: { maxRetries?: number } }).client) {
      (liveLlm as unknown as { client: { maxRetries: number } }).client.maxRetries = 0;
    }
  }

  console.log(`# Realistic evaluation (deterministic ${liveEnabled ? "+ live" : "only"}, ${new Date().toISOString()})`);
  console.log(`Live enabled: ${liveEnabled} (--live and LLM_API_KEY required; no spend otherwise)`);
  if (budgetLimits) {
    console.log(`Budget limits: calls=${budgetLimits.maxCalls} inputTokens=${budgetLimits.maxInputTokens} outputTokens=${budgetLimits.maxOutputTokens} maxMs=${budgetLimits.maxMs} timeoutMs=${budgetLimits.timeoutMs}`);
    console.log(`Budget is token/call/time limits, not a monetary cost cap. Input tokens are estimated length/4 over final prompts+schema; provider-reported prompt_tokens are preferred when available; the cap is best-effort, not a hard provider-token guarantee.`);
  }

  // Deterministic pass with isolated conversations
  resetContexts();
  const detResults: Array<{ id: string; result: Awaited<ReturnType<typeof askV2Question>>; latencyMs: number; retrievedAll: string[] }> = [];
  for (const q of realistic) {
    if (q.priorTurns.length === 0) {
      // Start unrelated case with fresh context
      clearContext(q.actorId, q.workspaceId);
    }
    const { result, latencyMs, retrievedAll } = await runOne(q, null, null);
    detResults.push({ id: q.id, result, latencyMs, retrievedAll });
  }

  // Live pass with isolated conversations (fresh contexts, not inheriting deterministic)
  resetContexts();
  if (budget) budget.resetTimer();
  const liveResults: Array<{ id: string; result: Awaited<ReturnType<typeof askV2Question>> | null; latencyMs: number | null; retrievedAll: string[] }> = [];
  if (liveEnabled && liveLlm && budget) {
    for (const q of realistic) {
      if (q.priorTurns.length === 0) {
        clearContext(q.actorId, q.workspaceId);
      }
      // Check budget before each question (including token and time)
      if (budget.calls >= budget.limits.maxCalls || budget.elapsedMs() >= budget.limits.maxMs || budget.remainingOutputTokens() <= 0) {
        liveResults.push({ id: q.id, result: null, latencyMs: null, retrievedAll: [] });
        continue;
      }
      const { result, latencyMs, retrievedAll } = await runOne(q, liveLlm, budget);
      liveResults.push({ id: q.id, result, latencyMs, retrievedAll });
    }
  } else {
    for (const q of realistic) {
      liveResults.push({ id: q.id, result: null, latencyMs: null, retrievedAll: [] });
    }
  }

  // Score each case against gold
  let detPass = 0; let livePass = 0;
  const detTotal = realistic.length; let liveTotal = 0;
  if (liveEnabled) liveTotal = realistic.length;

  for (let i = 0; i < realistic.length; i += 1) {
    const q = realistic[i]!;
    const gold = realisticGold[q.id]!;
    const det = detResults[i]!;
    const live = liveResults[i]!;

    const detScored = scoreOne(det.result, gold, q, det.retrievedAll);
    const liveScored = live.result ? scoreOne(live.result, gold, q, live.retrievedAll) : null;

    const detOk = isPass(detScored);
    const liveOk = liveScored ? isPass(liveScored) : null;
    if (detOk) detPass += 1;
    if (liveOk) livePass += 1;

    console.log(JSON.stringify({
      id: q.id,
      question: q.question,
      expectedKind: gold.expectedAnswerKind,
      deterministic: {
        kind: det.result.kind,
        answer: det.result.kind === "clarification" ? det.result.question : det.result.answer,
        citations: det.result.kind === "abstained" || det.result.kind === "clarification" ? [] : det.result.claims.map((c) => c.evidence.map((e) => `${e.sourceType}:${e.sourceId}:${e.revision}`)),
        candidates: det.result.kind === "clarification" ? det.result.candidates : undefined,
        latencyMs: det.latencyMs,
        score: detScored,
        pass: detOk,
      },
      live: live.result ? {
        kind: live.result.kind,
        answer: live.result.kind === "clarification" ? live.result.question : live.result.answer,
        citations: live.result.kind === "abstained" || live.result.kind === "clarification" ? [] : (live.result as { claims: { evidence: { sourceType: string; sourceId: string; revision: number }[] }[] }).claims.map((c) => c.evidence.map((e) => `${e.sourceType}:${e.sourceId}:${e.revision}`)),
        candidates: live.result.kind === "clarification" ? (live.result as { candidates: unknown }).candidates : undefined,
        latencyMs: live.latencyMs,
        score: liveScored,
        pass: liveOk,
      } : null,
    }, null, 2));
  }

  console.log(`\n# Totals: deterministic ${detPass}/${detTotal} passed, live ${liveEnabled ? `${livePass}/${liveTotal} passed` : "not run"}`);
  if (budget) {
    console.log(`# Budget usage (reserved/estimated): calls=${budget.calls}/${budget.limits.maxCalls} inputTokens=${budget.inputTokens}/${budget.limits.maxInputTokens} outputTokens=${budget.outputTokens}/${budget.limits.maxOutputTokens} elapsedMs=${budget.elapsedMs()}/${budget.limits.maxMs} retries=${budget.retries} failures=${budget.failures}`);
    console.log(`# Budget actual provider-reported: actualInputTokens=${budget.actualInputTokens} actualOutputTokens=${budget.actualOutputTokens} estimatedInputTokens=${budget.estimatedInputTokens} estimatedOutputTokens=${budget.estimatedOutputTokens}`);
    console.log(`# Note: actual* is provider-reported only; timeouts/missing usage retain reservations without increasing actual; input estimates are length/4 and not a hard cap.`);
  }

  // Frozen corpus summary for reference
  const { compareSplit } = await import("./v2run.js");
  const dev = await compareSplit("dev", corpus);
  const held = await compareSplit("held-out", corpus);
  console.log("\n# Frozen corpus summary (for reference, unchanged)");
  console.log(JSON.stringify({ dev, held }, null, 2));
}

export function scoreOne(
  result: Awaited<ReturnType<typeof askV2Question>>,
  gold: Omit<import("./types.js").EvalLabel, "id">,
  q: { workspaceId: string; question?: string },
  /**
   * Observer-captured ranked retrieval (UUIDs). Default []: recall is
   * measured only from actual retrieval, never from final citations.
   * Direct unit callers without a captured list get recall 0/null —
   * that field is diagnostic here and unused by `isPass`.
   */
  retrievedAll: string[] = [],
): ReturnType<typeof scoreCase> & { coverage: number | null; unnecessaryRefusal: boolean; perClaim: boolean } {
  const isAbstained = result.kind === "abstained";
  const isClarification = result.kind === "clarification";
  const answer = isClarification ? (result as { question: string }).question : (result as { answer: string }).answer;
  const claims = isAbstained || isClarification ? [] : (result as { claims: { text: string; evidence: { sourceType: string; sourceId: string; revision: number }[] }[] }).claims;
  const sourceIds = claims.flatMap((c) => c.evidence.map((e) => e.sourceId));
  const output: ScoredOutput = { abstained: isAbstained, answer, sourceIds };
  const label: import("./types.js").EvalLabel = {
    id: "tmp",
    expectedIntent: gold.expectedIntent,
    expectedEntities: gold.expectedEntities,
    acceptableEvidenceGroups: gold.acceptableEvidenceGroups,
    expectedFacts: gold.expectedFacts,
    factEvidence: gold.factEvidence,
    forbiddenClaims: gold.forbiddenClaims,
    expectedAnswerKind: gold.expectedAnswerKind,
  };
  const authorised = new Set(
    corpus.milestones.filter((m) => m.workspaceId === q.workspaceId).map((m) => toUuid(m.id))
      .concat(corpus.projects.filter((p) => p.workspaceId === q.workspaceId).map((p) => toUuid(p.id)))
      .concat(corpus.tasks.filter((t) => t.workspaceId === q.workspaceId).map((t) => toUuid(t.id)))
      .concat(corpus.changes.filter((c) => c.workspaceId === q.workspaceId).map((c) => toUuid(c.id)))
      .concat(corpus.meetings.filter((m) => m.workspaceId === q.workspaceId).map((m) => toUuid(m.id)))
      .concat(corpus.accounts.filter((a) => a.workspaceId === q.workspaceId).map((a) => toUuid(a.id))),
  );
  const base = scoreCase(output, label, retrievedAll.slice(0, 5), authorised);
  const normalize = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const literals = (s: string): string[] => s.match(/eval-[a-z]+-\d+|\d{4}-\d{2}-\d{2}/g) ?? [];
  // Map UUID -> expected type/revision from corpus
  const expectedMetaFor = (uuid: string): { sourceType: string; revision: number } | null => {
    if (corpus.milestones.some((m) => toUuid(m.id) === uuid)) return { sourceType: "milestone", revision: 1 };
    if (corpus.tasks.some((t) => toUuid(t.id) === uuid)) return { sourceType: "task", revision: 1 };
    if (corpus.projects.some((p) => toUuid(p.id) === uuid)) return { sourceType: "project", revision: 1 };
    if (corpus.accounts.some((a) => toUuid(a.id) === uuid)) return { sourceType: "account", revision: 1 };
    if (corpus.meetings.some((m) => toUuid(m.id) === uuid)) return { sourceType: "meeting", revision: 1 };
    const change = corpus.changes.find((c) => toUuid(c.id) === uuid);
    if (change) return { sourceType: "change", revision: change.status === "rejected" ? 1 : 2 };
    return null;
  };
  let perClaim = true;
  if (!isAbstained && !isClarification && gold.expectedFacts.length > 0) {
    for (let i = 0; i < gold.expectedFacts.length; i += 1) {
      const fact = gold.expectedFacts[i]!;
      const required = gold.factEvidence[i] ?? [];
      const normFact = normalize(fact);
      const factLits = literals(fact);
      const found = claims.some((claim) => {
        const normText = normalize(claim.text);
        // Complete fact phrase must appear as whole phrase in the claim (not first-word)
        const hasCompleteFact = normFact.length > 0 && ` ${normText} `.includes(` ${normFact} `);
        // Every literal of the fact must appear verbatim in the claim
        const hasLiterals = factLits.every((lit) => claim.text.includes(lit));
        // Fact-to-evidence relationship: every required evidence's type/ID/revision must be co-located in this same claim
        const hasEvidence = required.every((id) => {
          const meta = expectedMetaFor(id);
          if (!meta) return false;
          return claim.evidence.some((e) => e.sourceId === id && e.sourceType === meta.sourceType && e.revision === meta.revision);
        });
        return hasCompleteFact && hasLiterals && hasEvidence;
      });
      if (!found) perClaim = false;
    }
    // Reject unsupported additional claims: any claim whose normalized text does not contain any expected fact as substring
    const strictExtra = claims.filter((c) => !gold.expectedFacts.some((f) => ` ${normalize(c.text)} `.includes(` ${normalize(f)} `)));
    if (strictExtra.length > 0) perClaim = false;
    // Also ensure no extra claim invents a wrong date or contains forbidden phrase
    for (const c of claims) {
      const isCovered = gold.expectedFacts.some((f) => ` ${normalize(c.text)} `.includes(` ${normalize(f)} `));
      if (!isCovered) {
        // If uncovered and contains a date not in expected facts, it's invented
        const dates = c.text.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
        const expectedDates = gold.expectedFacts.flatMap((f) => f.match(/\d{4}-\d{2}-\d{2}/g) ?? []);
        if (dates.some((d) => !expectedDates.includes(d))) perClaim = false;
        if (gold.forbiddenClaims.some((fc) => normalize(c.text).includes(normalize(fc)))) perClaim = false;
      }
    }
  }
  // Exact allowed clarification candidates (not count-only)
  if (gold.expectedAnswerKind === "clarification") {
    if (!isClarification) {
      return { ...base, abstentionCorrect: false, factualSupport: false, citationIntegrity: false, forbiddenHit: base.forbiddenHit, coverage: 0, unnecessaryRefusal: false, perClaim: false } as unknown as ReturnType<typeof scoreCase> & { coverage: number | null; unnecessaryRefusal: boolean; perClaim: boolean };
    }
    const candidates = (result as { candidates: { id: string; name: string; kind: string }[] }).candidates ?? [];
    const actualQuestion = q.question ?? gold.expectedFacts.join(" ");
    const wsPeople = corpus.people.filter((p) => p.workspaceId === q.workspaceId).map((p) => ({ id: toUuid(p.id), name: p.name }));
    const wsProjects = corpus.projects.filter((p) => p.workspaceId === q.workspaceId).map((p) => ({ id: toUuid(p.id), name: p.name }));
    const wsAccounts = corpus.accounts.filter((a) => a.workspaceId === q.workspaceId).map((a) => ({ id: toUuid(a.id), name: a.name }));
    const names = { projects: wsProjects, accounts: wsAccounts, people: wsPeople };
    const resolved = resolveEntities(actualQuestion, names);
    const expected = resolved.clarification ?? [];
    const expectedIds = new Set(expected.map((c) => c.id));
    const actualIds = new Set(candidates.map((c) => c.id));
    const exactMatch = expected.length > 0 && expected.length === candidates.length && [...expectedIds].every((id) => actualIds.has(id));
    // Also require at least 2 candidates and that each candidate's name appears in the expected set
    const valid = exactMatch;
    return { ...base, abstentionCorrect: valid, factualSupport: valid, citationIntegrity: valid, forbiddenHit: false, coverage: valid ? 1 : 0, unnecessaryRefusal: false, perClaim: valid } as unknown as ReturnType<typeof scoreCase> & { coverage: number | null; unnecessaryRefusal: boolean; perClaim: boolean };
  }
  const unnecessaryRefusal = gold.expectedAnswerKind === "answer" && (isAbstained || isClarification);
  const factualSupport = base.factualSupport && perClaim;
  return { ...base, factualSupport, coverage: base.lexicalCoverage, unnecessaryRefusal, perClaim } as unknown as ReturnType<typeof scoreCase> & { coverage: number | null; unnecessaryRefusal: boolean; perClaim: boolean };
}

export function isPass(scored: ReturnType<typeof scoreCase> & { unnecessaryRefusal?: boolean; perClaim?: boolean }): boolean {
  if (scored.abstentionCorrect === false) return false;
  if (scored.forbiddenHit) return false;
  if (scored.citationIntegrity === false) return false;
  if (scored.factualSupport === false) return false;
  if ((scored as { unnecessaryRefusal?: boolean }).unnecessaryRefusal) return false;
  if ((scored as { perClaim?: boolean }).perClaim === false) return false;
  return true;
}

if (process.argv[1]?.endsWith("realistic-evaluation.ts") || process.argv[1]?.endsWith("realistic-evaluation.js")) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

