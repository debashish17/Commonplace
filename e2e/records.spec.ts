import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * M4: rooms are records. A Member's everyday change saves at once; their important change waits
 * for the Lead, who approves it; everyone's view and the room's wall screen follow. Needs the
 * local database (`pnpm db:start && pnpm db:reset`); the demo office is re-seeded first.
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

async function openAcme(page: Page): Promise<void> {
  await page.getByRole("tab", { name: "Workspace" }).click();
  await rail(page).getByRole("button", { name: "Clients" }).click();
  await page.locator(".sidebar").getByRole("button", { name: /Acme Co/ }).click();
}

test.beforeAll(async () => {
  test.skip(!(await demoOn()), "the server has no demo sign-in (start the local database and seed it)");
  execFileSync(process.execPath, ["apps/server/scripts/seed.mjs"], { stdio: "ignore" });
});

test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

test("a Member's everyday change saves; their important one waits for the Lead, who approves it", async ({ browser }) => {
  const priya = await signInAs(browser, /Priya Shah/);
  await openAcme(priya);
  const page = priya.locator(".client-page");
  await expect(page.getByRole("heading", { name: "Acme Co", exact: true })).toBeVisible();

  // Everyday: saved at once, on the timeline.
  await page.getByRole("combobox", { name: "Write the launch checklist status" }).selectOption("in_progress");
  await expect(page.getByRole("region", { name: "Timeline" })).toContainText("Write the launch checklist: in progress");

  // Important (seeded): Priya proposed moving Go-live; she cannot approve it.
  const waiting = page.getByRole("region", { name: "Waiting for approval" });
  await expect(waiting.getByRole("article", { name: "Move Go-live to 5 Feb" })).toContainText("Waiting for the Lead or an admin");
  await expect(waiting.getByRole("button", { name: "Approve" })).toHaveCount(0);

  // Theo, Acme's Lead, approves it from Approvals.
  const theo = await signInAs(browser, /Theo Grant/);
  await theo.getByRole("tab", { name: "Workspace" }).click();
  await expect(rail(theo).getByRole("button", { name: /Approvals/ })).toContainText("1");
  await rail(theo).getByRole("button", { name: /Approvals/ }).click();
  const card = theo.getByRole("article", { name: "Move Go-live to 5 Feb" });
  await card.getByRole("button", { name: "Approve" }).click();
  await expect(theo.getByRole("article", { name: "Move Go-live to 5 Feb" })).toHaveCount(0);
  await theo.locator(".sidebar").getByRole("button", { name: "History" }).click();
  await expect(theo.getByRole("article", { name: "Move Go-live to 5 Feb" })).toContainText("Approved by Theo Grant");

  // Priya's page follows without a reload, and so does the Acme room's wall screen.
  await expect(page.locator('input[aria-label="Go-live date"]')).toHaveValue("2027-02-05");
  await expect(page.getByRole("region", { name: "Waiting for approval" })).toHaveCount(0);
  await priya.waitForFunction(() => {
    const screens = (window as unknown as { __wallScreens?: { zoneId: string; timeline: string[] }[] }).__wallScreens ?? [];
    return screens.some((s) => s.zoneId === "acme_room" && s.timeline.some((line) => line.includes("Move Go-live to 5 Feb")));
  });
});

test("an admin adds a client and gives it a room, which is then called after it", async ({ browser }) => {
  const maya = await signInAs(browser, /Maya Patel/);
  await maya.getByRole("tab", { name: "Workspace" }).click();
  const rooms = maya.locator(".sidebar .room-row");
  await expect(rooms.filter({ hasText: "Focus room 1" })).toBeVisible();

  await rail(maya).getByRole("button", { name: "Clients" }).click();
  await maya.getByRole("button", { name: "+ Add client" }).click();
  await maya.getByLabel("Name", { exact: true }).fill("Harbor Café Ltd");
  await maya.getByRole("button", { name: "Add client", exact: true }).click();
  await expect(maya.getByRole("heading", { name: "Harbor Café Ltd", exact: true })).toBeVisible();

  await rail(maya).getByRole("button", { name: "Admin" }).click();
  await maya.locator(".sidebar").getByRole("button", { name: "Rooms for clients" }).click();
  await maya.getByRole("combobox", { name: "Focus room 1 belongs to" }).selectOption({ label: "Harbor Café Ltd (client)" });
  await rail(maya).getByRole("button", { name: "Home" }).click();
  await expect(rooms.filter({ hasText: "Harbor Café room" })).toBeVisible();
  await expect(rooms.filter({ hasText: "Focus room 1" })).toHaveCount(0);

  // Without its client the room has its own name again.
  await rail(maya).getByRole("button", { name: "Clients" }).click();
  await maya.locator(".sidebar").getByRole("button", { name: /Harbor Café/ }).click();
  await maya.getByRole("button", { name: "Change team" }).click();
  await maya.getByRole("button", { name: "Remove Harbor Café Ltd" }).click();
  await maya.getByRole("group", { name: "Remove Harbor Café Ltd?" }).getByRole("button", { name: "Remove" }).click();
  await rail(maya).getByRole("button", { name: "Home" }).click();
  await expect(rooms.filter({ hasText: "Focus room 1" })).toBeVisible();
});

test("a Member off Initech's team proposes; Initech's team approves; guests see private screens", async ({ browser }) => {
  const priya = await signInAs(browser, /Priya Shah/);
  await priya.getByRole("tab", { name: "Workspace" }).click();
  await rail(priya).getByRole("button", { name: /Approvals/ }).click();
  await priya.getByRole("article", { name: "Train the support team: in progress" }).getByRole("button", { name: "Approve" }).click();
  await expect(priya.getByRole("article", { name: "Train the support team: in progress" })).toHaveCount(0);

  const sam = await signInAs(browser, /Sam Rivera/);
  await sam.waitForFunction(() => {
    const screens = (window as unknown as { __wallScreens?: { zoneId: string; subtitle: string }[] }).__wallScreens ?? [];
    return screens.length === 2 && screens.every((s) => s.subtitle === "Private to the team");
  });
});

test("what is open is in the address: Back, a reload and a link find it again", async ({ browser }) => {
  const maya = await signInAs(browser, /Maya Patel/);
  await maya.getByRole("tab", { name: "Workspace" }).click();
  await rail(maya).getByRole("button", { name: /^Clients/ }).click();
  await expect(maya).toHaveURL(/\/office\/clients$/);
  await maya.locator(".sidebar").getByRole("button", { name: /Acme Co/ }).click();
  await expect(maya).toHaveURL(/\/office\/clients\/[^/]+$/);
  const acme = new URL(maya.url()).pathname;
  await rail(maya).getByRole("button", { name: /^Brain/ }).click();
  await expect(maya).toHaveURL(/\/office\/brain$/);
  await maya.goBack();
  await expect(maya).toHaveURL(new RegExp(`${acme}$`));
  await maya.reload();
  await expect(maya.locator("main").getByText("Acme Co").first()).toBeVisible({ timeout: 60_000 });
  await expect(maya).toHaveURL(new RegExp(`${acme}$`));

  // the same link, opened by somebody signed out, comes back to it once they are in
  const context = await browser.newContext();
  opened.push(context);
  const priya = await context.newPage();
  await priya.goto(acme);
  await expect(priya).toHaveURL(/\/login$/);
  await priya.getByRole("region", { name: "Try the demo" }).getByRole("button", { name: /Priya Shah/ }).click();
  await expect(priya).toHaveURL(new RegExp(`${acme}$`), { timeout: 60_000 });
});
