import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * M3: sign in as each demo person and check what they see. Needs the local database with the
 * demo office (`pnpm db:start && pnpm db:reset`); skipped when the server has no demo sign-in.
 */
const serverUrl = process.env.VITE_SERVER_URL ?? `http://localhost:${process.env.PORT ?? 2567}`;

/** Playwright waits for the web page only; give the game server up to 30 s to answer too. */
async function demoOn(): Promise<boolean> {
  for (let i = 0; i < 60; i += 1) {
    const res = await fetch(`${serverUrl}/auth/config`).catch(() => null);
    if (res?.ok) return ((await res.json()) as { people: boolean }).people;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

// Closed after each test, so these people leave the office before the next spec looks around.
const opened: BrowserContext[] = [];

async function signInAs(browser: Browser, who: RegExp): Promise<Page> {
  const context = await browser.newContext();
  opened.push(context);
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByRole("region", { name: "Try the demo" }).getByRole("button", { name: who }).click();
  await page.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  return page;
}

async function openClients(page: Page): Promise<void> {
  await page.getByRole("tab", { name: "Workspace" }).click();
  await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Clients" }).click();
}

const sidebar = (page: Page) => page.locator(".sidebar");

test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

test.beforeAll(async () => {
  test.skip(!(await demoOn()), "the server has no demo sign-in (start the local database and seed it)");
});

test("the admin sees every client and runs the office", async ({ browser }) => {
  const maya = await signInAs(browser, /Maya Patel/);
  await expect(maya.locator(".account .role-badge")).toHaveText("Admin");
  await openClients(maya);
  for (const name of ["Acme Co", "Globex", "Initech"]) await expect(sidebar(maya).getByRole("button", { name: new RegExp(name) })).toBeVisible();
  await maya.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Admin" }).click();
  await expect(maya.getByRole("combobox", { name: "Role of Priya Shah" })).toHaveValue("member");
  await sidebar(maya).getByRole("button", { name: "Guest room access" }).click();
  await expect(maya.locator(".guest-rooms").filter({ hasText: "Sam Rivera" }).getByRole("checkbox", { name: "Acme room" })).toBeChecked();
});

test("a Lead approves important changes on their client only; members do not see private clients", async ({ browser }) => {
  const theo = await signInAs(browser, /Theo Grant/);
  await openClients(theo);
  await expect(sidebar(theo).getByRole("button", { name: /Globex/ })).toHaveCount(0);
  await sidebar(theo).getByRole("button", { name: /Acme Co/ }).click();
  const can = theo.getByRole("region", { name: "What you can do" });
  await expect(can).toContainText("Approve dates, status and team");
  await sidebar(theo).getByRole("button", { name: /Initech/ }).click();
  await expect(can).not.toContainText("Approve everyday changes");
  await expect(theo.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Admin" })).toHaveCount(0);

  const priya = await signInAs(browser, /Priya Shah/);
  await openClients(priya);
  await sidebar(priya).getByRole("button", { name: /Acme Co/ }).click();
  const priyaCan = priya.getByRole("region", { name: "What you can do" });
  await expect(priyaCan).toContainText("Approve everyday changes");
  await expect(priyaCan).not.toContainText("Approve dates");
});

/** The sign-in link the local Supabase "sent" (its mail catcher keeps every message), as the hash it lands with. */
async function linkFor(address: string, after: number): Promise<string> {
  const mail = "http://127.0.0.1:54324/api/v1";
  for (let i = 0; i < 40; i += 1) {
    const { messages } = (await (await fetch(`${mail}/messages`)).json()) as { messages: { ID: string; Created: string; To: { Address: string }[] }[] };
    const found = messages.find((m) => m.To.some((to) => to.Address === address) && Date.parse(m.Created) >= after);
    if (found) {
      const { HTML } = (await (await fetch(`${mail}/message/${found.ID}`)).json()) as { HTML: string };
      const link = /href="([^"]+verify[^"]+)"/.exec(HTML)![1].replaceAll("&amp;", "&");
      return new URL((await fetch(link, { redirect: "manual" })).headers.get("location")!).hash;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`no sign-in link arrived for ${address}`);
}

test("an invited person comes in by the emailed link; removed, they are out at once", async ({ browser }) => {
  test.setTimeout(120_000);
  const address = "invited@e2e.test";
  const maya = await signInAs(browser, /Maya Patel/);
  await maya.getByRole("tab", { name: "Workspace" }).click();
  await maya.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Admin" }).click();
  await maya.getByLabel("Email to invite").fill(address);
  await maya.getByLabel("Invite as").selectOption("member");
  await maya.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(maya.getByRole("listitem").filter({ hasText: address })).toContainText("Member");

  const context = await browser.newContext();
  opened.push(context);
  const kim = await context.newPage();
  await kim.goto("/login");
  await kim.getByPlaceholder("you@company.com").fill(address);
  const asked = Date.now() - 2000;
  await kim.getByRole("button", { name: /sign-in link/ }).click();
  await expect(kim.getByText("Check your inbox")).toBeVisible();
  const hash = await linkFor(address, asked);
  await kim.goto("about:blank");
  await kim.goto(`/${hash}`);
  await kim.getByLabel("What should people call you?").fill("Kim Osei");
  await kim.getByRole("button", { name: "Enter the office" }).click();
  await kim.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 60_000 });
  await expect(kim.locator(".account .role-badge")).toHaveText("Member");

  await maya.getByRole("button", { name: "Remove Kim Osei" }).click();
  await maya.getByRole("group", { name: "Remove Kim Osei?" }).getByRole("button", { name: "Remove" }).click();
  await expect(kim.getByText("You are no longer in this office")).toBeVisible();
  await expect(maya.getByRole("combobox", { name: "Role of Kim Osei" })).toHaveCount(0);
});

test("a guest has Home only: no records, no Ada, and a guest badge in the office", async ({ browser }) => {
  const sam = await signInAs(browser, /Sam Rivera/);
  await expect(sam.locator(".account .role-badge")).toHaveText("Guest");
  await expect(sam.getByRole("button", { name: /Messages/ })).toBeVisible();
  await expect(sam.getByRole("button", { name: /Ask the office/ })).toHaveCount(0);
  await sam.getByRole("tab", { name: "Workspace" }).click();
  await expect(sam.getByRole("navigation", { name: "Sections" }).getByRole("button")).toHaveText(["Home"]);
  await expect(sidebar(sam)).toContainText("Acme room");
  await expect(sam.getByRole("button", { name: /Ask the office/ })).toHaveCount(0);
  await expect(sam.getByRole("complementary", { name: "Members" }).getByRole("button", { name: "Ada" })).toHaveCount(0);
  await sam.keyboard.press("Control+k");
  await expect(sam.getByRole("dialog", { name: "Ask the office" })).toHaveCount(0);
  const maya = await signInAs(browser, /Maya Patel/);
  await maya.waitForFunction(() =>
    Object.values((window as unknown as { __officeDebug: { players: () => Record<string, { name: string; role?: string }> } }).__officeDebug.players())
      .some((p) => p.name === "Sam Rivera" && p.role === "guest"),
  );
});
