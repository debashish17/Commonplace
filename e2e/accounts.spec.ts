import { test, expect } from "./helpers/twoUsers";
import { freezeRender, netPlayerNames, waitOnline, waitReady } from "./helpers/demo";

/**
 * The account flow end to end on the Supabase stack (user-flow steps 1 to 3): sign up, name an
 * organisation, set up its empty office, invite a teammate who signs up from the link, and
 * meet in the organisation's own live room. Needs local Supabase with email confirmation off
 * (supabase/config.toml) and the Supabase e2e stack: `PERSISTENT_HISTORY=1 npx playwright test
 * accounts.spec.ts` (CI's `e2e-supabase` job). Skipped on the default dev-auth stack.
 */

test.setTimeout(900_000);
test.skip(process.env.PERSISTENT_HISTORY !== "1", "needs the Supabase e2e stack (PERSISTENT_HISTORY=1)");

const PASSWORD = "e2e-password-not-secret";

async function fillAccount(page: import("@playwright/test").Page, email: string): Promise<void> {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("form", { name: "Create account" }).getByRole("button", { name: "Create account" }).click();
}

test("a new owner sets up an organisation and a teammate joins through an invitation", async ({ alice, bob }) => {
  const run = Date.now().toString(36);
  const ownerEmail = `owner-${run}@example.org`;
  const mateEmail = `mate-${run}@example.org`;

  // Owner: sign up, then name the organisation.
  await alice.page.goto("/signup");
  await fillAccount(alice.page, ownerEmail);
  await expect(alice.page).toHaveURL(/\/welcome$/, { timeout: 60_000 });
  await alice.page.getByLabel("Your name").fill("Ada");
  await alice.page.getByLabel("Organisation name").fill(`Acme ${run}`);
  await alice.page.getByRole("button", { name: "Create office" }).click();
  await expect(alice.page).toHaveURL(/\/app$/, { timeout: 60_000 });

  // Its office: its own live room, and a setup checklist because it holds no records yet.
  await waitReady(alice.page);
  await waitOnline(alice.page);
  await freezeRender(alice.page);
  // The empty office points at Customers, a page inside the app.
  await alice.page.getByRole("link", { name: "Set them up" }).click();
  await expect(alice.page).toHaveURL(/\/app\/customers$/);
  await expect(alice.page.getByRole("region", { name: "Set up your office" })).toBeVisible();
  await alice.page.getByLabel("Customer name").fill("Globex");
  await alice.page.getByRole("form", { name: "Add a customer" }).getByRole("button", { name: "Add" }).click();
  await alice.page.getByLabel("Project name").fill("Globex rollout");
  await alice.page.getByRole("form", { name: "Add a project" }).getByRole("button", { name: "Add" }).click();
  await expect(alice.page.getByRole("region", { name: "Customers and projects" })).toContainText("Globex rollout");

  // An invitation link for the teammate.
  await alice.page.getByRole("navigation", { name: "App" }).getByRole("link", { name: "Team" }).click();
  await alice.page.getByLabel("Teammate's email").fill(mateEmail);
  await alice.page.getByRole("button", { name: "Invite" }).click();
  const link = await alice.page.getByLabel("Invitation link").inputValue();
  expect(link).toMatch(/\/invite#token=[A-Za-z0-9_-]{43}$/);

  // Teammate: opens the link signed out, creates the invited account, joins.
  await bob.page.goto(link);
  await expect(bob.page).toHaveURL(/\/invite$/);
  if (await bob.page.getByRole("form", { name: "Sign in" }).isVisible()) {
    await bob.page.getByRole("button", { name: "Create account", exact: true }).click();
  }
  await fillAccount(bob.page, mateEmail);
  await bob.page.getByLabel("Your name").fill("Bob");
  await bob.page.getByRole("button", { name: "Join the office" }).click();
  await expect(bob.page).toHaveURL(/\/app$/, { timeout: 60_000 });
  await waitReady(bob.page);
  await waitOnline(bob.page);
  await freezeRender(bob.page);

  // Same organisation, same room, same records.
  await expect.poll(async () => (await netPlayerNames(bob.page)).sort(), { timeout: 120_000 }).toEqual(["Ada", "Bob"]);
  await bob.page.getByRole("navigation", { name: "App" }).getByRole("link", { name: "Customers" }).click();
  await expect(bob.page.getByRole("region", { name: "Customers and projects" })).toContainText("Globex rollout");
  await bob.page.getByRole("navigation", { name: "App" }).getByRole("link", { name: "Team" }).click();
  await expect(bob.page.getByLabel("Teammate's email")).toHaveCount(0);

});
