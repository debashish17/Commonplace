/**
 * Ember panel-demo browser driver (PHASE_2_EMBER_PANEL_DEMO): drives the
 * EXISTING Ask panel in Chromium (Playwright) against the already-running
 * local stack — Vite web with VITE_API=http in front, the bounded
 * ember-panel-server launcher behind it calling Ember for real. Nothing is
 * mocked or intercepted: the panel's `/ask/v2` POSTs go to the real server;
 * this script only OBSERVES those responses (status/kind) to record what the
 * user saw. No response is altered, retried, or synthesised here.
 *
 * Offline by default (no browser, no network):
 *   node ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-panel-drive.ts
 *
 * Live (explicit; server + web must already be running, see
 * ember-panel-server.ts header and the task report for exact commands):
 *   node ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-panel-drive.ts --live --journal <journal-filename>
 * Options: --web <url> (default http://localhost:5173),
 *          --server <url> (default http://localhost:2567).
 *
 * Questions (each costs the server's Ember budget; total demo run <= 6):
 *   1. supported two-project blocker -> partial (Alpha cited, Beta missing)
 *   2. scoped follow-up (owner of that blocked task, via server context)
 *   3. unknown information -> abstains ("I don't have a record of that.")
 * Screenshots: docs/screenshots/ember-panel/01..03 (1440x900).
 * Result artifact: docs/benchmarks/v2/ember-panel-demo-result-<stamp>.json
 * (new file per run; panel answers and citation labels only — no prompts
 * beyond the three demo questions, no keys, no record dumps).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "@playwright/test";
import {
  ABSTAIN_TEXT,
  askQuestion,
  freezeRender,
  waitAskAnswer,
  waitOnline,
  waitReady,
} from "../../../e2e/helpers/demo.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..", "..");
const live = process.argv.includes("--live");
const argValue = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const WEB_URL = (argValue("--web") ?? "http://localhost:5173").replace(/\/+$/, "");
const SERVER_URL = (argValue("--server") ?? "http://localhost:2567").replace(/\/+$/, "");
const JOURNAL = argValue("--journal") ?? null;

if (!live) {
  console.log(
    JSON.stringify({
      mode: "offline",
      note: "No browser started and no network calls made. Start the live launcher server + http web app, then re-run with --live (see file header / task report).",
      webUrl: WEB_URL,
      serverUrl: SERVER_URL,
    }),
  );
  process.exit(0);
}

// Preflight: the panel must be talking to the real Meta-backed server.
const healthRes = await fetch(`${SERVER_URL}/health`);
if (!healthRes.ok) throw new Error(`ember panel drive: server health check failed (HTTP ${healthRes.status})`);
const health = (await healthRes.json()) as { ok?: unknown; authMode?: unknown; llm?: unknown; calls?: unknown };
if (health.llm !== "meta") {
  throw new Error(
    `ember panel drive: server reports llm=${String(health.llm)} (expected meta); refusing to drive a non-Ember panel`,
  );
}

interface AskRecord {
  question: string;
  httpStatus: number | null;
  responseKind: string | null;
  answer: string;
  claims: { text: string; evidence: { authority: string; label: string; excerpt?: string }[] }[];
  missingText: string;
  citationText: string;
  screenshot: string;
}

const assertions: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean): void => {
  assertions.push({ name, pass });
};

const screenshotDir = resolve(ROOT, "docs", "screenshots", "ember-panel");
await mkdir(screenshotDir, { recursive: true });
const records: AskRecord[] = [];

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const page: Page = await context.newPage();
  await page.goto(`${WEB_URL}/?name=Maya&noao&noshadow`);
  await waitReady(page);
  await waitOnline(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(1000);
  const callPanel = page.getByTestId("call-panel");
  if (await callPanel.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "Dismiss" }).click({ timeout: 10_000 }).catch(() => {});
  }
  const drawerCollapse = page.locator(".pan-drawer").getByRole("button", { name: "Collapse panel" });
  if (await drawerCollapse.isVisible().catch(() => false)) {
    await drawerCollapse.click({ force: true, timeout: 10_000 }).catch(() => {});
  }
  await freezeRender(page);

  async function askAndCapture(
    question: string,
    expected: string,
    screenshotName: string,
    expandFirstClaim: boolean,
  ): Promise<AskRecord> {
    const responsePromise = page.waitForResponse(
      (r) => r.url().includes("/ask/v2") && r.request().method() === "POST",
      { timeout: 240_000 },
    );
    await askQuestion(page, question);
    const answer = await waitAskAnswer(page, "maya", expected, 240_000);
    let httpStatus: number | null = null;
    let responseKind: string | null = null;
    let claims: AskRecord["claims"] = [];
    try {
      const response = await responsePromise;
      httpStatus = response.status();
      const body = (await response.json()) as {
        kind?: unknown;
        claims?: { text: string; evidence: { authority: string; label: string; excerpt?: string }[] }[];
      };
      responseKind = typeof body.kind === "string" ? body.kind : null;
      claims = (body.claims ?? []).map((c) => ({
        text: c.text,
        evidence: c.evidence.map((e) => ({
          authority: e.authority,
          label: e.label,
          ...(e.excerpt !== undefined ? { excerpt: e.excerpt } : {}),
        })),
      }));
    } catch {
      // Answer text below (from the panel itself) remains the evidence.
    }
    let citationText = "";
    if (expandFirstClaim) {
      await page.getByRole("button", { name: "Citations for claim 1" }).click({ force: true, timeout: 30_000 }).catch(() => {});
      await page.waitForTimeout(500);
      citationText = (await page.locator(".pan-item-reason").first().textContent().catch(() => "")) ?? "";
    }
    const fullResultText = (await page.locator(".pan-ask-result").first().textContent().catch(() => "")) ?? "";
    const missingText = (await page.locator(".pan-ask-result .pan-muted").last().textContent().catch(() => "")) ?? "";
    const screenshotPath = resolve(screenshotDir, screenshotName);
    await page.screenshot({ path: screenshotPath, fullPage: false });
    const record: AskRecord = {
      question,
      httpStatus,
      responseKind,
      answer,
      claims,
      missingText: fullResultText.includes("Missing evidence:") ? missingText : "",
      citationText,
      screenshot: `docs/screenshots/ember-panel/${screenshotName}`,
    };
    records.push(record);
    return record;
  }

  // 1. Supported project/blocker + comparison/partial: Alpha has a blocked
  //    task in the labelled fixture; Beta has no blocker record.
  const q1 = await askAndCapture(
    "What is holding up Alpha and Beta?",
    "Waiting on vendor",
    "01-blocker-partial.png",
    true,
  );
  check("q1 panel cites Alpha blocked reason", q1.answer.includes("Alpha") && q1.answer.includes("Waiting on vendor"));
  check("q1 kind is partial (Beta missing)", q1.responseKind === "partial" && q1.missingText.includes("Beta"));
  check("q1 citation expanded visibly", q1.citationText.length > 0);

  // 2. Scoped follow-up: resolves via the server-side context from q1.
  const q2 = await askAndCapture(
    "Who owns that blocked task?",
    "owned by",
    "02-followup-owner.png",
    true,
  );
  check("q2 follow-up answers ownership", /owned by/i.test(q2.answer));

  // 3. Unknown information: no such project in the records -> abstain.
  const q3 = await askAndCapture(
    "What is the go-live date for Zorblax Quantum?",
    ABSTAIN_TEXT,
    "03-unknown.png",
    false,
  );
  check("q3 unknown abstains honestly", q3.answer.includes(ABSTAIN_TEXT));

  await context.close();
} finally {
  await browser.close().catch(() => undefined);
}

const overallPass = assertions.every((a) => a.pass) && records.length === 3;
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const artifact = {
  date: new Date().toISOString().slice(0, 10),
  mode: "live",
  webUrl: WEB_URL,
  serverUrl: SERVER_URL,
  health: { ok: health.ok, authMode: health.authMode, llm: health.llm, calls: health.calls },
  data: "In-memory labelled demo: seeded Acme records + HISTORICAL_FIXTURE Alpha/Beta synthetic projects/tasks. NOT Postgres; cloud replay unverified.",
  journal: JOURNAL ? `docs/benchmarks/v2/${JOURNAL}` : "printed by the server launcher at startup (ember-panel-demo-attempts-<stamp>.jsonl)",
  transportNote:
    "Panel POSTs went to the real launcher server, which calls muse-ember-1.1 via the Responses transport behind createLlm with a bounded journaling fetch (cap 6, journal before dispatch). Responses were only observed, never intercepted or modified.",
  questions: records,
  assertions,
  overallPass,
};
const outPath = resolve(HERE, `ember-panel-demo-result-${stamp}.json`);
await writeFile(outPath, JSON.stringify(artifact, null, 2) + "\n");
console.log(
  JSON.stringify({
    overallPass,
    assertions,
    questions: records.map((r) => ({ question: r.question, kind: r.responseKind, httpStatus: r.httpStatus, screenshot: r.screenshot })),
    artifact: `docs/benchmarks/v2/ember-panel-demo-result-${stamp}.json`,
  }),
);
process.exitCode = overallPass ? 0 : 1;
