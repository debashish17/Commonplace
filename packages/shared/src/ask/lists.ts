import { addDays, isDay, longDay } from "../time/index.js";

/**
 * Questions that ask for a list: "what is blocked at Delta?", "what is due this week?", "which
 * clients does Theo lead?". Search finds the records that read most like a question; a list needs
 * every record that fits, or it misleads. This reads what fits out of the question, without a
 * model; the server then looks it up as the asker (apps/server/src/ask/lists.ts). Null when the
 * question is about one thing, or names something nobody knows: search answers those.
 */
export type ListKind = "client" | "project" | "milestone" | "task" | "promise" | "change" | "event";
export type Known = {
  people: { id: string; name: string }[];
  clients: { id: string; name: string }[];
  projects: { id: string; name: string; clientId: string }[];
};
export type ListAsked = {
  kinds: ListKind[];
  /** The states that fit, by kind; a kind left out fits in any state. */
  states: Partial<Record<ListKind, string[]>>;
  /** Due (an event: happened) between these days, both included; null is open-ended. */
  from: string | null;
  to: string | null;
  /** Whose tasks and promises, whose clients, whose doing. */
  owner: string | null;
  /** Only clients they lead. */
  leads: boolean;
  clients: string[];
  projects: string[];
  /** What is looked up, in words, for the person and the model. */
  words: string;
};

const OPEN: ListAsked["states"] = { task: ["todo", "in_progress", "blocked"], milestone: ["upcoming"], promise: ["open"] };
const PLURAL: Record<ListKind, string> = { client: "clients", project: "projects", milestone: "milestones", task: "tasks", promise: "promises", change: "proposed changes", event: "changes and meetings" };

/** Everyday words that also start names ("Next Retail"): alone they do not name anybody. */
const PLAIN = new Set("the a an our my your new next last first open all one two three late due active current work project client task team big blue red green good best city global general digital studio media group".split(" "));
/** What may follow "for" or "at" without being a name. */
const COMMON = new Set("the a an our us we my me mine all any each every this that these those next last coming now today tomorrow yesterday week weeks month months day days end start moment team teams office everyone everybody anyone anybody somebody someone client clients customer customers project projects account accounts task tasks milestone milestones promise promises deadline deadlines date dates approval approvals approve me both which what whom monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec now time review risk hold progress it them him her work".split(" "));

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const COUNT: Record<string, number> = { a: 1, one: 1, two: 2, couple: 2, "couple of": 2, three: 3, few: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const NUMBER = `(?:a )?(\\d{1,3}|${Object.keys(COUNT).sort((a, b) => b.length - a.length).join("|")})`;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
const monthOf = (day: string, plus = 0): { from: string; to: string } => {
  const [y, m] = [Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + plus];
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(new Date(Date.UTC(y, m, 1))), to: iso(new Date(Date.UTC(y, m + 1, 0))) };
};

/** Names in the question: whole ones first, then a first word nobody would write otherwise. */
function take<T extends { id: string; name: string }>(text: string, items: readonly T[], capital: boolean): { found: T[]; rest: string } {
  const found = new Set<T>();
  let rest = text;
  const cut = (pattern: RegExp, item: T) => {
    if (!pattern.test(rest)) return false;
    found.add(item);
    return true;
  };
  for (const item of [...items].sort((a, b) => b.name.length - a.name.length)) {
    const whole = new RegExp(`(?<![\\w-])${escape(item.name)}(?:['’]s?)?(?![\\w-])`, "gi");
    const same = items.filter((x) => x.name.toLowerCase() === item.name.toLowerCase());
    if (cut(whole, item)) {
      for (const s of same) found.add(s);
      rest = rest.replace(whole, " § ");
    }
  }
  const firsts = new Map<string, T[]>();
  for (const item of items) {
    const first = item.name.split(/\s+/)[0];
    if (first.length >= 3 && first !== item.name && !PLAIN.has(first.toLowerCase())) firsts.set(first, [...(firsts.get(first) ?? []), item]);
  }
  for (const [first, those] of firsts) {
    const alone = new RegExp(`(?<![\\w-])${escape(first)}(?:['’]s?)?(?![\\w-])`, capital ? "g" : "gi");
    if (!alone.test(rest)) continue;
    for (const item of those) found.add(item);
    rest = rest.replace(alone, " § ");
  }
  return { found: [...found], rest };
}

type Window = { from: string | null; to: string | null };

/** A day named as "5 Feb", "February 5", "2027-02-05" or a weekday, on or after today. */
function dayAhead(t: string, today: string): string | null {
  const make = (m: string, d: string) => {
    const on = (y: number) => `${y}-${String(MONTHS.indexOf(m.slice(0, 3)) + 1).padStart(2, "0")}-${d.padStart(2, "0")}`;
    const year = Number(today.slice(0, 4));
    const day = on(year) >= today ? on(year) : on(year + 1);
    return isDay(day) ? day : null;
  };
  const iso = /^(\d{4}-\d{2}-\d{2})\b/.exec(t);
  if (iso) return isDay(iso[1]) ? iso[1] : null;
  const dm = new RegExp(`^(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTH})\\b`).exec(t);
  if (dm) return make(dm[2], dm[1]);
  const md = new RegExp(`^(${MONTH}) (\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(t);
  if (md) return make(md[1], md[2]);
  const wd = new RegExp(`^(?:this |next )?(${DAYS.join("|")})\\b`).exec(t);
  return wd ? addDays(today, (DAYS.indexOf(wd[1]) - weekday(today) + 7) % 7) : null;
}

/** When something is due: "this week", "in the next ten days", "by Friday", "in March". */
function dueWhen(t: string, today: string): Window | null {
  const monday = addDays(today, -weekday(today));
  if (/\btoday\b/.test(t)) return { from: today, to: today };
  if (/\btomorrow\b/.test(t)) return { from: addDays(today, 1), to: addDays(today, 1) };
  const ahead = new RegExp(`\\b(?:next|coming|following|within|in)(?: the)?(?: next| coming)? ${NUMBER} (day|week|month)s?\\b`).exec(t);
  if (ahead) return { from: today, to: addDays(today, (COUNT[ahead[1]] ?? Number(ahead[1])) * { day: 1, week: 7, month: 30 }[ahead[2]]!) };
  if (/\b(?:next|coming) (?:few )?days\b/.test(t)) return { from: today, to: addDays(today, 7) };
  if (/\b(?:next|coming) (?:few )?weeks\b/.test(t)) return { from: today, to: addDays(today, 28) };
  if (/\bnext week\b/.test(t)) return { from: addDays(monday, 7), to: addDays(monday, 13) };
  if (/\bnext month\b/.test(t)) return monthOf(today, 1);
  if (/\b(?:end of the week|weekend)\b/.test(t)) return { from: null, to: addDays(monday, 6) };
  if (/\bend of the month\b/.test(t)) return { from: null, to: monthOf(today).to };
  if (/\bthis week\b/.test(t)) return { from: monday, to: addDays(monday, 6) };
  if (/\bthis month\b/.test(t)) return monthOf(today);
  const by = /\b(by|before|until|till|on) (.*)$/.exec(t);
  const day = by && dayAhead(by[2], today);
  if (by && day) return by[1] === "on" ? { from: day, to: day } : { from: null, to: by[1] === "before" ? addDays(day, -1) : day };
  const inMonth = new RegExp(`\\bin (${MONTH})\\b`).exec(t);
  if (inMonth) return monthOf(today, (MONTHS.indexOf(inMonth[1].slice(0, 3)) - (Number(today.slice(5, 7)) - 1) + 12) % 12);
  if (/\bsoon\b/.test(t)) return { from: today, to: addDays(today, 14) };
  if (/\b(?:next|upcoming|coming up|ahead)\b/.test(t)) return { from: today, to: null };
  return null;
}

/** When something happened: "last week", "since Monday", "in the past ten days", "lately". */
function happenedWhen(t: string, today: string): Window | null {
  const monday = addDays(today, -weekday(today));
  const back = new RegExp(`\\b(?:last|past|previous) ${NUMBER} (day|week|month)s?\\b`).exec(t);
  if (back) return { from: addDays(today, -(COUNT[back[1]] ?? Number(back[1])) * { day: 1, week: 7, month: 30 }[back[2]]!), to: today };
  if (/\btoday\b/.test(t)) return { from: today, to: today };
  if (/\byesterday\b/.test(t)) return { from: addDays(today, -1), to: today };
  if (/\blast week\b/.test(t)) return { from: addDays(monday, -7), to: today };
  if (/\bthis week\b/.test(t)) return { from: monday, to: today };
  if (/\blast month\b/.test(t)) return { from: monthOf(today, -1).from, to: today };
  if (/\bthis month\b/.test(t)) return { from: monthOf(today).from, to: today };
  const since = /\bsince (?:last )?(.*)$/.exec(t);
  if (since) {
    const wd = DAYS.findIndex((d) => since[1].startsWith(d));
    if (wd >= 0) return { from: addDays(today, -((weekday(today) - wd + 7) % 7 || 7)), to: today };
    const day = dayAhead(since[1], today); // the last such day, not the next
    if (day) return { from: day <= today ? day : addDays(day, -365), to: today };
  }
  if (/\b(?:recent(?:ly)?|lately|latest|new|news|so far|going on)\b/.test(t)) return { from: addDays(today, -14), to: today };
  return null;
}

/** "Why", "who", "when" and "is X …" ask about one thing, unless they say "any", "we" or "next". */
const ABOUT_ONE = /^(?:why|where|who|whose|whom|how(?! many)|when(?!.*\b(?:next|upcoming)\b)|(?:is|are|was|were|has|have|does|do|did|will|can|could|should)(?! (?:there|any|anything|something|everything|all|we|i|you|our|my)\b)(?!.*\b(?:any|anything|something|everything)\b))\b/;

export function listAsked(question: string, today: string, me: string | null, known: Known): ListAsked | null {
  // Names first, so that a client called "Open Studio" is not taken for open work.
  const projects = take(question, known.projects, false);
  const clients = take(projects.rest, known.clients, false);
  const people = take(clients.rest, known.people, true);
  const t = people.rest.toLowerCase().replace(/[’]/g, "'").replace(/\bwhat's\b/g, "what is").replace(/[^\w§' -]+/g, " ").replace(/\s+/g, " ").trim();
  if (ABOUT_ONE.test(t.replace(/^(?:(?:and|so|ok|okay|please|hi|hey|ada|now|then) )+/, ""))) return null;
  // A name nobody knows: a client they may not see, or a typo. A list of everything would mislead.
  const strange = [...people.rest.matchAll(/(?<=[\w,§'’] )([A-Z][a-z]\w+)/g)].some((m) => !COMMON.has(m[1].toLowerCase()) && m[1] !== "Ada");
  const placed = [...t.matchAll(/\b(?:at|for|with|about|across|from) ((?:(?:the|our|my|all|any|each|every|this|that|of) )*)([a-z][\w'-]+)/g)].some((m) => !COMMON.has(m[2].replace(/'s$/, "")));
  if (strange || placed || people.found.length > 1) return null;

  const says = (pattern: RegExp) => pattern.test(t);
  const mine = says(/\b(?:my (?:tasks?|to-?dos?|promises|plate|work|week|day|clients?|deadlines|projects)|(?:do|should|must|am|have|did|can) i|i have|i am|i'm|assigned to me|on me)\b/);
  const owner = people.found[0]?.id ?? (mine ? me : null);

  const noun = {
    task: says(/\b(?:tasks?|to-?dos?|tickets?|action items?)\b/), milestone: says(/\b(?:milestones?|deadlines?|key dates|dates)\b/),
    promise: says(/\b(?:promis(?:e|es|ed|ing)|commitments?|committed)\b/), client: says(/\b(?:clients?|customers?|accounts?|engagements?)\b/), project: says(/\bprojects?\b/),
  };
  const several = says(/\b(?:tasks|to-?dos|tickets|action items|milestones|deadlines|dates|promises|commitments|clients|customers|accounts|engagements|projects)\b|\b(?:all|every|each|any)\b/) || (noun.promise && says(/\bwe\b/));
  const waiting = says(/\b(?:waiting (?:for|on) (?:\w+ ){0,3}approv\w*|(?:to|need(?:s|ing)?|awaiting) (?:be )?(?:\w+ )?approv\w*|pending (?:changes?|approvals?|proposals?)|undecided|not (?:yet )?decided|still open for approval)\b/) || t === "what is pending";
  const refused = says(/\b(?:(?:rejected|refused|declined) (?:changes|proposals)|(?:changes|proposals) (?:\w+ ){0,3}(?:reject|refus|declin|turn)\w*)\b/);
  const stuck = says(/\b(?:block(?:ed|ers?|ing|s)|stuck|stalled|h(?:e|o)ld(?:ing|s)? (?:\w+ |§ ){0,4}up|waiting (?:on|for))\b/) && !waiting;
  const late = says(/\b(?:overdue|past due|late|behind|missed)\b/);
  const left = says(/\b(?:open|outstanding|unfinished|remaining|left|to be done|still to|not (?:yet )?(?:done|finished)|still have to|have to do|to do)\b/);
  // "Open and past commitments": both, so no state is left out.
  const both = left && /\b(?:done|finished|completed?|closed|kept|broken|settled|fulfilled)\b|\b(?:past|previous|earlier)\b(?! (?:\d|due|a|one|two|three|few|couple|day|week|month|year))/
    .test(t.replace(/\b(?:not (?:yet )?(?:been )?|to be )(?:done|finished|completed?)\b/g, ""));
  const doing = says(/\b(?:in progress|under ?way|ongoing)\b/);
  const done = !left && says(/\b(?:done|finish(?:ed)?|complete[d]?)\b/);
  const broken = says(/\bbr(?:oke|oken|eak|eaking)\b/);
  const kept = noun.promise && says(/\bke(?:pt|ep)\b/);
  const clientState = says(/\b(?:at risk|in trouble|in danger)\b/) ? "at_risk" : says(/\b(?:paused?|on hold|on pause)\b/) ? "paused"
    : (noun.client || !noun.task) && says(/\b(?:closed|ended|former|no longer)\b/) ? "closed" : noun.client && several && says(/\b(?:active|current)\b/) ? "active" : null;
  const happened = says(/\b(?:happen(?:ed|ing|s)?|chang(?:ed?|es|ing)|new|news|mov(?:ed?|es)|going on|updates?|updated|decid(?:ed?|es)|decisions?|did|was|were)\b/);
  const works = owner !== null && says(/\b(?:work(?:ing|s|ed)? on|doing|do|busy|plate|up to|assigned|responsible|have|has|got|own(?:s|ing)?|tasks?|to-?dos?|day|week)\b/);
  const leads = noun.client && owner !== null && says(/\blead(?:s|ing)?\b/);

  const past = happened && !late && !stuck ? happenedWhen(t, today) : null;
  const due = past ? null : dueWhen(t, today);

  let kinds: ListKind[];
  let states: ListAsked["states"] = {};
  let which = ""; // the state, for `words`
  if (waiting || refused) {
    [kinds, states, which] = [["change"], { change: [waiting ? "pending" : "rejected"] }, waiting ? "waiting for approval" : "rejected"];
  } else if (clientState && (noun.client || !(noun.task || noun.milestone || noun.promise))) {
    [kinds, states, which] = [["client"], { client: [clientState] }, clientState === "at_risk" ? "at risk" : clientState];
  } else if (past && !noun.task && !noun.promise && !noun.milestone) {
    kinds = ["event"];
  } else if (noun.client && (owner || several) && !stuck && !late && !due && !noun.task && !noun.promise && !noun.milestone && (owner === null || leads || works)) {
    if (!owner && !says(/\b(?:all|every|which|list|how many|our)\b/)) return null;
    kinds = ["client"];
  } else {
    const named = (["task", "milestone", "promise"] as const).filter((k) => noun[k]);
    const state = stuck || late || left || doing || done || broken || kept;
    if (!state && !due && !works && !(named.length && several)) {
      if (!(noun.project && several && !named.length)) return null;
      kinds = ["project"];
    } else {
      kinds = broken || kept ? ["promise"] : stuck || doing ? ["task"] : named.length ? named : owner ? ["task", "promise"] : done ? ["task", "milestone"] : ["task", "milestone", "promise"];
      if (both) which = "";
      else if (stuck) [states, which] = [{ task: ["blocked"] }, "blocked"];
      else if (doing) [states, which] = [{ task: ["in_progress"] }, "in progress"];
      else if (broken) [states, which] = [{ promise: ["broken"] }, "broken"];
      else if (kept) [states, which] = [{ promise: ["kept"] }, "kept"];
      else if (done) [states, which] = [{ task: ["done"], milestone: ["done"], promise: ["kept"] }, "done"];
      else if (late || left || due || works) [states, which] = [late ? { ...OPEN, milestone: ["upcoming", "missed"] } : OPEN, late ? "overdue" : "open"];
    }
  }
  const window: Window = past ?? (late ? { from: null, to: addDays(today, -1) } : due ?? { from: null, to: null });
  // One project's tasks and dates; a promise is made to a client.
  const inProjects = kinds.includes("client") ? [] : projects.found.filter((p) => !clients.found.length || clients.found.some((c) => c.id === p.clientId));
  if (inProjects.length && kinds.length > 1) kinds = kinds.filter((k) => k !== "promise");
  states = Object.fromEntries(kinds.flatMap((k) => (states[k] ? [[k, states[k]]] : [])));

  const names = [...new Set((inProjects.length ? inProjects : clients.found).map((x) => x.name))];
  const who = owner ? known.people.find((p) => p.id === owner)?.name : undefined;
  const day = (d: string) => longDay(d);
  const span = window.from && window.to ? (window.from === window.to ? day(window.from) : `${day(window.from)} to ${day(window.to)}`) : window.to ? `by ${day(window.to)}` : window.from ? `from ${day(window.from)} on` : "";
  const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0]);
  const words = [
    list(kinds.map((k) => PLURAL[k])),
    which && which !== "open" ? which : which === "open" ? "still open" : "",
    who ? (kinds[0] === "client" ? `${leads ? "led by" : "with"} ${who}` : kinds[0] === "event" ? `by ${who}` : `of ${who}`) : "",
    names.length ? `for ${list(names)}` : "",
    span && !late ? (kinds[0] === "event" ? span : `due ${span}`) : "",
  ].filter(Boolean).join(", ").replace(/, (still open|blocked|in progress|broken|kept|done|overdue|at risk|paused|closed|active|rejected|waiting)/, " $1");
  return { kinds, states, ...window, owner, leads, clients: clients.found.map((c) => c.id), projects: inProjects.map((p) => p.id), words };
}
