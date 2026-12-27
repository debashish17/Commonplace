import { useEffect, useMemo, useRef, useState } from 'react'
import ForceGraph2D, { type ForceGraphMethods, type LinkObject, type NodeObject } from 'react-force-graph-2d'
import type { BrainKind, BrainLink, BrainPage } from '../access/data'
import { useSpace } from '../app/useSpace'
import { KIND_COLOR, layoutGraph } from './graph'

type Dot = { id: string; title: string; kind: BrainKind; degree: number; x: number; y: number }
type Node = NodeObject<Dot>
type Link = LinkObject<Dot>

const EDGE = '#d6d0c3'
const LIT = '#a0611d'
/** How far apart pages settle, and how large the whole of a small graph may be shown. */
const APART = 95
const LARGEST = 1.5
const MARGIN = { x: 64, y: 36 }
const SETTLES_MS = 3500
const FEW = 12

const radius = (d: Dot) => 5 + Math.min(d.degree, 10) * 1.2
/** Its name in the graph: the colour says already that it is a decision, and a long one ends early. */
function nameOf(d: Dot, longest: number): string {
  const name = d.title.replace(/^Decision: /, '')
  return name.length > longest + 2 ? `${name.slice(0, longest).trimEnd()}…` : name
}
const idOf = (end: Link['source']) => (typeof end === 'object' ? end.id : end)

/** Draws every page a little to the middle; the ones without links, which nothing else holds, more. */
function toMiddle() {
  let nodes: Node[] = []
  return Object.assign((alpha: number) => {
    for (const n of nodes) {
      const pull = (n.degree ? 0.07 : 0.3) * alpha
      n.vx = (n.vx ?? 0) - n.x * pull
      n.vy = (n.vy ?? 0) - n.y * pull
    }
  }, { initialize: (all: Node[]) => { nodes = all } })
}

/**
 * Pulls every page back to where it settled first, so a page you drag away and let go returns
 * (`springy`). Off until the graph has settled once; `home` holds those places.
 */
function toHome(home: Map<string, { x: number; y: number }>) {
  let nodes: Node[] = []
  return Object.assign((alpha: number) => {
    for (const n of nodes) {
      const h = home.get(n.id)
      if (!h || n.fx !== undefined) continue
      n.vx = (n.vx ?? 0) + (h.x - n.x) * 0.11 * alpha
      n.vy = (n.vy ?? 0) + (h.y - n.y) * 0.11 * alpha
    }
  }, { initialize: (all: Node[]) => { nodes = all } })
}

/**
 * The pages and their links, as in Obsidian: drag a page and what is linked to it comes along, drag
 * beside it or scroll to look around, point at a page to see its links, click it to open it. `focus`
 * is the page you are reading (its neighbourhood stands beside it, PageView.tsx). `still`: the view
 * itself neither scrolls nor pans, for a graph on a page that scrolls (the front page's example).
 * `springy`: pages bounce more, and one you let go goes back to its place (also the front page's).
 */
export default function BrainGraph({ pages, links, focus, onOpen, still = false, springy = false }: { pages: BrainPage[]; links: BrainLink[]; focus?: string; onOpen: (id: string) => void; still?: boolean; springy?: boolean }) {
  const { ref, width, height } = useSpace()
  const graph = useRef<ForceGraphMethods<Node, Link> | undefined>(undefined)
  const [hover, setHover] = useState<string | null>(null)

  // The records reload with every change anywhere; the graph moves only when it is another graph.
  const key = JSON.stringify([pages.map((p) => [p.id, p.title, p.kind]), links])
  const kept = useRef(new Map<string, Dot>())
  const data = useMemo(() => {
    const size = APART * Math.sqrt(pages.length)
    // Pages begin where `layoutGraph` puts them, so the same brain always opens the same way.
    const nodes: Dot[] = layoutGraph(pages, links).map(({ x, y, ...p }) => Object.assign(kept.current.get(p.id) ?? { x: (x - 0.5) * size, y: (y - 0.5) * size }, p))
    kept.current = new Map(nodes.map((n) => [n.id, n]))
    // Two pages that link to each other are held together, and drawn, once.
    const pairs = new Map(links.filter((l) => kept.current.has(l.from) && kept.current.has(l.to)).map((l) => [[l.from, l.to].sort().join(), l]))
    return { nodes, links: [...pairs.values()].map((l) => ({ source: l.from, target: l.to })) }
  }, [key])
  const near = useMemo(() => new Set(hover ? links.flatMap((l) => (l.from === hover ? [l.to] : l.to === hover ? [l.from] : [])) : []), [key, hover])

  // Everything stays in view while it settles, until you take hold of it yourself.
  const yours = useRef(false)
  const follow = (share: number) => {
    const g = graph.current
    if (!g || yours.current || !data.nodes.length) return
    const xs = data.nodes.map((n) => n.x), ys = data.nodes.map((n) => n.y)
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const zoom = Math.min(LARGEST, (width - 2 * MARGIN.x) / Math.max(right - left, 1), (height - 2 * MARGIN.y) / Math.max(bottom - top, 1))
    const at = g.centerAt(), k = g.zoom()
    g.centerAt(at.x + ((left + right) / 2 - at.x) * share, at.y + ((top + bottom) / 2 - at.y) * share)
    g.zoom(k + (Math.max(zoom, 0.05) - k) * share)
  }
  const drawn = width > 0 && height > 0
  const home = useRef(new Map<string, { x: number; y: number }>())
  // the first time it settles, each page's place is where it goes back to
  const settled = () => { if (springy && !home.current.size) for (const n of data.nodes) home.current.set(n.id, { x: n.x, y: n.y }) }
  useEffect(() => {
    const g = graph.current
    if (!g) return
    g.d3Force('charge')?.strength(-420)
    g.d3Force('link')?.distance(APART).strength(0.35)
    g.d3Force('middle', toMiddle())
    if (springy) g.d3Force('home', toHome(home.current))
  }, [drawn])
  useEffect(() => { yours.current = false }, [focus])
  useEffect(() => { follow(1) }, [width, height])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    // For the browser tests: where on the window a page is drawn.
    const spot = (title: string) => {
      const n = data.nodes.find((d) => d.title === title)
      const box = ref.current?.getBoundingClientRect()
      const p = n && graph.current?.graph2ScreenCoords(n.x, n.y)
      return p && box ? { x: box.left + p.x, y: box.top + p.y } : null
    }
    ;(window as unknown as Record<string, unknown>).__brainGraph = { spot }
  })

  const plain = (id: string) => !hover || id === hover || near.has(id)
  const touches = (l: Link) => hover !== null && (idOf(l.source) === hover || idOf(l.target) === hover)
  const disc = (n: Dot, ctx: CanvasRenderingContext2D, r: number) => { ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 2 * Math.PI) }
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  return (
    <div ref={ref} className="brain-graph" role="img" aria-label={`Graph of ${pages.length} pages and ${links.length} links`}
      onPointerDown={() => { yours.current = true }} onWheel={() => { yours.current = true }}>
      {drawn && (
        <ForceGraph2D ref={graph} graphData={data} width={width} height={height} minZoom={0.05} maxZoom={6} enableZoomInteraction={!still} enablePanInteraction={!still}
          warmupTicks={calm ? 200 : 0} cooldownTime={calm ? 0 : springy ? Infinity : SETTLES_MS} onEngineTick={() => follow(0.2)} onEngineStop={() => { settled(); follow(calm ? 1 : 0.2) }}
          d3VelocityDecay={springy && !calm ? 0.1 : 0.4} d3AlphaMin={springy ? 0.004 : undefined}
          onNodeDragEnd={(n) => { if (!springy) return; n.fx = undefined; n.fy = undefined; graph.current?.d3ReheatSimulation() }}
          linkColor={(l) => (touches(l) ? LIT : hover ? '#ebe7de' : EDGE)} linkWidth={(l) => (touches(l) ? 2 : 1.2)}
          nodeCanvasObject={(n, ctx, scale) => {
            const r = radius(n)
            ctx.globalAlpha = plain(n.id) ? 1 : 0.2
            disc(n, ctx, r + (n.id === focus ? 4 : 2) / scale)
            ctx.fillStyle = n.id === focus ? '#1f1f1f' : '#fff'
            ctx.fill()
            disc(n, ctx, r)
            ctx.fillStyle = KIND_COLOR[n.kind]
            ctx.fill()
            ctx.globalAlpha = 1
          }}
          nodePointerAreaPaint={(n, colour, ctx, scale) => { disc(n, ctx, radius(n) + 4 / scale); ctx.fillStyle = colour; ctx.fill() }}
          onRenderFramePost={(ctx, scale) => {
            // Names last, over every page: all of a few, else the well-linked ones, the rest when you come close or point at them.
            ctx.textAlign = 'center'
            ctx.textBaseline = 'top'
            ctx.lineJoin = 'round'
            for (const n of data.nodes) {
              if (hover ? !plain(n.id) : data.nodes.length > FEW && n.id !== focus && n.degree < 3 && scale < 1.2) continue
              ctx.font = `${n.id === hover || n.id === focus ? 700 : 500} ${12 / scale}px Inter, system-ui, sans-serif`
              ctx.lineWidth = 3 / scale
              ctx.strokeStyle = '#fff'
              ctx.fillStyle = '#3b372f'
              const y = n.y + radius(n) + 5 / scale
              const name = n.id === hover ? n.title : nameOf(n, width < 500 ? 20 : 34)
              ctx.strokeText(name, n.x, y)
              ctx.fillText(name, n.x, y)
            }
          }}
          onNodeHover={(n) => setHover(n?.id ?? null)} onNodeClick={(n) => { if (n.id !== focus) onOpen(n.id) }} />
      )}
    </div>
  )
}
