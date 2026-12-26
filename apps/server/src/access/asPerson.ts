import { AsyncLocalStorage } from "node:async_hooks";
import type postgres from "postgres";

/**
 * M12: a request that came through a connector (Claude, ChatGPT) carries its OAuth client id, and
 * every query it makes says so to the database, whose rules then hold for it (migration
 * 20261227000000_connectors.sql): nobody is an admin there, nobody makes important changes.
 * Kept per request, so that Ada's own code needs no change to be run for one.
 */
export const viaConnector = new AsyncLocalStorage<string>();

/**
 * Run read-only queries as a signed-in person, so row-level security decides what they see
 * exactly as it does for their browser (M6: retrieval for "ask the office" never sees more).
 */
/** `write`: the agent proposing a change as the person (M8); still only through their own rights. */
export async function asPerson<T>(sql: postgres.Sql, personId: string, run: (tx: postgres.TransactionSql) => Promise<T>, write = false): Promise<T> {
  const via = viaConnector.getStore();
  const claims = { sub: personId, role: "authenticated", ...(via && { client_id: via }) };
  return (await sql.begin(write ? "read write" : "read only", async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`;
    await tx`set local role authenticated`;
    return run(tx);
  })) as T;
}
