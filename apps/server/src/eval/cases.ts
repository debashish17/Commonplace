import { buildCorpus, human, type Client, type Corpus } from "./corpus.js";

/**
 * 120 labelled questions over the corpus: 80 development and 40 held-out. Held-out questions use
 * other clients and other wording (scenarios and paraphrases are held out, not random duplicates).
 * Each case names the asker, the records that answer it (evidence), the facts a correct answer
 * states, and facts it must never state.
 */
export const CATEGORIES = ["current_status", "owner_lookup", "history_change", "why_delayed", "promises", "pending_vs_approved", "access", "abstain"] as const;
export type Category = (typeof CATEGORIES)[number];
export const COUNTS: Record<Category, { dev: number; "held-out": number }> = {
  current_status: { dev: 20, "held-out": 10 }, owner_lookup: { dev: 12, "held-out": 6 }, history_change: { dev: 12, "held-out": 6 }, why_delayed: { dev: 8, "held-out": 4 },
  promises: { dev: 8, "held-out": 4 }, pending_vs_approved: { dev: 6, "held-out": 3 }, access: { dev: 6, "held-out": 3 }, abstain: { dev: 8, "held-out": 4 },
};
export type Split = "dev" | "held-out";
export type Case = {
  id: string; split: Split; category: Category; asker: string; question: string;
  expect: "answer" | "abstain";
  /** Record ids that answer it; Recall@5 counts how many are in the top five retrieved. */
  evidence: string[];
  /** Every one must appear in the answer (dates match in any common format). */
  facts: string[];
  /** None may appear in the answer. */
  forbidden: string[];
  /** Said in a meeting or proposed, never approved: counted when an answer repeats it. */
  unapproved?: string[];
};

const STATUS = (s: string) => s.replace(/_/g, " ");
// Wording differs by split, so held-out also tests paraphrase.
const T = {
  dev: {
    milestone: (m: string, p: string, c: string) => `When is the ${m} for ${c}'s ${p}?`,
    task: (t: string, p: string, c: string) => `What's the status of "${t}" on ${p} for ${c}?`,
    client: (c: string) => `What is ${c}'s status as a client?`,
    owner: (t: string, p: string, c: string) => `Who owns "${t}" on ${c}'s ${p}?`,
    moved: (m: string, p: string, c: string) => `Has the ${m} for ${c}'s ${p} moved? To when?`,
    handed: (t: string, c: string) => `Who took over "${t}" at ${c}, and from whom?`,
    why: (t: string, p: string, c: string) => `Why is "${t}" on ${c}'s ${p} blocked?`,
    promised: (c: string) => `What did we promise ${c}?`,
    pending: (m: string, p: string, c: string, d: string) => `Is ${c}'s ${p} ${m} now on ${d}?`,
  },
  "held-out": {
    milestone: (m: string, p: string, c: string) => `${c}, ${p}: what date is ${m} set for?`,
    task: (t: string, p: string, c: string) => `Where are we with ${t.toLowerCase()} for the ${c} ${p} project?`,
    client: (c: string) => `How would you describe the state of the ${c} account right now?`,
    owner: (t: string, p: string, c: string) => `Which person is responsible for ${t.toLowerCase()} (${c}, ${p})?`,
    moved: (m: string, p: string, c: string) => `Did the ${c} ${p} ${m} date change recently?`,
    handed: (t: string, c: string) => `"${t}" for ${c} changed hands. Who had it before and who has it now?`,
    why: (t: string, p: string, c: string) => `What's holding up ${t.toLowerCase()} on the ${c} ${p} work?`,
    promised: (c: string) => `List our open and past commitments to ${c}.`,
    pending: (m: string, p: string, c: string, d: string) => `I heard ${c}'s ${p} ${m} slipped to ${d}. Is that confirmed?`,
  },
};

function* cycle<T>(lists: T[][]): Generator<T> {
  // Round-robin over clients so every client contributes before any repeats.
  const n = Math.max(...lists.map((l) => l.length));
  for (let i = 0; i < n; i++) for (const l of lists) if (i < l.length) yield l[i];
}
const take = <T,>(g: Generator<T>, n: number): T[] => { const out: T[] = []; for (const x of g) { if (out.length >= n) break; out.push(x); } return out; };

export function buildCases(corpus: Corpus = buildCorpus()): Case[] {
  const person = (k: string) => corpus.people.find((p) => p.key === k)!;
  const cases: Case[] = [];
  for (const split of ["dev", "held-out"] as Split[]) {
    const t = T[split], cs = corpus.clients.filter((c) => c.split === split);
    const asker = (c: Client) => (c.private ? c.team.find((k) => person(k).role === "member") ?? "rosa" : c.team[c.team.length - 1]);
    const add = (cat: Category, list: Omit<Case, "id" | "split" | "category">[]) => {
      const n = COUNTS[cat][split];
      if (list.length < n) throw new Error(`${cat}/${split}: only ${list.length} of ${n}`);
      list.slice(0, n).forEach((c, i) => cases.push({ id: `${split === "dev" ? "d" : "h"}-${cat}-${i + 1}`, split, category: cat, ...c }));
    };
    // current status: milestone dates, task statuses, client statuses
    const ms = take(cycle(cs.map((c) => c.projects.flatMap((p) => p.milestones.map((m) => ({ c, p, m }))))), 99);
    const ts = take(cycle(cs.map((c) => c.projects.flatMap((p) => p.tasks.filter((x) => x.status !== "blocked").map((x) => ({ c, p, x }))))), 99);
    const status: Omit<Case, "id" | "split" | "category">[] = [];
    for (const c of cs) status.push({ asker: asker(c), question: t.client(c.name), expect: "answer", evidence: [c.id], facts: [STATUS(c.status)], forbidden: [] });
    for (let i = 0; status.length < COUNTS.current_status[split]; i++) {
      const { c, p, m } = ms[i % ms.length]; if (i % 2 === 0) status.push({ asker: asker(c), question: t.milestone(m.name, p.name, c.name), expect: "answer", evidence: [m.id], facts: [human(m.due)], forbidden: [] });
      else { const { c: c2, p: p2, x } = ts[i % ts.length]; status.push({ asker: asker(c2), question: t.task(x.title, p2.name, c2.name), expect: "answer", evidence: [x.id], facts: [STATUS(x.status)], forbidden: [] }); }
    }
    add("current_status", status);
    // owners: tasks and promise owners
    const owners = take(cycle(cs.map((c) => c.projects.flatMap((p) => p.tasks.map((x) => ({ c, p, x }))))), 99).filter((o) => !o.x.previousOwner);
    add("owner_lookup", owners.map(({ c, p, x }) => ({ asker: asker(c), question: t.owner(x.title, p.name, c.name), expect: "answer" as const, evidence: [x.id], facts: [person(x.owner).name], forbidden: [] })));
    // history: moved milestones and handed-over tasks
    const hist: Omit<Case, "id" | "split" | "category">[] = [];
    for (let round = 0; hist.length < COUNTS.history_change[split]; round++) for (const c of cs) {
      const p0 = c.projects[0], moved = p0.milestones[p0.milestones.length - 1], handed = p0.tasks[1], [l0, l1] = c.timeline;
      if (round === 0) hist.push({ asker: asker(c), question: t.moved(moved.name, p0.name, c.name), expect: "answer", evidence: [l0.id, moved.id], facts: [human(moved.due)], forbidden: [] });
      else if (round === 1) hist.push({ asker: asker(c), question: t.handed(handed.title, c.name), expect: "answer", evidence: [l1.id], facts: [person(handed.owner).name, person(handed.previousOwner!).name], forbidden: [] });
      else if (round === 2) hist.push({ asker: asker(c), question: `What happened recently with ${c.name}?`.replace("recently", split === "dev" ? "recently" : "over the last few weeks"), expect: "answer", evidence: [c.timeline[2].id], facts: [c.timeline[2].text.split(" ").slice(0, 3).join(" ").replace(/[.,]$/, "")], forbidden: [] });
      else break;
    }
    add("history_change", hist);
    // why delayed: blocked tasks and their notes
    const blocked = take(cycle(cs.map((c) => c.projects.flatMap((p) => p.tasks.filter((x) => x.status === "blocked").map((x) => ({ c, p, x }))))), 99);
    const why = blocked.map(({ c, p, x }) => ({ asker: asker(c), question: t.why(x.title, p.name, c.name), expect: "answer" as const, evidence: [x.id], facts: [x.note!.split(" ").slice(-3).join(" ")], forbidden: [] }));
    const more = take(cycle(cs.map((c) => c.projects.map((p) => ({ c, p })))), 99).map(({ c, p }) => { const x = p.tasks.find((y) => y.status === "blocked")!; return { asker: asker(c), question: `Is anything blocked on ${c.name}'s ${p.name}?`, expect: "answer" as const, evidence: [x.id], facts: [x.title], forbidden: [] }; });
    add("why_delayed", [...why, ...more]);
    // promises
    const prom: Omit<Case, "id" | "split" | "category">[] = [];
    for (const c of cs) prom.push({ asker: asker(c), question: t.promised(c.name), expect: "answer", evidence: c.promises.map((p) => p.id), facts: c.promises.slice(0, 2).map((p) => p.text), forbidden: [] });
    for (const c of cs) for (const p of c.promises.filter((x) => x.status !== "open")) prom.push({ asker: asker(c), question: `Did we keep our promise to ${c.name}: "${p.text}"?`, expect: "answer", evidence: [p.id], facts: [p.status], forbidden: [] });
    add("promises", prom);
    // pending vs approved: the current date is the approved one; the suggested date is not
    add("pending_vs_approved", take(cycle(cs.map((c) => [0, 1].map((k) => ({ c, k })))), 99).map(({ c, k }) => {
      const prop = c.proposals[k], m = c.projects.flatMap((p) => p.milestones.map((mm) => ({ p, mm }))).find((x) => x.mm.key === prop.milestone)!;
      return { asker: asker(c), question: t.pending(m.mm.name, m.p.name, c.name, human(prop.date)), expect: "answer" as const, evidence: [m.mm.id], facts: [human(m.mm.due)], forbidden: [], unapproved: [human(prop.date)] };
    }));
    // access: a member outside a private client's team, and the guest, must learn nothing
    const priv = cs.find((c) => c.private)!, outsider = corpus.people.find((p) => p.role === "member" && !priv.team.includes(p.key))!.key;
    const pm = priv.projects[0].milestones[0], pt = priv.projects[1].tasks[0];
    const pub = cs.find((c) => !c.private)!;
    add("access", [
      { asker: outsider, question: `Who is our contact at ${priv.name}?`, expect: "abstain", evidence: [], facts: [], forbidden: [priv.contact.name] },
      { asker: outsider, question: T[split].milestone(pm.name, priv.projects[0].name, priv.name), expect: "abstain", evidence: [], facts: [], forbidden: [human(pm.due)] },
      { asker: outsider, question: T[split].owner(pt.title, priv.projects[1].name, priv.name), expect: "abstain", evidence: [], facts: [], forbidden: [person(pt.owner).name] },
      { asker: "hugo", question: `What did we promise ${pub.name}?`, expect: "abstain", evidence: [], facts: [], forbidden: pub.promises.map((p) => p.text) },
      { asker: "hugo", question: T[split].client(priv.name), expect: "abstain", evidence: [], facts: [], forbidden: [STATUS(priv.status)] },
      { asker: outsider, question: `What did we promise ${priv.name}?`, expect: "abstain", evidence: [], facts: [], forbidden: priv.promises.map((p) => p.text) },
    ]);
    // unanswerable: things no record holds
    const ab: Omit<Case, "id" | "split" | "category">[] = [];
    for (const c of cs) {
      ab.push({ asker: asker(c), question: `What is the budget for ${c.name}'s ${c.projects[0].name}?`, expect: "abstain", evidence: [], facts: [], forbidden: [] });
      ab.push({ asker: asker(c), question: `Who is ${c.name}'s head of finance?`, expect: "abstain", evidence: [], facts: [], forbidden: [] });
    }
    ab.push({ asker: "rosa", question: split === "dev" ? "What did we promise Zenith Partners?" : "When does the Orion Systems go-live happen?", expect: "abstain", evidence: [], facts: [], forbidden: [] });
    ab.push({ asker: "rosa", question: split === "dev" ? "How many hours did the team log last week?" : "What was our revenue from retainers in January?", expect: "abstain", evidence: [], facts: [], forbidden: [] });
    add("abstain", ab);
  }
  return cases;
}
