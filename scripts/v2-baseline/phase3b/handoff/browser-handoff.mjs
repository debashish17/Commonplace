// V2-3B.3 automatic-handoff browser proof (sandbox only).
//
// Proves the stages AFTER speech/captions that earlier 3B.1 runs left open:
// extraction -> approval drawer -> approved record -> second user's Ask.
// Speech itself is NOT repeated here (proven in
// docs/benchmarks/v2/phase3b-second-speaker/integrated-resume-verify.json):
// caption text enters through the DEV recognizer double
// (__callsDebug.useTranscriptionDouble/emitCaption), which feeds the exact
// product store listener -> caption_send transport -> server buffer, and
// the meeting saves through the real server-minted live: session with the
// authoritative-buffer supplant. Extraction is SIMULATED (approval-server
// .mts injects one labelled canned response; live Ember is blocked by the
// unverified $20 allowance + no-key-transfer rule — see the budget
// reconciliation recorded in the result JSON). Everything downstream of
// extraction is the real product: pipeline grounding/mapping, drawer UI
// clicks, approval records, Ask V2 deterministic pipeline.
//
// Card selection is from the RENDERED drawer only (kind badge, before/after
// row, evidence quote + speaker, disabled state). The harness never
// searches a serialized API/proposal response for a date to decide what to
// approve; API reads are verification AFTER the UI decisions.
//
// Scenario (V2-3B.3): both participants speak (recognizer double);
// Maya clicks the call-bar End IMMEDIATELY after her final (client
// flush + server drain must still save it); while her post is in
// flight (the injected extraction is delayed so "processing" is
// observable), Arjun clicks his transcript-panel End as well — both
// ends must converge on ONE meeting. Arjun sees the ending notice,
// then the saved notice with a direct "Review proposed changes"
// button into the approvals drawer. Maya then rejects the suggested
// date and approves the confirmed one in the real drawer; Arjun's
// fresh Ask cites the approved value. An outsider API read is denied.
//
// Usage (sandbox, from the checkout root):
//   node scripts/v2-baseline/phase3b/handoff/browser-handoff.mjs \
//     --out <result.json> --shots <dir> [--server-port 3811] [--web-port 5811]
// Exit: 0 = downstream pass, 1 = scenario completed but a check failed
// (classification "downstream-partial"), 2 = harness error.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const repoRoot = resolve(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".."));
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const outPath = resolve(arg("--out", join(process.cwd(), "phase3b-approval-result.json")));
const shotsDir = resolve(arg("--shots", join(process.cwd(), "phase3b-approval-shots")));
const serverPort = Number(arg("--server-port", "3811"));
const webPort = Number(arg("--web-port", "5811"));
mkdirSync(shotsDir, { recursive: true });

const webRequire = createRequire(join(repoRoot, "apps", "web", "package.json"));
const pw = await import(pathToFileURL(webRequire.resolve("@playwright/test")).href);
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error("Playwright chromium export not found");

const SERVER = `http://127.0.0.1:${serverPort}`;
const WEB = `http://127.0.0.1:${webPort}`;
const DEMO_PROJECT_ID = "ac0e0003-0003-4003-8003-000000000003";
const DEMO_MILESTONE_ID = "ac0e0004-0004-4004-8004-000000000004";
const ORIGINAL_DATE = "2026-11-15";
const SUGGESTED_DATE = "2026-12-05";
const CONFIRMED_DATE = "2026-12-12";
const STATUS_QUESTION = "What's the status of the Acme integration?";
// Captured synthetic wording (make-clips.mjs sentences) with the disclosed
// adaptation that the day is numeric and the year explicit — the product
// date grounding only recognises numeric dates, and the brief permits
// explicit years in new synthetic wording when disclosed.
const MAYA_LINE = "I suggest we move the Acme go-live to December 5, 2026.";
const ARJUN_LINE = "Confirmed. The Acme go-live moves to December 12, 2026.";

// --- Budget reconciliation (read-only; computed before any dispatch) ------
function reconcileBudget() {
  const read = (rel) => {
    try { return JSON.parse(readFileSync(join(repoRoot, rel), "utf8")); }
    catch { return null; }
  };
  const live = read("docs/benchmarks/v2/meta-live-ledger.json");
  const retrieval = read("docs/benchmarks/v2/meta-retrieval-ledger.json");
  const blockers = read("docs/benchmarks/v2/multi-project-blockers-ledger.json");
  const phase3 = read("docs/benchmarks/v2/phase3-live-results.json");
  return {
    authorizedTotalUSD: 20,
    onDiskSparkLedger: live
      ? { model: live.model, attempts: Array.isArray(live.attempts) ? live.attempts.length : null, reservedUSD: live.reservedUSD }
      : null,
    retrievalLedgerCumulativeUSD: retrieval?.cumulativeUSD ?? null,
    blockersLedger: blockers
      ? {
          attemptsInFile: Array.isArray(blockers.attempts) ? blockers.attempts.length : null,
          reservedUSD: blockers.reservedUSD,
          cumulativeUSD: blockers.cumulativeUSD,
          headroomUSD: blockers.headroomUSD,
          reconciliation: String(blockers.reconciliation ?? "").slice(0, 300),
        }
      : null,
    laterEmberAttemptsTokenOnly: phase3
      ? {
          model: phase3.model,
          transportAttemptsInPhase3LiveRun: phase3.transportAttempts,
          totalUsage: phase3.totalUsage,
          note: "Ember usage in ledgers/reports is token-counted only (owner free-week instruction); no USD price is recorded, so unspent USD cannot be inferred from missing prices.",
        }
      : null,
    correctedCumulativeFloorUSD: 18.5,
    correctedFloorSource:
      "docs/v2/START_HERE.md spending correction + PHASE_2-5b6533f-review (at least USD18.50/20 reserved; actual billing unknown; on-disk ledger reads USD14.50 — discrepancy unresolved)",
    liveExtractionDecision:
      "BLOCKED — not attempted. Remaining allowance unverified (USD18.50 floor vs USD14.50 on-disk ledger, actual billing unknown, later Ember attempts unpriced in USD) and no secure transport may be created by transferring keys into the sandbox. Provider calls this task: 0.",
  };
}

const result = {
  startedAt: new Date().toISOString(),
  task: "V2-3B.3 automatic meeting handoff browser proof (docs/v2/PHASE_3B_AUTOMATIC_HANDOFF.md)",
  stages: {
    speech: {
      mode: "NOT RERUN (proven separately)",
      evidence: "docs/benchmarks/v2/phase3b-second-speaker/integrated-resume-verify.json (real Chrome speech, mock media, real caption transport, live-key save)",
      thisRunCaptionInput:
        "SIMULATED recognizer double (__callsDebug.emitCaption) emitting the two speakers' captured wording from their own pages; wording adaptation: numeric day + explicit year (December 5/12, 2026) disclosed, needed for product date grounding",
    },
    transportAndSave: {
      mode: "REAL",
      detail:
        "Real server admission (POST /calls/token, throwaway loopback LiveKit config never connected, MockRoom media adapter), real caption_send buffering, End-meeting post with the server-minted live: key and authoritative-buffer supplant",
    },
    extraction: {
      mode: "SIMULATED (injected)",
      detail:
        "handoff-server.mts InjectedExtractionLlm returns one labelled canned ExtractionResult for the harness transcript after an 8s delay (processing window); no provider contacted. The real pipeline still Zod-validates, grounds quotes/dates, checks action support and maps conflicts.",
      providerCallsThisTask: 0,
    },
    downstream: {
      mode: "REAL",
      detail:
        "Real POST /meetings pipeline, real Approvals drawer UI clicks (reject suggestion, then approve confirmed milestone), real approval records, real Ask V2 (deterministic fixture planning/rendering, as on a keyless product server) in the second user's panel",
    },
  },
  budgetReconciliation: reconcileBudget(),
  serverPort,
  webPort,
  checks: {},
  timings: {},
  meetingsPost: [],
  cards: {},
  ask: {},
  classification: "incomplete",
};
const t0 = Date.now();
const elapsed = () => Date.now() - t0;
const log = (m) => console.error(`[handoff ${elapsed()}ms] ${m}`);
let serverProc = null;
let webProc = null;
const browsers = [];

function startStack() {
  const env = {
    ...process.env,
    PORT: String(serverPort),
    AUTH_MODE: "dev",
    NODE_ENV: "development",
    V2_ENABLED: "1",
    WS_PING_RELAXED: "1",
    ALLOWED_ORIGINS: WEB,
    LLM_API_KEY: "",
    LLM_MODEL: "muse-ember-1.1",
    LIVEKIT_URL: "http://127.0.0.1:9",
    LIVEKIT_API_KEY: "approval-harness-test-key",
    LIVEKIT_API_SECRET: randomBytes(32).toString("hex"),
  };
  serverProc = spawn(
    process.execPath,
    [
      "--import", "./apps/server/node_modules/tsx/dist/loader.mjs",
      "scripts/v2-baseline/phase3b/handoff/handoff-server.mts",
    ],
    { cwd: repoRoot, env, detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  webProc = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"],
    {
      cwd: join(repoRoot, "apps", "web"),
      env: { ...process.env, VITE_SERVER_URL: SERVER, VITE_API: "http" },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const [name, proc] of [["server", serverProc], ["web", webProc]]) {
    proc.stdout.on("data", (d) => process.stderr.write(`[${name}] ${d}`));
    proc.stderr.on("data", (d) => process.stderr.write(`[${name}!] ${d}`));
  }
}
async function waitHttp(url, what, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return await r.text();
      last = `HTTP ${r.status}`;
    } catch (e) {
      last = String(e?.message ?? e);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${what} never became ready at ${url} (${last})`);
}
async function api(user, path, method = "GET", body) {
  const r = await fetch(`${SERVER}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer dev:${user}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, text: text.slice(0, 400) };
}
function recordDates(statusJson) {
  let milestoneDate = null;
  let commitmentDue = null;
  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(walk);
    if ((v.id === DEMO_MILESTONE_ID || v.milestoneId === DEMO_MILESTONE_ID) && v.targetDate) {
      milestoneDate = v.targetDate;
    }
    if (typeof v.text === "string" && /go-live by/i.test(v.text) && v.dueDate && commitmentDue === null) {
      commitmentDue = v.dueDate;
    }
    Object.values(v).forEach(walk);
  };
  walk(statusJson);
  return { milestoneDate, commitmentDue };
}
async function poll(fn, timeoutMs, labelText, intervalMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
      last = v;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`timed out waiting for ${labelText} (last: ${JSON.stringify(last)?.slice(0, 200)})`);
}
async function shot(page, file) {
  await page.screenshot({ path: join(shotsDir, file), timeout: 30000 }).catch(() => {});
}

async function openUser(name, stats) {
  const browser = await chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  browsers.push(browser);
  const context = await browser.newContext({ viewport: { width: 640, height: 360 }, permissions: ["microphone"] });
  const page = await context.newPage();
  page.on("request", (req) => {
    if (req.url().endsWith("/calls/token")) stats.tokenRequests += 1;
  });
  page.on("response", async (res) => {
    const url = res.url();
    if (url.endsWith("/calls/token") && res.request().method() === "POST") {
      let info = { status: res.status };
      try {
        const body = await res.json();
        const parts = String(body?.token ?? "").split(".");
        if (parts.length === 3) {
          const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
          const metadata = typeof payload?.metadata === "string" ? payload.metadata : "";
          info = { status: res.status, hasLiveKey: metadata.startsWith("live:"), metadataLength: metadata.length };
        }
      } catch { /* recorded status only; token never stored */ }
      stats.tokenResponses.push(info);
    }
    if (url.includes("/ask/v2") && res.request().method() === "POST") {
      let info = { status: res.status, atMs: elapsed() };
      try {
        const body = await res.json();
        info = {
          ...info,
          kind: body?.kind ?? null,
          answer: typeof body?.answer === "string" ? body.answer.slice(0, 300) : null,
          claims: (Array.isArray(body?.claims) ? body.claims : []).map((c) => c.text),
        };
      } catch { /* status only */ }
      (stats.askV2 ??= []).push(info);
    }
    if (url.endsWith("/meetings") && res.request().method() === "POST") {
      let body = null;
      try { body = await res.json(); } catch { /* ignore */ }
      result.meetingsPost.push({
        by: name,
        atMs: elapsed(),
        status: res.status,
        meetingId: body?.meetingId ?? null,
        proposedChangeCount: Array.isArray(body?.proposedChanges) ? body.proposedChanges.length : null,
      });
    }
  });
  await page.goto(`${WEB}/?name=${name}&noao&noshadow`);
  await page.waitForFunction(() => window.__officeReady === true, null, { timeout: 300_000, polling: 1000 });
  await page.waitForFunction(() => window.__officeNet?.status() === "online", null, { timeout: 240_000, polling: 1000 });
  return { browser, context, page };
}
async function snapshot(page, name) {
  try {
    return await page.evaluate((who) => ({
      who,
      state: window.__callsDebug?.state() ?? null,
      stats: window.__callsDebug?.captionStats() ?? null,
    }), name);
  } catch {
    return { who: name, state: null, stats: null };
  }
}
const PANEL = "[data-testid='call-panel']";
const TOOLBAR = "[aria-label='Call controls']";
async function walkToProjectRoom(page) {
  await page.evaluate(() => {
    const dbg = window.__officeDebug;
    if (!dbg) throw new Error("__officeDebug not installed");
    const found = dbg.walk.nearestWalkable({ x: 26.1, z: 5.8 }, 3);
    if (!found) throw new Error("no walkable point near project room");
    dbg.walkTo(found);
  });
}
async function readCards(page) {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll("li.pan-change")];
    return cards.map((li) => {
      const btn = (label) =>
        [...li.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label);
      const approve = btn("Approve");
      const evidenceItems = [...li.querySelectorAll("[data-testid='change-evidence'] li")].map((n) => n.textContent ?? "");
      return {
        changeId: li.getAttribute("data-change-id"),
        title: li.querySelector(".pan-item-title")?.textContent ?? null,
        kindBadge: li.querySelector("[data-testid='change-kind']")?.textContent ?? null,
        rowsText: (li.querySelector("dl")?.textContent ?? "").replace(/\s+/g, " ").trim(),
        evidenceText: evidenceItems.join(" | "),
        evidenceItems,
        clarifyText: li.querySelector(".pan-clarify")?.textContent ?? null,
        blockedText: li.querySelector(".pan-blocked")?.textContent ?? null,
        approveDisabled: approve ? !!approve.disabled : null,
        approveFound: !!approve,
        rejectFound: !!btn("Reject"),
      };
    });
  });
}
async function askViaPanel(page, question) {
  // Clear first: refilling with the identical value can leave the
  // controlled input's React state untouched on a repeat ask.
  await page.evaluate(() => {
    const input = document.querySelector('input[aria-label="Your question"]');
    if (!input) throw new Error("Ask input not found");
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, "");
    else input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForTimeout(300);
  await page.evaluate((q) => {
    const input = document.querySelector('input[aria-label="Your question"]');
    if (!input) throw new Error("Ask input not found");
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, q);
    else input.value = q;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, question);
  await page.waitForTimeout(300);
  await page
    .waitForFunction(
      () => {
        const btn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Ask");
        return !!btn && !btn.disabled;
      },
      null,
      { timeout: 15_000, polling: 500 },
    )
    .catch(() => {});
  try {
    await page.getByRole("button", { name: "Ask" }).click({ force: true, timeout: 20_000 });
    return "playwright-force-click";
  } catch (e1) {
    // Fallback only: activate the same button in-page (the integrated
    // harness precedent for buttons Playwright cannot click under load).
    const clicked = await page
      .evaluate(() => {
        const btn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Ask");
        if (!btn || btn.disabled) return false;
        btn.click();
        return true;
      })
      .catch(() => false);
    result.checks.askSubmitFallback = {
      playwrightError: String(e1?.message ?? e1).slice(0, 200),
      domClick: clicked,
    };
    return clicked ? "dom-click" : "failed";
  }
}
async function readAsk(page) {
  return page.evaluate(() => {
    const box = document.querySelector(".pan-ask-result");
    if (!box) return null;
    const firstP = box.querySelector("p")?.textContent ?? null;
    const sources = [...box.querySelectorAll(".pan-sources li")].map((li) =>
      (li.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
    );
    const expanded = [...box.querySelectorAll(".pan-item-reason")].map((n) => n.textContent ?? "");
    return { answerText: firstP, sources, expanded, fullText: (box.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 1500) };
  });
}
async function prepareAsk(page) {
  // The 640x360 call layout buries the Ask button under the call/chat panels
  // (first run's screenshots): widen the viewport and leave the call first.
  await page.setViewportSize({ width: 1440, height: 810 }).catch(() => {});
  await page.waitForTimeout(1000);
  const leave = page.locator(TOOLBAR).getByRole("button", { name: "Leave" });
  if ((await leave.count().catch(() => 0)) > 0) {
    await leave.click({ force: true, timeout: 15_000 }).catch(() => {});
    await page.waitForTimeout(1500);
  }
}
async function askAndWait(page, who, wantedDate, timeoutMs = 180_000, stats = null) {
  await prepareAsk(page).catch((e) => {
    result.checks[`${who}PrepareAskError`] = String(e?.message ?? e).slice(0, 200);
  });
  const askCountBefore = stats?.askV2?.length ?? 0;
  const method = await askViaPanel(page, STATUS_QUESTION).catch((e) => {
    result.checks[`${who}AskSubmitError`] = String(e?.message ?? e).slice(0, 300);
    return "failed";
  });
  result.askSubmitMethod ??= {};
  result.askSubmitMethod[who] = method;
  // Verify the submit actually left the page; otherwise resubmit via the
  // form element itself (same React handler a button click fires).
  const dispatched = await poll(async () => {
    if (stats && (stats.askV2?.length ?? 0) > askCountBefore) return true;
    const asking = await page.evaluate(() =>
      [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Asking…"),
    ).catch(() => false);
    return asking ? true : null;
  }, 25_000, `${who} ask dispatched`, 1000).then(() => true).catch(() => false);
  if (!dispatched) {
    const resubmitted = await page.evaluate(() => {
      const form = document.querySelector(".pan-ask-form");
      if (!form) return false;
      form.requestSubmit();
      return true;
    }).catch(() => false);
    result.checks[`${who}AskResubmit`] = resubmitted;
  }
  let observed = null;
  await poll(async () => {
    const a = await readAsk(page).catch(() => null);
    if (a) observed = a;
    return a?.answerText?.includes(wantedDate) || a?.fullText?.includes(wantedDate) ? a : null;
  }, timeoutMs, `${who} ask answer containing ${wantedDate}`, 2000).catch((e) => {
    result.checks[`${who}AskTimeout`] = String(e?.message ?? e).slice(0, 300);
  });
  result.askRaw ??= {};
  result.askRaw[who] = observed;
  return observed;
}
async function commitmentViaMyDay(user) {
  const day = await api(user, "/me/day");
  const items = Array.isArray(day.json?.items) ? day.json.items : [];
  const found = items.find((i) => /go-live by/i.test(i.title ?? ""));
  return found ? { title: found.title, dueDate: found.dueDate ?? found.due ?? null, kind: found.kind ?? null } : null;
}

let maya, arjun;
let finalized = false;
let exitCode = 2;
async function finalize(reason) {
  if (finalized) return;
  finalized = true;
  if (reason) result.harnessError = reason;
  result.elapsedMs = elapsed();
  for (const b of browsers) await b.close().catch(() => {});
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try { process.kill(-proc.pid, "SIGTERM"); } catch { try { proc.kill("SIGTERM"); } catch { /* ignore */ } }
  }
  await new Promise((r) => setTimeout(r, 3000));
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try { process.kill(-proc.pid, "SIGKILL"); } catch { /* already gone */ }
  }
  writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({
    out: outPath,
    classification: result.classification,
    checks: result.checks,
    ask: result.ask,
  }));
}
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    void finalize(`terminated by ${sig}`).then(() => process.exit(2));
  });
}

try {
  startStack();
  const healthText = await waitHttp(`${SERVER}/health`, "server health");
  result.health = healthText.slice(0, 300);
  await waitHttp(`${WEB}/`, "web");
  result.timings.stackReadyMs = elapsed();

  const before = await api("Maya", `/projects/${DEMO_PROJECT_ID}/status`);
  result.datesBefore = recordDates(before.json);
  result.checks.originalMilestoneDate = result.datesBefore.milestoneDate === ORIGINAL_DATE;

  const mayaStats = { tokenRequests: 0, tokenResponses: [] };
  const arjunStats = { tokenRequests: 0, tokenResponses: [] };
  log("opening pages");
  [maya, arjun] = await Promise.all([openUser("Maya", mayaStats), openUser("Arjun", arjunStats)]);
  result.timings.pagesOnlineMs = elapsed();

  await walkToProjectRoom(maya.page);
  await walkToProjectRoom(arjun.page);
  await maya.page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 240_000 });
  await arjun.page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 240_000 });
  await maya.page.waitForTimeout(3000);
  result.checks.tokenRequestsBeforeChoice = { maya: mayaStats.tokenRequests, arjun: arjunStats.tokenRequests };

  // Real admission: MockRoom media adapter, but the token fetch + live:
  // session are the real server paths (throwaway loopback config).
  await maya.page.evaluate(() => window.__callsDebug.useMockRoom());
  await arjun.page.evaluate(() => window.__callsDebug.useMockRoom());
  await poll(async () => {
    const s = await snapshot(maya.page, "Maya");
    return s.state?.phase === "live" ? s : null;
  }, 180_000, "Maya live", 500);
  await poll(async () => {
    const s = await snapshot(arjun.page, "Arjun");
    return s.state?.phase === "live" ? s : null;
  }, 180_000, "Arjun live", 500);
  result.checks.tokenResponses = { maya: mayaStats.tokenResponses, arjun: arjunStats.tokenResponses };
  result.checks.realAdmissionLiveKey =
    mayaStats.tokenResponses.some((r) => r.hasLiveKey) && arjunStats.tokenResponses.some((r) => r.hasLiveKey);
  log("both live via real token admission");

  // Arm the recognizer double BEFORE opt-in (factory is consulted at start),
  // then opt in through the real panel button on each page.
  for (const u of [maya, arjun]) {
    await u.page.evaluate(() => window.__callsDebug.useTranscriptionDouble());
    await u.page.locator(PANEL).getByRole("button", { name: "Start transcription" }).click({ force: true, timeout: 60_000 });
  }
  for (const [who, u] of [["Maya", maya], ["Arjun", arjun]]) {
    await poll(async () => {
      const s = await snapshot(u.page, who);
      return s.state?.transcription === "on" ? s : null;
    }, 60_000, `${who} transcription on`, 500);
  }
  result.checks.transcriptionOnBoth = true;

  // Each page emits ONLY its own speaker's line as a final caption.
  await maya.page.evaluate((text) => window.__callsDebug.emitCaption(text, true), MAYA_LINE);
  await maya.page.waitForTimeout(1000);
  await arjun.page.evaluate((text) => window.__callsDebug.emitCaption(text, true), ARJUN_LINE);
  const captionOk = await poll(async () => {
    const m = await snapshot(maya.page, "Maya");
    const a = await snapshot(arjun.page, "Arjun");
    const ok =
      (m.stats?.acceptedFinal ?? 0) >= 1 &&
      (a.stats?.acceptedFinal ?? 0) >= 1 &&
      (m.stats?.receivedBySpeaker?.Arjun?.final ?? 0) >= 1 &&
      (a.stats?.receivedBySpeaker?.Maya?.final ?? 0) >= 1;
    result.checks.captionStatsAtEnd = { maya: m.stats, arjun: a.stats };
    return ok ? true : null;
  }, 90_000, "both finals accepted and received by peer", 1000).catch((e) => {
    result.checks.captionPollError = String(e?.message ?? e).slice(0, 300);
    return false;
  });
  result.checks.captionsDelivered = captionOk === true;
  await shot(maya.page, "live-captions-maya.png");
  log(`captions delivered=${result.checks.captionsDelivered}`);

  // V2-3B.3 automatic handoff. Maya emits one more final and clicks
  // the call-bar End IMMEDIATELY (no settle wait): the client flush
  // (stop capture, resend pending, bounded ack wait) and the server
  // drain own the race, and the flushed final must be in the save.
  await maya.page.evaluate((text) => window.__callsDebug.emitCaption(text, true), "One more thing before we wrap up.");
  // The non-ending participant's just-sent final races the end too:
  // his confirmation must wait for its ack, and the line must land
  // in the saved meeting exactly once (completion contract).
  await arjun.page.evaluate((text) => window.__callsDebug.emitCaption(text, true), "Adding this at the last moment.");
  const endClickedAt = elapsed();
  await maya.page.locator(TOOLBAR).getByRole("button", { name: "End meeting" }).click({ force: true, timeout: 60_000 });

  // Processing visibility for the ender…
  const mayaEnding = await poll(async () => {
    const n = await maya.page.getByTestId("meeting-ending").count().catch(() => 0);
    return n > 0 ? true : null;
  }, 30_000, "Maya ending status", 500).then(() => true).catch((e) => {
    result.checks.endingStatusError = String(e?.message ?? e).slice(0, 200);
    return false;
  });
  result.checks.mayaSawEnding = mayaEnding === true;

  // …and the simultaneous second End from Arjun's transcript panel
  // (the panel's own button follows the call-bar one in the DOM),
  // while Maya's post is still processing (injected extraction delay).
  // The peer-notice poll starts NOW, concurrently: the ending notice
  // is replaced by the saved notice when processing completes, and
  // sequential awaits (screenshots under software rendering) can eat
  // the whole window (observed in the previous run: last seen was
  // already the saved notice).
  const peerEndingPromise = poll(async () => {
    const texts = await arjun.page.evaluate(() =>
      [...document.querySelectorAll("[data-testid='call-notice']")].map((n) => n.textContent ?? ""),
    ).catch(() => []);
    result.checks.arjunNoticeLastSeen = texts;
    return texts.some((t) => t.includes("This meeting is ending")) ? true : null;
  }, 60_000, "Arjun ending notice", 250).then(() => true).catch(() => false);
  await shot(maya.page, "ending-maya.png");
  await arjun.page.locator(PANEL).getByRole("button", { name: "End meeting" }).last()
    .click({ force: true, timeout: 60_000 })
    .catch((e) => { result.checks.arjunEndClickError = String(e?.message ?? e).slice(0, 200); });
  result.checks.arjunSawEndingNotice = (await peerEndingPromise) === true;
  await shot(arjun.page, "ending-arjun.png");

  await poll(async () => (result.meetingsPost.length > 0 ? true : null), 120_000, "meeting POST response", 1000)
    .catch((e) => { result.checks.endPostError = String(e?.message ?? e).slice(0, 300); });
  result.timings.endClickToPostResponseMs = result.meetingsPost.length > 0
    ? Math.max(...result.meetingsPost.map((m) => m.atMs)) - endClickedAt
    : null;
  await maya.page.waitForTimeout(3000);

  // Direct review access for the non-ending participant: after the
  // save, Arjun's call panel offers "Review proposed changes" into
  // the approvals drawer.
  const reviewBtn = arjun.page.locator(PANEL).getByTestId("review-meeting").first();
  const reviewVisible = await reviewBtn.waitFor({ state: "visible", timeout: 60_000 })
    .then(() => true).catch(() => false);
  result.checks.arjunReviewButton = reviewVisible === true;
  if (reviewVisible) {
    await reviewBtn.click({ force: true, timeout: 30_000 }).catch(() => {});
    const drawerOpen = await poll(async () => {
      const n = await arjun.page.getByLabel("Approvals").count().catch(() => 0);
      return n > 0 ? true : null;
    }, 30_000, "Arjun approvals drawer open", 1000).then(() => true).catch(() => false);
    result.checks.arjunReviewOpensDrawer = drawerOpen === true;
  } else {
    result.checks.arjunReviewOpensDrawer = false;
  }
  await shot(arjun.page, "review-arjun.png");
  const distinct = [...new Set(result.meetingsPost.map((m) => m.meetingId).filter(Boolean))];
  result.checks.distinctMeetingsPosted = distinct.length;
  result.checks.exactlyOneMeeting = distinct.length === 1;
  await shot(maya.page, "after-end-maya.png");
  // Maya's remaining work is drawer clicks only; freeze her render loop
  // (the e2e freezeRender precedent) so the contended box can serve
  // Arjun's panel promptly. Arjun's page keeps rendering normally.
  await maya.page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
    window.cancelAnimationFrame = () => {};
  }).catch(() => {});

  const afterEnd = await api("Arjun", `/projects/${DEMO_PROJECT_ID}/status`);
  result.datesAfterEndBeforeDecisions = recordDates(afterEnd.json);
  result.checks.noPrematureDateChange =
    result.datesAfterEndBeforeDecisions.milestoneDate === ORIGINAL_DATE;

  if (distinct[0]) {
    const meeting = await api("Arjun", `/meetings/${distinct[0]}`);
    const transcript = typeof meeting.json?.transcript === "string" ? meeting.json.transcript : "";
    const lines = transcript.split("\n").filter((l) => l.trim().length > 0);
    const bySpeaker = {};
    for (const line of lines) {
      const name = line.includes(":") ? line.split(":")[0].trim() : "(unattributed)";
      bySpeaker[name] = (bySpeaker[name] ?? 0) + 1;
    }
    const joinedFor = (speaker) => lines
      .filter((l) => l.split(":")[0].trim() === speaker)
      .map((l) => l.slice(l.indexOf(":") + 1))
      .join(" ");
    result.savedMeeting = {
      meetingId: distinct[0],
      status: meeting.status,
      zoneId: meeting.json?.zoneId ?? null,
      totalLines: lines.length,
      bySpeaker,
      flags: {
        mayaSuggestedDateSaved: joinedFor("Maya").includes("December 5, 2026"),
        arjunConfirmedDateSaved: joinedFor("Arjun").includes("December 12, 2026"),
        mayaFlushLineSaved: transcript.includes("One more thing before we wrap up."),
        peerFlushLineSaved: transcript.includes("Adding this at the last moment."),
      },
    };
  }
  result.checks.savedOneMeetingWithBothQuotes =
    result.savedMeeting?.flags?.mayaSuggestedDateSaved === true &&
    result.savedMeeting?.flags?.arjunConfirmedDateSaved === true &&
    (result.savedMeeting?.bySpeaker?.Maya ?? 0) >= 1 &&
    (result.savedMeeting?.bySpeaker?.Arjun ?? 0) >= 1;
  // The final emitted in the same instant as End survived the
  // client flush + server drain into the authoritative snapshot.
  result.checks.flushLineSaved = result.savedMeeting?.flags?.mayaFlushLineSaved === true;
  result.checks.peerFlushLineSaved = result.savedMeeting?.flags?.peerFlushLineSaved === true;
  // Both End controls posted; both converged on the one meeting.
  result.checks.simultaneousEndsConverged =
    result.meetingsPost.length >= 2 && result.checks.exactlyOneMeeting === true;

  // Second user, before any decision: fresh Ask must show the ORIGINAL date.
  const askBefore = await askAndWait(arjun.page, "arjunBefore", ORIGINAL_DATE, 180_000, arjunStats);
  result.ask.beforeApproval = {
    question: STATUS_QUESTION,
    answerText: askBefore?.answerText ?? null,
    foundWantedDate: !!askBefore,
    sources: askBefore?.sources ?? [],
  };
  result.checks.askBeforeShowsOriginal =
    !!(askBefore?.answerText?.includes(ORIGINAL_DATE) || askBefore?.fullText?.includes(ORIGINAL_DATE));
  await shot(arjun.page, "ask-before-arjun.png");

  // Approval drawer on Maya's page (real UI). Selection below reads ONLY
  // these rendered cards.
  await maya.page.getByRole("tab", { name: /^Approvals/ }).click({ force: true, timeout: 120_000 });
  await poll(async () => {
    const cards = await readCards(maya.page).catch(() => []);
    return cards.length >= 2 ? cards : null;
  }, 180_000, "two pending proposal cards", 2000).catch((e) => {
    result.checks.drawerPollError = String(e?.message ?? e).slice(0, 300);
  });
  let cards = await readCards(maya.page).catch(() => []);
  result.cards.beforeDecisions = cards;
  await shot(maya.page, "drawer-before-decisions-maya.png");

  const isSuggestionCard = (c) =>
    (c.kindBadge ?? "").includes("Suggestion") &&
    c.title === "Move milestone date" &&
    c.rowsText.includes(SUGGESTED_DATE) &&
    c.evidenceText.includes("Maya") &&
    c.evidenceText.includes("December 5, 2026");
  const isConfirmedCard = (c) =>
    (c.kindBadge ?? "").includes("Decision") &&
    c.title === "Move milestone date" &&
    c.rowsText.includes(CONFIRMED_DATE) &&
    c.evidenceText.includes("Arjun") &&
    c.evidenceText.includes("December 12, 2026");
  const suggestionCards = cards.filter(isSuggestionCard);
  const confirmedCards = cards.filter(isConfirmedCard);
  result.checks.cardSelectionFromUi = {
    method:
      "Rendered drawer cards only: kind badge + title + before/after row date + evidence quote/speaker. No serialized API response was searched for a date.",
    suggestionMatches: suggestionCards.length,
    confirmedMatches: confirmedCards.length,
    bothInitiallyBlocked:
      cards.length === 2 && cards.every((c) => c.approveDisabled === true && !!c.blockedText),
  };
  const suggestion = suggestionCards[0];
  const confirmed = confirmedCards[0];
  result.cardIds = { suggestion: suggestion?.changeId ?? null, confirmed: confirmed?.changeId ?? null };

  if (suggestion && confirmed && suggestionCards.length === 1 && confirmedCards.length === 1) {
    // Reject the suggestion through its own card's Reject button.
    await maya.page
      .locator(`li.pan-change[data-change-id="${suggestion.changeId}"]`)
      .getByRole("button", { name: "Reject" })
      .click({ force: true, timeout: 60_000 });
    await poll(async () => {
      const now = await readCards(maya.page).catch(() => []);
      return now.length === 1 && now[0].changeId === confirmed.changeId ? now : null;
    }, 120_000, "only confirmed card remains after reject", 2000).catch((e) => {
      result.checks.afterRejectPollError = String(e?.message ?? e).slice(0, 300);
    });
    cards = await readCards(maya.page).catch(() => []);
    result.cards.afterReject = cards;
    result.checks.suggestionRejectedInUi = cards.length === 1 && cards[0]?.changeId === confirmed.changeId;
    const afterReject = await api("Maya", `/projects/${DEMO_PROJECT_ID}/status`);
    result.datesAfterReject = recordDates(afterReject.json);
    result.checks.rejectAloneMadeNoDateChange = result.datesAfterReject.milestoneDate === ORIGINAL_DATE;
    await shot(maya.page, "drawer-after-reject-maya.png");

    // Confirmed card must now be approvable.
    await poll(async () => {
      const now = await readCards(maya.page).catch(() => []);
      const c = now.find((x) => x.changeId === confirmed.changeId);
      return c && c.approveDisabled === false ? c : null;
    }, 60_000, "confirmed card Approve enabled after reject", 1000).catch((e) => {
      result.checks.approveEnabledPollError = String(e?.message ?? e).slice(0, 300);
    });
    result.cards.confirmedAfterReject = (await readCards(maya.page).catch(() => [])).filter(
      (c) => c.changeId === confirmed.changeId,
    );
    result.checks.confirmedApprovableAfterReject =
      result.cards.confirmedAfterReject[0]?.approveDisabled === false;

    // Approve ONLY the reviewed confirmed milestone, via its card button.
    await maya.page
      .locator(`li.pan-change[data-change-id="${confirmed.changeId}"]`)
      .getByRole("button", { name: "Approve" })
      .click({ force: true, timeout: 60_000 });
    await poll(async () => {
      const now = await readCards(maya.page).catch(() => []);
      return now.length === 0 ? true : null;
    }, 120_000, "no pending cards after approve", 2000).catch((e) => {
      result.checks.afterApprovePollError = String(e?.message ?? e).slice(0, 300);
    });
    // With no pending cards the drawer falls back to My day; the decided
    // history lives on the Approvals tab, so reopen it and poll for receipt.
    await maya.page.getByRole("tab", { name: /^Approvals/ }).click({ force: true, timeout: 60_000 }).catch(() => {});
    let receipts = [];
    await poll(async () => {
      receipts = await maya.page.evaluate(() => {
        const items = [...document.querySelectorAll("[data-testid='receipt-history']")];
        return items.map((n) => (n.textContent ?? "").replace(/\s+/g, " ").trim());
      }).catch(() => []);
      return receipts.some((t) => t.includes(CONFIRMED_DATE) || /12 Dec/.test(t)) ? receipts : null;
    }, 90_000, "receipt history containing confirmed date", 2000).catch((e) => {
      result.checks.receiptPollError = String(e?.message ?? e).slice(0, 300);
    });
    result.checks.receiptHistoryAfterApprove = receipts;
    result.checks.confirmedApprovedInUi =
      receipts.some((t) => t.includes(CONFIRMED_DATE) || /12 Dec/.test(t)) &&
      receipts.some((t) => /approved by Maya/i.test(t));
    await shot(maya.page, "drawer-after-approve-maya.png");
  }

  const afterApprove = await api("Arjun", `/projects/${DEMO_PROJECT_ID}/status`);
  result.datesAfterApproval = recordDates(afterApprove.json);
  result.checks.recordNowConfirmedDate = result.datesAfterApproval.milestoneDate === CONFIRMED_DATE;
  // The project-status payload carries no commitments; the original
  // commitment is read from Maya's My day follow-up item instead.
  result.commitmentAfterApproval = await commitmentViaMyDay("Maya");
  result.checks.originalCommitmentUnchanged = result.commitmentAfterApproval?.dueDate === ORIGINAL_DATE;

  // Verification-only API read AFTER the UI decisions (never used to select).
  if (distinct[0]) {
    const list = await api("Maya", `/proposed-changes?meetingId=${distinct[0]}`);
    const changes = Array.isArray(list.json?.changes) ? list.json.changes : [];
    result.verificationProposals = changes.map((c) => ({
      id: c.id,
      type: c.type,
      status: c.status,
      kind: c.kind ?? null,
      afterTargetDate: c.after?.targetDate ?? null,
      evidenceSpeaker: (c.evidence ?? []).map((s) => s.speaker ?? null).join(",") || null,
    }));
    const sugg = result.verificationProposals.find((c) => c.afterTargetDate === SUGGESTED_DATE);
    const conf = result.verificationProposals.find((c) => c.afterTargetDate === CONFIRMED_DATE);
    result.checks.verificationStatuses = {
      suggestionRejected: sugg?.status === "rejected",
      confirmedApproved: conf?.status === "approved",
      exactlyTwoProposals: result.verificationProposals.length === 2,
    };
  }

  // Second user, after approval: fresh Ask on the never-reloaded page.
  const askAfter = await askAndWait(arjun.page, "arjunAfter", CONFIRMED_DATE, 300_000, arjunStats);
  result.askNetworkArjun = arjunStats.askV2 ?? [];
  result.ask.afterApproval = {
    question: STATUS_QUESTION,
    answerText: askAfter?.answerText ?? null,
    foundWantedDate: !!askAfter,
    sources: askAfter?.sources ?? [],
  };
  result.checks.askAfterShowsConfirmed =
    !!(askAfter?.answerText?.includes(CONFIRMED_DATE) || askAfter?.fullText?.includes(CONFIRMED_DATE));
  result.checks.askAfterHasCitations = (askAfter?.sources?.length ?? 0) > 0;
  if (askAfter) {
    await arjun.page.locator(".pan-ask-result .pan-sources button").first().click({ force: true, timeout: 15_000 })
      .catch(async (e) => {
        result.checks.citationClickError = String(e?.message ?? e).slice(0, 200);
        await arjun.page.evaluate(() => {
          document.querySelector(".pan-ask-result .pan-sources button")?.click();
        }).catch(() => {});
      });
    await arjun.page.waitForTimeout(1500);
    const expanded = await readAsk(arjun.page).catch(() => null);
    result.ask.afterApproval.expandedCitation = expanded?.expanded ?? [];
    result.checks.askAfterCitationExpanded = (expanded?.expanded?.length ?? 0) > 0;
  }
  await shot(arjun.page, "ask-after-arjun.png");

  // Outsider (never admitted): the saved live meeting and a further
  // end attempt are both denied; nothing new is created.
  if (distinct[0]) {
    const outsiderRead = await api("Zed", `/meetings/${distinct[0]}`);
    result.checks.outsiderDeniedMeeting = outsiderRead.status === 404;
    const outsiderEnd = await api("Zed", "/meetings", "POST", {
      zoneId: "project_room",
      liveEnd: { sessionId: "live:outsider-probe" },
    });
    result.checks.outsiderDeniedEnd = outsiderEnd.status !== 201;
  }

  const core = [
    result.checks.realAdmissionLiveKey === true,
    result.checks.captionsDelivered === true,
    result.checks.exactlyOneMeeting === true,
    result.checks.simultaneousEndsConverged === true,
    result.checks.flushLineSaved === true,
    result.checks.peerFlushLineSaved === true,
    result.checks.mayaSawEnding === true,
    result.checks.arjunSawEndingNotice === true,
    result.checks.arjunReviewButton === true,
    result.checks.arjunReviewOpensDrawer === true,
    result.checks.outsiderDeniedMeeting === true,
    result.checks.outsiderDeniedEnd === true,
    result.checks.savedOneMeetingWithBothQuotes === true,
    result.checks.noPrematureDateChange === true,
    result.checks.askBeforeShowsOriginal === true,
    result.checks.cardSelectionFromUi?.suggestionMatches === 1,
    result.checks.cardSelectionFromUi?.confirmedMatches === 1,
    result.checks.cardSelectionFromUi?.bothInitiallyBlocked === true,
    result.checks.suggestionRejectedInUi === true,
    result.checks.rejectAloneMadeNoDateChange === true,
    result.checks.confirmedApprovableAfterReject === true,
    result.checks.confirmedApprovedInUi === true,
    result.checks.recordNowConfirmedDate === true,
    result.checks.originalCommitmentUnchanged === true,
    result.checks.verificationStatuses?.suggestionRejected === true,
    result.checks.verificationStatuses?.confirmedApproved === true,
    result.checks.askAfterShowsConfirmed === true,
    result.checks.askAfterHasCitations === true,
  ];
  result.checks.corePassCount = core.filter(Boolean).length;
  result.checks.coreTotal = core.length;
  result.classification = core.every(Boolean) ? "handoff-pass-simulated-extraction" : "handoff-partial";
  exitCode = result.classification === "downstream-pass-simulated-extraction" ? 0 : 1;
  log(`classification=${result.classification} core=${result.checks.corePassCount}/${result.checks.coreTotal}`);
} catch (err) {
  result.harnessError = String(err?.stack ?? err).slice(0, 1500);
  result.classification = "harness-error";
  exitCode = 2;
  if (maya?.page) await shot(maya.page, "error-maya.png");
  if (arjun?.page) await shot(arjun.page, "error-arjun.png");
} finally {
  await finalize();
}
process.exit(exitCode);
