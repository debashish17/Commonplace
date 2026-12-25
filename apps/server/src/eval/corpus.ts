import { createHash } from "node:crypto";

/**
 * The evaluation corpus: a synthetic office in the rethink schema, generated deterministically
 * (same seed, same rows, same ids). It follows the V2 evaluation contract (docs/v2, section 5):
 * similar client names, shared project names, private clients, changed owners and dates, blocked
 * work, pending and rejected proposals, and meeting talk that is not a decision.
 */
export const EVAL_TODAY = "2027-02-01";
export const EVAL_VERSION = "rethink-eval-1";

export const evalId = (key: string): string => {
  const h = createHash("sha1").update(`${EVAL_VERSION}:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export type Role = "admin" | "member" | "guest";
export type Person = { key: string; id: string; name: string; email: string; role: Role };
export type Milestone = { key: string; id: string; name: string; due: string; status: "upcoming" | "done" | "missed" };
export type Task = { key: string; id: string; title: string; owner: string; due: string; status: "todo" | "in_progress" | "blocked" | "done"; note: string | null; previousOwner: string | null };
export type Project = { key: string; id: string; name: string; milestones: Milestone[]; tasks: Task[] };
export type Promise_ = { key: string; id: string; text: string; owner: string; due: string; status: "open" | "kept" | "broken" };
export type Line = { key: string; id: string; at: string; text: string; project: string | null };
export type Proposal = { key: string; id: string; milestone: string; date: string; status: "pending" | "rejected"; summary: string };
export type Topic = { key: string; id: string; meetingId: string; at: string; title: string; summary: string };
export type Client = {
  key: string; id: string; name: string; status: "active" | "at_risk" | "paused" | "closed"; private: boolean; contact: { name: string; role: string };
  team: string[]; lead: string; split: "dev" | "held-out"; projects: Project[]; promises: Promise_[]; timeline: Line[]; proposals: Proposal[]; topics: Topic[];
};
export type Corpus = { people: Person[]; clients: Client[] };

// A small deterministic generator (mulberry32).
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2027-03-17" -> "17 Mar 2027", the way the search index writes dates. */
export const human = (iso: string): string => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MON[m - 1]} ${y}`; };
const addDays = (iso: string, n: number): string => { const t = new Date(`${iso}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

const PEOPLE: [string, string, Role][] = [
  ["rosa", "Rosa Lindqvist", "admin"], ["tomas", "Tomas Ferreira", "member"], ["aiko", "Aiko Tanaka", "member"], ["ben", "Ben Okafor", "member"],
  ["chiara", "Chiara Russo", "member"], ["dev", "Dev Malhotra", "member"], ["elif", "Elif Kaya", "member"], ["femi", "Femi Adeyemi", "member"],
  ["grace", "Grace Liu", "member"], ["hugo", "Hugo Martin", "guest"],
];
const CLIENTS: [string, string, Client["status"], boolean, string, string, string[], Client["split"], string[]][] = [
  ["northwind", "Northwind Traders", "active", false, "Paula Grant", "Head of Operations", ["tomas", "ben", "chiara"], "dev", ["Portal rebuild", "Mobile app"]],
  ["northwindlabs", "Northwind Labs", "at_risk", false, "Omar Haddad", "CTO", ["dev", "elif"], "dev", ["Data migration", "Analytics dashboard"]],
  ["copperleaf", "Copperleaf Studio", "active", false, "Ines Moreau", "Creative Director", ["chiara", "grace"], "dev", ["Brand refresh", "Booking site"]],
  ["delta", "Delta Freight", "paused", false, "Karl Jensen", "Logistics Manager", ["ben", "femi"], "dev", ["Tracking API", "Driver app"]],
  ["bluefin", "Bluefin Health", "active", true, "Sara Nilsson", "Chief Medical Officer", ["aiko", "rosa"], "dev", ["Patient portal", "Records migration"]],
  ["foxglove", "Foxglove Retail", "active", false, "Leo Brandt", "E-commerce Lead", ["grace", "tomas", "femi"], "held-out", ["Mobile app", "Loyalty programme"]],
  ["evergreen", "Evergreen Bank", "at_risk", true, "Hannah Weiss", "Chief Risk Officer", ["ben", "rosa"], "held-out", ["Payments integration", "Fraud alerts"]],
  ["granite", "Granite Legal", "closed", false, "Victor Osei", "Managing Partner", ["elif", "dev"], "held-out", ["Document search", "Client intake"]],
];
const MILESTONES = ["Discovery sign-off", "Design freeze", "Beta release", "Go-live"];
const TASKS = [
  "Write the test plan", "Set up staging", "Review the API contract", "Migrate user accounts", "Draft the launch email", "Fix the login timeout",
  "Load-test checkout", "Update the privacy notice", "Train the support team", "Export the legacy reports", "Configure single sign-on", "Tune search ranking",
];
const BLOCKERS = [
  "Waiting on the client's SSO certificate", "Legal has not approved the data-sharing terms", "Vendor API keys not issued yet",
  "Staging server out of disk space", "Designs not signed off by the client", "Payment provider sandbox is down",
];
const PROMISES = [
  "Weekly status report every Friday", "Fix critical bugs within 24 hours", "Send the launch plan", "Deliver training material for their staff",
  "Provide a full data export", "Share the security review", "Keep the old site running until go-live",
];

export function buildCorpus(seed = 20270201): Corpus {
  const r = rng(seed);
  const people: Person[] = PEOPLE.map(([key, name, role]) => ({ key, id: evalId(`person:${key}`), name, email: `${key}@eval.test`, role }));
  const clients: Client[] = CLIENTS.map(([key, name, status, priv, cName, cRole, team, split, projectNames], ci) => {
    const projects: Project[] = projectNames.map((pname, pi) => {
      const pkey = `${key}.p${pi}`;
      let due = addDays("2026-11-02", Math.floor(r() * 40) + ci * 3);
      const milestones: Milestone[] = MILESTONES.slice(pi === 0 ? 0 : 1).map((mname, mi) => {
        due = addDays(due, 21 + Math.floor(r() * 30));
        const status: Milestone["status"] = due < EVAL_TODAY ? (r() < 0.8 ? "done" : "missed") : "upcoming";
        return { key: `${pkey}.m${mi}`, id: evalId(`milestone:${pkey}.m${mi}`), name: mname, due, status };
      });
      const tasks: Task[] = Array.from({ length: 5 }, (_, ti) => {
        const title = TASKS[(ci * 3 + pi * 5 + ti) % TASKS.length];
        const owner = team[(ti + pi) % team.length];
        const status: Task["status"] = ti === 2 ? "blocked" : (["done", "in_progress", "todo", "in_progress"] as const)[(ti + ci) % 4];
        const note = status === "blocked" ? BLOCKERS[(ci + pi) % BLOCKERS.length] : null;
        return { key: `${pkey}.t${ti}`, id: evalId(`task:${pkey}.t${ti}`), title, owner, due: addDays(EVAL_TODAY, Math.floor(r() * 50) - 10), status, note, previousOwner: null };
      });
      return { key: pkey, id: evalId(`project:${pkey}`), name: pname, milestones, tasks };
    });
    const promises: Promise_[] = [0, 1, 2].map((k) => {
      const text = PROMISES[(ci * 2 + k) % PROMISES.length];
      const due = addDays(EVAL_TODAY, Math.floor(r() * 60) - 30);
      const status: Promise_["status"] = due < EVAL_TODAY ? (k === 1 ? "broken" : "kept") : "open";
      return { key: `${key}.pr${k}`, id: evalId(`promise:${key}.pr${k}`), text, owner: team[k % team.length], due, status };
    });
    // History: a moved milestone (current date is the new one), a handed-over task, a status note.
    const p0 = projects[0], moved = p0.milestones[p0.milestones.length - 1];
    const was = addDays(moved.due, -14 - Math.floor(r() * 14));
    const handed = p0.tasks[1], from = team.find((t) => t !== handed.owner) ?? team[0];
    handed.previousOwner = from;
    const nameOf = (k: string) => people.find((p) => p.key === k)!.name;
    const timeline: Line[] = [
      { key: `${key}.l0`, id: evalId(`timeline:${key}.l0`), at: addDays(EVAL_TODAY, -20 - ci), text: `${moved.name} for ${p0.name} moved from ${human(was)} to ${human(moved.due)}.`, project: p0.key },
      { key: `${key}.l1`, id: evalId(`timeline:${key}.l1`), at: addDays(EVAL_TODAY, -12 - ci), text: `Task "${handed.title}" handed over from ${nameOf(from)} to ${nameOf(handed.owner)}.`, project: p0.key },
      { key: `${key}.l2`, id: evalId(`timeline:${key}.l2`), at: addDays(EVAL_TODAY, -6 - ci), text: status === "at_risk" ? `Client status changed to at risk after a missed milestone.` : status === "paused" ? `Work paused at the client's request until budgets are approved.` : status === "closed" ? `Engagement closed after the final handover.` : `Kick-off call held with ${cName}.`, project: null },
    ];
    // Proposals: one pending and one rejected date change, never applied.
    const p1 = projects[1], target = p1.milestones[p1.milestones.length - 1];
    const proposals: Proposal[] = [
      { key: `${key}.c0`, id: evalId(`change:${key}.c0`), milestone: target.key, date: addDays(target.due, 21), status: "pending", summary: `Move ${target.name} of ${p1.name} to ${human(addDays(target.due, 21))}` },
      { key: `${key}.c1`, id: evalId(`change:${key}.c1`), milestone: moved.key, date: addDays(moved.due, 30), status: "rejected", summary: `Move ${moved.name} of ${p0.name} to ${human(addDays(moved.due, 30))}` },
    ];
    // Meeting talk: a suggestion that was not decided (the pending date), plus a plain update.
    const meetingId = evalId(`meeting:${key}`);
    const topics: Topic[] = [
      { key: `${key}.m0`, id: evalId(`topic:${key}.m0`), meetingId, at: addDays(EVAL_TODAY, -3 - ci), title: `${p1.name} timing`,
        summary: `${nameOf(team[0])} suggested moving ${target.name} of ${p1.name} to ${human(proposals[0].date)}. Nothing was decided; it waits for approval.` },
    ];
    return { key, id: evalId(`client:${key}`), name, status, private: priv, contact: { name: cName, role: cRole }, team, lead: team[0], split, projects, promises, timeline, proposals, topics };
  });
  return { people, clients };
}
