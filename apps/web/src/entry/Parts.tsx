/**
 * The parts of the system and what passes between them, drawn on the office's own axes: x runs up
 * to the right, z down to the right. Every secret key is in the server, in the middle.
 */
const K = 30, UP = 0.57735 * K
const at = (x: number, y: number, z: number): [number, number] => [340 + K * (x + z), 270 - UP * (x - z) - 34 * y]
const poly = (...points: [number, number][]) => points.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ')

type Tint = { top: string; left: string; right: string; line?: string }
const OAK: Tint = { top: '#dba768', left: '#a1662f', right: '#c08444' }
const SLATE: Tint = { top: '#e4eaef', left: '#96a4b1', right: '#b7c2cc' }
const INK: Tint = { top: '#4a4844', left: '#1f1f1f', right: '#34322f' }
const PAPER: Tint = { top: '#ffffff', left: '#dedad0', right: '#efece4', line: '#8b877c' }

/** A box on the floor: its middle, its size, and the three faces you see. */
function Box({ x, z, w, d, h, from = 0, tint }: { x: number; z: number; w: number; d: number; h: number; from?: number; tint: Tint }) {
  const [x0, x1, z0, z1, y] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2, from + h]
  const line = { stroke: tint.line ?? 'none', strokeWidth: 1.5, strokeLinejoin: 'round' as const }
  return (
    <g>
      <polygon points={poly(at(x0, y, z0), at(x0, y, z1), at(x0, from, z1), at(x0, from, z0))} fill={tint.left} {...line} />
      <polygon points={poly(at(x0, y, z1), at(x1, y, z1), at(x1, from, z1), at(x0, from, z1))} fill={tint.right} {...line} />
      <polygon points={poly(at(x0, y, z0), at(x1, y, z0), at(x1, y, z1), at(x0, y, z1))} fill={tint.top} {...line} />
    </g>
  )
}

/** Something passes between two points of the floor, both ways or only to the second. */
function Way({ from, to, back = true }: { from: [number, number]; to: [number, number]; back?: boolean }) {
  const [a, b] = [at(from[0], 0, from[1]), at(to[0], 0, to[1])]
  const angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI
  const head = 'M0 0 L-9 -5 L-9 5 Z'
  return (
    <g fill="#5f5d57">
      <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#5f5d57" strokeWidth="2" />
      <path d={head} transform={`translate(${b[0]} ${b[1]}) rotate(${angle})`} />
      {back && <path d={head} transform={`translate(${a[0]} ${a[1]}) rotate(${angle + 180})`} />}
    </g>
  )
}

/** What passes there, in one or two short lines beside the arrow. */
function Passes({ x, y, anchor = 'start', what }: { x: number; y: number; anchor?: 'start' | 'middle' | 'end'; what: string[] }) {
  return <text className="passes" y={y} textAnchor={anchor}>{what.map((w, i) => <tspan key={w} x={x} dy={i ? 17 : 0}>{w}</tspan>)}</text>
}

function Name({ x, y, name, what }: { x: number; y: number; name: string; what?: string }) {
  return (
    <text x={x} y={y} textAnchor="middle">
      <tspan className="part-name">{name}</tspan>
      {what && <tspan className="part-what" x={x} dy="19">{what}</tspan>}
    </text>
  )
}

const SAID = 'Your browser sends steps, words and questions to the office server, reads the records in Postgres as you, and exchanges sound and video with LiveKit, with a pass from the server for each call. The server searches Postgres as you, gives the language model your words and records you may see, and checks what comes back. It tells LiveKit who has left a call.'

export default function Parts() {
  return (
    <figure className="parts">
      <svg viewBox="44 6 636 494" role="img" aria-label="The parts, and what passes between them" aria-describedby="parts-said">
        <Way from={[-5.65, 0]} to={[-1.8, 0]} />
        <Way from={[0, -1.9]} to={[0, -6.5]} back={false} />
        <Way from={[1.9, 0]} to={[6.2, 0]} />
        <Way from={[0, 1.9]} to={[0, 5]} />
        <Way from={[-6.84, 1.24]} to={[-1.58, 6.5]} />
        <Way from={[-5.13, -2.47]} to={[-1.22, -6.38]} />

        {/* LiveKit: a phone booth */}
        <Box x={0} z={-7.6} w={1.8} d={1.8} h={2} tint={{ top: '#34322f', left: '#bfccd2', right: '#d8e1e7', line: '#1f1f1f' }} />
        {/* the model */}
        <Box x={7.6} z={0} w={2.4} d={2.4} h={1.5} tint={PAPER} />
        {/* the server */}
        <Box x={0} z={0} w={3.2} d={3.2} h={0.9} tint={OAK} />
        {[0.28, 0.56].map((y) => <polyline key={y} points={poly(at(-1.2, y, 1.6), at(1.2, y, 1.6))} stroke="#7b4d22" strokeWidth="2" fill="none" />)}
        {/* the browser: a laptop */}
        <Box x={-7.6} z={0} w={1.9} d={1.7} h={0.1} tint={{ top: '#5a5752', left: '#1f1f1f', right: '#34322f' }} />
        <Box x={-6.72} z={0} w={0.14} d={1.7} h={1.35} from={0.1} tint={{ ...INK, left: '#dfe5ea', line: '#1f1f1f' }} />
        {/* Postgres: drawers */}
        <Box x={0} z={7.6} w={2.4} d={2.4} h={1.9} tint={SLATE} />
        {[0.63, 1.27].map((y) => <polyline key={y} points={poly(at(-1.2, y, 8.8), at(1.2, y, 8.8))} stroke="#74828f" strokeWidth="1.5" fill="none" />)}
        {[0.4, 1.03, 1.67].map((y) => <polyline key={y} points={poly(at(-0.35, y, 8.8), at(0.35, y, 8.8))} stroke="#3c4650" strokeWidth="3" strokeLinecap="round" fill="none" />)}

        <Name x={112} y={26} name="LiveKit" />
        <Name x={568} y={26} name="Language model" />
        <Name x={340} y={170} name="Office server" />
        <Name x={112} y={468} name="Your browser" what="React, Three.js" />
        <Name x={568} y={468} name="Postgres" what="records, and who may see them" />

        <Passes x={98} y={240} anchor="end" what={['sound,', 'video']} />
        <Passes x={200} y={160} what={['who left', 'a call']} />
        <Passes x={478} y={218} what={['words, and records you', 'may see; reply is checked']} />
        <Passes x={214} y={300} anchor="end" what={['steps, words,', 'questions']} />
        <Passes x={452} y={300} what={['searched', 'as you']} />
        <Passes x={330} y={400} anchor="middle" what={['read as you']} />
      </svg>
      <figcaption id="parts-said">{SAID}</figcaption>
    </figure>
  )
}
