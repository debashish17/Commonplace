import type postgres from "postgres";

/**
 * Run read-only queries as a signed-in person, so row-level security decides what they see
 * exactly as it does for their browser (M6: retrieval for "ask the office" never sees more).
 */
/** `write`: the agent proposing a change as the person (M8); still only through their own rights. */
export async function asPerson<T>(sql: postgres.Sql, personId: string, run: (tx: postgres.TransactionSql) => Promise<T>, write = false): Promise<T> {
  return (await sql.begin(write ? "read write" : "read only", async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: personId, role: "authenticated" })}, true)`;
    await tx`set local role authenticated`;
    return run(tx);
  })) as T;
}
