import { expect, test, type Page } from "@playwright/test";

/** The front page by itself: its working parts, and what it offers on a server without a demo. */
const inPage = (page: Page, heading: RegExp) => page.getByRole("region", { name: heading });

test("decide on the proposal, and the record and the answer follow", async ({ page }) => {
  await page.goto("/");
  const story = inPage(page, /^What becomes of something you say$/);
  await expect(story).toContainText("Unchanged. One change is waiting.");
  await expect(story).toContainText("it has not been applied");

  await story.getByRole("button", { name: "Approve" }).click();
  await expect(story).toContainText("moved from 4 Feb, changed by Maya Patel");
  await expect(story).toContainText("Go-live was moved from 4 February to 11 February.");

  // the keyboard stays where the decision is
  await expect(story.getByRole("button", { name: "Decide again" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(story.getByRole("button", { name: "Approve" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(story).toContainText("Unchanged. The proposal is kept as rejected.");
  await expect(story).toContainText("Go-live is still due 4 Feb 2027.");
});

test("every check can be read, and the wrong ones are named", async ({ page }) => {
  await page.goto("/engineering");
  const exam = inPage(page, /^It was right \d+ times out of \d+$/);
  const [right, all] = (await exam.getByRole("heading", { level: 2 }).innerText()).match(/\d+/g)!.map(Number) as [number, number];
  await expect(exam.getByRole("button", { name: /^Right: / })).toHaveCount(right);
  const wrong = exam.getByRole("list", { name: /went wrong$/ }).getByRole("button");
  await expect(wrong).toHaveCount(all - right);
  for (const one of await wrong.all()) {
    await one.click();
    await expect(exam.locator(".case")).toContainText((await one.innerText()).trim());
    await expect(exam.locator(".case")).toContainText("Wrong.");
  }
  // the arrow keys go from dot to dot
  await exam.getByRole("button", { name: /^Wrong: / }).last().focus();
  await page.keyboard.press("ArrowRight");
  await expect(exam.locator(".case")).toContainText("Right.");
});

test("a server without a demo offers an invitation instead", async ({ page }) => {
  await page.route("**/auth/config", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), demo: false } });
  });
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Try the demo" })).toHaveCount(0);
  await page.getByRole("main").getByRole("link", { name: "Sign in" }).first().click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Try the demo" })).toHaveCount(0);
  await page.goto("/demo");
  await expect(page.getByRole("heading", { name: "The demo is closed" })).toBeVisible();
});

test("a visitor asks for access, or says what they think, and the developer gets it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Request access for your team" }).click();
  await expect(page).toHaveURL(/\/contact\?kind=access$/);
  const form = page.getByRole("region", { name: "Send a note to the developer" });
  await form.getByLabel("Email").fill("visitor@example.test");
  await form.getByLabel("Your team, and how many you are").fill("Studio Test, 4 people");
  await form.getByRole("button", { name: "Request access" }).click();
  await expect(form.getByRole("status")).toContainText("Your request reached the developer");

  await form.getByRole("button", { name: "Send another" }).click();
  await form.getByText("Give feedback").click();
  await form.getByLabel("Your feedback").fill("The meeting part was the best bit.");
  await form.getByRole("button", { name: "Send" }).click();
  await expect(form.getByRole("status")).toContainText("your feedback reached the developer");
});

test("a phone is told the office is for a computer, and can still go in", async ({ browser }) => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await phone.newPage();
  await page.goto("/demo");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Commonplace is made for a computer");
  await page.getByRole("button", { name: "Open it here anyway" }).click();
  await expect(page.getByRole("heading", { name: "Commonplace is made for a computer" })).toHaveCount(0);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Commonplace is made for a computer");
  await phone.close();
});
