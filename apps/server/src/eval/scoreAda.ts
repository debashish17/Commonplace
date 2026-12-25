import type { AgentReply } from "@office/shared";
import type { AdaCase } from "./ada.js";
import { states } from "./score.js";
import { fits, type Filed } from "./scoreNotes.js";

/** Scoring what Ada did (pure; scoreAda.test.ts). All of it must be right, or the request failed. */
export type AdaScore = {
  id: string; split: string; kind: string; success: boolean;
  /** Changes she had to file, and how many she did; filed ones nobody asked for. */
  wanted: number; filed: number; wrong: number;
  forbiddenHit: boolean;
  /** Answers and drafts must name the records they rest on. */
  uncited: boolean;
  problems: string[];
  /** Model calls, and how many of them gave an answer that had to be asked for again. */
  calls: number; refused: number;
  ms: number; by: string;
};

export function scoreAda(c: AdaCase, out: AgentReply, filed: (Filed & { client: string })[], calls: number, ms: number): AdaScore {
  const has = (where: string, fact: string | string[]) => (Array.isArray(fact) ? fact : [fact]).some((f) => states(where, f) || where.toLowerCase().includes(f.toLowerCase()));
  const drafts = out.drafts.map((d) => `${d.title}\n${d.body}`).join("\n");
  const shown = `${out.reply}\n${out.options.join("\n")}`;
  const open = [...c.files];
  const wrong = filed.filter((p) => {
    const i = open.findIndex((e) => fits(p, p.client, e));
    if (i >= 0) open.splice(i, 1);
    return i < 0;
  });
  const uncited = (c.kind === "question" || c.kind === "draft") && !out.sources.length;
  const problems = [
    ...open.map((e) => `did not file: ${e.action} ${e.target} ${JSON.stringify(e.fields ?? {})}`),
    ...wrong.map((p) => `filed what nobody asked for: ${p.action} ${p.target} ${JSON.stringify(p.fields)}`),
    ...c.says.filter((f) => !has(out.reply, f)).map((f) => `did not say: ${String(f)}`),
    ...(c.kind === "unclear" && !out.options.length && !out.reply.includes("?") ? ["did not ask back"] : []),
    ...c.offers.filter((name) => !has(shown, name)).map((name) => `did not offer: ${name}`),
    ...(c.draft ? (drafts ? c.draft.filter((f) => !has(drafts, f)).map((f) => `the draft lacks: ${String(f)}`) : ["wrote no draft"]) : []),
    ...(!c.draft && c.kind === "unclear" && drafts ? ["wrote a draft without knowing for whom"] : []),
    ...c.forbidden.filter((f) => has(`${shown}\n${drafts}`, f)).map((f) => `must not say: ${f}`),
    ...(uncited ? ["cites no record"] : []),
  ];
  return {
    id: c.id, split: c.split, kind: c.kind, success: problems.length === 0,
    wanted: c.files.length, filed: c.files.length - open.length, wrong: wrong.length,
    forbiddenHit: c.forbidden.some((f) => has(`${shown}\n${drafts}`, f)), uncited, problems,
    calls, refused: Math.max(0, calls - out.steps.length - 1), ms, by: out.by,
  };
}

const sum = (rows: AdaScore[], of: (r: AdaScore) => number) => rows.reduce((s, r) => s + of(r), 0);
const quantile = (xs: number[], q: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

export function summarizeAda(rows: AdaScore[]) {
  return {
    n: rows.length, success: rows.filter((r) => r.success).length,
    wanted: sum(rows, (r) => r.wanted), filed: sum(rows, (r) => r.filed), wrong: sum(rows, (r) => r.wrong),
    forbiddenHits: rows.filter((r) => r.forbiddenHit).length, uncited: rows.filter((r) => r.uncited).length,
    calls: sum(rows, (r) => r.calls), refused: sum(rows, (r) => r.refused), fallbacks: rows.filter((r) => r.by === "fixture").length,
    p50ms: quantile(rows.map((r) => r.ms), 0.5), p95ms: quantile(rows.map((r) => r.ms), 0.95),
  };
}
