import type postgres from "postgres";

/**
 * The brain and the search index are both rebuilt from an office's records. Two rules keep that
 * cheap and correct (docs/rethink/REVIEW.md R2): nothing is rebuilt when nothing changed, which
 * costs one small read, and only one rebuild of an office runs at a time, with callers who arrive
 * during it waiting for a fresh one after it. `of` says which office a call is for.
 */
export function oneAtATime<A extends unknown[], T>(work: (...args: A) => Promise<T>, of: (...args: A) => string = () => ""): (...args: A) => Promise<T> {
  const running = new Map<string, Promise<T>>();
  const next = new Map<string, Promise<T>>();
  const start = (key: string, args: A): Promise<T> => {
    const run = work(...args).finally(() => { if (running.get(key) === run) running.delete(key); });
    running.set(key, run);
    return run;
  };
  return (...args) => {
    const key = of(...args);
    const now = running.get(key);
    if (!now) return start(key, args);
    const waiting = next.get(key) ?? now.then(() => undefined, () => undefined).then(() => {
      next.delete(key);
      return start(key, args);
    });
    next.set(key, waiting);
    return waiting;
  };
}

/** What an office's records (and its brain) are now: counters the database moves with every change. */
export async function versions(sql: postgres.Sql, office: string): Promise<Record<"records" | "brain", string>> {
  const rows = await sql`select name, v::text from public.data_versions where office_id = ${office}`;
  const of = (name: string) => String(rows.find((r) => r.name === name)?.v ?? "0");
  return { records: of("records"), brain: of("brain") };
}

export async function markOf(sql: postgres.Sql, office: string, name: string): Promise<string | null> {
  const [row] = await sql`select mark from public.sync_marks where office_id = ${office} and name = ${name}`;
  return (row?.mark as string | undefined) ?? null;
}

export async function setMark(sql: postgres.Sql | postgres.TransactionSql, office: string, name: string, mark: string): Promise<void> {
  await sql`insert into public.sync_marks (office_id, name, mark) values (${office}, ${name}, ${mark}) on conflict (office_id, name) do update set mark = excluded.mark`;
}

/** Rows in batches, for writes that send them as one JSON parameter. */
export function batches<T>(rows: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

export function groupBy<T>(rows: Iterable<T>, key: (row: T) => string | null | undefined): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!k) continue;
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}

/** At most `max` characters, cut at a word, with "…" when something was cut. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > max / 2 ? space : max - 1).trimEnd()}…`;
}
