import { describe, expect, it } from "vitest";
import {
  AcceptInviteRequest,
  CreateWorkspaceRequest,
  InviteRequest,
  Me,
  RenameWorkspaceRequest,
} from "./accounts.js";

const TOKEN = "a".repeat(43);

describe("accounts contract", () => {
  it("trims names and enforces their limits", () => {
    expect(CreateWorkspaceRequest.parse({ displayName: " Ada ", organisationName: " Acme " })).toEqual({
      displayName: "Ada",
      organisationName: "Acme",
    });
    expect(CreateWorkspaceRequest.safeParse({ displayName: "  ", organisationName: "Acme" }).success).toBe(false);
    expect(CreateWorkspaceRequest.safeParse({ displayName: "x".repeat(41), organisationName: "Acme" }).success).toBe(false);
    expect(RenameWorkspaceRequest.safeParse({ name: "y".repeat(81) }).success).toBe(false);
  });

  it("never lets a client choose a workspace, user or role", () => {
    expect(
      CreateWorkspaceRequest.safeParse({ displayName: "Ada", organisationName: "Acme", workspaceId: "w" }).success,
    ).toBe(false);
    expect(AcceptInviteRequest.safeParse({ token: TOKEN, displayName: "Ada", role: "owner" }).success).toBe(false);
    expect(RenameWorkspaceRequest.safeParse({ name: "Acme", id: "w" }).success).toBe(false);
  });

  it("normalises invite emails and validates invite tokens", () => {
    expect(InviteRequest.parse({ email: " Ada@Example.ORG " })).toEqual({ email: "ada@example.org" });
    expect(InviteRequest.safeParse({ email: "not-an-email" }).success).toBe(false);
    expect(AcceptInviteRequest.safeParse({ token: "short", displayName: "Ada" }).success).toBe(false);
    expect(AcceptInviteRequest.safeParse({ token: TOKEN, displayName: "Ada" }).success).toBe(true);
  });

  it("describes a caller before and after onboarding", () => {
    expect(Me.parse({ userId: "u", displayName: "Ada", workspace: null }).workspace).toBeNull();
    expect(
      Me.parse({ userId: "u", displayName: "Ada", workspace: { id: "w", name: "Acme", role: "owner" } }).workspace?.role,
    ).toBe("owner");
    expect(
      Me.safeParse({ userId: "u", displayName: "Ada", workspace: { id: "w", name: "Acme", role: "god" } }).success,
    ).toBe(false);
  });
});

describe("guest demo tokens", () => {
  it("round-trips a secret and a person, and rejects anything else", async () => {
    const { demoToken, parseDemoToken } = await import("./accounts.js");
    const secret = "a".repeat(43);
    expect(parseDemoToken(demoToken(secret, "arjun"))).toEqual({ secret, personKey: "arjun" });
    expect(parseDemoToken("dev:Maya")).toBeNull();
    expect(parseDemoToken(`demo.${"a".repeat(42)}.maya`)).toBeNull();
    expect(parseDemoToken(`demo.${secret}.Maya`)).toBeNull();
    expect(parseDemoToken(`demo.${secret}`)).toBeNull();
    expect(parseDemoToken(null)).toBeNull();
  });
});
