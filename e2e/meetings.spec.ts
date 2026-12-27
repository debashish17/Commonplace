import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * M5: a business call that touches Acme and Globex. Each part lands on its own client's
 * timeline with proposals; the part about no client waits in Unassigned topics. No voices and no
 * network needed: lines are "said" through the dev hook (spoken/meeting.spec.ts really talks).
 * Needs the local database; the demo office is re-seeded first.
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

/** Say a line, and wait until `listener` reads it: two connections have no order of their own. */
async function say(page: Page, text: string, listener: Page): Promise<void> {
  await page.evaluate((t) => (window as unknown as { __officeSay: (t: string) => void }).__officeSay(t), text);
  await expect(listener.getByRole("region", { name: "Call" }).first().getByLabel("Captions")).toContainText(text);
}
const rail = (page: Page) => page.getByRole("navigation", { name: "Sections" });

test.beforeAll(async () => {
  test.skip(!(await demoOn()), "the server has no demo sign-in (start the local database and seed it)");
  const health = (await (await fetch(`${serverUrl}/health`)).json()) as { ai?: string };
  if (health.ai !== "fixture") throw new Error("the running server uses a model: stop it, or start it with LLM_PROVIDER=fixture, so meeting notes are deterministic");
  execFileSync(process.execPath, ["apps/server/scripts/seed.mjs"], { stdio: "ignore" });
});

test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

test("a business meeting about Acme and Globex lands in each client's timeline with proposals", async ({ browser }) => {
  const maya = await signInAs(browser, /Maya Patel/);
  const theo = await signInAs(browser, /Theo Grant/);

  // Maya calls Theo; she started it, so she makes it business (a direct call starts personal).
  await maya.getByRole("tab", { name: "Workspace" }).click();
  await maya.getByRole("complementary", { name: "Members" }).locator(".member", { hasText: "Theo Grant" }).getByRole("button", { name: "Call" }).click();
  await theo.getByRole("alertdialog", { name: "Maya Patel is calling" }).getByRole("button", { name: "Accept" }).click();
  const call = maya.getByRole("region", { name: "Call" }).first();
  await expect(call.getByText("Personal")).toBeVisible();
  await call.getByRole("button", { name: "Make business" }).click();
  await expect(call.getByText("Transcribing")).toBeVisible();
  // and Theo's side knows too: a line said before that is not a business line, and is dropped
  await expect(theo.getByRole("region", { name: "Call" }).first().getByText("Transcribing")).toBeVisible();

  // Each sees what the other says.
  await say(theo, "Let's start with Acme.", maya);
  await say(maya, "The checkout redirect is done now.", theo);
  await say(theo, "Then let's move Go-live to 12 Feb.", maya);
  await say(maya, "On Globex, mapping the legacy fields is finished.", theo);
  await say(maya, "Separately, new task: renew the office internet contract.", theo);

  await call.getByRole("button", { name: "Leave" }).click();
  await expect(maya.getByRole("status").filter({ hasText: "Meeting notes saved: 3 topics, 3 proposed changes, 1 to place" })).toBeVisible({ timeout: 20_000 });

  // Meetings: the summary, a topic per client with its proposals, the transcript for attendees.
  await rail(maya).getByRole("button", { name: "Meetings" }).click();
  const page = maya.locator(".meeting-page");
  await expect(page).toContainText("Acme Co and Globex");
  await expect(page.getByRole("article", { name: "Topic Acme Co" }).getByRole("article", { name: "Move Go-live to 2027-02-12" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Topic Globex" }).getByRole("article", { name: "Map the legacy fields: done" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Transcript" })).toContainText("Let's start with Acme.");

  // The Lead approves the Acme change from the meeting; Acme's timeline shows the meeting.
  await theo.getByRole("tab", { name: "Workspace" }).click();
  await rail(theo).getByRole("button", { name: /Approvals/ }).click();
  await theo.getByRole("article", { name: "Move Go-live to 2027-02-12" }).getByRole("button", { name: "Approve" }).click();
  await rail(theo).getByRole("button", { name: "Clients" }).click();
  await theo.locator(".sidebar").getByRole("button", { name: /Acme Co/ }).click();
  const timeline = theo.getByRole("region", { name: "Timeline" });
  await expect(timeline).toContainText("Meeting:");
  await expect(timeline).toContainText("Move Go-live to 2027-02-12");

  // The unplaced part waits in the drawer; Maya places it on Initech, where it becomes a change.
  await rail(maya).getByRole("button", { name: /Approvals/ }).click();
  await maya.locator(".sidebar").getByRole("button", { name: "Unassigned topics" }).click();
  const topic = maya.getByRole("article", { name: /Topic New task: renew the office internet contract/ });
  await topic.getByRole("combobox").selectOption({ label: "Initech" });
  await expect(topic).toHaveCount(0);
  await maya.locator(".sidebar").getByRole("button", { name: /Needs me/ }).click();
  await expect(maya.getByRole("article", { name: "New task: renew the office internet contract" })).toBeVisible();
});
