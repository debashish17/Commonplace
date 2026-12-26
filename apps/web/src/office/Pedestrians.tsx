import { useFrame } from '@react-three/fiber'
import { Suspense, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { BODIES, WORLD } from '@office/shared'
import Body from './Body'
import { WALK_Y } from './city'
import type { Motion } from './moves'
import { seeded } from './random'

/**
 * People walking past on the pavements round the office: nobody's player, drawn by each browser
 * alike from the clock, without a name. They go round the block, some one way on the line nearer
 * the street, the others the other way nearer the building, so nobody walks through anybody.
 *
 * The lines keep clear of what stands on the pavements (city.ts): the street trees on the north
 * side at z -4.4, the planters at x -2.1 and z D + 1.6, the bike racks at z D + 3, the benches
 * on the window side at x W + 1.75.
 */

const { width: W, depth: D } = WORLD
const COUNT = 9
/** Each way's loop round the block: [west x, north z, east x, south z]. */
const LINES = { out: [-4.5, -2.9, W + 1.2, D + 4.9], in: [-3.6, -2.2, W + 0.7, D + 4.2] } as const
const TURN = 6   // how fast someone turns at a corner (1/s)

type Loop = { corners: [number, number][]; length: number }

function loop([x0, z0, x1, z1]: readonly number[], reverse: boolean): Loop {
  const corners: [number, number][] = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]
  if (reverse) corners.reverse()
  return { corners, length: 2 * (x1 - x0) + 2 * (z1 - z0) }
}

/** Where on its loop somebody is `s` metres from its first corner, and which way they face. */
function along({ corners }: Loop, s: number): { x: number; z: number; facing: number } {
  for (let i = 0; ; i = (i + 1) % 4) {
    const [ax, az] = corners[i], [bx, bz] = corners[(i + 1) % 4]
    const side = Math.hypot(bx - ax, bz - az)
    if (s <= side) {
      const k = s / side
      return { x: ax + (bx - ax) * k, z: az + (bz - az) * k, facing: Math.atan2(bx - ax, bz - az) }
    }
    s -= side
  }
}

type Walker = { body: string; loop: Loop; start: number; speed: number }

function walkers(): Walker[] {
  const rand = seeded(73)
  const ways = [loop(LINES.out, false), loop(LINES.in, true)]
  return Array.from({ length: COUNT }, (_, i) => {
    const way = ways[i % 2]
    return {
      body: BODIES[(i * 5 + 3) % BODIES.length].id,
      loop: way,
      start: ((i + rand() * 0.6) / COUNT) * way.length,
      speed: 1.15 + rand() * 0.3,
    }
  })
}

function Walking({ walker }: { walker: Walker }) {
  const root = useRef<THREE.Group>(null)
  const motion = useRef<Motion>({ pose: 'walk', speed: walker.speed })
  useFrame(({ clock }, dt) => {
    const g = root.current
    if (!g) return
    const at = along(walker.loop, (walker.start + clock.elapsedTime * walker.speed) % walker.loop.length)
    g.position.set(at.x, WALK_Y, at.z)
    const turn = Math.atan2(Math.sin(at.facing - g.rotation.y), Math.cos(at.facing - g.rotation.y))
    g.rotation.y += turn * Math.min(1, dt * TURN)
  })
  return <group ref={root}><Body bodyId={walker.body} motion={() => motion.current} /></group>
}

export default function Pedestrians() {
  const all = useMemo(walkers, [])
  return <>{all.map((w, i) => <Suspense key={i} fallback={null}><Walking walker={w} /></Suspense>)}</>
}
