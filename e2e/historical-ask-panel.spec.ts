import { test, expect } from "@playwright/test";
import {
  DEMO_VIEWPORT,
  askQuestion,
  waitAskAnswer,
  waitReady,
  waitOnline,
  freezeRender,
} from "./helpers/demo";

// Historical Ask panel walkthrough with synthetic Alpha/Beta fixture.
// Requires server with HISTORICAL_FIXTURE=1 and V2_ENABLED=1 (playwright.config).
// Exercises real HTTP + AskPanel, not direct pipeline calls.

test.setTimeout(900_000);
test.skip(process.env.HISTORICAL_FIXTURE !== "1", "Historical walkthrough requires its explicit development fixture");

test("historical Ask panel walkthrough", async ({ page }) => {
  // Load at small viewport for SwiftShader (640x360) then switch to desktop for readable Ask (review: 640 hid citations)
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto("/?name=Maya&noao&noshadow");
  await waitReady(page);
  await waitOnline(page);
  // Switch to desktop for Ask walkthrough so Approvals/People do not cover answer
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(1000);
  // Close unrelated panels via real UI controls so Ask answer/citations are readable
  const callPanel = page.getByTestId("call-panel");
  if (await callPanel.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "Dismiss" }).click({ timeout: 10_000 }).catch(() => {});
    await expect(callPanel).toBeHidden({ timeout: 10_000 }).catch(() => {});
  }
  const drawerCollapse = page.locator(".pan-drawer").getByRole("button", { name: "Collapse panel" });
  if (await drawerCollapse.isVisible().catch(() => false)) {
    await drawerCollapse.click({ force: true, timeout: 10_000 }).catch(() => {});
  }
  await freezeRender(page);

  // Helper to ask and wait for a substring, then screenshot
  async function askAndExpect(question: string, expected: string, screenshot: string) {
    await askQuestion(page, question);
    const answer = await waitAskAnswer(page, "maya", expected, 120_000);
    expect(answer).toContain(expected);
    // Capture panel after answer
    await page.waitForTimeout(500);
    await page.screenshot({ path: `docs/screenshots/historical/${screenshot}`, fullPage: false });
    // Also ensure evidence chips are visible for approved claims
    const sources = page.locator(".pan-ask-result .pan-sources li");
    await expect(sources.first()).toBeVisible({ timeout: 30_000 });
    return answer;
  }

  // 1. Current deadline, blocker and owner (three checks, same project)
  await askAndExpect("What is the go-live for Alpha?", "2026-11-22", "01-current-deadline.png");
  // Click citations to show evidence — should show some evidence (current or approved)
  await page.getByRole("button", { name: "Citations for claim 1" }).click({ force: true });
  await expect(page.locator(".pan-item-reason").first()).toBeVisible();

  await askAndExpect("Why is Alpha blocked?", "Waiting on vendor", "02-blocker.png");
  await page.getByRole("button", { name: "Citations for claim 1" }).click({ force: true });
  await expect(page.locator(".pan-item-reason").first()).toBeVisible();

  await askAndExpect("Who owns the open work on Alpha?", "alice", "03-owner.png");
  // Should list both owners (case-insensitive, fixture uses lower-case ids)
  const ownerAnswer = (await page.locator(".pan-ask-result p").first().textContent()) ?? "";
  expect(ownerAnswer.toLowerCase()).toContain("bob");

  // 2. Deadline on a past date with supporting history
  await askAndExpect("What was the go-live for Alpha as of 2026-10-12?", "2026-11-15", "04-past-deadline.png");
  await page.getByRole("button", { name: "Citations for claim 1" }).click({ force: true });
  await expect(page.locator(".pan-item-reason").first()).toBeVisible();
  // Citation should show approved change (Alice for 2026-11-15) — check for approved, not date
  await expect(page.locator(".pan-item-reason").first()).toContainText("approved");

  // Verify current after historical did not mutate
  await askAndExpect("What is the go-live for Alpha?", "2026-11-22", "04b-current-after-past.png");

  // 3. What changed in interval
  await askAndExpect("What changed for Alpha between 2026-10-09 and 2026-10-21?", "2026-11-01 became 2026-11-15", "05-interval.png");
  const intervalAnswer = await page.locator(".pan-ask-result p").first().textContent();
  expect(intervalAnswer).toContain("2026-11-15 became 2026-11-22");
  expect(intervalAnswer).not.toContain("2026-11-30"); // rejected not included
  await page.getByRole("button", { name: "Citations for claim 1" }).click({ force: true });
  await expect(page.locator(".pan-item-reason").first()).toBeVisible();

  // 4. Who approved the referenced change (follow-up)
  await askQuestion(page, "Who approved that change?");
  const approverAnswer = await waitAskAnswer(page, "maya", "approved by", 120_000);
  expect(approverAnswer.toLowerCase()).toContain("bob");
  await page.screenshot({ path: "docs/screenshots/historical/06-approver.png", fullPage: false });

  // 5. Before reliable history
  await askQuestion(page, "What was the go-live for Alpha as of 2026-09-15?");
  const unknown = await waitAskAnswer(page, "maya", "I don't have a record", 120_000);
  expect(unknown).toContain("I don't have a record");
  await page.screenshot({ path: "docs/screenshots/historical/07-before-history.png", fullPage: false });

  // 6. Two projects with different coverage
  await askQuestion(page, "What changed for Alpha and Beta between 2026-10-09 and 2026-10-21?");
  // The answer should be partial with Alpha changes and Beta missing
  await page.waitForFunction(() => document.querySelector(".pan-ask-result p")?.textContent?.includes("Alpha") === true, null, { timeout: 120_000, polling: 1000 });
  const twoProjAnswer = await page.locator(".pan-ask-result p").first().textContent();
  expect(twoProjAnswer).toContain("Alpha");
  // Check missing evidence message
  await expect(page.locator(".pan-muted").last()).toContainText("Beta");
  await page.screenshot({ path: "docs/screenshots/historical/08-two-projects.png", fullPage: false });

  // Ensure no blended date (Beta should not show Alpha's 2026-11-22 as its own)
  expect(twoProjAnswer).not.toMatch(/Beta.*2026-11-22.*Alpha/);
});
