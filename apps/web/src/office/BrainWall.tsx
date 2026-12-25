import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { BRAIN_WALL } from '@office/shared'
import { loadBrain, useRecords, type BrainLink, type BrainPage } from '../access/data'
import { useApp } from '../app/store'
import { useGuest } from '../auth/store'
import { KIND_COLOR, layoutGraph } from '../brain/graph'
import { useBrainPick } from '../brain/BrainSection'

/**
 * The Library's graph wall (M7): the company brain as a graph on a free-standing screen, in the
 * same dark-glass look as the room TVs. It grows as pages and links arrive. Click it to open the
 * Brain. Guests (who see no brain) see an empty wall with its name only, and cannot open it.
 */
function draw(pages: BrainPage[], links: BrainLink[]): THREE.CanvasTexture {
  const W = 1400
  const H = Math.round((W * BRAIN_WALL.h) / BRAIN_WALL.w)
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#1b1f24'
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = '#ffffff'
  ctx.font = '700 64px system-ui, sans-serif'
  ctx.textBaseline = 'top'
  ctx.fillText('Company brain', 48, 40)
  ctx.fillStyle = '#9aa6b2'
  ctx.font = '400 40px system-ui, sans-serif'
  ctx.fillText(pages.length ? `${pages.length} pages · ${links.length} links` : 'Fills in as the office works', 48, 118)
  const top = 190, pad = 60
  const placed = layoutGraph(pages, links)
  const at = new Map(placed.map((p) => [p.id, p]))
  const px = (x: number) => pad + x * (W - pad * 2)
  const py = (y: number) => top + y * (H - top - pad)
  ctx.strokeStyle = 'rgba(201, 209, 217, .28)'
  ctx.lineWidth = 3
  for (const l of links) {
    const a = at.get(l.from), b = at.get(l.to)
    if (!a || !b) continue
    ctx.beginPath()
    ctx.moveTo(px(a.x), py(a.y))
    ctx.lineTo(px(b.x), py(b.y))
    ctx.stroke()
  }
  for (const p of placed) {
    const r = 9 + Math.min(p.degree, 10) * 2
    ctx.fillStyle = KIND_COLOR[p.kind]
    ctx.beginPath()
    ctx.arc(px(p.x), py(p.y), r, 0, Math.PI * 2)
    ctx.fill()
    if (p.kind === 'client' || p.degree >= 6) {
      ctx.fillStyle = '#e6edf3'
      ctx.font = '600 34px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(p.title, px(p.x), py(p.y) - r - 40)
      ctx.textAlign = 'left'
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

export default function BrainWall() {
  const brain = useRecords(loadBrain).data
  const pages = brain?.pages ?? []
  const links = brain?.links ?? []
  const texture = useMemo(() => draw(pages, links), [pages, links])
  useEffect(() => () => texture.dispose(), [texture])
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__brainWall = { pages: pages.length, links: links.length }
  }, [pages.length, links.length])
  const setMode = useApp((s) => s.setMode)
  const setSection = useApp((s) => s.setSection)
  const pick = useBrainPick((s) => s.pick)
  const guest = useGuest()
  const { x, y, z, w, h, depth } = BRAIN_WALL
  return (
    <group name="brain-wall" position={[x, 0, z]}>
      {/* stand: a dark frame on two feet */}
      <mesh position={[0, y, 0]} castShadow>
        <boxGeometry args={[w + 0.08, h + 0.08, depth]} />
        <meshStandardMaterial color="#2a2e33" roughness={0.6} />
      </mesh>
      {[-w / 2 + 0.25, w / 2 - 0.25].map((fx) => (
        <mesh key={fx} position={[fx, 0.02, 0]}>
          <boxGeometry args={[0.08, 0.04, 0.5]} />
          <meshStandardMaterial color="#2a2e33" roughness={0.6} />
        </mesh>
      ))}
      <mesh position={[0, (y - h / 2) / 2, 0]}>
        <boxGeometry args={[0.06, y - h / 2, 0.06]} />
        <meshStandardMaterial color="#2a2e33" roughness={0.6} />
      </mesh>
      <mesh
        position={[0, y, depth / 2 + 0.004]}
        onClick={guest ? undefined : (e) => { e.stopPropagation(); pick(null); setMode('workspace'); setSection('brain') }}
        onPointerOver={guest ? undefined : () => { document.body.style.cursor = 'pointer' }}
        onPointerOut={() => { document.body.style.cursor = '' }}
      >
        <planeGeometry args={[w, h]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </group>
  )
}
