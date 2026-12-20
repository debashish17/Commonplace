import { createHash, randomBytes } from "node:crypto";
import type { Application, NextFunction, Request, Response } from "express";
import {
  AcceptInviteRequest,
  CreateWorkspaceRequest,
  InviteCreated,
  InviteRequest,
  Me,
  RenameMeRequest,
  RenameWorkspaceRequest,
  Team,
  WORKSPACE_NAME,
  WorkspaceSummary,
} from "@office/shared";
import { UnauthorizedError, type AuthIdentity } from "../auth/verify.js";
import type { Deps } from "../deps.js";
import type { UserRateLimiter } from "../http/rateLimit.js";
import { AccountError } from "./store.js";

/** The part of a shared Zod schema these routes use (the server does not depend on zod itself). */
interface Schema<T> {
  parse(value: unknown): T;
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

/** The stored form of an invitation secret: its SHA-256, hex. */
export const inviteDigest = (token: string): string => createHash("sha256").update(token).digest("hex");

type IdentityRequest = Request & { identity: AuthIdentity };

function bearer(req: Request): string | undefined {
  const header = req.header("authorization");
  const [scheme, token] = header?.split(" ", 2) ?? [];
  return scheme?.toLowerCase() === "bearer" && token ? token : undefined;
}

/**
 * Account routes (ARCHITECTURE.md 12.3):
 *
 *   GET   /me                  the caller and their workspace (null before onboarding)
 *   POST  /workspaces          create the caller's organisation (201; 200 if it exists)
 *   PATCH /workspace           rename it (owner or admin)
 *   GET   /workspace/team      members; pending invitations for owners and admins
 *   POST  /workspace/invites   a one-time invitation link secret (owner or admin)
 *   POST  /invites/accept      join as a member
 *
 * Identity comes from the verified token only, and a brand-new account has no membership yet,
 * so these use `verifyIdentity`, never the membership-requiring `verify`. Dev auth is a
 * forgeable display name, so in dev mode `/me` reports the demo workspace and every write is
 * refused: organisations exist only for verified accounts.
 */
export function registerAccountRoutes(app: Application, deps: Deps, limiter: UserRateLimiter): void {
  const verified = deps.env.AUTH_MODE === "supabase";

  const fail = (res: Response, status: number, error: string, message: string) =>
    void res.status(status).json({ error, message });

  const identify = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!deps.auth.verifyIdentity) throw new UnauthorizedError("identity verification unavailable");
      (req as IdentityRequest).identity = await deps.auth.verifyIdentity(bearer(req));
    } catch {
      return fail(res, 401, "unauthorized", "Sign in required.");
    }
    const verdict = limiter.check((req as IdentityRequest).identity.userId);
    if (!verdict.allowed) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil(verdict.retryAfterMs / 1000))));
      return fail(res, 429, "rate_limited", "Too many requests. Try again shortly.");
    }
    next();
  };

  /** Every write: verified accounts only, with a store configured. */
  const writable = (_req: Request, res: Response, next: NextFunction): void => {
    if (!verified) return fail(res, 403, "accounts_disabled", "Organisations need a verified account sign-in.");
    if (!deps.accounts) return fail(res, 503, "accounts_unavailable", "Accounts are unavailable right now.");
    next();
  };

  /** Parses the body, runs the handler, validates its answer, and maps store refusals. */
  function handler<In, Out>(
    input: Schema<In> | null,
    output: Schema<Out>,
    run: (identity: AuthIdentity, body: In, res: Response, req: Request) => Promise<Out>,
    invalidMessage = "Check the details and try again.",
  ) {
    return (req: Request, res: Response): void => {
      void (async () => {
        let body = undefined as In;
        if (input) {
          const parsed = input.safeParse(req.body);
          if (!parsed.success) return fail(res, 400, "invalid_request", invalidMessage);
          body = parsed.data;
        }
        try {
          const result = output.parse(await run((req as IdentityRequest).identity, body, res, req));
          if (!res.headersSent) res.json(result);
        } catch (error) {
          if (error instanceof AccountError) return fail(res, error.status, error.code, error.message);
          console.error(`[accounts] ${req.method} ${req.path} failed: ${error instanceof Error ? error.name : "unknown"}`);
          if (!res.headersSent) fail(res, 500, "internal", "Something went wrong. Please try again.");
        }
      })();
    };
  }

  app.get(
    "/me",
    identify,
    handler(null, Me, async (identity, _body, _res, req) => {
      if (!verified) {
        const claims = await deps.auth.verify(bearer(req));
        return {
          userId: claims.userId,
          displayName: claims.name,
          workspace: { id: claims.workspaceId, name: WORKSPACE_NAME, role: "member" },
        };
      }
      if (!deps.accounts) throw new AccountError(404, "no_workspace", "Accounts are unavailable right now.");
      return deps.accounts.me(identity);
    }),
  );

  app.post(
    "/workspaces",
    identify,
    writable,
    handler(CreateWorkspaceRequest, Me, async (identity, body, res) => {
      const { me, created } = await deps.accounts!.createWorkspace(identity, body);
      res.status(created ? 201 : 200);
      return me;
    }, "Enter your name and your organisation's name."),
  );

  app.patch(
    "/me",
    identify,
    writable,
    handler(RenameMeRequest, Me, (identity, body) => deps.accounts!.renameMe(identity, body.displayName), "Enter your name."),
  );

  app.patch(
    "/workspace",
    identify,
    writable,
    handler(RenameWorkspaceRequest, WorkspaceSummary, (identity, body) =>
      deps.accounts!.renameWorkspace(identity.userId, body.name),
    ),
  );

  app.get(
    "/workspace/team",
    identify,
    writable,
    handler(null, Team, (identity) => deps.accounts!.team(identity.userId)),
  );

  app.post(
    "/workspace/invites",
    identify,
    writable,
    handler(InviteRequest, InviteCreated, async (identity, body, res) => {
      const token = randomBytes(32).toString("base64url");
      const { expiresAt } = await deps.accounts!.issueInvite(identity.userId, body.email, inviteDigest(token));
      res.status(201).set("Cache-Control", "no-store");
      return { token, expiresAt };
    }, "Enter a valid email address."),
  );

  app.post(
    "/invites/accept",
    identify,
    writable,
    handler(AcceptInviteRequest, Me, (identity, body) =>
      deps.accounts!.acceptInvite(identity, inviteDigest(body.token), body.displayName),
    "Check your invitation link and your name."),
  );
}
