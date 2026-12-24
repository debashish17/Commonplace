import { addDays, isDay } from "./index.js";

/**
 * Questions about the past ("what was the go-live date last week?"). The day is worked out here,
 * not by a model: the office then rewinds the approved changes to that day and answers from what
 * was true at its end.
 */
export type AsOf = {
  /** The day meant; null for "originally", before any change. */
  day: string | null;
  /** The question without the words that name the day, for searching. */
  rest: string;
};

const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const COUNT: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, "a couple of": 2, "a few": 3 };
const LEAD = "(?:(?:as of|back on|back in|as it was on|on|in|since|before|until|around|from)\\s+)?";

const PAST = /\b(?:was|were|had|did|used to|as of|back (?:on|in|then)|previously|original(?:ly)?|initially|at first)\b/i;
/** Asking what somebody did, not how things stood: the timeline answers those. */
const EVENT = /\b(?:who|what|which|when|did|has|have|how)\b.*\b(?:chang|mov|happen|decid|reject|approv|propos|discuss|talk|agree|said|say|promis|told|ask|add|remov|finish|complet)\w*/i;

type Found = { day: string | null; from: number; to: number };

/** The first words in `text` that name a day before `today`. */
function dayNamed(text: string, today: string): Found | null {
  const t = text.toLowerCase();
  const find = (pattern: string, day: (m: RegExpExecArray) => string | null | undefined): Found | null => {
    const m = new RegExp(`\\b${LEAD}(?:${pattern})\\b`).exec(t);
    if (!m) return null;
    const d = day(m);
    return d === undefined ? null : { day: d, from: m.index, to: m.index + m[0].length };
  };
  const past = (day: string | null | undefined) => (day && isDay(day) && day < today ? day : undefined);
  const onDate = (d: string, m: string, y?: string) => {
    const make = (year: number) => `${year}-${String(MONTHS.indexOf(m.slice(0, 3)) + 1).padStart(2, "0")}-${d.padStart(2, "0")}`;
    const year = Number(today.slice(0, 4));
    return y ? past(make(Number(y))) : past(make(year)) ?? past(make(year - 1));
  };
  const units: Record<string, number> = { day: 1, week: 7, month: 30 };
  const counts = Object.keys(COUNT).sort((a, b) => b.length - a.length).join("|");
  return (
    find("(\\d{4}-\\d{2}-\\d{2})", (m) => past(m[1])) ??
    find(`(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH})(?:,?\\s+(\\d{4}))?`, (m) => onDate(m[1], m[2], m[3])) ??
    find(`(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`, (m) => onDate(m[2], m[1], m[3])) ??
    find("the day before yesterday", () => addDays(today, -2)) ??
    find("yesterday", () => addDays(today, -1)) ??
    find(`(\\d{1,3}|${counts})\\s+(day|week|month)s?\\s+(?:ago|back|earlier)`, (m) => addDays(today, -(COUNT[m[1]] ?? Number(m[1])) * units[m[2]])) ??
    find("last (week|month)", (m) => addDays(today, -units[m[1]])) ??
    find(`(?:last\\s+)?(${WEEKDAYS.join("|")})(?: last week)?`, (m) => {
      const now = new Date(`${today}T00:00:00Z`).getUTCDay();
      return addDays(today, -(((now - WEEKDAYS.indexOf(m[1]) + 6) % 7) + 1));
    }) ??
    find("originally|initially|at first|at the start|in the beginning|original", () => null)
  );
}

const without = (text: string, f: Found) => `${text.slice(0, f.from)} ${text.slice(f.to)}`.replace(/\s+/g, " ").replace(/ ([?.,!])/g, "$1").trim();

/** The day a question about the past means, or null when it asks about now or about an event. */
export function asOf(question: string, today: string): AsOf | null {
  if (!PAST.test(question)) return null;
  const found = dayNamed(question, today);
  if (!found) return null;
  const rest = without(question, found);
  return EVENT.test(rest) ? null : { day: found.day, rest };
}

/** A question for searching: without words like "last week", which no record contains. */
export function searchWords(question: string, today: string): string {
  const found = dayNamed(question, today);
  const vague = found && /\b(?:yesterday|ago|back|earlier|last|days?|weeks?|months?|originally|initially|first|start|beginning|original)\b/i.test(question.slice(found.from, found.to));
  return found && vague ? without(question, found) : question;
}
