/** The shape of a face's tile, width by height. */
export const TILE_RATIO = 16 / 10

/** How many of `count` tiles go side by side, and how wide each is, so that all are as large as the space allows. */
export function fitTiles(count: number, width: number, height: number, gap: number): { columns: number; width: number } {
  let best = { columns: 1, width: 0 }
  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns)
    const wide = Math.min((width - gap * (columns - 1)) / columns, ((height - gap * (rows - 1)) / rows) * TILE_RATIO)
    if (wide > best.width) best = { columns, width: wide }
  }
  return { columns: best.columns, width: Math.floor(best.width) }
}
