import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * The way in: the front page, and a visitor's own copy of the demo with its scripted meeting.
 * Needs the local database and DEMO_PASSWORD; skipped when the server opens no demo offices.
 */
const serverUrl = process.env.VITE_SERVER_URL ?? `http://localhost:${process.env.PORT ?? 2567}`;

async function demoOn(): Promise<boolean> {
  for (let i = 0; i < 60; i += 1) {
    const res = await fetch(`${serverUrl}/auth/config`).catch(() => null);
    if (res?.ok) return ((await res.json()) as { demo: boolean }).demo;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const opened: BrowserContext[] = [];
async function visitor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write", "microphone", "camera"] });
  opened.push(context);
  return context.newPage();
}

const inOffice = (page: Page) => page.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 60_000 });
const section = (page: Page, name: string) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();

test.beforeAll(async () => {
  test.skip(!(await demoOn()), "the server opens no demo offices (start the local database, set DEMO_PASSWORD)");
});
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

test("each address leads to the page it should", async ({ browser }) => {
  const page = await visitor(browser);
  await page.goto("/office");
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/no-such-page"); // says so, and stays (2026-12-28; it used to go to the front page)
  await expect(page).toHaveURL(/\/no-such-page$/);
  await expect(page.getByRole("heading", { name: "There is no page here" })).toBeVisible();
  await page.goto("about:blank"); // an emailed link opens a page of its own
  await page.goto("/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("alert")).toContainText(/link/i);
});

test("a visitor walks in, decides in the meeting, approves what came of it, and asks why", async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await visitor(browser);
  await page.goto("/");
  await page.getByRole("link", { name: "Try the demo" }).first().click();
  await expect(page).toHaveURL(/\/demo$/);
  await page.getByRole("button", { name: "Walk in" }).click();
  await inOffice(page);
  await expect(page).toHaveURL(/\/office$/);

  await page.getByRole("alertdialog", { name: "Theo Grant is calling" }).getByRole("button", { name: "Accept" }).click();
  const said = page.getByRole("region", { name: "Call" });
  await expect(said).toContainText("Shall we?", { timeout: 90_000 });
  await said.getByRole("textbox", { name: "Say something" }).fill("Yes, let's do that.");
  await page.keyboard.press("Enter");
  await expect(said).toContainText("Maya Patel: Yes, let's do that.");
  await expect(said).toContainText("That was all from us", { timeout: 30_000 });
  await said.getByRole("button", { name: "Leave" }).click();

  await page.getByRole("status").filter({ hasText: "3 proposed changes" }).getByRole("button", { name: "Open approvals" }).click({ timeout: 60_000 });
  const goLive = page.getByRole("article", { name: /^Move Go-live to / });
  const date = /\d{4}-\d{2}-\d{2}/.exec((await goLive.getAttribute("aria-label"))!)![0];
  await goLive.getByRole("button", { name: "Approve" }).click();
  await expect(goLive).toHaveCount(0);
  await section(page, "Clients");
  await page.locator(".sidebar").getByRole("button", { name: /Acme Co/ }).click();
  await expect(page.getByLabel("Go-live date")).toHaveValue(date);

  await section(page, "Home");
  const things = page.getByRole("region", { name: "Things to try" });
  await expect(things.getByRole("button", { name: "Join the meeting in the Acme room, done" })).toBeVisible();
  await expect(things.getByRole("button", { name: /^Decide on the .*, done$/ })).toBeVisible();
  await things.getByRole("button", { name: "Ask the office why Go-live moved" }).click();
  await expect(page.getByLabel("Answer")).toContainText("spring campaign", { timeout: 30_000 });
});

test("a friend's link: they play Theo for real, and nobody can be two people", async ({ browser }) => {
  test.setTimeout(240_000);
  const maya = await visitor(browser);
  await maya.goto("/demo");
  await maya.getByRole("button", { name: "Walk in" }).click();
  await inOffice(maya);
  await maya.getByRole("tab", { name: "Workspace" }).click();
  const members = maya.getByRole("complementary", { name: "Members" });
  await expect(members).toContainText("scripted");
  await maya.getByRole("button", { name: "Copy a link for a friend" }).click();
  const link = await maya.evaluate(() => navigator.clipboard.readText());

  const theo = await visitor(browser);
  await theo.goto(link);
  await expect(theo.getByRole("button", { name: /Maya Patel/ })).toBeDisabled();
  await theo.getByRole("button", { name: /Theo Grant/ }).click();
  await inOffice(theo);
  await expect(theo.locator(".account .role-badge")).toHaveText("Member");
  await expect(members.locator(".member").filter({ hasText: "Theo Grant" }).getByRole("button", { name: "Call" })).toBeVisible({ timeout: 20_000 });
  await expect(members.locator(".member").filter({ hasText: "Theo Grant" })).not.toContainText("scripted");

  const third = await visitor(browser);
  await third.goto(link);
  await expect(third.getByRole("button", { name: /Theo Grant/ })).toBeDisabled();

  // the same office from a guest's seat, and back
  await maya.getByRole("button", { name: "See the office as Sam, a guest" }).click();
  await expect(maya.locator(".account .role-badge")).toHaveText("Guest", { timeout: 60_000 });
  await inOffice(maya);
  await maya.getByRole("tab", { name: "Workspace" }).click();
  await expect(maya.getByRole("navigation", { name: "Sections" }).getByRole("button")).toHaveText(["Home"]);
  await maya.getByRole("button", { name: "Back to Maya" }).click();
  await expect(maya.locator(".account .role-badge")).toHaveText("Admin", { timeout: 60_000 });
});
