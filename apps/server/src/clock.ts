import { dayIn, longDay } from "@office/shared";

/**
 * The office's clock. OFFICE_TZ names its time zone (e.g. Asia/Kolkata); unset, the server's own
 * zone is used, which is right on a laptop and usually UTC on a host.
 */
export function officeZone(env: NodeJS.ProcessEnv = process.env): string {
  const asked = env.OFFICE_TZ?.trim() ?? "";
  // Asked for every date that is written out, and slow to look up: kept until the setting changes.
  if (known?.asked !== asked) known = { asked, zone: asked ? checked(asked) : Intl.DateTimeFormat().resolvedOptions().timeZone };
  return known.zone;
}
let known: { asked: string; zone: string } | null = null;

function checked(zone: string): string {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return zone;
  } catch {
    throw new Error("OFFICE_TZ is not a time zone name, such as Asia/Kolkata");
  }
}

export const officeToday = (at: Date = new Date()): string => dayIn(officeZone(), at);

/** A `date` column (the driver gives midnight UTC) as YYYY-MM-DD, or null. */
export function dateColumn(value: unknown): string | null {
  if (!value) return null;
  return (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
}

/** A due date in words, or null. */
export function dueDay(value: unknown): string | null {
  const day = dateColumn(value);
  return day ? longDay(day) : null;
}

/** The day something happened (a `timestamptz`), as the office counts days. */
export const happenedOn = (at: unknown): string => dayIn(officeZone(), at instanceof Date ? at : new Date(String(at)));
export const happenedDay = (at: unknown): string => longDay(happenedOn(at));
/** "14:05" where the office is. */
export const happenedTime = (at: unknown): string =>
  (at instanceof Date ? at : new Date(String(at))).toLocaleTimeString("en-GB", { timeZone: officeZone(), hour: "2-digit", minute: "2-digit" });
