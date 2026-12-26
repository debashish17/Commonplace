import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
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

/** Where the graph draws a page, in the window. */
type Spot = { x: number; y: number };
const spot = async (page: Page, title: string): Promise<Spot> =>
  (await page.evaluate((t) => (window as unknown as { __brainGraph?: { spot: (t: string) => Spot | null } }).__brainGraph?.spot(t) ?? null, title)) ?? { x: Number.NaN, y: Number.NaN };
const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

/** Where it is once the pages have stopped moving. */
async function settled(page: Page, title: string): Promise<Spot> {
  let last = await spot(page, title);
  await expect.poll(async () => {
    const before = last;
    await page.waitForTimeout(400);
    last = await spot(page, title);
    return apart(before, last);
  }, { timeout: 20_000 }).toBeLessThan(0.5);
  return last;
}

/** Point at a page in the graph, see the hand, click. */
async function open(page: Page, title: string): Promise<void> {
  const at = await settled(page, title);
  await page.mouse.move(at.x, at.y);
  await expect(page.locator(".brain-graph canvas.clickable")).toBeVisible();
  await page.mouse.click(at.x, at.y);
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
}

test("the graph moves under the mouse, and its pages open as Markdown notes", async ({ browser }) => {
  const maya = await signInAs(browser, /Maya Patel/);
  await maya.getByRole("tab", { name: "Workspace" }).click();
  await rail(maya).getByRole("button", { name: "Brain" }).click();
  const theo = await settled(maya, "Theo Grant");
  const acme = await spot(maya, "Acme Co");

  // Drag Theo's page away: it stays under the mouse and pulls Acme along. Letting go is not a click.
  await maya.mouse.move(theo.x, theo.y);
  await maya.mouse.down();
  await maya.mouse.move(theo.x + 200, theo.y - 40, { steps: 10 });
  await expect.poll(async () => apart(await spot(maya, "Theo Grant"), { x: theo.x + 200, y: theo.y - 40 })).toBeLessThan(3);
  await expect.poll(async () => apart(await spot(maya, "Acme Co"), acme)).toBeGreaterThan(10);
  await maya.mouse.up();
  await expect(maya.getByRole("img", { name: /Graph of \d+ pages/ })).toBeVisible();
  await expect(maya.getByRole("list", { name: "Lines" })).toHaveCount(0);

  // Scrolling comes closer.
  await settled(maya, "Theo Grant");
  const wide = apart(await spot(maya, "Theo Grant"), await spot(maya, "Acme Co"));
  await maya.mouse.wheel(0, -300);
  await expect.poll(async () => apart(await spot(maya, "Theo Grant"), await spot(maya, "Acme Co"))).toBeGreaterThan(wide * 1.2);
  await maya.mouse.wheel(0, 300);

  // A click opens the page as a note, with its own neighbourhood beside it.
  await open(maya, "Acme Co");
  const note = maya.getByRole("article");
  await expect(note).toContainText("Acme Co.md");

  // The same page as the file it is, on the screen and as a download.
  await note.getByRole("button", { name: "Markdown" }).click();
  const file = note.getByLabel("Acme Co.md");
  await expect(file).toContainText("# Acme Co");
  await expect(file).toContainText("[[Theo Grant]]");
  const [download] = await Promise.all([maya.waitForEvent("download"), note.getByRole("button", { name: "Download" }).click()]);
  expect(download.suggestedFilename()).toBe("Acme Co.md");
  expect(readFileSync(await download.path(), "utf8")).toBe(await file.textContent());

  // A link in the note opens that note; so does a page in the small graph beside it.
  await note.getByRole("button", { name: "Page", exact: true }).click();
  await maya.getByRole("list", { name: "Lines" }).getByRole("button", { name: "Theo Grant" }).first().click();
  await expect(maya.getByRole("heading", { name: "Theo Grant", exact: true })).toBeVisible();
  await open(maya, "Acme Co");
});
