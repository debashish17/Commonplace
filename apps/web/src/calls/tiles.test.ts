import { describe, expect, it } from 'vitest'
import { fitTiles, TILE_RATIO } from './tiles'

const GAP = 12

describe('the tiles of a meeting', () => {
  it('stay inside the space, whatever its shape and however many there are', () => {
    for (const [w, h] of [[1880, 900], [1540, 900], [620, 700], [300, 1200], [1200, 200]]) {
      for (let count = 1; count <= 16; count += 1) {
        const { columns, width } = fitTiles(count, w, h, GAP)
        const rows = Math.ceil(count / columns)
        expect(width, `${count} in ${w}x${h}`).toBeGreaterThan(0)
        expect(columns * width + (columns - 1) * GAP).toBeLessThanOrEqual(w)
        expect(rows * (width / TILE_RATIO) + (rows - 1) * GAP).toBeLessThanOrEqual(h)
      }
    }
  })

  it('are as large as they can be: side by side on a wide screen, below each other in a narrow one', () => {
    expect(fitTiles(1, 1600, 900, GAP).width).toBe(900 * TILE_RATIO)
    expect(fitTiles(2, 1600, 900, GAP)).toEqual({ columns: 2, width: 794 })
    expect(fitTiles(4, 1600, 900, GAP).columns).toBe(2)
    expect(fitTiles(5, 1600, 900, GAP).columns).toBe(3)
    expect(fitTiles(3, 400, 1200, GAP)).toEqual({ columns: 1, width: 400 })
  })

  it('have no size before there is room for them', () => {
    expect(fitTiles(3, 0, 0, GAP).width).toBe(0)
  })
})
