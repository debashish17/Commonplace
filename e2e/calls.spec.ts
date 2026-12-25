import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function enter(browser: Browser, name: string): Promise<Page> {
  const context = await browser.newContext();
  opened.push(context);
  const page = await context.newPage();
  await page.goto(`/office?name=${name}`);
  await page.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 60_000 });
  return page;
}

async function membersRow(page: Page, name: string) {
  await page.getByRole("tab", { name: "Workspace" }).click();
  const panel = page.getByRole("complementary", { name: "Members" });
  return panel.locator(".member", { hasText: name });
}

test("a call rings, connects both people, and ends when one leaves", async ({ browser }) => {
  const maya = await enter(browser, "Maya");
  const arjun = await enter(browser, "Arjun");

  await (await membersRow(maya, "Arjun")).getByRole("button", { name: "Call" }).click();
  const ring = arjun.getByRole("alertdialog", { name: "Maya is calling" });
  await expect(ring).toBeVisible();
  await ring.getByRole("button", { name: "Accept" }).click();

  for (const page of [maya, arjun]) {
    const call = page.getByRole("region", { name: "Call" });
    await expect(call).toBeVisible();
    await expect(call.getByText("Personal")).toBeVisible();
    await expect(call).toContainText(page === maya ? "Call with Arjun" : "Call with Maya");
  }
  // Media: live with LiveKit configured, otherwise an explicit "audio off" note. Never stuck.
  await expect(maya.getByRole("region", { name: "Call" })).not.toContainText("Connecting audio", { timeout: 20_000 });

  await maya.getByRole("region", { name: "Call" }).getByRole("button", { name: "Leave" }).click();
  await expect(arjun.getByRole("region", { name: "Call" })).toHaveCount(0);
  await arjun.getByRole("tab", { name: "Workspace" }).click();
  // M11: out of a call, the sidebar shows no call panel at all (the placeholder box was removed)
  await expect(arjun.locator(".sidebar").getByRole("region", { name: "Call" })).toHaveCount(0);
});

test("busy people get a call request; DMs reach only the two people", async ({ browser }) => {
  const maya = await enter(browser, "Maya");
  const sam = await enter(browser, "Sam");
  const priya = await enter(browser, "Priya");

  await sam.getByLabel("Status").selectOption("busy");
  const row = await membersRow(maya, "Sam");
  await expect(row).toContainText("Busy");
  await row.getByRole("button", { name: "Request" }).click();
  await expect(maya.getByRole("status").filter({ hasText: "Sam is busy" })).toBeVisible();
  await sam.getByRole("tab", { name: "Workspace" }).click();
  await expect(sam.locator(".room-row", { hasText: "Maya" }).getByRole("button", { name: "Call back" })).toBeVisible();

  await (await membersRow(maya, "Sam")).getByRole("button", { name: "Message" }).click();
  await maya.getByLabel("Message", { exact: true }).fill("Call me when you're free");
  await maya.getByRole("button", { name: "Send" }).click();
  await expect(maya.getByRole("log")).toContainText("Call me when you're free");
  await sam.getByRole("button", { name: /^Maya/ }).click();
  await expect(sam.getByRole("log")).toContainText("Call me when you're free");

  await priya.getByRole("tab", { name: "Workspace" }).click();
  await expect(priya.getByRole("log")).not.toContainText("Call me when you're free");
});

test("knocking on a room: the person inside lets you in", async ({ browser }) => {
  const maya = await enter(browser, "Maya");
  const arjun = await enter(browser, "Arjun");
  for (const page of [maya, arjun]) await page.getByRole("tab", { name: "Workspace" }).click();

  const roomRow = (page: Page) => page.locator(".room-row", { hasText: "Meeting room A" });
  await roomRow(maya).getByRole("button", { name: "Join" }).click();
  await expect(maya.getByRole("region", { name: "Call" })).toContainText("Meeting room A");

  await roomRow(arjun).getByRole("button", { name: "Knock" }).click();
  const knock = maya.getByRole("alertdialog", { name: "Arjun is knocking" });
  await expect(knock).toBeVisible();
  await knock.getByRole("button", { name: "Let in" }).click();

  await expect(arjun.getByRole("region", { name: "Call" })).toContainText("Meeting room A");
  await expect(roomRow(maya)).toContainText("Maya, Arjun");
});
