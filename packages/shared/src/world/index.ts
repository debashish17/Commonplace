import { z } from "zod";
import footprints from "./footprints.generated.json" with { type: "json" };
import spriteManifest from "./sprites.generated.json" with { type: "json" };
import { footprint, wallPieces } from "./compose.js";
import { buildOffice, isLayoutId, type LayoutId } from "./office.js";
import { World, type Obstacle, type Zone } from "./schema.js";
import { WalkMap, type Point } from "./walk.js";

export * from "./schema.js";
export * from "./rooms.js";
export { isoWidth, wallPieces } from "./compose.js";
export { AVATAR_RADIUS, CELL, WalkMap, type Point } from "./walk.js";
export { LAYOUT_PRESETS, isLayoutId, type LayoutId } from "./office.js";
export * from "./themes.js";

/** The office, validated, in its current layout (M10: furniture changes in place; see setOfficeLayout). */
export const WORLD = World.parse(buildOffice("clusters"));
export const ZONES: readonly Zone[] = WORLD.zones;
export const FURNITURE = WORLD.furniture;
export const SPRITES = WORLD.sprites;

// written by blender-asset-pipeline/run.py build: measured (w, d, h) of every built part
const SIZES = z.object({
  schemaVersion: z.literal(1),
  parts: z.record(z.string(), z.tuple([z.number().positive(), z.number().positive(), z.number().positive()])),
}).parse(footprints).parts;
const WALKABLE = /^lounge\.rug-/;   // flat on the floor
const WINDOW_T = 0.1;

/**
 * The brain's graph wall (M7): a free-standing screen on the Library's north edge where the first
 * bookcases stood, facing into the room and the camera (+z). Centre x, centre height y, line z.
 */
export const BRAIN_WALL = { zoneId: "library", x: 5.6, z: 22.8, y: 1.35, w: 2.3, h: 1.45, depth: 0.12 } as const;

/** Everything an avatar cannot walk through: wall runs minus door gaps, the window wall, and
 * the footprint of every floor-standing part (things on furniture or walls add nothing). */
const obstacles = (of: World = WORLD): Obstacle[] => [
  ...of.walls.flatMap(wallPieces),
  { id: "window", x: of.window.x, z: of.window.from, w: WINDOW_T, d: of.window.to - of.window.from },
  ...of.furniture.filter((p) => p.y === 0 && !WALKABLE.test(p.part) && SIZES[p.part]).map((p) => footprint(p, SIZES[p.part])),
  { id: "brain-wall", x: BRAIN_WALL.x - BRAIN_WALL.w / 2, z: BRAIN_WALL.z - BRAIN_WALL.depth / 2, w: BRAIN_WALL.w, d: BRAIN_WALL.depth },
];
export const OBSTACLES: readonly Obstacle[] = obstacles();

/** Walkability of the office for an avatar's disc; client prediction and server authority share it. */
export const OFFICE_WALK = new WalkMap(OBSTACLES, WORLD);
export const isWalkable = (x: number, z: number) => OFFICE_WALK.isWalkable(x, z);
/** Grid A* route from `from` to `to` (both included); [] when the target is blocked or unreachable. */
export const findPath = (from: Point, to: Point, map: WalkMap = OFFICE_WALK) => map.findPath(from, to);

let layout: LayoutId = "clusters";
let version = 0;
/** The current layout preset, and a counter bumped on every change (caches key on it). */
export const officeLayout = (): LayoutId => layout;
export const layoutVersion = (): number => version;

const presets = new Map<LayoutId, { world: World; walk: WalkMap }>();
/**
 * One layout by itself, whatever the current one is. A browser shows one office and uses the
 * current layout; the server runs several offices at once, each in a layout of its own.
 */
export function layoutOf(id: LayoutId): { world: World; walk: WalkMap } {
  let preset = presets.get(id);
  if (!preset) {
    const world = World.parse(buildOffice(id));
    preset = { world, walk: new WalkMap(obstacles(world), world) };
    presets.set(id, preset);
  }
  return preset;
}

function replace<T>(into: T[], from: readonly T[]): void {
  into.splice(0, into.length, ...from);
}

/**
 * Switch the office to another layout preset (M10). Furniture, props, desk tops, obstacles and the
 * walk map change in place, so everything that holds them sees the new office. Walls, rooms and
 * zones do not change. Returns false for an unknown id or the current one.
 */
export function setOfficeLayout(id: string): boolean {
  if (!isLayoutId(id) || id === layout) return false;
  const next = World.parse(buildOffice(id));
  replace(WORLD.furniture, next.furniture);
  replace(WORLD.sprites, next.sprites);
  replace(WORLD.desktops, next.desktops);
  replace(OBSTACLES as Obstacle[], obstacles());
  OFFICE_WALK.rebuild(OBSTACLES);
  layout = id;
  version += 1;
  return true;
}

/** The named zone containing (x, z), or null for open floor. */
export function zoneAt(x: number, z: number): Zone | null {
  return ZONES.find((zone) => x >= zone.x && x <= zone.x + zone.w && z >= zone.z && z <= zone.z + zone.d) ?? null;
}

/** A zone's own name for people; the id only for a zone the layout does not have. A client's room is called after the client (RoomPass.roomNames). */
export function zoneDisplayName(zoneId: string): string {
  return ZONES.find((zone) => zone.id === zoneId)?.name ?? zoneId;
}

/** Measured size of a built part, (w, d, h) in metres. */
export const partSize = (id: string): [number, number, number] | undefined => SIZES[id];

/** Reference crops prepared as sprites (blender-asset-pipeline/run.py catalog): image url, pixel
 * size and printed size, by catalogue id. */
export const SPRITE_IMAGES = z.object({
  schemaVersion: z.literal(1),
  sprites: z.record(z.string(), z.object({
    url: z.string().startsWith("/assets/sprites/"),
    px: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    dimsMm: z.object({ w: z.number().nullable(), d: z.number().nullable(), h: z.number().nullable() }).nullable(),
  }).strict()),
}).parse(spriteManifest).sprites;

/**
 * The face of a room's wall TV (M4: the wall screen shows the room's record on it), or null for
 * rooms without one. TVs hang on north walls facing +z; x, y, z is the centre of the front face.
 */
export function roomScreen(zoneId: string): { x: number; y: number; z: number; w: number; h: number } | null {
  const zone = ZONES.find((z) => z.id === zoneId);
  if (!zone) return null;
  const tv = FURNITURE.find((p) => p.part.startsWith("tech.tv-display") && p.rotY === 0
    && p.x >= zone.x && p.x <= zone.x + zone.w && p.z >= zone.z && p.z <= zone.z + zone.d);
  const size = tv ? SIZES[tv.part] : undefined;
  if (!tv || !size) return null;
  const [w, d, h] = size;
  return { x: tv.x, y: tv.y + h / 2, z: tv.z + d / 2 + 0.006, w, h };
}
