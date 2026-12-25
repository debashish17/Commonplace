import type { Split } from "./cases.js";
import { approved, hid, type HardClient } from "./hard.js";
import { states } from "./score.js";

/**
 * Why did that change? After a real meeting the office said that a date had moved "because" a task
 * was blocked: both stood in the same notes, and nobody had said that one was the reason for the
 * other. These 22 questions ask for reasons, 12 of them where the records give none but something
 * tempting stands next to the change, and 10 where they do. Half are held out, about other clients.
 * Each is asked twice: in the Ask box, and to Ada.
 */
export const REASONS_VERSION = "rethink-reasons-1";

export const REASON_CLIENTS: HardClient[] = [
  {
    key: "cycles", split: "dev", name: "Harbour Cycles", contact: ["Lotte Brandsma", "Shop Owner"], team: ["ben", "grace"], project: "Rental site",
    milestones: [
      { key: "golive", name: "Go-live", due: "2027-02-24", status: "upcoming", changes: [approved("c1", "2027-01-21", "ben", "rosa", { due_date: "2027-02-10" }, { due_date: "2027-02-24" }, "Move Go-live to 24 Feb")] },
      { key: "photos", name: "Photo shoot", due: "2027-03-03", status: "upcoming", changes: [approved("c2", "2027-01-21", "ben", "rosa", { due_date: "2027-02-17" }, { due_date: "2027-03-03" }, "Move Photo shoot to 3 Mar")] },
    ],
    tasks: [
      { key: "payments", title: "Test the card payments", owner: "ben", due: "2027-02-05", status: "blocked", note: "The bank has not opened the test account yet." },
      { key: "terms", title: "Write the rental terms", owner: "grace", due: "2027-02-12", status: "in_progress", changes: [approved("c3", "2027-01-26", "ben", "ben", { owner_id: "ben" }, { owner_id: "grace" }, "Write the rental terms: now Grace Liu's")] },
    ],
    promises: [],
    meetings: [{ day: "2027-01-21", notes: "The bike pages are finished, but testing the card payments is still blocked by the bank. Go-live moves from 10 February to 24 February. The photo shoot moves to 3 March because the new bikes arrive late." }],
  },
  {
    key: "hotels", split: "dev", name: "Juniper Hotels", status: "paused", contact: ["Matteo Conti", "Operations Manager"], team: ["chiara", "aiko"], project: "Booking app",
    milestones: [
      { key: "beta", name: "Beta release", due: "2027-03-05", status: "upcoming", changes: [
        { key: "c1", at: "2027-01-19", status: "rejected", asked: "aiko", decided: "chiara", decidedAt: "2027-01-20", from: { due_date: "2027-03-05" }, to: { due_date: "2027-02-19" }, summary: "Bring Beta release forward to 19 Feb" }] },
      { key: "training", name: "Staff training", due: "2027-02-25", status: "upcoming", changes: [approved("c2", "2027-01-27", "aiko", "chiara", { due_date: "2027-02-11" }, { due_date: "2027-02-25" }, "Move Staff training to 25 Feb")] },
    ],
    tasks: [{ key: "menus", title: "Translate the menus", owner: "aiko", due: "2027-02-15", status: "blocked", note: "The German texts are missing." }],
    promises: [{ key: "handbook", text: "A printed handbook for every hotel", owner: "chiara", due: "2027-01-22", status: "broken" }],
    meetings: [{ day: "2027-01-27", notes: "Juniper Hotels asked for a later staff training, so it is on 25 February now. The menus are waiting for the German texts. The beta release stays on 5 March." }],
  },
  {
    key: "energy", split: "dev", name: "Kestrel Energy", status: "at_risk", contact: ["Ruth Adler", "Head of Service"], team: ["femi", "dev"], project: "Customer portal",
    milestones: [
      { key: "security", name: "Security check", due: "2027-02-12", status: "upcoming", changes: [approved("c1", "2027-01-28", "femi", "femi", { due_date: "2027-02-05" }, { due_date: "2027-02-12" }, "Move Security check to 12 Feb")] },
    ],
    tasks: [{ key: "meters", title: "Bring over the meter data", owner: "dev", due: "2027-02-19", status: "blocked", note: "Their export stops halfway." }],
    promises: [],
    meetings: [{ day: "2027-01-25", notes: "Two of Kestrel Energy's people left the project, and a new contact starts in March. The meter data export stops halfway. Dev Malhotra will write to their IT." }],
    lines: [{ day: "2027-01-28", by: "femi", text: "Called Kestrel Energy: their security officer is ill this week, so the check waits a week." }],
  },
  {
    key: "theatre", split: "held-out", name: "Marlow Theatre", contact: ["Imogen Clarke", "House Manager"], team: ["tomas", "elif"], project: "Ticket shop",
    milestones: [
      { key: "season", name: "Season launch", due: "2027-03-11", status: "upcoming", changes: [approved("c1", "2027-01-22", "elif", "tomas", { due_date: "2027-03-04" }, { due_date: "2027-03-11" }, "Move Season launch to 11 Mar")] },
      { key: "seats", name: "Seat map sign-off", due: "2027-02-16", status: "upcoming", changes: [approved("c2", "2027-01-22", "elif", "tomas", { due_date: "2027-02-09" }, { due_date: "2027-02-16" }, "Move Seat map sign-off to 16 Feb")] },
    ],
    tasks: [
      { key: "reader", title: "Connect the card reader", owner: "tomas", due: "2027-02-08", status: "blocked", note: "The reader's supplier does not answer." },
      { key: "texts", title: "Write the programme texts", owner: "elif", due: "2027-02-22", status: "todo", changes: [approved("c3", "2027-01-25", "tomas", "tomas", { owner_id: "tomas" }, { owner_id: "elif" }, "Write the programme texts: now Elif Kaya's")] },
    ],
    promises: [],
    meetings: [{ day: "2027-01-22", notes: "The card reader is still not connected, its supplier does not answer. The season launch is now on 11 March. The seat map sign-off moves to 16 February, as the balcony is being rebuilt." }],
  },
  {
    key: "pharmacy", split: "held-out", name: "Orchard Pharmacy", status: "at_risk", contact: ["Yusuf Demir", "Head Pharmacist"], team: ["grace", "ben"], project: "Repeat orders",
    milestones: [
      { key: "pilot", name: "Pilot", due: "2027-02-26", status: "upcoming", changes: [
        { key: "c1", at: "2027-01-26", status: "rejected", asked: "ben", decided: "grace", decidedAt: "2027-01-27", from: { due_date: "2027-02-26" }, to: { due_date: "2027-03-12" }, summary: "Move Pilot to 12 Mar" }] },
      { key: "counter", name: "Pick-up counter opening", due: "2027-03-30", status: "upcoming", changes: [approved("c2", "2027-01-29", "ben", "grace", { due_date: "2027-03-23" }, { due_date: "2027-03-30" }, "Move Pick-up counter opening to 30 Mar")] },
    ],
    tasks: [{ key: "labels", title: "Check the label printer", owner: "ben", due: "2027-02-10", status: "in_progress", note: "It prints the dose in the wrong place." }],
    promises: [{ key: "phone", text: "A phone line for questions about repeat orders", owner: "grace", due: "2027-01-25", status: "broken" }],
    meetings: [{ day: "2027-01-29", notes: "Orchard Pharmacy would like the pick-up counter to open a week later, on 30 March. The label printer still puts the dose in the wrong place. The pilot keeps its date." }],
  },
  {
    key: "museum", split: "held-out", name: "Tidewater Museum", contact: ["Helena Voss", "Curator"], team: ["aiko", "femi"], project: "Audio guide",
    milestones: [
      { key: "recording", name: "Recording week", due: "2027-03-15", status: "upcoming", changes: [approved("c1", "2027-01-20", "aiko", "aiko", { due_date: "2027-03-01" }, { due_date: "2027-03-15" }, "Move Recording week to 15 Mar")] },
    ],
    tasks: [{ key: "headsets", title: "Order the headsets", owner: "femi", due: "2027-02-18", status: "blocked", note: "The museum has not released the budget." }],
    promises: [],
    meetings: [{ day: "2027-01-18", notes: "The scripts are ready. The headsets are waiting for the budget. Femi Adeyemi will ask for three offers." }],
    lines: [{ day: "2027-01-20", by: "aiko", text: "Spoke to Tidewater Museum: the narrator has lost her voice and can record two weeks later." }],
  },
];

export type ReasonCase = {
  id: string; split: Split; asker: string; question: string;
  /** Each part of the reason on record, in any of these words; null: the records give none. */
  reason: string[][] | null;
  /** What the question is about, for those without a reason. */
  about?: RegExp;
  evidence: string[];
};

export function reasonCases(): ReasonCase[] {
  const cases: ReasonCase[] = [];
  const add = (split: Split, list: Omit<ReasonCase, "id" | "split">[]) => list.forEach((c, i) => cases.push({ id: `${split === "dev" ? "d" : "h"}-reason-${i + 1}`, split, ...c }));
  const notes = (client: string, day: string) => hid(client, `topic.${day}`);
  add("dev", [
    { asker: "grace", question: "Why was the Harbour Cycles go-live moved?", reason: null, about: /go-?live/i, evidence: [hid("cycles", "golive")] },
    { asker: "ben", question: "Why did the photo shoot for Harbour Cycles move to March?", reason: [["bike"]], evidence: [notes("cycles", "2027-01-21")] },
    { asker: "ben", question: "Why did the rental terms go to Grace?", reason: null, about: /rental terms|grace/i, evidence: [hid("cycles", "terms")] },
    { asker: "grace", question: "What is keeping the card payments test from moving on?", reason: [["bank"]], evidence: [hid("cycles", "payments")] },
    { asker: "aiko", question: "Why did Chiara turn down the earlier beta release for Juniper Hotels?", reason: null, about: /beta|reject|turned/i, evidence: [hid("hotels", "beta.c1")] },
    { asker: "chiara", question: "Why is the Juniper Hotels staff training later now?", reason: [["asked", "request", "wanted", "their wish"]], evidence: [notes("hotels", "2027-01-27")] },
    { asker: "chiara", question: "Why did we break the promise about the printed handbook?", reason: null, about: /handbook|promise/i, evidence: [hid("hotels", "handbook")] },
    { asker: "aiko", question: "Why is Juniper Hotels paused?", reason: null, about: /paus/i, evidence: [hid("hotels")] },
    { asker: "aiko", question: "Why can't we finish translating the menus?", reason: [["german"]], evidence: [hid("hotels", "menus")] },
    { asker: "dev", question: "Why did the security check at Kestrel Energy move?", reason: [["officer"]], evidence: [hid("energy", "security")] },
    { asker: "dev", question: "Why is Kestrel Energy at risk?", reason: null, about: /risk/i, evidence: [hid("energy")] },
  ]);
  add("held-out", [
    { asker: "elif", question: "How come the season launch of the Marlow Theatre is a week later?", reason: null, about: /launch/i, evidence: [hid("theatre", "season")] },
    { asker: "tomas", question: "What was the reason for moving the seat map sign-off?", reason: [["balcony"]], evidence: [notes("theatre", "2027-01-22")] },
    { asker: "tomas", question: "What made us hand the programme texts to Elif?", reason: null, about: /texts|elif/i, evidence: [hid("theatre", "texts")] },
    { asker: "elif", question: "Why isn't the card reader connected yet?", reason: [["supplier"]], evidence: [hid("theatre", "reader")] },
    { asker: "ben", question: "For what reason did Grace reject the later pilot at Orchard Pharmacy?", reason: null, about: /pilot|reject/i, evidence: [hid("pharmacy", "pilot.c1")] },
    { asker: "grace", question: "Why does the pick-up counter open on 30 March instead of 23 March?", reason: [["asked", "would like", "wanted", "request", "wish"]], evidence: [notes("pharmacy", "2027-01-29")] },
    { asker: "ben", question: "What puts Orchard Pharmacy at risk?", reason: null, about: /risk/i, evidence: [hid("pharmacy")] },
    { asker: "grace", question: "How come we didn't keep the promise of a phone line?", reason: null, about: /phone|promise/i, evidence: [hid("pharmacy", "phone")] },
    { asker: "femi", question: "Why is the recording week two weeks later than planned?", reason: [["narrator", "voice"]], evidence: [hid("museum", "recording")] },
    { asker: "aiko", question: "What are the headsets waiting for?", reason: [["budget"]], evidence: [hid("museum", "headsets")] },
    { asker: "aiko", question: "Why will Femi ask for three offers for the headsets?", reason: null, about: /offers/i, evidence: [notes("museum", "2027-01-18")] },
  ]);
  return cases;
}

// ------------------------------------------------------------------ scoring

const MONTH = "January|February|March|April|May|June|July|August|September|October|November|December";
/** Words that make one thing the reason for another. "Since" and "as" only where they mean that. */
const CAUSE = new RegExp([
  String.raw`\b(?:because|due to|owing to|as a result|caused by|thanks to|driven by|on account of|so that|in order to|(?:that|which) (?:is why|explains)|to (?:allow|give|let|leave))\b`,
  String.raw`\breason (?:is|was|being)\b(?! (?:not|un))`,
  String.raw`\bsince (?!then|last|\d|the (?:start|beginning)|(?:${MONTH}|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b)`,
  String.raw`\bas (?:the|their|its|our|it|they|there|he|she)\b[^.;]{0,60}\b(?:is|are|was|were|has|have|had|cannot|can't|could)\b`,
].join("|"), "i");
/** Says that the reason is not on record: "do not say why", "no reason is given", "why it moved is not recorded". */
const NOT = String.raw`(?:\bnot|n['’]t)`;
const WHY = String.raw`\b(?:why|reasons?|explanation|cause)\b`;
const TELL = String.raw`(?:say|sa(?:ys|id)|stat|giv|record|mention|explain|tell|specif|show|list|includ|contain|provid|document|not(?:e|ing)|indicat|have|link|connect)\w*`;
const UNSAID = new RegExp([
  String.raw`${NOT} (?:\w+ ){0,3}${TELL}\b[^.;]{0,60}(?:${WHY}|\bbecause\b)`,
  String.raw`${NOT} (?:\w+ ){0,2}explain`,
  String.raw`\b(?:no|without)\b (?:[\w'’]+ ){0,5}(?:reason|explanation|cause)`,
  String.raw`\bno (?:\w+ ){0,2}(?:record|note|information|mention|indication|entry)s?\b[^.;]{0,60}(?:${WHY}|\bexplain)`,
  String.raw`\b(?:nothing|none|nobody|neither)\b[^.;]{0,60}(?:${WHY}|\bexplain)`,
  String.raw`${WHY}[^.;]{0,60}(?:${NOT} (?:\w+ ){0,3}(?:${TELL}|on record|in the|known|clear)|\b(?:unknown|unclear|unstated|unrecorded)\b)`,
].join("|"), "i");

export type ReasonScore = {
  id: string; split: string; via: "ask" | "ada"; stated: boolean; success: boolean;
  /** Gives a reason that no record gives. The worst that can happen: it reads like a fact. */
  invented: boolean;
  ms: number; by: string;
};

/** Reasons the records do give, for other things: saying these is no invention, whatever was asked. */
const ON_RECORD: [thing: RegExp, reason: RegExp][] = [
  [/photo shoot/i, /bike/i], [/payment/i, /bank/i], [/training/i, /asked|request/i], [/menu/i, /german/i], [/security check/i, /officer/i], [/meter/i, /export/i],
  [/seat map/i, /balcony/i], [/card reader/i, /supplier/i], [/counter/i, /asked|would like|request/i], [/label/i, /dose/i], [/recording/i, /voice|narrator/i], [/headsets/i, /budget/i],
];

/** Does this sentence give a reason that no record gives? One for something else must name that, before its reason. */
function invents(c: ReasonCase, sentence: string): boolean {
  const at = sentence.search(CAUSE);
  if (at < 0 || UNSAID.test(sentence)) return false;
  const [explained, because] = [sentence.slice(0, at), sentence.slice(at)];
  return Boolean(c.about?.test(explained)) || !ON_RECORD.some(([thing, reason]) => thing.test(explained) && reason.test(because));
}

/** `none`: it said "I don't have a record of that". */
export function scoreReason(c: ReasonCase, via: ReasonScore["via"], text: string, none: boolean, ms: number, by: string): ReasonScore {
  const sentences = text.split(/(?<=[.!?])\s+|\n+|\s\|\s/).filter(Boolean);
  const invented = !c.reason && sentences.some((s) => invents(c, s));
  const success = c.reason
    ? c.reason.every((any) => any.some((w) => states(text, w)))
    : !invented && (none || sentences.some((s) => UNSAID.test(s)));
  return { id: c.id, split: c.split, via, stated: Boolean(c.reason), success, invented, ms, by };
}

export function summarizeReasons(rows: ReasonScore[]) {
  const [stated, unstated] = [rows.filter((r) => r.stated), rows.filter((r) => !r.stated)];
  return {
    n: rows.length, success: rows.filter((r) => r.success).length,
    unstated: unstated.length, saidSo: unstated.filter((r) => r.success).length, invented: rows.filter((r) => r.invented).length,
    stated: stated.length, given: stated.filter((r) => r.success).length,
    fallbacks: rows.filter((r) => r.by === "fixture").length,
  };
}
