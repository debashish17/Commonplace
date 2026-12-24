import { z } from "zod";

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
