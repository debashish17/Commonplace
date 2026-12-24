import type postgres from "postgres";
import type { AskResponse } from "@office/shared";
import { askOffice, type AskDeps } from "./pipeline.js";

/** An error the /ask route turns into an HTTP status and a short message. */
export class AskError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type AskHandler = (token: string, question: string) => Promise<AskResponse>;

/**
 * /ask for signed-in people: verify the Supabase token, require a person in the office, keep each
 * person to one question every two seconds, then run the pipeline as them. Questions are never logged.
 */
export function askHandler(deps: AskDeps, verify: (token: string) => Promise<{ userId: string }>, sql: postgres.Sql): AskHandler {
  const last = new Map<string, number>();
  return async (token, question) => {
    const who = await verify(token).catch(() => { throw new AskError(401, "sign in to ask"); });
    const [person] = await sql`select id from public.people where id = ${who.userId}`;
    if (!person) throw new AskError(403, "not a member of this office");
    const now = Date.now();
    if (now - (last.get(who.userId) ?? 0) < 2000) throw new AskError(429, "one question at a time");
    last.set(who.userId, now);
    return askOffice(deps, who.userId, question);
  };
}
