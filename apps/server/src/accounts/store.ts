import { randomUUID } from "node:crypto";
import type {
  CreateWorkspaceRequest,
  Me,
  Team,
  WorkspaceRole,
  WorkspaceSummary,
} from "@office/shared";
import type { AuthIdentity } from "../auth/verify.js";

/** How long an invitation link stays valid. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * An account request the store refuses, with the HTTP status and code the routes send.
 * The message is shown to the person as is, so it never names another account.
 */
export class AccountError extends Error {
  constructor(
    readonly status: 403 | 404 | 409 | 410,
    readonly code: "forbidden" | "no_workspace" | "already_member" | "invite_invalid" | "wrong_email",
    message: string,
  ) {
    super(message);
    this.name = "AccountError";
  }
}

export const noWorkspace = () =>
  new AccountError(404, "no_workspace", "You don't belong to an organisation yet.");
export const notManager = () =>
  new AccountError(403, "forbidden", "Only owners and admins can do this.");
export const inviteInvalid = () =>
  new AccountError(410, "invite_invalid", "This invitation is no longer valid. Ask for a new link.");
export const wrongEmail = () =>
  new AccountError(403, "wrong_email", "Sign in with the confirmed email address that was invited.");
export const alreadyMember = () =>
  new AccountError(409, "already_member", "This account already belongs to an organisation.");

export const canManage = (role: WorkspaceRole): boolean => role === "owner" || role === "admin";

/**
 * Accounts (ARCHITECTURE.md 12.3/12.4): identity-keyed, because onboarding runs before the
 * caller has a membership. Every method resolves the caller's workspace itself; nothing a
 * client sends can select one. A user has at most one workspace.
 */
export interface AccountStore {
  /** The caller and their workspace (null before onboarding). */
  me(identity: AuthIdentity): Promise<Me>;
  /** Creates a workspace with the caller as owner. Idempotent: an existing one is returned. */
  createWorkspace(identity: AuthIdentity, input: CreateWorkspaceRequest): Promise<{ me: Me; created: boolean }>;
  /** Your own display name (any member). */
  renameMe(identity: AuthIdentity, displayName: string): Promise<Me>;
  /** Owner or admin only. */
  renameWorkspace(userId: string, name: string): Promise<WorkspaceSummary>;
  /** Members for everyone in the workspace; pending invitations for owners and admins only. */
  team(userId: string): Promise<Team>;
  /** Owner or admin only. Stores the token's digest, never the token; reissuing rotates it. */
  issueInvite(userId: string, email: string, digest: string): Promise<{ expiresAt: string }>;
  /** Joins as a member; single use, unexpired, bound to the invited (confirmed) email. */
  acceptInvite(identity: AuthIdentity, digest: string, displayName: string): Promise<Me>;
}

interface MemoryInvite {
  workspaceId: string;
  email: string;
  invitedBy: string;
  expiresAt: number;
}

/**
 * The in-memory store, for tests and database-less development. Every method runs without
 * an `await` between its checks and its writes, so concurrent calls cannot interleave
 * (the Postgres store gets the same guarantee from row locks and an advisory lock).
 * The invited email is checked against the token's email claim here; Postgres checks
 * `auth.users` and requires a confirmed address.
 */
export class InMemoryAccountStore implements AccountStore {
  private readonly workspaces = new Map<string, { id: string; name: string }>();
  private readonly memberships = new Map<string, { workspaceId: string; role: WorkspaceRole }>();
  private readonly names = new Map<string, string>();
  private readonly invites = new Map<string, MemoryInvite>();

  constructor(private readonly now: () => number = Date.now) {}

  private summary(userId: string): WorkspaceSummary | null {
    const membership = this.memberships.get(userId);
    const workspace = membership && this.workspaces.get(membership.workspaceId);
    return membership && workspace ? { id: workspace.id, name: workspace.name, role: membership.role } : null;
  }

  private meNow(identity: AuthIdentity): Me {
    return {
      userId: identity.userId,
      displayName: this.names.get(identity.userId) ?? identity.name,
      workspace: this.summary(identity.userId),
    };
  }

  private manager(userId: string): WorkspaceSummary {
    const workspace = this.summary(userId);
    if (!workspace) throw noWorkspace();
    if (!canManage(workspace.role)) throw notManager();
    return workspace;
  }

  async me(identity: AuthIdentity): Promise<Me> {
    return this.meNow(identity);
  }

  async createWorkspace(identity: AuthIdentity, input: CreateWorkspaceRequest) {
    if (this.memberships.has(identity.userId)) {
      return { me: this.meNow(identity), created: false };
    }
    const id = randomUUID();
    this.workspaces.set(id, { id, name: input.organisationName });
    this.memberships.set(identity.userId, { workspaceId: id, role: "owner" });
    this.names.set(identity.userId, input.displayName);
    return { me: this.meNow(identity), created: true };
  }

  async renameWorkspace(userId: string, name: string): Promise<WorkspaceSummary> {
    const workspace = this.manager(userId);
    this.workspaces.get(workspace.id)!.name = name;
    return { ...workspace, name };
  }

  async team(userId: string): Promise<Team> {
    const workspace = this.summary(userId);
    if (!workspace) throw noWorkspace();
    const members = [...this.memberships]
      .filter(([, m]) => m.workspaceId === workspace.id)
      .map(([memberId, m]) => ({ userId: memberId, displayName: this.names.get(memberId) ?? memberId, role: m.role }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
    const invites = canManage(workspace.role)
      ? [...this.invites.values()]
          .filter((i) => i.workspaceId === workspace.id && i.expiresAt > this.now())
          .map((i) => ({ email: i.email, expiresAt: new Date(i.expiresAt).toISOString() }))
          .sort((a, b) => a.email.localeCompare(b.email))
      : [];
    return { members, invites };
  }

  async issueInvite(userId: string, email: string, digest: string) {
    const workspace = this.manager(userId);
    for (const [key, invite] of this.invites) {
      if (invite.workspaceId === workspace.id && invite.email === email) this.invites.delete(key);
    }
    const expiresAt = this.now() + INVITE_TTL_MS;
    this.invites.set(digest, { workspaceId: workspace.id, email, invitedBy: userId, expiresAt });
    return { expiresAt: new Date(expiresAt).toISOString() };
  }

  async renameMe(identity: AuthIdentity, displayName: string): Promise<Me> {
    this.names.set(identity.userId, displayName);
    return this.me(identity);
  }

  async acceptInvite(identity: AuthIdentity, digest: string, displayName: string): Promise<Me> {
    const invite = this.invites.get(digest);
    const inviter = invite && this.memberships.get(invite.invitedBy);
    if (
      !invite ||
      invite.expiresAt <= this.now() ||
      inviter?.workspaceId !== invite.workspaceId ||
      !canManage(inviter.role)
    ) {
      throw inviteInvalid();
    }
    if (identity.email !== invite.email) throw wrongEmail();
    if (this.memberships.has(identity.userId)) throw alreadyMember();
    this.invites.delete(digest);
    this.memberships.set(identity.userId, { workspaceId: invite.workspaceId, role: "member" });
    this.names.set(identity.userId, displayName);
    return this.meNow(identity);
  }
}
