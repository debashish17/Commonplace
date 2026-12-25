import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * The demo tour (docs/rethink/DEMO.md), recorded: Maya (admin) and Theo (Lead of Acme) meet in the
 * Acme room, the meeting proposes changes, Theo approves one, asks the office and Ada, Maya visits
 * the brain, changes her character and the office's layout and theme. Run `pnpm demo:seed` first.
 */
const opened: BrowserContext[] = [];
const ACME_ROOM = { x: 12.6, z: 5.8 };   // ROOM_ENTRY.acme_room
const pause = (page: Page, ms = 1500) => page.waitForTimeout(ms);
const rail = (page: Page) => page.getByRole("navigation", { name: "Sections" });
type Debug = { seats: () => { x: number; z: number; kind: string }[]; goSit: (s: unknown) => void; walkTo: (p: { x: number; z: number }) => void; avatar: { x: number; z: number; speed: number }; send: { office: (m: object) => void } };
const debug = (page: Page, code: string) => page.evaluate(`((d) => { ${code} })(window.__officeDebug)`);
const say = (page: Page, text: string) => page.evaluate((t) => (window as unknown as { __officeSay: (t: string) => void }).__officeSay(t), text);

async function signInAs(browser: Browser, who: RegExp): Promise<Page> {
  // Contexts made here do not take the config's video setting: record each person explicitly.
  const context = await browser.newContext({ recordVideo: { dir: `test-results/demo/${who.source.replace(/\W+/g, "-").toLowerCase()}`, size: { width: 1440, height: 810 } } });
  opened.push(context);
  const page = await context.newPage();
  await page.goto("/login");
  await pause(page);
  await page.getByRole("region", { name: "Try the demo" }).getByRole("button", { name: who }).click();
  await page.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 90_000 });
  return page;
}

async function walk(page: Page, to: { x: number; z: number }) {
  await debug(page, `d.walkTo(${JSON.stringify(to)})`);
  await page.waitForFunction(([x, z]) => {
    const a = (window as unknown as { __officeDebug: Debug }).__officeDebug.avatar;
    return Math.hypot(a.x - x, a.z - z) < 1.2 && a.speed === 0;   // people keep a gap, so close enough
  }, [to.x, to.z], { timeout: 90_000 });
}

test.afterAll(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

test("demo tour", async ({ browser }) => {
  const maya = await signInAs(browser, /Maya Patel/);
  const theo = await signInAs(browser, /Theo Grant/);

  // 1-3: both walk into the Acme room; the call is a business meeting; they talk.
  await walk(maya, ACME_ROOM);
  await maya.getByRole("button", { name: "Join Acme room" }).click();
  // Maya takes a chair at the meeting table, clearing the door for Theo.
  await debug(maya, `const s = d.seats().filter((x) => x.kind === "chair" && x.z < ${ACME_ROOM.z} && Math.abs(x.x - ${ACME_ROOM.x}) < 3)
    .sort((a, b) => Math.hypot(a.x - ${ACME_ROOM.x}, a.z - ${ACME_ROOM.z}) - Math.hypot(b.x - ${ACME_ROOM.x}, b.z - ${ACME_ROOM.z}))[0]; d.goSit(s)`);
  await maya.waitForFunction(() => (window as unknown as { __officeDebug: { avatar: { action: string } } }).__officeDebug.avatar.action === "sit", null, { timeout: 60_000 });
  await walk(theo, ACME_ROOM);
  // Someone is in, so the door asks: Theo knocks, Maya lets him in.
  await theo.getByRole("button", { name: "Knock" }).click();
  await maya.getByRole("alertdialog", { name: "Theo Grant is knocking" }).getByRole("button", { name: "Let in" }).click();
  await expect(maya.getByRole("region", { name: "Call" }).first().getByText("Transcribing")).toBeVisible({ timeout: 20_000 });
  await pause(maya, 4000);   // Ada walks in
  for (const [who, line] of [
    [theo, "Let's start with Acme."],
    [maya, "The checkout redirect is done now."],
    [theo, "Then let's move Go-live to 12 Feb."],
    [maya, "On Globex, mapping the legacy fields is finished."],
  ] as const) { await say(who, line); await pause(maya, 2000); }
  await maya.getByRole("region", { name: "Call" }).first().getByRole("button", { name: /Leave/ }).click();
  await theo.getByRole("region", { name: "Call" }).first().getByRole("button", { name: /Leave/ }).click();
  await expect(maya.getByRole("status").filter({ hasText: "Meeting notes saved" })).toBeVisible({ timeout: 30_000 });
  await pause(maya, 2500);

  // 4: the meeting's notes.
  await maya.getByRole("tab", { name: "Workspace" }).click();
  await rail(maya).getByRole("button", { name: "Meetings" }).click();
  await pause(maya, 4000);

  // 5: Theo approves the Go-live change and sees Acme's timeline.
  await theo.getByRole("tab", { name: "Workspace" }).click();
  await rail(theo).getByRole("button", { name: /Approvals/ }).click();
  await pause(theo, 2000);
  await theo.getByRole("article", { name: "Move Go-live to 2027-02-12" }).getByRole("button", { name: "Approve" }).click();
  await pause(theo, 1500);
  await rail(theo).getByRole("button", { name: "Clients" }).click();
  await theo.locator(".sidebar").getByRole("button", { name: /Acme Co/ }).click();
  await pause(theo, 4000);

  // 6: ask the office.
  await theo.keyboard.press("Control+k");
  const ask = theo.getByRole("dialog", { name: "Ask the office" });
  await ask.getByLabel("Question").pressSequentially("What did we promise Acme?", { delay: 40 });
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(ask.getByLabel("Answer").locator(".claims")).toBeVisible({ timeout: 30_000 });
  await pause(theo, 5000);
  await theo.keyboard.press("Escape");

  // 7: the brain.
  await rail(maya).getByRole("button", { name: "Brain" }).click();
  await pause(maya, 2000);
  await maya.locator(".sidebar").getByRole("button", { name: "Acme Co", exact: true }).click();
  await pause(maya, 4000);

  // 8-9: My day and Ada.
  await rail(theo).getByRole("button", { name: "My day" }).click();
  await pause(theo, 3000);
  await theo.getByRole("button", { name: "Ask Ada for a follow-up draft" }).click();
  const ada = theo.getByRole("dialog", { name: "Ada" });
  await expect(ada.getByRole("article", { name: /Draft: Follow-up/ })).toBeVisible({ timeout: 30_000 });
  await pause(theo, 3000);
  await ada.getByLabel("Message Ada").fill("Mark the checkout redirect done for Acme");
  await ada.getByLabel("Message Ada").press("Enter");
  await pause(theo, 5000);

  // 11: Maya's character.
  await maya.getByRole("tab", { name: "Office" }).click();
  await maya.getByRole("button", { name: "Character" }).click();
  const creator = maya.getByRole("dialog", { name: "Your character" });
  await creator.getByRole("radiogroup", { name: "Body" }).getByRole("radio", { name: "Kate" }).click();
  await pause(maya, 1000);
  await creator.getByRole("radiogroup", { name: "Top colour" }).getByRole("radio", { name: "#b0533f" }).click();
  await pause(maya, 1000);
  await creator.getByRole("radiogroup", { name: "Accessory" }).getByRole("radio", { name: "Glasses" }).click();
  await pause(maya, 2000);
  await creator.getByRole("button", { name: "Save" }).click();

  // 12: wave.
  await maya.keyboard.press("Digit1");
  await pause(maya, 3000);

  // 13: the office in Focus and Evening, seen from the office; then back.
  await maya.getByRole("tab", { name: "Workspace" }).click();
  await rail(maya).getByRole("button", { name: "Admin" }).click();
  await maya.getByRole("button", { name: "Office layout & theme" }).click();
  await maya.getByRole("radiogroup", { name: "Layout" }).getByRole("radio", { name: /Focus/ }).click();
  await maya.getByRole("radiogroup", { name: "Theme" }).getByRole("radio", { name: /Evening/ }).click();
  await pause(maya, 1500);
  await maya.getByRole("tab", { name: "Office" }).click();
  await walk(maya, { x: 20, z: 15 });
  await pause(maya, 4000);
  await debug(maya, `d.send.office({ layout: "clusters", theme: "daylight" })`);
  await pause(maya, 4000);
});
