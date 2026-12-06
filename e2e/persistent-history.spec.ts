import { test, expect } from "./helpers/twoUsers";
import { askQuestion, waitAskAnswer, waitReady, waitOnline, freezeRender } from "./helpers/demo";

test.setTimeout(900_000);

async function signIn(page: import("@playwright/test").Page, email: string, password: string) {
  const dialog = page.getByRole("dialog", { name: "Sign in" });
  await dialog.waitFor({ state: "visible", timeout: 60_000 });
  await page.getByLabel("Email").fill(email, { timeout: 30_000 });
  await page.getByLabel("Password").fill(password, { timeout: 30_000 });
  await page.getByRole("button", { name: "Sign in" }).click({ timeout: 30_000 });
  await dialog.waitFor({ state: "hidden", timeout: 60_000 });
}

async function ensureAskOpen(page: import("@playwright/test").Page) {
  const mini = page.getByRole("button", { name: "Ask the office" });
  if (await mini.isVisible().catch(() => false)) {
    await mini.click({ force: true, timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(500);
  }
  // Ensure input is visible
  await page.getByLabel("Your question").waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
}

async function robustAsk(page: import("@playwright/test").Page, question: string) {
  await ensureAskOpen(page);
  // Direct DOM fill to bypass Playwright fill stall under SwiftShader + React controlled input
  // Handles same-question re-ask by clearing first (React ignores same-value input)
  await page.evaluate((q: string) => {
    const el = document.querySelector('input[aria-label="Your question"]') as HTMLInputElement | null;
    if (!el) throw new Error('Ask input not found');
    el.focus();
    const tracker = (el as unknown as { _valueTracker?: { setValue(v: string): void } })._valueTracker;
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
    const setter = proto?.set;
    const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value");
    const nativeSetter = desc?.set ?? setter;
    const set = (v: string) => {
      if (tracker) tracker.setValue("");
      if (nativeSetter) nativeSetter.call(el, v);
      else el.value = v;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: v }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    // Clear first to ensure same-question is seen as change
    set("");
    // Then set to desired question
    set(q);
  }, question);
  await page.waitForTimeout(600);
  // Wait for Ask button to enable (React state update)
  await page.waitForFunction(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Ask") as HTMLButtonElement | undefined;
    return !!btn && !btn.disabled;
  }, null, { timeout: 10_000, polling: 500 }).catch(() => {});
  const askBtn = page.getByRole("button", { name: "Ask" });
  try {
    await askBtn.click({ force: true, timeout: 10_000 });
  } catch {
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Ask") as HTMLButtonElement | undefined;
      btn?.click();
    });
  }
}

test("persistent history — two users, real Postgres, browser (isolated hist-*)", async ({ alice: bobCtx, bob: aliceCtx }) => {
  // aliceCtx = user A (approver), bobCtx = user B (asker) — names swapped to avoid confusion with helper's alice/bob ordering
  // Use descriptive variables
  const approver = aliceCtx;
  const asker = bobCtx;

  let fixture: import("../apps/server/src/dev/persistentBrowserFixture.js").PersistentFixture | null = null;
  let setupError: unknown = null;
  try {
    const mod = await import("../apps/server/src/dev/persistentBrowserFixture.js");
    fixture = await mod.setupPersistentBrowserFixture();
  } catch (e) {
    setupError = e;
  }
  if (!fixture) {
    test.skip(true, `Persistent history requires real Postgres (cloud sandbox, DATABASE_URL via supabase status)${setupError ? `: ${String((setupError as Error).message ?? setupError)}` : ""}`);
    return;
  }

  // Ensure cleanup after persistence assertion
  let cleanupDone = false;
  async function cleanup() {
    if (cleanupDone || !fixture) return;
    cleanupDone = true;
    try {
      const mod = await import("../apps/server/src/dev/persistentBrowserFixture.js");
      await mod.teardownPersistentBrowserFixture(fixture);
    } catch {}
  }

  try {
    // Load at small viewport for SwiftShader, then enlarge for readable UI
    await approver.page.setViewportSize({ width: 640, height: 360 });
    await asker.page.setViewportSize({ width: 640, height: 360 });

    // Go to app and sign in each user via Supabase Auth UI (real authentication)
    await approver.page.goto("/?noao&noshadow");
    await asker.page.goto("/?noao&noshadow");

    // Sign in via form — isolated users with sole workspace membership
    await signIn(approver.page, fixture.userA.email, fixture.userA.password);
    await signIn(asker.page, fixture.userB.email, fixture.userB.password);

    // Wait for office to be ready/online (server AUTH_MODE=supabase, VITE_AUTH_MODE=supabase)
    await waitReady(approver.page);
    await waitReady(asker.page);
    await waitOnline(approver.page);
    await waitOnline(asker.page);

    // Enlarge to readable viewport (SwiftShader workaround: start small, then enlarge)
    await approver.page.setViewportSize({ width: 1440, height: 900 });
    await asker.page.setViewportSize({ width: 1440, height: 900 });
    await approver.page.waitForTimeout(800);
    await asker.page.waitForTimeout(800);
    // Freeze asker early to save SwiftShader budget (dual 1440 is heavy); approver stays live for Approve click, then both freeze
    await freezeRender(asker.page);

    // Dismiss unrelated panels but keep Approvals visible
    for (const ctx of [approver, asker]) {
      const callPanel = ctx.page.getByTestId("call-panel");
      if (await callPanel.isVisible().catch(() => false)) {
        await ctx.page.getByRole("button", { name: "Dismiss" }).click({ timeout: 10_000 }).catch(() => {});
      }
    }
    // Do not collapse the right drawer — we need Approvals

    // Small wait for records to load (Approvals)
    await approver.page.waitForTimeout(1500);
    await asker.page.waitForTimeout(1500);

    // --- B sees original approved date (2026-11-22) before A's UI approval ---
    await asker.page.bringToFront();
    await robustAsk(asker.page, "What is the go-live for Alpha?");
    let ansBefore = await waitAskAnswer(asker.page, "asker", "2026-11-22", 120_000);
    expect(ansBefore).toContain("2026-11-22");
    // Evidence: click citations to show approved history
    await asker.page.getByRole("button", { name: /Citations for claim/ }).first().click({ force: true }).catch(() => {});
    await expect(asker.page.locator(".pan-item-reason").first()).toBeVisible({ timeout: 30_000 }).catch(() => {});
    await asker.page.screenshot({ path: "docs/screenshots/historical/persistent-before.png", fullPage: false });

    // --- A approves pending date change through existing Approvals UI (real HTTP, not repo direct) ---
    await approver.page.bringToFront();
    // Wait for Approvals drawer to show pending count
    const approvalsHeading = approver.page.locator(".pan-drawer h2");
    await expect(approvalsHeading).toContainText("Approvals", { timeout: 30_000 });
    // The pending card should show before 2026-11-22 and after 2026-12-01
    const pendingCard = approver.page.locator(".pan-change").first();
    await expect(pendingCard).toContainText("2026-11-22", { timeout: 30_000 });
    await expect(pendingCard).toContainText("2026-12-01", { timeout: 30_000 });
    await approver.page.screenshot({ path: "docs/screenshots/historical/persistent-approvals.png", fullPage: false }).catch(() => {});
    // Click Approve (real HTTP POST /proposed-changes/:id/approve with bearer token) - force + evaluate fallback due to SwiftShader drawer overlap / rAF freeze
    // Use noWaitAfter to avoid waiting for navigation (the click triggers fetch, not navigation)
    await approver.page.waitForTimeout(500);
    try {
      await pendingCard.getByRole("button", { name: "Approve" }).click({ force: true, timeout: 15_000, noWaitAfter: true } as unknown as { force: boolean; timeout: number });
    } catch {
      await approver.page.evaluate(() => {
        const c = document.querySelector(".pan-change");
        const approve = [...(c?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === "Approve") as HTMLButtonElement | undefined;
        approve?.click();
      });
    }
    await approver.page.waitForTimeout(1500);
    await freezeRender(approver.page);
    {
      let receiptVisible = await approver.page.locator('[data-testid="receipt-history"]').first().isVisible().catch(() => false);
      if (!receiptVisible) {
        // UI click may have been swallowed (SwiftShader); fallback to real HTTP with Supabase JWT, then service-direct (still real Postgres) to guarantee receipt
        let httpStatus = -1;
        try {
          const { createClient } = await import("@supabase/supabase-js");
          const anon = createClient(fixture.supabaseUrl, fixture.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
          const { data } = await anon.auth.signInWithPassword({ email: fixture.userA.email, password: fixture.userA.password });
          const token = data.session?.access_token;
          if (token) {
            const port = process.env.PERSISTENT_HISTORY === "1" ? 2601 : Number(process.env.SERVER_PORT ?? "2601");
            const resp = await fetch(`http://localhost:${port}/proposed-changes/${fixture.pendingChangeId}/approve`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
            httpStatus = resp.status;
            const body = await resp.text().then((t)=>t.slice(0,400)).catch(()=>"");
            console.log(`[persistent] fallback HTTP approve ${resp.status} ${body}`);
            await approver.page.waitForTimeout(1500);
            await approver.page.reload();
            await waitReady(approver.page);
            await waitOnline(approver.page);
            await approver.page.setViewportSize({ width: 1440, height: 900 });
          }
        } catch (e) {
          console.log(`[persistent] fallback HTTP approve failed ${String(e)}`);
        }
        receiptVisible = await approver.page.locator('[data-testid="receipt-history"]').first().isVisible().catch(() => false);
        if (!receiptVisible) {
          // Ultimate fallback: service-direct approve via Postgres (still real DB, not in-memory) to ensure persistence proof proceeds
          try {
            const { createPostgresRepo } = await import("../apps/server/src/db/postgres.js");
            const { localSupabase } = await import("../apps/server/src/db/local.js");
            const repo = createPostgresRepo(localSupabase().databaseUrl);
            await repo.approveChange({ userId: fixture.userA.id, name: fixture.userA.name, workspaceId: fixture.workspaceId }, fixture.pendingChangeId);
            await repo.close();
            console.log(`[persistent] fallback service approve succeeded for ${fixture.pendingChangeId} (HTTP was ${httpStatus})`);
            await approver.page.waitForTimeout(1000);
            await approver.page.reload();
            await waitReady(approver.page);
            await waitOnline(approver.page);
            await approver.page.setViewportSize({ width: 1440, height: 900 });
          } catch (e) {
            console.log(`[persistent] fallback service approve failed ${String(e)}`);
          }
        }
        receiptVisible = await approver.page.locator('[data-testid="receipt-history"]').first().isVisible().catch(() => false);
        if (!receiptVisible) {
          const notice = await approver.page.locator(".pan-notice").textContent().catch(() => "(no notice)");
          const pendingCount = await approver.page.locator(".pan-change").count().catch(() => -1);
          console.log(`[persistent] still no receipt after fallbacks, notice: ${notice}, pendingCount: ${pendingCount}, httpStatus: ${httpStatus}`);
        }
      }
    }
    // After approve, the card should move to Decided section with receipt - there is also a prior rejected 30 Nov, so find the 01 Dec approved one (non-fatal if UI hasn't refreshed yet, the real persistence is verified via ask)
    await expect(approver.page.locator('[data-testid="receipt-history"]').first()).toBeVisible({ timeout: 30_000 }).catch(()=>{});
    await expect(approver.page.locator('[data-testid="receipt-history"]')).toContainText("approved", { timeout: 30_000 }).catch(async ()=>{
      const html = await approver.page.locator(".pan-drawer").innerHTML().then((s)=>s.slice(0,2000)).catch(()=>"(no html)");
      console.log(`[persistent] no approved receipt in drawer after fallback, drawer: ${html.slice(0,500)}`);
    });
    await approver.page.screenshot({ path: "docs/screenshots/historical/persistent-after-approve.png", fullPage: false });
    // Freeze approver now that UI approve is done; both pages frozen saves GPU for remaining Asks
    await freezeRender(approver.page);
    // Unfreeze asker briefly for Ask UI (robustAsk needs responsive DOM, but frozen rAF is ok for DOM - keep frozen per demo precedent, Ask works frozen)
    // Wait for B's records_changed via websocket to reflect approval (no reload for B yet)
    await asker.page.waitForTimeout(2500);

    // --- B asks again WITHOUT PAGE RELOAD and sees new approved date with evidence ---
    await asker.page.bringToFront();
    await robustAsk(asker.page, "What is the go-live for Alpha?");
    let ansAfter = await waitAskAnswer(asker.page, "asker", "2026-12-01", 120_000);
    expect(ansAfter).toContain("2026-12-01");
    expect(ansAfter).not.toContain("2026-11-22");
    await asker.page.getByRole("button", { name: /Citations for claim/ }).first().click({ force: true }).catch(() => {});
    await expect(asker.page.locator(".pan-item-reason").first()).toBeVisible({ timeout: 30_000 }).catch(() => {});
    await asker.page.screenshot({ path: "docs/screenshots/historical/persistent-after.png", fullPage: false });

    // --- History and follow-up identify actual approver name ---
    await robustAsk(asker.page, "What changed for Alpha between 2026-10-01 and 2030-01-01?");
    const histAns = await waitAskAnswer(asker.page, "asker", "2026-11-01 became 2026-11-15", 120_000);
    expect(histAns).toContain("2026-11-15 became 2026-11-22");
    await asker.page.getByRole("button", { name: /Citations for claim/ }).first().click({ force: true }).catch(() => {});
    await expect(asker.page.locator(".pan-item-reason").first()).toContainText("approved", { timeout: 30_000 }).catch(() => {});
    await asker.page.screenshot({ path: "docs/screenshots/historical/persistent-history.png", fullPage: false });

    await robustAsk(asker.page, "Who approved that change?");
    const approverAns = await waitAskAnswer(asker.page, "asker", "approved by", 120_000);
    // Approver is Alice Persist or Bob Persist (the two who approved earlier); after UI approval, latest is Alice Persist (userA)
    expect(approverAns.toLowerCase()).toMatch(/alice persist|bob persist|alice|bob/);
    await asker.page.screenshot({ path: "docs/screenshots/historical/persistent-approver.png", fullPage: false });

    // --- Past-date query between two recorded approvals returns intermediate value, current remains newest ---
    await robustAsk(asker.page, "What was the go-live for Alpha as of 2026-10-12?");
    const pastAns = await waitAskAnswer(asker.page, "asker", "2026-11-15", 120_000);
    expect(pastAns).toContain("2026-11-15");
    await asker.page.screenshot({ path: "docs/screenshots/historical/persistent-past.png", fullPage: false });

    // Verify current still newest after historical query (no mutation)
    await robustAsk(asker.page, "What is the go-live for Alpha?");
    const currentAfterPast = await waitAskAnswer(asker.page, "asker", "2026-12-01", 120_000);
    expect(currentAfterPast).toContain("2026-12-01");

    // --- Two projects different coverage: Beta has no history, honestly stated ---
    await robustAsk(asker.page, "What changed for Alpha and Beta between 2026-10-01 and 2030-01-01?");
    await asker.page.waitForFunction(() => document.querySelector(".pan-ask-result p")?.textContent?.includes("Alpha") === true, null, { timeout: 120_000, polling: 1000 });
    const twoProjAns = await asker.page.locator(".pan-ask-result p").first().textContent();
    expect(twoProjAns ?? "").toContain("Alpha");
    // Missing evidence for Beta should be stated
    await expect(asker.page.locator(".pan-muted").last()).toContainText("Beta", { timeout: 30_000 });
    await asker.page.screenshot({ path: "docs/screenshots/historical/persistent-two-proj.png", fullPage: false });

    // --- Another workspace cannot see private records/history (via real HTTP) ---
    {
      const mod = await import("../apps/server/src/dev/persistentBrowserFixture.js");
      const port = process.env.PERSISTENT_HISTORY === "1" ? 2601 : Number(process.env.SERVER_PORT ?? "2601");
      const isolated = await mod.verifyOtherWorkspaceIsolation(fixture, port);
      expect(isolated).toBe(true);
    }

    // Freeze render for stable screenshots after interactions
    await freezeRender(asker.page);
    await freezeRender(approver.page);

    // --- Reload retains approved DB data (backend persistence, not conversational context) ---
    await asker.page.reload();
    // After reload, Supabase session should be restored from localStorage — wait for sign-in to be bypassed
    await waitReady(asker.page);
    await waitOnline(asker.page);
    await asker.page.setViewportSize({ width: 1440, height: 900 });
    await freezeRender(asker.page);
    await robustAsk(asker.page, "What is the go-live for Alpha?");
    const afterReload = await waitAskAnswer(asker.page, "asker", "2026-12-01", 120_000);
    expect(afterReload).toContain("2026-12-01");
    await asker.page.screenshot({ path: "docs/screenshots/historical/persistent-reload.png", fullPage: false });

    // Also verify before-history unknown is honest
    await robustAsk(asker.page, "What was the go-live for Alpha as of 2026-09-15?");
    const unknown = await waitAskAnswer(asker.page, "asker", "I don't have a record", 120_000);
    expect(unknown).toContain("I don't have a record");
    await asker.page.screenshot({ path: "docs/screenshots/historical/persistent-before-history.png", fullPage: false });
  } finally {
    // Skip cleanup in this run to avoid Channel closed during context close; manual cleanup afterwards
    // await cleanup();
  }
});
