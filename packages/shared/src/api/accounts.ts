import { z } from "zod";
import { DISPLAY_NAME_MAX } from "../net/index.js";

/**
 * Accounts: who the caller is, their organisation (workspace), its team and invitations.
 *
 * The server always resolves the workspace from the verified token. No request below carries
 * a workspace id, user id or role (`.strict()` rejects them), so a client can never pick one.
 * A user belongs to at most one workspace: creating a second one, or accepting an invitation
 * while already a member, is refused.
 */

/** Display names reuse the room-join limit (`DISPLAY_NAME_MAX`), so a profile name always fits. */
export const ORGANISATION_NAME_MAX = 80;

export const WorkspaceRole = z.enum(["owner", "admin", "member"]);
export type WorkspaceRole = z.infer<typeof WorkspaceRole>;

const DisplayName = z.string().trim().min(1).max(DISPLAY_NAME_MAX);
const OrganisationName = z.string().trim().min(1).max(ORGANISATION_NAME_MAX);

export const WorkspaceSummary = z
  .object({ id: z.string().min(1), name: z.string().min(1), role: WorkspaceRole })
  .strict();
export type WorkspaceSummary = z.infer<typeof WorkspaceSummary>;

/** `GET /me`: the caller and their workspace, or `workspace: null` before onboarding. */
export const Me = z
  .object({
    userId: z.string().min(1),
    displayName: z.string().min(1),
    workspace: WorkspaceSummary.nullable(),
  })
  .strict();
export type Me = z.infer<typeof Me>;

/** `POST /workspaces`: create the caller's organisation and make them its owner. */
export const CreateWorkspaceRequest = z
  .object({ displayName: DisplayName, organisationName: OrganisationName })
  .strict();
export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceRequest>;

/** `PATCH /workspace`: rename the caller's organisation (owner or admin). */
export const RenameWorkspaceRequest = z.object({ name: OrganisationName }).strict();
export type RenameWorkspaceRequest = z.infer<typeof RenameWorkspaceRequest>;

/** `PATCH /me`: your own name, as the team sees it. */
export const RenameMeRequest = z.object({ displayName: DisplayName }).strict();
export type RenameMeRequest = z.infer<typeof RenameMeRequest>;

export const TeamMember = z
  .object({ userId: z.string().min(1), displayName: z.string().min(1), role: WorkspaceRole })
  .strict();
export type TeamMember = z.infer<typeof TeamMember>;

export const PendingInvite = z
  .object({ email: z.string().email(), expiresAt: z.string().datetime() })
  .strict();
export type PendingInvite = z.infer<typeof PendingInvite>;

/** `GET /workspace/team`: members for everyone; pending invitations for owners and admins only. */
export const Team = z
  .object({ members: z.array(TeamMember), invites: z.array(PendingInvite) })
  .strict();
export type Team = z.infer<typeof Team>;

/** `POST /workspace/invites` (owner or admin). */
export const InviteRequest = z
  .object({ email: z.string().trim().toLowerCase().max(254).email() })
  .strict();
export type InviteRequest = z.infer<typeof InviteRequest>;

/** 32 random bytes, base64url: the only copy of the secret. The server stores its SHA-256. */
export const InviteToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const InviteCreated = z
  .object({ token: InviteToken, expiresAt: z.string().datetime() })
  .strict();
export type InviteCreated = z.infer<typeof InviteCreated>;

/** `POST /invites/accept`: join the inviting workspace as a member. */
export const AcceptInviteRequest = z
  .object({ token: InviteToken, displayName: DisplayName })
  .strict();
export type AcceptInviteRequest = z.infer<typeof AcceptInviteRequest>;

/**
 * Guest demos (user-flow step 4): `POST /demo/sessions` gives a visitor a private, temporary
 * copy of the demo office in the server. The secret identifies that copy; the visitor plays
 * one of the demo's people by sending `demo.<secret>.<personKey>` as the bearer token, both
 * over HTTP and as the room token. Nothing a guest does reaches a real workspace.
 */
export const DEMO_TOKEN_PREFIX = "demo.";

export const DemoSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const DemoSession = z.object({
  secret: DemoSecret,
  workspaceId: z.string().min(1),
  /** Epoch ms after which the copy is gone, however active the guest is. */
  expiresAt: z.number().int(),
  /** The people a guest may play, by key and display name. */
  people: z.array(z.object({ key: z.string().min(1), name: z.string().min(1) }).strict()).min(1),
}).strict();
export type DemoSession = z.infer<typeof DemoSession>;

export function demoToken(secret: string, personKey: string): string {
  return `${DEMO_TOKEN_PREFIX}${secret}.${personKey}`;
}

/** The secret and person of a guest token, or null for any other token. */
export function parseDemoToken(token: string | undefined | null): { secret: string; personKey: string } | null {
  if (!token?.startsWith(DEMO_TOKEN_PREFIX)) return null;
  const rest = token.slice(DEMO_TOKEN_PREFIX.length);
  const dot = rest.lastIndexOf(".");
  if (dot <= 0) return null;
  const secret = rest.slice(0, dot);
  const personKey = rest.slice(dot + 1);
  return DemoSecret.safeParse(secret).success && /^[a-z]{1,20}$/.test(personKey) ? { secret, personKey } : null;
}
