import {
  InviteCreated,
  Me,
  Team,
  WorkspaceSummary,
  type CreateWorkspaceRequest,
} from "@office/shared";
import { ApiError } from "./error.js";

/**
 * The account endpoints (`apps/server/src/accounts/routes.ts`). Each call takes the access
 * token explicitly: the session store owns the token and calls these, so this module stays
 * free of session state. Every answer is parsed with the shared schema; a refusal becomes an
 * `ApiError` carrying the server's message, which is written to be shown to the person.
 */

interface Parser<T> {
  parse(value: unknown): T;
}

function baseUrl(): string {
  return import.meta.env.VITE_SERVER_URL?.trim() || "http://localhost:2567";
}

async function call<T>(token: string, method: string, path: string, schema: Parser<T>, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(baseUrl() + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network", "Could not reach Commonplace. Check your connection and try again.");
  }
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const envelope = (json ?? {}) as { error?: unknown; message?: unknown };
    throw new ApiError(
      response.status,
      typeof envelope.error === "string" ? envelope.error : "error",
      typeof envelope.message === "string" ? envelope.message : "Something went wrong. Please try again.",
    );
  }
  return schema.parse(json);
}

export const accountApi = {
  me: (token: string) => call(token, "GET", "/me", Me),
  createWorkspace: (token: string, input: CreateWorkspaceRequest) =>
    call(token, "POST", "/workspaces", Me, input),
  renameMe: (token: string, displayName: string) => call(token, "PATCH", "/me", Me, { displayName }),
  renameWorkspace: (token: string, name: string) =>
    call(token, "PATCH", "/workspace", WorkspaceSummary, { name }),
  team: (token: string) => call(token, "GET", "/workspace/team", Team),
  invite: (token: string, email: string) => call(token, "POST", "/workspace/invites", InviteCreated, { email }),
  acceptInvite: (token: string, inviteToken: string, displayName: string) =>
    call(token, "POST", "/invites/accept", Me, { token: inviteToken, displayName }),
};

/** The link a teammate opens. The secret rides in the fragment, which browsers never send to a server. */
export function inviteLink(token: string, origin = window.location.origin): string {
  const url = new URL("/invite", origin);
  url.hash = new URLSearchParams({ token }).toString();
  return url.href;
}
