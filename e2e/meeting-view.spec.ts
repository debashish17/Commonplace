import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/** The meeting you are in, large: over the whole screen from Office mode, or in Workspace's main area (Q56). */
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

/** Both in one room: Maya goes in and opens the door, Arjun follows. A room per test: whoever closes the page keeps their place in it for a while. */
async function meet(browser: Browser, room: string): Promise<{ maya: Page; arjun: Page }> {
  const maya = await enter(browser, "Maya");
  const arjun = await enter(browser, "Arjun");
  const roomRow = (page: Page) => page.locator(".room-row", { hasText: room });
  for (const page of [maya, arjun]) await page.getByRole("tab", { name: "Workspace" }).click();
  await roomRow(maya).getByRole("button", { name: "Join" }).click();
  await maya.getByRole("region", { name: "Call" }).getByLabel("Door").selectOption("open");
  await expect(roomRow(arjun)).toContainText("Maya");
  await roomRow(arjun).getByRole("button", { name: "Join" }).click();
  await expect(roomRow(maya)).toContainText("Maya, Arjun");
  return { maya, arjun };
}
const fills = (page: Page) => page.evaluate(() => document.fullscreenElement !== null);
const sees3D = (page: Page) => page.locator("canvas").first().isVisible();

test("a meeting in the office fills the screen, with what is said and the chat beside it, and goes back", async ({ browser }) => {
  const { maya, arjun } = await meet(browser, "Meeting room A");
  await maya.getByRole("tab", { name: "Office" }).click();
  const faces = maya.getByRole("complementary", { name: "Meeting" });
  await expect(faces).toContainText("Arjun");
  expect(await sees3D(maya)).toBe(true);

  await faces.getByRole("button", { name: "Full screen" }).click();
  const view = maya.getByRole("region", { name: "Meeting" });
  await expect(view).toContainText("Maya (you)");
  await expect(view).toContainText("Arjun");
  await expect(view).toContainText("2 people");
  await expect.poll(() => fills(maya)).toBe(true);
  expect(await sees3D(maya)).toBe(false);
  await expect(maya.getByRole("tab", { name: "Workspace" })).toHaveCount(0);

  // The room's chat, beside the faces.
  await view.getByRole("button", { name: "Chat", exact: true }).click();
  await view.getByLabel("Message", { exact: true }).fill("The plan is in the shared folder");
  await view.getByRole("button", { name: "Send" }).click();
  await arjun.getByRole("button", { name: /^# meeting-room-a/ }).click();
  await expect(arjun.getByRole("log")).toContainText("The plan is in the shared folder");

  // Made business: the transcript can stand there too, and Ada is in it. A personal call has none.
  await expect(view.getByRole("button", { name: "Transcript" })).toHaveCount(0);
  await view.getByRole("button", { name: "Make business" }).click();
  await view.getByRole("button", { name: "Transcript" }).click();
  await arjun.evaluate(() => (window as unknown as { __officeSay: (t: string) => void }).__officeSay("Let's begin with the budget."));
  await expect(view.getByRole("log", { name: "Transcript" })).toContainText("Let's begin with the budget.");
  await expect(view).toContainText("Ada · taking notes");

  await view.getByRole("button", { name: "Exit full screen" }).click();
  await expect(view).toHaveCount(0);
  await expect(faces).toBeVisible();
  await expect.poll(() => fills(maya)).toBe(false);
  expect(await sees3D(maya)).toBe(true);

  // The browser's own way out of full screen is ours too.
  await faces.getByRole("button", { name: "Full screen" }).click();
  await expect.poll(() => fills(maya)).toBe(true);
  await maya.evaluate(() => document.exitFullscreen());
  await expect(view).toHaveCount(0);

  // The faces can be put away; the call's own controls bring them back.
  await faces.getByRole("button", { name: "Hide the faces" }).click();
  await expect(faces).toHaveCount(0);
  await maya.getByRole("region", { name: "Call" }).getByRole("button", { name: "Show the faces" }).click();
  await expect(faces).toBeVisible();
});

test("Workspace shows the meeting as its page, and leaving it brings the chat back", async ({ browser }) => {
  const { maya, arjun } = await meet(browser, "Meeting room B");
  await maya.getByRole("region", { name: "Call" }).getByRole("button", { name: "Show meeting" }).click();
  const view = maya.getByRole("region", { name: "Meeting" });
  await expect(view).toContainText("Arjun");
  // One set of controls: the ones under the sidebar are for when the meeting is not the page.
  await expect(maya.getByRole("button", { name: "Leave" })).toHaveCount(1);
  await maya.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Clients" }).click();
  await expect(view).toHaveCount(0);
  await expect(maya.getByRole("button", { name: "Leave" })).toHaveCount(1);
  await maya.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Home" }).click();

  // Large from here too; the call ending ends it.
  await view.getByRole("button", { name: "Full screen" }).click();
  await expect.poll(() => fills(maya)).toBe(true);
  await view.getByRole("button", { name: "Leave" }).click();
  await expect(view).toHaveCount(0);
  await expect.poll(() => fills(maya)).toBe(false);
  await expect(maya.getByRole("region", { name: /^Chat/ })).toBeVisible();
  await expect(arjun.locator(".room-row", { hasText: "Meeting room B" })).not.toContainText("Maya");
});
