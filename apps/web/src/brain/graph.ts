import type { BrainKind, BrainLink, BrainPage } from '../access/data'

/**
 * A small force layout for the brain graph (M7), deterministic so the same brain always looks the
 * same: nodes start on a circle, links pull, nodes push apart, a weak pull keeps them centred.
 * Positions are in 0..1 on both axes. The Library wall shows it as it is; the Brain's graph starts from it.
 */
export type Placed = { id: string; title: string; kind: BrainKind; x: number; y: number; degree: number }

export const KIND_COLOR: Record<BrainKind, string> = {
  client: '#c7772b', project: '#4f7fa8', person: '#5b8f5e', decision: '#a2547f', topic: '#8a7a58', document: '#6f6a64',
}

/** What the kinds are called, together and one by one. */
export const KIND_LABEL: Record<BrainKind, string> = { client: 'Clients', project: 'Projects', person: 'People', decision: 'Decisions', topic: 'Meetings', document: 'Documents' }
export const KIND_NAME: Record<BrainKind, string> = { client: 'Client', project: 'Project', person: 'Person', decision: 'Decision', topic: 'Meeting', document: 'Document' }

/** A page, the pages it is linked with either way, and the links among all of them. */
export function around(id: string, pages: BrainPage[], links: BrainLink[]): { pages: BrainPage[]; links: BrainLink[] } {
  const near = new Set([id, ...links.flatMap((l) => (l.from === id ? [l.to] : l.to === id ? [l.from] : []))])
  return { pages: pages.filter((p) => near.has(p.id)), links: links.filter((l) => near.has(l.from) && near.has(l.to)) }
}

export function layoutGraph(pages: BrainPage[], links: BrainLink[], steps = 220): Placed[] {
  const n = pages.length
  if (!n) return []
  const index = new Map(pages.map((p, i) => [p.id, i]))
  const edges = links.map((l) => [index.get(l.from), index.get(l.to)] as const).filter((e): e is readonly [number, number] => e[0] !== undefined && e[1] !== undefined)
  const degree = new Array<number>(n).fill(0)
  for (const [a, b] of edges) { degree[a] += 1; degree[b] += 1 }
  const x = pages.map((_, i) => Math.cos((2 * Math.PI * i) / n) * 0.35)
  const y = pages.map((_, i) => Math.sin((2 * Math.PI * i) / n) * 0.35)
  const ideal = Math.min(0.25, 0.9 / Math.sqrt(n))
  for (let step = 0; step < steps; step += 1) {
    const heat = 0.08 * (1 - step / steps) + 0.004
    const fx = new Array<number>(n).fill(0)
    const fy = new Array<number>(n).fill(0)
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const dx = x[i] - x[j], dy = y[i] - y[j]
        const d2 = Math.max(dx * dx + dy * dy, 1e-4)
        const push = (ideal * ideal) / d2 * 0.05
        fx[i] += dx * push; fy[i] += dy * push; fx[j] -= dx * push; fy[j] -= dy * push
      }
    }
    for (const [a, b] of edges) {
      const dx = x[b] - x[a], dy = y[b] - y[a]
      const d = Math.max(Math.hypot(dx, dy), 1e-3)
      const pull = (d - ideal) * 0.5
      fx[a] += (dx / d) * pull; fy[a] += (dy / d) * pull; fx[b] -= (dx / d) * pull; fy[b] -= (dy / d) * pull
    }
    for (let i = 0; i < n; i += 1) {
      fx[i] -= x[i] * 0.05; fy[i] -= y[i] * 0.05
      const f = Math.hypot(fx[i], fy[i])
      const k = f > heat ? heat / f : 1
      x[i] += fx[i] * k; y[i] += fy[i] * k
    }
  }
  const [minX, maxX, minY, maxY] = [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)]
  const span = Math.max(maxX - minX, maxY - minY, 1e-3)
  return pages.map((p, i) => ({
    id: p.id, title: p.title, kind: p.kind, degree: degree[i],
    x: 0.5 + ((x[i] - (minX + maxX) / 2) / span) * 0.9,
    y: 0.5 + ((y[i] - (minY + maxY) / 2) / span) * 0.9,
  }))
}
