import { describe, expect, it } from 'vitest'
import { around, layoutGraph } from './graph'

const page = (id: string) => ({ id, kind: 'client' as const, title: id, clientId: null, updatedAt: '' })

describe('brain graph layout', () => {
  it('is deterministic, stays inside the frame, and keeps linked pages closer', () => {
    const pages = ['a', 'b', 'c', 'd', 'e'].map(page)
    const links = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }]
    const one = layoutGraph(pages, links)
    expect(layoutGraph(pages, links)).toEqual(one)
    for (const p of one) for (const v of [p.x, p.y]) expect(v >= 0 && v <= 1).toBe(true)
    const at = (id: string) => one.find((p) => p.id === id)!
    const dist = (a: string, b: string) => Math.hypot(at(a).x - at(b).x, at(a).y - at(b).y)
    expect(dist('a', 'b')).toBeLessThan(dist('a', 'e'))
    expect(at('b').degree).toBe(2)
  })
})

it('what is around a page: those it links to, those that link to it, and the links among them', () => {
  const pages = ['a', 'b', 'c', 'd', 'e'].map(page)
  const links = [{ from: 'a', to: 'b' }, { from: 'c', to: 'a' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }]
  const near = around('a', pages, links)
  expect(near.pages.map((p) => p.id)).toEqual(['a', 'b', 'c'])
  expect(near.links).toEqual(links.slice(0, 3))
  expect(around('e', pages, links)).toEqual({ pages: [page('e')], links: [] })
})
