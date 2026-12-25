import { z } from "zod";
import { BODIES } from "../people/index.js";
import { WALK_SPEED } from "../sim/index.js";
import { OFFICE_WALK, ZONES, type WalkMap } from "../world/index.js";
import { isRoomZone } from "../net/calls.js";
import type { AskSource } from "../ask/index.js";

/**
 * The AI coworker (M8): Ada. She keeps a desk by the reception and walks into the room of a
 * business meeting to take its notes, then back. Her movement is computed here (pure), stepped
 * by the server each tick and synced like a person. Her answers come from the agent on the server.
 */
export const ADA_NAME = "Ada";
/** A body distinct from the demo people's hashed bodies is not guaranteed; this one is hers. */
export const ADA_BODY = BODIES.find((b) => /f|woman|female/i.test(b.id)) ?? BODIES[0];
export const ADA_DESK = nearestWalkable(11.6, 35.2);

type Point = { x: number; z: number };
export type AdaActivity = "desk" | "walking" | "meeting";

/** The nearest walkable point to (x, z), searched outwards on a 0.25 m ring grid. */
export function nearestWalkable(x: number, z: number, walk: WalkMap = OFFICE_WALK): Point {
  if (walk.isWalkable(x, z)) return { x, z };
  for (let r = 0.25; r <= 4; r += 0.25) {
    for (let a = 0; a < 16; a += 1) {
      const px = x + Math.cos((a / 16) * Math.PI * 2) * r;
      const pz = z + Math.sin((a / 16) * Math.PI * 2) * r;
      if (walk.isWalkable(px, pz)) return { x: px, z: pz };
    }
  }
  return { x, z };
}

/** Where Ada should be: the room of the first business call held in a room, else her desk. */
export function adaGoal(calls: readonly { privacy: string; place: string }[], walk: WalkMap = OFFICE_WALK): { zoneId: string | null; point: Point } {
  const call = calls.find((c) => c.privacy === "business" && c.place && isRoomZone(c.place));
  const zone = call ? ZONES.find((z) => z.id === call.place) : undefined;
  if (!zone) return { zoneId: null, point: ADA_DESK };
  // Stand inside, a little in from the door side: the zone's centre, nudged to a free spot.
  return { zoneId: zone.id, point: nearestWalkable(zone.x + zone.w * 0.7, zone.z + zone.d * 0.7, walk) };
}

export type AdaWalk = { x: number; z: number; facing: number; speed: number; path: Point[] };

/** Plan a walk from where she is to `to` (straight there when no path is found). */
export function planWalk(from: Point, to: Point, walk: WalkMap = OFFICE_WALK): Point[] {
  const path = walk.findPath(from, to);
  return path.length ? path.slice(1) : [to];
}

/** Advance Ada along her path by dt seconds at walking speed. */
export function stepAda(a: AdaWalk, dt: number): AdaWalk {
  let { x, z, facing } = a;
  const path = [...a.path];
  let left = WALK_SPEED * dt;
  while (left > 0 && path.length) {
    const next = path[0];
    const dx = next.x - x, dz = next.z - z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-6) facing = Math.atan2(dx, dz);
    if (d <= left) {
      x = next.x; z = next.z; left -= d; path.shift();
    } else {
      x += (dx / d) * left; z += (dz / d) * left; left = 0;
    }
  }
  return { x, z, facing, speed: path.length ? WALK_SPEED : 0, path };
}

/** What the agent returns to the person who asked (M8). */
export const AgentRequest = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "ada"]), text: z.string().trim().min(1).max(2000) })).min(1).max(12),
});
export type AgentRequest = z.infer<typeof AgentRequest>;
/** `clientIds`: the clients it is about, which decide who may still read it later. */
export type AgentDraft = { title: string; body: string; clientIds?: string[] };
export type AgentProposal = { summary: string; status: string; kind: string };
export type AgentReply = {
  reply: string;
  drafts: AgentDraft[];
  proposed: AgentProposal[];
  sources: AskSource[];
  /** Short answers to offer when Ada asks something back ("Acme Co", "Globex"). */
  options: string[];
  by: "fixture" | "model";
  steps: string[];
  /** She names a client or a date, but no record it comes from. */
  uncited?: boolean;
  /** Today's AI limit is reached: Ada answered with her offline rules. */
  limited?: boolean;
};

/** The morning brief (M8): built from the records the person may see. */
export type Brief = {
  date: string;
  tasks: { id: string; title: string; project: string; client: string; status: string; dueDate: string | null; clientId: string }[];
  promisesDue: { id: string; text: string; client: string; dueDate: string; overdue: boolean; clientId: string }[];
  needsMe: number;
  meetings: { id: string; summary: string; endedAt: string }[];
  /** What to do first today, three at most, the most pressing first. */
  first: { text: string; open: "client" | "approvals"; clientId: string }[];
  lines: string[];
};

/** An uploaded document to read (M8): the file's path in the person's own storage folder. */
export const IngestRequest = z.object({
  path: z.string().min(3).max(300).regex(/^[0-9a-f-]{36}\/[^/]+$/i),
  name: z.string().trim().min(1).max(200),
  clientId: z.string().uuid().nullable(),
});
export type IngestRequest = z.infer<typeof IngestRequest>;

/** The agent's tools (M8). Record changes only ever go to approval. */
export const AGENT_TOOLS = ["search_records", "list_records", "client_context", "open_meetings", "my_day", "propose_change"] as const;
/** Buttons to pick from; a longer list belongs in the reply. */
export const CHOICES_MAX = 8;
/** A choice becomes the person's next message, so it carries no citation numbers. */
const choices = z.array(z.string()).default([]).transform((all) =>
  [...new Set(all.map((o) => o.replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, "").trim().slice(0, 120)).filter(Boolean))].slice(0, CHOICES_MAX));
/** One step of the agent, as the model must return it: call a tool, or reply (with drafts). */
export const AgentStep = z.discriminatedUnion("type", [
  z.object({ type: z.literal("tool"), tool: z.enum(AGENT_TOOLS), args: z.record(z.string(), z.unknown()).default({}) }),
  z.object({
    type: z.literal("reply"),
    reply: z.string().trim().min(1).max(3000),
    drafts: z.array(z.object({ title: z.string().trim().min(1).max(160), body: z.string().trim().min(1).max(4000) })).max(3).default([]),
    options: choices,
  }),
]);
export type AgentStep = z.infer<typeof AgentStep>;

/**
 * What Ada may propose. She names a record by the number her tools gave it, and people, clients
 * and projects by name; the server finds which they are, so an id is never typed by a model.
 */
export const ProposeArgs = z.object({
  target: z.enum(["task", "milestone", "promise"]),
  action: z.enum(["create", "update"]),
  record: z.number().int().min(1).nullish(),
  client: z.string().trim().max(80).nullish(),
  project: z.string().trim().max(80).nullish(),
  fields: z.record(z.string(), z.union([z.string(), z.null()])).default({}),
  summary: z.string().trim().min(1).max(300),
});
export type ProposeArgs = z.infer<typeof ProposeArgs>;
