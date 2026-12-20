import { describe, expect, it } from "vitest";
import type { AuthIdentity } from "../auth/verify.js";
import { AccountError, INVITE_TTL_MS, InMemoryAccountStore } from "./store.js";

const ada: AuthIdentity = { userId: "u-ada", name: "ada", email: "ada@example.org" };
const bob: AuthIdentity = { userId: "u-bob", name: "bob", email: "bob@example.org" };
const eve: AuthIdentity = { userId: "u-eve", name: "eve", email: "eve@example.org" };
const ORG = { displayName: "Ada", organisationName: "Acme" };

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "ok";
  } catch (error) {
    return error instanceof AccountError ? error.code : "unexpected";
  }
}

describe("InMemoryAccountStore", () => {
  it("starts without a workspace and creates one owned by the caller, once", async () => {
    const store = new InMemoryAccountStore();
    expect(await store.me(ada)).toEqual({ userId: "u-ada", displayName: "ada", workspace: null });

    const first = await store.createWorkspace(ada, ORG);
    expect(first.created).toBe(true);
    expect(first.me).toMatchObject({ displayName: "Ada", workspace: { name: "Acme", role: "owner" } });

    const again = await store.createWorkspace(ada, { displayName: "Ada", organisationName: "Other" });
    expect(again.created).toBe(false);
    expect(again.me.workspace).toEqual(first.me.workspace);
  });

  it("lets only owners and admins rename, invite and see invitations", async () => {
    const store = new InMemoryAccountStore();
    expect(await code(store.renameWorkspace(ada.userId, "X"))).toBe("no_workspace");
    await store.createWorkspace(ada, ORG);
    expect((await store.renameWorkspace(ada.userId, "Acme Ltd")).name).toBe("Acme Ltd");

    await store.issueInvite(ada.userId, bob.email!, "d1");
    await store.acceptInvite(bob, "d1", "Bob");
    expect(await code(store.renameWorkspace(bob.userId, "Mine"))).toBe("forbidden");
    expect(await code(store.issueInvite(bob.userId, "x@example.org", "d2"))).toBe("forbidden");

    await store.issueInvite(ada.userId, eve.email!, "d3");
    expect((await store.team(ada.userId)).invites.map((i) => i.email)).toEqual(["eve@example.org"]);
    const bobView = await store.team(bob.userId);
    expect(bobView.invites).toEqual([]);
    expect(bobView.members.map((m) => [m.displayName, m.role])).toEqual([
      ["Ada", "owner"],
      ["Bob", "member"],
    ]);
  });

  it("redeems an invitation once, only for the invited email, before it expires", async () => {
    let now = 1_000_000;
    const store = new InMemoryAccountStore(() => now);
    await store.createWorkspace(ada, ORG);

    await store.issueInvite(ada.userId, bob.email!, "old");
    await store.issueInvite(ada.userId, bob.email!, "new");
    expect(await code(store.acceptInvite(bob, "old", "Bob"))).toBe("invite_invalid");
    expect(await code(store.acceptInvite(eve, "new", "Eve"))).toBe("wrong_email");

    const joined = await store.acceptInvite(bob, "new", "Bob");
    expect(joined.workspace).toMatchObject({ name: "Acme", role: "member" });
    expect(await code(store.acceptInvite(bob, "new", "Bob"))).toBe("invite_invalid");

    await store.issueInvite(ada.userId, eve.email!, "late");
    now += INVITE_TTL_MS;
    expect(await code(store.acceptInvite(eve, "late", "Eve"))).toBe("invite_invalid");
  });

  it("refuses an invitation to someone who already has an organisation", async () => {
    const store = new InMemoryAccountStore();
    await store.createWorkspace(ada, ORG);
    await store.createWorkspace(eve, { displayName: "Eve", organisationName: "Evil Corp" });
    await store.issueInvite(ada.userId, eve.email!, "d");
    expect(await code(store.acceptInvite(eve, "d", "Eve"))).toBe("already_member");
    expect((await store.me(eve)).workspace?.name).toBe("Evil Corp");
  });
});
