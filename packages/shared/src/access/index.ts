import { z } from "zod";

/**
 * Roles and access (M3; PRODUCT.md "Roles and access", Q44–Q50). The database enforces these
 * rules (supabase/migrations/*_access.sql); this module states them once more for the room,
 * which has no database call on its hot path, and for the UI, which labels what you can do.
 */

/** The office role. Being a Lead is per client or project, not a role. */
export const Role = z.enum(["admin", "member", "guest"]);
export type Role = z.infer<typeof Role>;

export const ROLE_LABEL: Record<Role, string> = { admin: "Admin", member: "Member", guest: "Guest" };

/** The ready-made people behind "Try the demo" (seeded by apps/server/scripts/seed.mjs). */
export const DemoKey = z.enum(["admin", "lead", "member", "guest"]);
export type DemoKey = z.infer<typeof DemoKey>;
export const DEMO_PEOPLE: readonly { key: DemoKey; name: string; role: Role; blurb: string }[] = [
  { key: "admin", name: "Maya Patel", role: "admin", blurb: "Runs the office: people, roles, private clients. Sees everything." },
  { key: "lead", name: "Theo Grant", role: "member", blurb: "Lead on Acme: approves its dates, status and team." },
  { key: "member", name: "Priya Shah", role: "member", blurb: "On the Acme and Initech teams: approves everyday changes." },
  { key: "guest", name: "Sam Rivera", role: "guest", blurb: "A freelancer invited to the Acme room. Sees no records." },
];

export const DemoSessionRequest = z.object({ person: DemoKey }).strict();
export type DemoSessionRequest = z.infer<typeof DemoSessionRequest>;
export const DemoSession = z.object({ access_token: z.string(), refresh_token: z.string() });
export type DemoSession = z.infer<typeof DemoSession>;

/** One client as the rules need it: privacy and your place on its team. */
export interface ClientAccess {
  isPrivate: boolean;
  /** "lead", "team" (on the team, not leading) or null (not on it). */
  mine: "lead" | "team" | null;
}

/** Q48: admins see all; members all but private clients they are not on; guests none. */
export function canSeeClient(role: Role, client: ClientAccess): boolean {
  if (role === "admin") return true;
  if (role === "guest") return false;
  return !client.isPrivate || client.mine !== null;
}

/** Q45/Q46: dates, status, team, privacy and deletions need the client's Lead or an admin. */
export function canChangeImportant(role: Role, client: ClientAccess): boolean {
  return role === "admin" || (role === "member" && client.mine === "lead");
}

/** Q45: everyday changes (tasks, notes, promises) need anyone on the client's team. Guests never. */
export function canChangeEveryday(role: Role, client: ClientAccess): boolean {
  return role === "admin" || (role === "member" && client.mine !== null);
}

/** Q44: only admins run the office (people, roles, invites, guest rooms, layout, settings). */
export const canRunOffice = (role: Role): boolean => role === "admin";

/**
 * Q44/Q47: guests enter only the rooms they are invited to and call only people inside them;
 * everyone else goes anywhere their door allows and calls anyone (status still decides).
 */
export function canEnterRoom(role: Role, guestRooms: readonly string[], zoneId: string): boolean {
  return role !== "guest" || guestRooms.includes(zoneId);
}

export function canCallPerson(role: Role, guestRooms: readonly string[], calleeZone: string | null): boolean {
  return role !== "guest" || (calleeZone !== null && guestRooms.includes(calleeZone));
}

/** What a person may do with one client, in plain words, for the UI. */
export function abilitiesFor(role: Role, client: ClientAccess): string[] {
  if (!canSeeClient(role, client)) return [];
  const out = ["Read its records, summaries and brain pages"];
  if (canChangeEveryday(role, client)) out.push("Approve everyday changes (tasks, notes, promises)");
  if (canChangeImportant(role, client)) out.push("Approve dates, status and team; mark it private; delete");
  return out;
}
