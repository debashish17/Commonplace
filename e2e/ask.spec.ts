import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * M6: ask the office. A cited answer from the records you may see, a source that opens its
 * client, and an explicit "no record" when nothing answers. Needs the local database.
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

async function askIt(page: Page, question: string) {
  const dialog = page.getByRole("dialog", { name: "Ask the office" });
  await dialog.getByLabel("Question").fill(question);
  await dialog.getByRole("button", { name: "Ask", exact: true }).click();
  return dialog.getByLabel("Answer");
}

test.beforeAll(async () => {
  test.skip(!(await demoOn()), "the server has no demo sign-in (start the local database and seed it)");
  const health = (await (await fetch(`${serverUrl}/health`)).json()) as { ai?: string };
  if (health.ai !== "fixture") throw new Error("the running server uses a model: stop it, or start it with LLM_PROVIDER=fixture, so answers are deterministic");
  execFileSync(process.execPath, ["apps/server/scripts/seed.mjs"], { stdio: "ignore" });
});

test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

test("asking gives cited answers from your records, and 'no record' when nothing answers", async ({ browser }) => {
  const priya = await signInAs(browser, /Priya Shah/);

  // From the office: the Ada bar opens the dialog.
  await priya.getByRole("button", { name: /Ask the office/ }).click();
  let answer = await askIt(priya, "What did we promise Acme?");
  await expect(answer.locator(".claims")).toContainText("Send the launch plan by 10 Jan");
  await expect(answer.getByRole("list", { name: "Sources" }).getByRole("button").first()).toContainText("Promise to Acme Co");

  await priya.waitForTimeout(2100); // one question every two seconds
  answer = await askIt(priya, "Who is Acme's CEO?");
  await expect(answer).toContainText("I don't have a record of that.");

  // Globex is private and Priya is not on its team: the office has no record for her.
  await priya.waitForTimeout(2100);
  answer = await askIt(priya, "Who is Globex's CEO?");
  await expect(answer).toContainText("I don't have a record of that.");

  // A source opens its client.
  await priya.waitForTimeout(2100);
  answer = await askIt(priya, "What did we promise Acme?");
  await answer.getByRole("list", { name: "Sources" }).getByRole("button").first().click();
  await expect(priya.getByRole("dialog", { name: "Ask the office" })).toHaveCount(0);
  await expect(priya.getByRole("heading", { name: "Acme Co", exact: true })).toBeVisible();

  // The admin may see Globex: a cited answer with its CEO. Ctrl K opens the dialog anywhere.
  const maya = await signInAs(browser, /Maya Patel/);
  await maya.keyboard.press("Control+k");
  answer = await askIt(maya, "Who is Globex's CEO?");
  await expect(answer.locator(".claims")).toContainText("Lena Hoffmann");
});
