import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * M9: characters. A person picks a body and colours and puts on glasses; everyone sees it and it
 * is kept. They sit at a desk (typing), stand up, wave (others see it), and have a drink in the
 * tea point. Needs the local database; re-seeded first.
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
  avatar: { x: number; z: number; action: string; emote: string; speed: number };
  walkTo: (p: { x: number; z: number }) => void;
  seats: () => { id: string; x: number; z: number; kind: string; part: string; out: { x: number; z: number } }[];
  goSit: (s: unknown) => void;
  net: { getState: () => { selfId: string | null; players: Record<string, { name: string; look: string; action: string; emote: string; seat: string }> } };
};
const debug = <T>(page: Page, fn: (d: Debug) => T) => page.evaluate(`(${fn.toString()})(window.__officeDebug)`) as Promise<T>;
const playerNamed = (page: Page, name: string) => page.evaluate((n) => {
  const d = (window as unknown as { __officeDebug: Debug }).__officeDebug;
  return Object.values(d.net.getState().players).find((p) => p.name === n) ?? null;
}, name);

test.beforeAll(async () => {
  test.skip(!(await demoOn()), "the server has no demo sign-in (start the local database and seed it)");
  execFileSync(process.execPath, ["apps/server/scripts/seed.mjs"], { stdio: "ignore" });
});

test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

test("a saved look shows to everyone and is kept", async ({ browser }) => {
  const maya = await signInAs(browser, /Maya Patel/);
  const theo = await signInAs(browser, /Theo Grant/);
  await maya.getByRole("button", { name: "Character" }).click();
  const creator = maya.getByRole("dialog", { name: "Your character" });
  await creator.getByRole("radiogroup", { name: "Body" }).getByRole("radio", { name: "Kate" }).click();
  await creator.getByRole("radiogroup", { name: "Top colour" }).getByRole("radio", { name: "#b0533f" }).click();
  await creator.getByRole("radiogroup", { name: "Accessory" }).getByRole("radio", { name: "Glasses" }).click();
  await creator.getByRole("button", { name: "Save" }).click();
  await expect(creator).toBeHidden();

  const want = { body: "kate", top: "#b0533f", accessory: "glasses" };
  await expect.poll(async () => JSON.parse((await playerNamed(theo, "Maya Patel"))?.look || "{}")).toMatchObject(want);

  await maya.reload();
  await maya.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 60_000 });
  await expect.poll(async () => JSON.parse((await playerNamed(maya, "Maya Patel"))?.look || "{}"), { timeout: 15_000 }).toMatchObject(want);
  await maya.getByRole("button", { name: "Character" }).click();
  await expect(maya.getByRole("radiogroup", { name: "Body" }).getByRole("radio", { name: "Kate" })).toHaveAttribute("aria-checked", "true");
});

test("sitting at a desk, standing up, waving and a drink", async ({ browser }) => {
  test.setTimeout(150_000);
  const priya = await signInAs(browser, /Priya Shah/);
  const sam = await signInAs(browser, /Sam Rivera/);

  // Click a desk chair: walk up to it and sit down, typing.
  await debug(priya, (d) => {
    const s = d.seats().filter((x) => x.kind === "desk" && x.part.includes("task-chair"))
      .sort((a, b) => Math.hypot(a.x - d.avatar.x, a.z - d.avatar.z) - Math.hypot(b.x - d.avatar.x, b.z - d.avatar.z))[0];
    d.goSit(s);
  });
  await expect.poll(() => debug(priya, (d) => d.avatar.action), { timeout: 60_000 }).toBe("type");
  await expect(priya.getByRole("button", { name: /Stand up/ })).toBeVisible();
  await expect.poll(async () => (await playerNamed(sam, "Priya Shah"))?.action).toBe("type");

  // Seated, clapping works and shrugging (no seated move) is not offered.
  await priya.getByRole("button", { name: "Emotes" }).click();
  await expect(priya.getByRole("menuitem", { name: /Shrug/ })).toBeDisabled();
  await priya.getByRole("menuitem", { name: /Clap/ }).click();
  await expect.poll(async () => (await playerNamed(sam, "Priya Shah"))?.emote).toBe("clap");

  // E stands up; 1 waves, and the other person sees it.
  await priya.keyboard.press("KeyE");
  await expect.poll(() => debug(priya, (d) => d.avatar.action)).toBe("");
  await priya.keyboard.press("Digit1");
  await expect.poll(async () => (await playerNamed(sam, "Priya Shah"))?.emote).toBe("wave");

  // At the tea point, E has a drink; walking off puts it down.
  await debug(priya, (d) => d.walkTo({ x: 50.6, z: 3.6 }));
  await expect(priya.getByRole("button", { name: /Have a drink/ })).toBeVisible({ timeout: 60_000 });
  await priya.getByRole("button", { name: /Have a drink/ }).click();
  await expect.poll(async () => (await playerNamed(sam, "Priya Shah"))?.action).toBe("drink");
  await debug(priya, (d) => d.walkTo({ x: 48.5, z: 2.5 }));
  await expect.poll(() => debug(priya, (d) => d.avatar.action)).toBe("");
});
