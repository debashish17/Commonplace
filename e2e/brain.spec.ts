import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * M7: the company brain. A decision said in the Acme room lands on Acme's page; people edit and
 * link pages; backlinks follow; the Library wall shows the graph. Needs the local database.
 */
const serverUrl = process.env.VITE_SERVER_URL ?? `http://localhost:${process.env.PORT ?? 2567}`;
const opened: BrowserContext[] = [];

async function demoOn(): Promise<boolean> {
  for (let i = 0; i < 60; i += 1) {
    const res = await fetch(`${serverUrl}/auth/config`).catch(() => null);
    if (res?.ok) return ((await res.json()) as { people: boolean }).people;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function signInAs(browser: Browser, who: RegExp): Promise<Page> {
  const context = await browser.newContext();
  opened.push(context);
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByRole("region", { name: "Try the demo" }).getByRole("button", { name: who }).click();
  await page.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 60_000 });
  return page;
}

const rail = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const side = (page: Page) => page.locator(".sidebar");

test.beforeAll(async () => {
  test.skip(!(await demoOn()), "the server has no demo sign-in (start the local database and seed it)");
  execFileSync(process.execPath, ["apps/server/scripts/seed.mjs"], { stdio: "ignore" });
});

test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

test("the brain: room decisions land on the client's page, people edit and link pages", async ({ browser }) => {
  const priya = await signInAs(browser, /Priya Shah/);

  // The Library wall shows the graph the writer built from the records.
  await expect.poll(() => priya.evaluate(() => (window as unknown as { __brainWall?: { pages: number } }).__brainWall?.pages ?? 0), { timeout: 20_000 }).toBeGreaterThan(5);

  // A decision in the Acme room's chat becomes a line on Acme's page.
  await priya.getByRole("tab", { name: "Workspace" }).click();
  await side(priya).getByRole("button", { name: "# acme-room" }).click();
  await priya.getByLabel("Message").fill("Decision: we test the payment sandbox before go-live");
  await priya.getByLabel("Message").press("Enter");

  await rail(priya).getByRole("button", { name: "Brain" }).click();
  await expect(priya.getByRole("img", { name: /Graph of \d+ pages/ })).toBeVisible();
  await side(priya).getByRole("button", { name: "Acme Co" }).click();
  const lines = priya.getByRole("list", { name: "Lines" });
  await expect(lines).toContainText("room chat, Priya Shah: Decision: we test the payment sandbox before go-live", { timeout: 15_000 });
  await expect(lines).toContainText("Lead: Theo Grant");
  // Globex is private and Priya is not on its team: no page for her.
  await expect(side(priya).getByRole("button", { name: "Globex" })).toHaveCount(0);

  // Edit an AI line: it becomes hers and says so.
  const status = lines.getByRole("listitem").filter({ hasText: "Status:" });
  await status.hover();
  await status.getByRole("button", { name: "Edit this line" }).click();
  await priya.getByLabel("Edit line").fill("Status: active. Alex Morgan prefers a call on Fridays.");
  await priya.getByRole("button", { name: "Save" }).click();
  await expect(lines.getByRole("listitem").filter({ hasText: "prefers a call on Fridays" })).toContainText("edited by Priya Shah");

  // Add a line with a link; follow it; the backlink leads home.
  await priya.getByLabel("Add a line").fill("Ask [[Theo Grant]] before promising dates.");
  await priya.getByRole("button", { name: "Add", exact: true }).click();
  await lines.getByRole("button", { name: "Theo Grant" }).last().click();
  await expect(priya.getByRole("heading", { name: "Theo Grant", exact: true })).toBeVisible();
  await expect(priya.getByRole("region", { name: "Backlinks" }).getByRole("button", { name: "Acme Co" })).toBeVisible();

  // Back on Acme: the edited line is still hers (the writer leaving it alone is tested in brain.test.ts).
  await priya.getByRole("region", { name: "Backlinks" }).getByRole("button", { name: "Acme Co" }).click();
  await expect(lines).toContainText("Alex Morgan prefers a call on Fridays.");
});
