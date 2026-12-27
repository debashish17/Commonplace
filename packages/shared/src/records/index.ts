import { z } from "zod";
import { isDay, longDay } from "../time/index.js";

/**
 * Records (M4): clients (status, a contact, promises) -> projects -> tasks and milestones, and
 * the changes proposed to them. The database decides (supabase/migrations/*_records.sql); this
 * module mirrors its rules so the UI can say who approves a change before it is sent.
 */

export const ClientStatus = z.enum(["active", "at_risk", "paused", "closed"]);
export type ClientStatus = z.infer<typeof ClientStatus>;
export const TaskStatus = z.enum(["todo", "in_progress", "blocked", "done"]);
export type TaskStatus = z.infer<typeof TaskStatus>;
export const MilestoneStatus = z.enum(["upcoming", "done", "missed"]);
export type MilestoneStatus = z.infer<typeof MilestoneStatus>;
export const PromiseStatus = z.enum(["open", "kept", "broken"]);
export type PromiseStatus = z.infer<typeof PromiseStatus>;

export const CLIENT_STATUS_LABEL: Record<ClientStatus, string> = { active: "Active", at_risk: "At risk", paused: "Paused", closed: "Closed" };
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { todo: "To do", in_progress: "In progress", blocked: "Blocked", done: "Done" };
export const MILESTONE_STATUS_LABEL: Record<MilestoneStatus, string> = { upcoming: "Upcoming", done: "Done", missed: "Missed" };
export const PROMISE_STATUS_LABEL: Record<PromiseStatus, string> = { open: "Open", kept: "Kept", broken: "Broken" };

export const ChangeTarget = z.enum(["client", "project", "milestone", "task", "promise"]);
export type ChangeTarget = z.infer<typeof ChangeTarget>;
export const ChangeAction = z.enum(["create", "update", "delete"]);
export type ChangeAction = z.infer<typeof ChangeAction>;
export const ChangeKind = z.enum(["everyday", "important"]);
export type ChangeKind = z.infer<typeof ChangeKind>;
export const ChangeStatus = z.enum(["pending", "approved", "rejected", "stale"]);
export type ChangeStatus = z.infer<typeof ChangeStatus>;

/** Q46: dates and milestones, client status and team, and any deletion are important. */
export function changeKind(target: ChangeTarget, action: ChangeAction, fields: Record<string, unknown>): ChangeKind {
  if (action === "delete") return "important";
  if (target === "milestone" || target === "project" || target === "client") return "important";
  if ("due_date" in fields) return "important";
  return "everyday";
}

/** The fields each target may change, as the database allows. */
export const ALLOWED_FIELDS: Record<ChangeTarget, readonly string[]> = {
  client: ["status", "contact_name", "contact_role", "contact_email"],
  project: ["name"],
  milestone: ["project_id", "name", "due_date", "status"],
  task: ["project_id", "title", "owner_id", "due_date", "status", "note"],
  promise: ["client_id", "text", "owner_id", "due_date", "status"],
};

/** A change as sent to `propose_change`. */
export const ChangeRequest = z
  .object({
    target: ChangeTarget,
    action: ChangeAction,
    targetId: z.string().uuid().nullable(),
    fields: z.record(z.string(), z.union([z.string(), z.null()])),
    summary: z.string().trim().min(1).max(300),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.action !== "create" && !c.targetId) ctx.addIssue({ code: "custom", message: "which record?" });
    for (const key of Object.keys(c.fields)) {
      if (!ALLOWED_FIELDS[c.target].includes(key)) ctx.addIssue({ code: "custom", message: `cannot set ${key}` });
    }
  });
export type ChangeRequest = z.infer<typeof ChangeRequest>;

/** One value a change sets: what it was, and what it becomes. */
export type FieldChange = { field: string; label: string; from: string | null; to: string | null };

/** The statuses each kind of record can have, with their names. */
export const STATUS_LABELS: Record<ChangeTarget, Record<string, string>> = {
  client: CLIENT_STATUS_LABEL, project: {}, milestone: MILESTONE_STATUS_LABEL, task: TASK_STATUS_LABEL, promise: PROMISE_STATUS_LABEL,
};

const FIELD_LABEL: Record<string, string> = {
  due_date: "Due date", status: "Status", owner_id: "Owner", title: "Title", name: "Name", text: "Promise", note: "Note",
  contact_name: "Contact", contact_role: "Contact's role", contact_email: "Contact's email",
};
/**
 * What a change does, value by value, read from the change itself: its summary is somebody's
 * wording (or the AI's), so whoever decides, and the search index, go by this.
 */
export function fieldChanges(
  change: { target: ChangeTarget; action: ChangeAction; fields: Record<string, unknown>; before: Record<string, unknown> | null },
  nameOf: (personId: string) => string | undefined,
): FieldChange[] {
  const words = (field: string, value: unknown): string | null => {
    if (value === null || value === undefined || value === "") return null;
    const v = String(value);
    if (field === "due_date") return isDay(v.slice(0, 10)) ? longDay(v.slice(0, 10)) : v;
    if (field === "status") return STATUS_LABELS[change.target][v] ?? v;
    if (field === "owner_id") return nameOf(v) ?? "Someone who left";
    return v;
  };
  const out: FieldChange[] = [];
  for (const [field, value] of Object.entries(change.fields)) {
    if (field === "project_id" || field === "client_id") continue;
    out.push({ field, label: FIELD_LABEL[field] ?? field, from: change.action === "create" ? null : words(field, change.before?.[field]), to: words(field, value) });
  }
  return out;
}

/** The name of the record a change is about: a milestone's name, a task's title, a promise's text. */
export function changedRecordName(change: { target: ChangeTarget; fields: Record<string, unknown>; before: Record<string, unknown> | null }): string {
  const key = change.target === "task" ? "title" : change.target === "promise" ? "text" : "name";
  return String(change.before?.[key] ?? change.fields[key] ?? "").trim();
}

/** What a new record of each kind starts as. */
const NEW_STATUS: Partial<Record<ChangeTarget, string>> = { task: "todo", milestone: "upcoming", promise: "open" };

/**
 * A change in one line, from its values: "Go-live: due date 12 Feb 2027". Written again when
 * somebody corrects a proposal, so the timeline never repeats the wording it replaced.
 */
export function summaryOf(change: Parameters<typeof fieldChanges>[0], nameOf: (personId: string) => string | undefined): string {
  const nameField = change.target === "task" ? "title" : change.target === "promise" ? "text" : "name";
  const name = (change.action === "create" ? String(change.fields[nameField] ?? "") : changedRecordName(change)).trim() || change.target;
  if (change.action === "delete") return `Delete ${change.target}: ${name}`.slice(0, 300);
  const created = change.action === "create";
  const values = fieldChanges(change, nameOf)
    // a new record says only what is not a matter of course: no "status Open" on a new promise
    .filter((v) => !created || (v.field !== nameField && v.to !== null && !(v.field === "status" && change.fields.status === NEW_STATUS[change.target])))
    .map((v) => (created && v.field === "due_date" ? `due ${v.to}` : `${v.label.charAt(0).toLowerCase()}${v.label.slice(1)} ${v.to ?? "none"}`))
    .join(", ");
  return `${change.action === "create" ? `New ${change.target}: ` : ""}${name}${values ? (change.action === "create" ? ` (${values})` : `: ${values}`) : ""}`.slice(0, 300);
}

/** Who may approve a change of this kind, in words. */
export const APPROVER: Record<ChangeKind, string> = {
  everyday: "anyone on the team",
  important: "the Lead or an admin",
};

/** "29 Jan", or "29 Jan 2028" outside the current year; "" for no date. Dates are YYYY-MM-DD. */
export function shortDate(iso: string | null | undefined, today = new Date()): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return y === today.getFullYear() ? `${d} ${month}` : `${d} ${month} ${y}`;
}
