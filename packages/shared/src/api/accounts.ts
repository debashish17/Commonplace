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
