import { randomUUID } from "node:crypto";
import {
  WorkspaceRole,
  type CreateWorkspaceRequest,
  type Me,
  type Team,
  type WorkspaceSummary,
} from "@office/shared";
import type { TransactionSql } from "postgres";
import type { AuthIdentity } from "../auth/verify.js";
import type { PostgresRepo } from "../db/postgres.js";
import {
  alreadyMember,
  canManage,
  inviteInvalid,
  noWorkspace,
  notManager,
  wrongEmail,
  type AccountStore,
} from "./store.js";

type Tx = TransactionSql;

interface Membership {
  workspace: WorkspaceSummary;
  profileName: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Roles are free text in `memberships`; anything unrecognised is treated as a plain member. */
function roleOf(value: unknown): WorkspaceRole {
  const parsed = WorkspaceRole.safeParse(value);
  return parsed.success ? parsed.data : "member";
}

/**
 * The caller's workspace: their first membership in `workspace_id` order, the same rule the
 * auth membership lookup uses, so `/me` and the room always agree. `lock` takes the
 * membership row `FOR UPDATE`, so a role check and the write it guards are one decision.
 */
async function membershipOf(tx: Tx, userId: string, lock = false): Promise<Membership | null> {
  const rows = lock
    ? await tx`
        SELECT m.workspace_id, m.role, w.name AS workspace_name, p.name AS profile_name
        FROM memberships m
        JOIN workspaces w ON w.id = m.workspace_id
        LEFT JOIN profiles p ON p.id::text = m.user_id
        WHERE m.user_id = ${userId}
        ORDER BY m.workspace_id LIMIT 1
        FOR UPDATE OF m`
    : await tx`
        SELECT m.workspace_id, m.role, w.name AS workspace_name, p.name AS profile_name
        FROM memberships m
        JOIN workspaces w ON w.id = m.workspace_id
        LEFT JOIN profiles p ON p.id::text = m.user_id
        WHERE m.user_id = ${userId}
        ORDER BY m.workspace_id LIMIT 1`;
  const row = rows[0];
  if (!row) return null;
  return {
    workspace: { id: String(row["workspace_id"]), name: String(row["workspace_name"]), role: roleOf(row["role"]) },
    profileName: row["profile_name"] === null ? null : String(row["profile_name"]),
  };
}

async function profileName(tx: Tx, userId: string): Promise<string | null> {
  if (!UUID.test(userId)) return null;
  const rows = await tx`SELECT name FROM profiles WHERE id = ${userId}`;
  return rows[0] ? String(rows[0]["name"]) : null;
}

/** Profiles reference `auth.users`, so only real (UUID) auth ids get one. */
async function saveProfile(tx: Tx, userId: string, name: string): Promise<void> {
  if (!UUID.test(userId)) return;
  await tx`
    INSERT INTO profiles (id, name) VALUES (${userId}, ${name})
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`;
}

/** Serialises onboarding for one user: creating and joining can never both succeed. */
async function lockOnboarding(tx: Tx, userId: string): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtext(${"onboarding:" + userId}))`;
}

async function meOf(tx: Tx, identity: AuthIdentity): Promise<Me> {
  const membership = await membershipOf(tx, identity.userId);
  const name = membership?.profileName ?? (await profileName(tx, identity.userId));
  return { userId: identity.userId, displayName: name ?? identity.name, workspace: membership?.workspace ?? null };
}

async function managerOf(tx: Tx, userId: string): Promise<WorkspaceSummary> {
  const membership = await membershipOf(tx, userId, true);
  if (!membership) throw noWorkspace();
  if (!canManage(membership.workspace.role)) throw notManager();
  return membership.workspace;
}

/**
 * The Postgres account store. Account tables are server-only (ARCHITECTURE.md 12.4), so it
 * runs under the service connection and scopes every statement to the caller's own
 * membership, which it resolves itself.
 */
export function createPostgresAccountStore(repo: PostgresRepo): AccountStore {
  return {
    me: (identity) => repo.withService((tx) => meOf(tx, identity)),

    createWorkspace: (identity, input: CreateWorkspaceRequest) =>
      repo.withService(async (tx) => {
        await lockOnboarding(tx, identity.userId);
        if (await membershipOf(tx, identity.userId)) {
          return { me: await meOf(tx, identity), created: false };
        }
        const id = randomUUID();
        await tx`INSERT INTO workspaces (id, name) VALUES (${id}, ${input.organisationName})`;
        await tx`INSERT INTO memberships (workspace_id, user_id, role) VALUES (${id}, ${identity.userId}, 'owner')`;
        await saveProfile(tx, identity.userId, input.displayName);
        const me = await meOf(tx, identity);
        // Database-less ids (tests) have no profile row; the chosen name still answers.
        return { me: { ...me, displayName: input.displayName }, created: true };
      }),

    renameMe: (identity, displayName) =>
      repo.withService(async (tx) => {
        await saveProfile(tx, identity.userId, displayName);
        const me = await meOf(tx, identity);
        // Database-less ids (tests) have no profile row; the chosen name still answers.
        return { ...me, displayName };
      }),

    renameWorkspace: (userId, name) =>
      repo.withService(async (tx) => {
        const workspace = await managerOf(tx, userId);
        await tx`UPDATE workspaces SET name = ${name} WHERE id = ${workspace.id}`;
        return { ...workspace, name };
      }),

    team: (userId) =>
      repo.withService(async (tx): Promise<Team> => {
        const membership = await membershipOf(tx, userId);
        if (!membership) throw noWorkspace();
        const { id, role } = membership.workspace;
        const members = await tx`
          SELECT m.user_id, m.role, COALESCE(p.name, m.user_id) AS name
          FROM memberships m LEFT JOIN profiles p ON p.id::text = m.user_id
          WHERE m.workspace_id = ${id}
          ORDER BY name`;
        const invites = canManage(role)
          ? await tx`
              SELECT recipient_email, expires_at FROM workspace_invitations
              WHERE workspace_id = ${id} AND expires_at > now()
              ORDER BY recipient_email`
          : [];
        return {
          members: members.map((m) => ({ userId: String(m["user_id"]), displayName: String(m["name"]), role: roleOf(m["role"]) })),
          invites: invites.map((i) => ({
            email: String(i["recipient_email"]),
            expiresAt: (i["expires_at"] as Date).toISOString(),
          })),
        };
      }),

    issueInvite: (userId, email, digest) =>
      repo.withService(async (tx) => {
        const workspace = await managerOf(tx, userId);
        const [invite] = await tx`
          INSERT INTO workspace_invitations (token_hash, workspace_id, invited_by, recipient_email)
          VALUES (${digest}, ${workspace.id}, ${userId}, ${email})
          ON CONFLICT (workspace_id, recipient_email) DO UPDATE SET
            token_hash = EXCLUDED.token_hash,
            invited_by = EXCLUDED.invited_by,
            expires_at = EXCLUDED.expires_at,
            created_at = now()
          RETURNING expires_at`;
        return { expiresAt: (invite!["expires_at"] as Date).toISOString() };
      }),

    acceptInvite: (identity, digest, displayName) =>
      repo.withService(async (tx) => {
        await lockOnboarding(tx, identity.userId);
        // The inviter must still manage that workspace when the link is redeemed.
        const [invite] = await tx`
          SELECT i.workspace_id, i.recipient_email
          FROM workspace_invitations i
          JOIN memberships m ON (m.workspace_id, m.user_id) = (i.workspace_id, i.invited_by)
          WHERE i.token_hash = ${digest} AND i.expires_at > clock_timestamp()
            AND m.role IN ('owner', 'admin')
          FOR UPDATE OF i FOR SHARE OF m`;
        if (!invite) throw inviteInvalid();
        const [recipient] = await tx`
          SELECT id FROM auth.users
          WHERE id::text = ${identity.userId} AND email_confirmed_at IS NOT NULL
            AND lower(email) = ${String(invite["recipient_email"])}
          FOR SHARE`;
        if (!recipient) throw wrongEmail();
        if (await membershipOf(tx, identity.userId)) throw alreadyMember();
        const workspaceId = String(invite["workspace_id"]);
        await tx`INSERT INTO memberships (workspace_id, user_id, role) VALUES (${workspaceId}, ${identity.userId}, 'member')`;
        await saveProfile(tx, identity.userId, displayName);
        await tx`DELETE FROM workspace_invitations WHERE token_hash = ${digest}`;
        return meOf(tx, identity);
      }),
  };
}
