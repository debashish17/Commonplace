/**
 * Days as the office lives them. A due date is a plain day (YYYY-MM-DD) with no time zone; "today"
 * and the day something happened depend on where the office is, so both name the zone they mean.
 */

/**
 * Formatters, kept: making one takes a third of a millisecond. Writing out a year of records made
 * three for each line, which stopped the server, and everybody walking in it, for a second.
 */
const daysIn = new Map<string, Intl.DateTimeFormat>();
const inWords = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The day it is in `zone` at `at`, as YYYY-MM-DD. */
export function dayIn(zone: string, at: Date = new Date()): string {
  let format = daysIn.get(zone);
  if (!format) daysIn.set(zone, (format = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" })));
  const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** True for a day that exists: 2027-02-28, not 2027-02-30 or "soon". */
export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** `days` later (or earlier, when negative). */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "29 Jan 2027", the way records are written out for people and for the model. */
export function longDay(day: string): string {
  return inWords.format(new Date(`${day}T00:00:00Z`));
}
