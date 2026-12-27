import { expect, test, type Page } from "@playwright/test";

type Debug = {
  avatar: { x: number; z: number };
  walkTo: (p: { x: number; z: number }) => void;
  players: () => Record<string, { name: string; x: number; z: number }>;
};

async function enter(page: Page, name: string): Promise<void> {
  await page.goto(`/office?name=${name}`);
  await page.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 60_000 });
}

test("two people see each other walk, and the mode toggle switches the frame", async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await enter(a, "Maya");
  await enter(b, "Arjun");

  await expect(a.getByRole("button", { name: /\d+ of the team here/ })).toBeVisible();
  await b.waitForFunction(() =>
    Object.values((window as unknown as { __officeDebug: Debug }).__officeDebug.players()).some((p) => p.name === "Maya"),
  );

  const mayaOnB = () =>
    b.evaluate(() => {
      const d = (window as unknown as { __officeDebug: Debug }).__officeDebug;
      return Object.values(d.players()).find((p) => p.name === "Maya")!;
    });
  const before = await mayaOnB();
  await a.evaluate(() => {
    const d = (window as unknown as { __officeDebug: Debug }).__officeDebug;
    d.walkTo({ x: d.avatar.x, z: d.avatar.z - 2 });
  });
  await expect.poll(async () => {
    const now = await mayaOnB();
    return Math.hypot(now.x - before.x, now.z - before.z);
  }, { timeout: 10_000 }).toBeGreaterThan(1.5);

  await a.getByRole("tab", { name: "Workspace" }).click();
  await expect(a.getByRole("navigation", { name: "Sections" })).toBeVisible();
  await a.getByRole("button", { name: "Clients" }).click();
  await expect(a.getByRole("heading", { name: "Clients" })).toBeVisible();
  // M11: the members list sits beside Home only (other pages use the full width)
  await expect(a.getByRole("complementary", { name: "Members" })).toHaveCount(0);
  await a.getByRole("button", { name: "Home" }).click();
  await expect(a.getByRole("complementary", { name: "Members" }).getByText("Arjun").first()).toBeVisible();
  await a.getByRole("tab", { name: "Office" }).click();
  await expect(a.getByText("Ask the office")).toBeVisible();
});
