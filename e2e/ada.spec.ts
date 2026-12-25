import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * M8: Ada, the AI coworker. She walks into a business meeting in the Acme room and back to her
 * desk after; she writes a follow-up draft and a morning brief; an uploaded document lands in the
 * brain. Runs against the offline (fixture) agent. Needs the local database; re-seeded first.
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
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  opened.push(context);
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByRole("region", { name: "Try the demo" }).getByRole("button", { name: who }).click();
  await page.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 60_000 });
  return page;
}

const adaActivity = (page: Page) => page.evaluate(() => (window as unknown as { __officeDebug: { net: { getState: () => { adaActivity: string } } } }).__officeDebug.net.getState().adaActivity);
const rail = (page: Page) => page.getByRole("navigation", { name: "Sections" });

test.beforeAll(async () => {
  test.skip(!(await demoOn()), "the server has no demo sign-in (start the local database and seed it)");
  const health = (await (await fetch(`${serverUrl}/health`)).json()) as { ai?: string };
  if (health.ai !== "fixture") throw new Error("the running server uses a model: stop it, or start it with LLM_PROVIDER=fixture, so Ada's answers are deterministic");
  execFileSync(process.execPath, ["apps/server/scripts/seed.mjs"], { stdio: "ignore" });
});

test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

test("Ada walks into a business meeting and back to her desk", async ({ browser }) => {
  test.setTimeout(150_000);
  const maya = await signInAs(browser, /Maya Patel/);
  expect(await adaActivity(maya)).toBe("desk");
  await maya.getByRole("tab", { name: "Workspace" }).click();
  await maya.locator(".room-row", { hasText: "Acme room" }).getByRole("button", { name: "Join" }).click();
  await expect(maya.getByRole("region", { name: "Call" }).first()).toContainText("Acme room");
  await expect.poll(() => adaActivity(maya), { timeout: 60_000 }).toBe("meeting");
  await maya.getByRole("region", { name: "Call" }).first().getByRole("button", { name: /Leave/ }).click();
  await expect.poll(() => adaActivity(maya), { timeout: 60_000 }).toBe("desk");
});

test("Ada drafts a follow-up, briefs Theo, and proposes a change that waits", async ({ browser }) => {
  const theo = await signInAs(browser, /Theo Grant/);
  await theo.getByRole("tab", { name: "Workspace" }).click();
  await rail(theo).getByRole("button", { name: "My day" }).click();
  const brief = theo.getByRole("region", { name: "Brief" });
  await expect(brief).toContainText("You have 1 open task, 1 blocked (Fix the checkout redirect).");
  await expect(theo.getByRole("region", { name: "Promises due" })).toContainText("Send the launch plan by 10 Jan");

  await theo.getByRole("button", { name: "Ask Ada for a follow-up draft" }).click();
  const ada = theo.getByRole("dialog", { name: "Ada" });
  const draft = ada.getByRole("article", { name: "Draft: Follow-up to Alex Morgan (Acme Co)" });
  await expect(draft).toContainText("Hi Alex,");
  await expect(draft).toContainText("Send the launch plan by 10 Jan");
  await expect(ada.getByRole("region", { name: "Sources" }).first()).toContainText("Promise to Acme Co");
  await draft.getByRole("button", { name: "Copy" }).click();
  await expect(draft.getByRole("button", { name: "Copied" })).toBeVisible();

  await ada.getByLabel("Message Ada").fill("Give me my morning brief");
  await ada.getByLabel("Message Ada").press("Enter");
  await expect(ada.locator(".ada-turn").nth(1)).toContainText("Good morning, Theo.");

  await ada.getByLabel("Message Ada").fill("Mark the checkout redirect done for Acme");
  await ada.getByLabel("Message Ada").press("Enter");
  const proposed = ada.getByRole("region", { name: "Proposed changes" });
  await expect(proposed).toContainText("Fix the checkout redirect: done");
  await expect(proposed).toContainText("waits for approval");
  await proposed.getByRole("button", { name: "Open Approvals" }).click();
  await expect(theo.getByRole("dialog", { name: "Ada" })).toBeHidden();
  await expect(theo.getByText("Fix the checkout redirect: done").first()).toBeVisible();
});

test("My day keeps what Ada drafts, and ticks a task off", async ({ browser }) => {
  const theo = await signInAs(browser, /Theo Grant/);
  const openMyDay = async () => {
    await theo.getByRole("tab", { name: "Workspace" }).click();
    await rail(theo).getByRole("button", { name: "My day" }).click();
  };
  await openMyDay();
  await expect(theo.getByRole("region", { name: "Brief" })).toContainText("Unblock: Fix the checkout redirect (Acme Co)");
  await theo.getByRole("button", { name: "Ask Ada for a follow-up draft" }).click();
  await expect(theo.getByRole("article", { name: "Draft: Follow-up to Alex Morgan (Acme Co)" }).first()).toBeVisible();

  await theo.reload();
  await theo.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 60_000 });
  await openMyDay();
  const drafts = theo.getByRole("region", { name: "Drafts from Ada" });
  const kept = drafts.locator(".kept-draft").first();
  await kept.locator("summary").click();
  await expect(kept).toContainText("Send the launch plan by 10 Jan");
  while (await drafts.locator(".kept-draft").count()) {
    const left = await drafts.locator(".kept-draft").count();
    if (!(await kept.getByRole("button", { name: "Remove" }).isVisible())) await kept.locator("summary").click();
    await kept.getByRole("button", { name: "Remove" }).click();
    await expect(drafts.locator(".kept-draft")).toHaveCount(left - 1);
  }
  await expect(drafts).toContainText("Ada keeps here what she writes for you");

  await theo.getByRole("checkbox", { name: "Done: Fix the checkout redirect" }).check();
  await expect(theo.getByRole("region", { name: "My tasks" })).toContainText("No open tasks.");
});

test("an uploaded document lands in the brain and in Ada's answers", async ({ browser }) => {
  const priya = await signInAs(browser, /Priya Shah/);
  await priya.getByRole("tab", { name: "Workspace" }).click();
  await rail(priya).getByRole("button", { name: "My day" }).click();
  await priya.getByLabel("Document for client").selectOption({ label: "For Acme Co" });
  await priya.getByLabel("Upload a document").setInputFiles({ name: "Acme kickoff notes.txt", mimeType: "text/plain", buffer: Buffer.from("Acme kickoff notes\n\nAlex asked for a dark-mode checkout before go-live.") });
  await expect(priya.getByRole("status")).toContainText("it is in the brain now", { timeout: 30_000 });
  await expect(priya.getByRole("region", { name: "Documents" })).toContainText("Acme kickoff notes.txt");

  await rail(priya).getByRole("button", { name: "Brain" }).click();
  await priya.locator(".sidebar").getByRole("button", { name: "Acme kickoff notes.txt" }).click();
  await expect(priya.getByText("Alex asked for a dark-mode checkout before go-live.")).toBeVisible();

  await priya.getByRole("button", { name: "Ask the office · Ctrl K" }).click();
  const ask = priya.getByRole("dialog", { name: "Ask the office" });
  await ask.getByLabel("Question").fill("What did Alex ask for before go-live?");
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(ask.getByLabel("Sources")).toContainText("dark-mode checkout");
});
