import { z } from "zod";
import { BODIES, bodyFor, type BodyInfo } from "./index.js";

/**
 * How a person looks (M9, owner decision 2026-12-24: pick one of the baked bodies and recolour
 * it). The body sets face, skin and hairstyle; top, trousers, shoes and hair can be recoloured
 * (null keeps the body's own colour), and one simple accessory can be worn.
 */
export const ACCESSORIES = ["none", "glasses", "headset", "cap"] as const;
export const Accessory = z.enum(ACCESSORIES);
export type Accessory = z.infer<typeof Accessory>;

const Hex = z.string().regex(/^#[0-9a-f]{6}$/i);
export const Look = z.object({
  body: z.string().min(1).max(40),
  top: Hex.nullable(),
  bottom: Hex.nullable(),
  shoes: Hex.nullable(),
  hair: Hex.nullable(),
  accessory: Accessory,
}).strict();
export type Look = z.infer<typeof Look>;
export type LookPart = "top" | "bottom" | "shoes" | "hair";

/** The swatches the creator offers (any hex is valid; these read well on the textures). */
export const LOOK_SWATCHES: Record<LookPart, readonly string[]> = {
  top: ["#f2efe8", "#c9d6e3", "#7f9cb8", "#33475b", "#9bb08f", "#556b4e", "#d9a273", "#b0533f", "#8a6f9e", "#2a2a2a"],
  bottom: ["#e3ddd0", "#a89f8c", "#6e7a86", "#3b4654", "#2d3a2f", "#4e3a2c", "#1f1f1f"],
  shoes: ["#f4f4f2", "#c8b49a", "#8a5a3b", "#3c3c3c", "#1b1b1b", "#b0533f"],
  hair: ["#f0dca0", "#c58f4c", "#8a5530", "#4a2f1d", "#1d1512", "#9a9a9a", "#b8473a"],
};

export const ACCESSORY_LABEL: Record<Accessory, string> = { none: "None", glasses: "Glasses", headset: "Headset", cap: "Cap" };

/** Someone who has not chosen yet: the body picked from their id, its own colours. */
export function defaultLook(personId: string): Look {
  return { body: bodyFor(personId).id, top: null, bottom: null, shoes: null, hair: null, accessory: "none" };
}

/** A synced look (JSON text) back into a Look; anything unreadable, or an unknown body, gives the default. */
export function readLook(raw: string | null | undefined, personId: string): Look {
  if (raw) {
    try {
      const parsed = Look.safeParse(JSON.parse(raw));
      if (parsed.success && BODIES.some((b) => b.id === parsed.data.body)) return parsed.data;
    } catch {
      // fall through to the default
    }
  }
  return defaultLook(personId);
}

/** Whether a body has separate meshes for a part (one body is a single mesh and cannot be recoloured). */
export function canRecolour(body: BodyInfo, part: LookPart): boolean {
  if (part === "hair") return body.meshes.some((m) => m.name === "Hair");
  return body.meshes.some((m) => m.role === part);
}

/**
 * The meshes a part's colour applies to. For the top only the outer layer is recoloured (a suit
 * jacket, coat, hoody or sweater over a shirt), so the shirt keeps its own colour beneath.
 */
export function meshesFor(body: BodyInfo, part: LookPart): string[] {
  if (part === "hair") return body.meshes.filter((m) => m.name === "Hair").map((m) => m.name);
  const of = body.meshes.filter((m) => m.role === part).map((m) => m.name);
  if (part !== "top" || of.length < 2) return of;
  const outer = of.filter((n) => /suit|coat|hoody|hoodie|sweater|jacket/i.test(n));
  return outer.length ? outer : of.slice(0, 1);
}
