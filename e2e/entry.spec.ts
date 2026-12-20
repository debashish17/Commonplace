import { test, expect } from "./helpers/twoUsers";
import { freezeRender, netPlayerNames, serverBaseUrl, waitOnline, waitReady } from "./helpers/demo";

/**
 * The entry flow on the default (dev auth, real server) stack: the landing page's ways in,
 * and the guest demo hosted in the server (user-flow steps 1 and 4). The account flow itself
 * (sign up, organisation, invitation) needs Supabase: `accounts.spec.ts`.
 */

test.setTimeout(900_000);

test("the landing page leads to the demo, sign-up and sign-in", async ({ alice }) => {
  const { page } = alice;
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Try the demo" })).toHaveAttribute("href", "/demo");
  await page.getByRole("link", { name: "Create your office" }).click();
  await expect(page).toHaveURL(/\/signup$/);
  // Dev-auth builds have no accounts and say so instead of showing a dead form.
  await expect(page.getByRole("region", { name: "Accounts unavailable" })).toBeVisible();
  await page.goto("/office");
  await expect(page).toHaveURL(/\/app$/);
});

test("each guest gets a private demo office that never reaches the real one", async ({ alice, bob }) => {
  await alice.page.goto("/demo?noao&noshadow");
  await waitReady(alice.page);
  await waitOnline(alice.page);
  await expect(alice.page.getByRole("complementary", { name: "Demo guide" })).toBeVisible();
  await freezeRender(alice.page);

  // Guest A runs the demo script's first two steps.
  const meetingId = await alice.page.evaluate(async () => {
    const hook = (window as unknown as { __panelsDebug: { processMeeting(): Promise<{ meetingId: string }> } }).__panelsDebug;
    return (await hook.processMeeting()).meetingId;
  });
  const approve = alice.page.getByRole("button", { name: "Approve", exact: true }).first();
  await expect(approve).toBeEnabled();
  await approve.click({ force: true });
  // The guide stepped aside to its pill once the meeting was processed, counting the step.
  await expect(alice.page.getByRole("button", { name: "Demo guide (1/4)" })).toBeVisible();
  const guestA = await alice.page.evaluate(() => JSON.parse(sessionStorage.getItem("commonplace.demo") ?? "{}").workspaceId);
  expect(guestA).toMatch(/^demo-/);

  // The real office has never heard of that meeting.
  const server = await serverBaseUrl(alice.page);
  const real = await alice.page.request.get(`${server}/meetings/${meetingId}`, {
    headers: { Authorization: "Bearer dev:Maya" },
  });
  expect(real.status()).toBe(404);

  // Guest B: another copy, another room. Alone there, with nothing to approve.
  await bob.page.goto("/demo?noao&noshadow");
  await waitReady(bob.page);
  await waitOnline(bob.page);
  await freezeRender(bob.page);
  const guestB = await bob.page.evaluate(() => JSON.parse(sessionStorage.getItem("commonplace.demo") ?? "{}").workspaceId);
  expect(guestB).toMatch(/^demo-/);
  expect(guestB).not.toBe(guestA);
  expect(await netPlayerNames(bob.page)).toEqual(["Maya"]);
  // A fresh copy: nothing waiting for approval.
  await expect(bob.page.getByRole("navigation", { name: "App" }).locator(".app-nav-badge")).toHaveCount(0);

  // A reload resumes the same copy rather than starting another.
  await bob.page.reload();
  await waitReady(bob.page);
  expect(await bob.page.evaluate(() => JSON.parse(sessionStorage.getItem("commonplace.demo") ?? "{}").workspaceId)).toBe(guestB);
});
