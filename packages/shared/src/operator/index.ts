import { z } from "zod";

/**
 * The operator's page (2026-12-28): the developer who runs this Commonplace sees every office, the
 * requests and notes sent from the site, and how the site is used. Counted, not tracked: a visit or
 * a click adds one to that day's count for that page and label, with nothing about who.
 */
export const SITE_EVENT_KINDS = ["visit", "click", "demo", "signin", "error"] as const;
export const SiteEvent = z.object({
  kind: z.enum(SITE_EVENT_KINDS),
  /** The page: "/", "/pricing", "/demo". */
  path: z.string().max(120).regex(/^\/[\w\-/]*$/),
  /** What was clicked ("Walk in"), how somebody signed in ("google"), or what broke ("TypeError: x is not a function"). */
  label: z.string().trim().max(60).default(""),
});
export type SiteEvent = z.infer<typeof SiteEvent>;

/** What the server counts itself, besides what pages say. */
export type CountedKind = (typeof SITE_EVENT_KINDS)[number] | "request" | "office";

export type OperatorOffice = {
  id: string;
  name: string;
  kind: "team" | "demo";
  createdAt: string;
  owner: string | null;
  /** Invited as its owner, not signed in yet. */
  ownerInvited: string | null;
  people: number;
  invites: number;
  clients: number;
  meetings: number;
  aiTokensToday: number;
  aiTokensWeek: number;
  lastActive: string | null;
  home: boolean;
};

export type OperatorNote = {
  id: string;
  kind: "access" | "feedback" | "contact";
  name: string;
  email: string;
  team: string;
  message: string;
  page: string;
  createdAt: string;
  status: "new" | "done";
  signedIn: boolean;
  officeId: string | null;
};

export type OperatorDay = { day: string; counts: Partial<Record<CountedKind, number>> };
export type OperatorTop = { path: string; label: string; count: number };

export type OperatorView = {
  offices: OperatorOffice[];
  demos: { open: number; startedToday: number };
  notes: OperatorNote[];
  days: OperatorDay[];
  pages: OperatorTop[];
  clicks: OperatorTop[];
  /** What broke, by page: in the browser, or an answer the server could not give. */
  faults: OperatorTop[];
};

export const OperatorNewOffice = z.object({ name: z.string().trim().min(1).max(60), email: z.string().trim().max(200).pipe(z.email()) });
export const OperatorDeleteOffice = z.object({ id: z.uuid(), name: z.string() });
export const OperatorNoteDone = z.object({ id: z.uuid(), done: z.boolean() });
