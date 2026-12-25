import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * M10: layouts and themes. An admin switches the office to the Focus layout and the Evening theme;
 * a member in the office sees new desks and the new light at once, and gets no admin page. The
 * office is put back afterwards. Needs the local database; re-seeded first.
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

type Debug = {
  seats: () => { part: string }[];
  net: { getState: () => { layout: string; theme: string } };
};
const office = (page: Page) => page.evaluate(() => {
  const d = (window as unknown as { __officeDebug: Debug }).__officeDebug;
  const s = d.net.getState();
  return { layout: s.layout, theme: s.theme, desks: d.seats().filter((x) => x.part.startsWith("seating.task-chair")).length };
});

async function openOfficePage(page: Page) {
  await page.getByRole("tab", { name: "Workspace" }).click();
  await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Admin" }).click();
  await page.getByRole("button", { name: "Office layout & theme" }).click();
}

test.beforeAll(async () => {
  test.skip(!(await demoOn()), "the server has no demo sign-in (start the local database and seed it)");
  execFileSync(process.execPath, ["apps/server/scripts/seed.mjs"], { stdio: "ignore" });
});

test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

test("an admin changes the layout and theme for everyone", async ({ browser }) => {
  test.setTimeout(120_000);
  const maya = await signInAs(browser, /Maya Patel/);
  const priya = await signInAs(browser, /Priya Shah/);
  const before = await office(priya);
  expect(before.layout).toBe("clusters");
  expect(before.theme).toBe("daylight");
  await priya.getByRole("tab", { name: "Workspace" }).click();
  await expect(priya.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Clients" })).toBeVisible();
  await expect(priya.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Admin" })).toHaveCount(0);
  await priya.getByRole("tab", { name: "Office" }).click();

  await openOfficePage(maya);
  const layouts = maya.getByRole("radiogroup", { name: "Layout" });
  const themes = maya.getByRole("radiogroup", { name: "Theme" });
  await expect(layouts.getByRole("radio", { name: /Team clusters/ })).toHaveAttribute("aria-checked", "true");
  try {
    await layouts.getByRole("radio", { name: /Focus/ }).click();
    await themes.getByRole("radio", { name: /Evening/ }).click();
    await expect.poll(() => office(priya), { timeout: 15_000 }).toMatchObject({ layout: "focus", theme: "evening" });
    const after = await office(priya);
    expect(after.desks).not.toBe(before.desks);
    await expect(layouts.getByRole("radio", { name: /Focus/ })).toHaveAttribute("aria-checked", "true");
    await expect(priya.locator(".notice, [role=status]").filter({ hasText: /changed the office/ }).first()).toBeVisible({ timeout: 10_000 });

    // a late joiner gets the office as it is now
    await priya.reload();
    await priya.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 60_000 });
    await expect.poll(() => office(priya), { timeout: 15_000 }).toMatchObject({ layout: "focus", theme: "evening", desks: after.desks });
  } finally {
    await layouts.getByRole("radio", { name: /Team clusters/ }).click();
    await themes.getByRole("radio", { name: /Daylight/ }).click();
    await expect.poll(() => office(maya), { timeout: 15_000 }).toMatchObject({ layout: "clusters", theme: "daylight" });
  }
});
