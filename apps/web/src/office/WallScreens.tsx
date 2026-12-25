import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import {
  CLIENT_STATUS_LABEL,
  ClientStatus,
  ZONES,
  roomScreen,
  shortDate,
  type ClientStatus as Status,
} from '@office/shared'
import { useApp } from '../app/store'
import { dayOf, loadClientRecords, loadClients, loadRooms, useClientPick, useRecords, type ClientRow, type RoomRecord } from '../access/data'

/**
 * Wall screens (M4): a room given to a client or project shows its record on the room's TV:
 * status, the next milestone, open tasks and promises, and the latest timeline lines. People
 * who may not see the record (guests, members off a private client) see only that it is private.
 * Drawn to a canvas texture, so it sits in the scene (people walk in front of it). Click to open.
 */
export type Screen = {
  zoneId: string
  title: string
  subtitle: string
  status: Status | null
  lines: { label: string; value: string }[]
  timeline: string[]
  clientId: string | null
}

const STATUS_COLOUR: Record<Status, string> = { active: '#5fb878', at_risk: '#e0a03a', paused: '#9aa3ad', closed: '#6b7380' }
const zoneName = (id: string) => ZONES.find((z) => z.id === id)?.name ?? id

async function loadScreens(rooms: RoomRecord[], clients: ClientRow[]): Promise<Screen[]> {
  return Promise.all(rooms.map(async (room): Promise<Screen> => {
    const client = clients.find((c) => c.id === room.clientId || c.projects.some((p) => p.id === room.projectId))
    if (!client) {
      return { zoneId: room.zoneId, title: zoneName(room.zoneId), subtitle: 'Private to the team', status: null, lines: [], timeline: [], clientId: null }
    }
    const project = client.projects.find((p) => p.id === room.projectId) ?? null
    const ids = project ? [project.id] : client.projects.map((p) => p.id)
    const r = await loadClientRecords(client.id, ids)
    const next = r.milestones.filter((m) => m.status === 'upcoming').sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'))[0]
    const open = r.tasks.filter((t) => t.status !== 'done')
    const blocked = open.filter((t) => t.status === 'blocked').length
    const promises = r.promises.filter((p) => p.status === 'open')
    const timeline = r.timeline.filter((t) => !project || t.projectId === project.id || t.projectId === null)
    return {
      zoneId: room.zoneId,
      title: project ? project.name : client.name,
      subtitle: project ? client.name : client.contact.name ? `Contact: ${client.contact.name}` : '',
      status: ClientStatus.safeParse(client.status).success ? (client.status as Status) : null,
      lines: [
        { label: 'Next milestone', value: next ? `${next.name}${next.dueDate ? ` · ${shortDate(next.dueDate)}` : ''}` : 'None' },
        { label: 'Open tasks', value: `${open.length}${blocked ? ` (${blocked} blocked)` : ''}` },
        { label: 'Promises', value: promises.length ? `${promises.length} open${promises[0].dueDate ? ` · next ${shortDate(promises[0].dueDate)}` : ''}` : 'None open' },
      ],
      timeline: timeline.slice(0, 3).map((t) => `${dayOf(t.at)}  ${t.text}`),
      clientId: client.id,
    }
  }))
}

function fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text
  let t = text
  while (t.length > 1 && ctx.measureText(`${t}…`).width > width) t = t.slice(0, -1)
  return `${t}…`
}

function draw(screen: Screen, w: number, h: number): THREE.CanvasTexture {
  const W = 1024
  const H = Math.round((W * h) / w)
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#1b1f24'
  ctx.fillRect(0, 0, W, H)
  // Read from across the room at an angle: few lines, large type.
  const pad = 44
  ctx.fillStyle = '#ffffff'
  ctx.font = '700 92px system-ui, sans-serif'
  ctx.textBaseline = 'top'
  ctx.fillText(fit(ctx, screen.title, W - pad * 2 - 300), pad, pad)
  if (screen.status) {
    const label = CLIENT_STATUS_LABEL[screen.status]
    ctx.font = '700 44px system-ui, sans-serif'
    const tw = ctx.measureText(label).width + 48
    ctx.fillStyle = STATUS_COLOUR[screen.status]
    ctx.beginPath()
    ctx.roundRect(W - pad - tw, pad + 14, tw, 68, 34)
    ctx.fill()
    ctx.fillStyle = '#111418'
    ctx.fillText(label, W - pad - tw + 24, pad + 26)
  }
  ctx.fillStyle = '#9aa6b2'
  ctx.font = '400 44px system-ui, sans-serif'
  ctx.fillText(fit(ctx, screen.subtitle, W - pad * 2), pad, pad + 110)
  let y = pad + 190
  for (const line of screen.lines) {
    ctx.fillStyle = '#9aa6b2'
    ctx.font = '400 42px system-ui, sans-serif'
    ctx.fillText(line.label, pad, y)
    ctx.fillStyle = '#ffffff'
    ctx.font = '600 48px system-ui, sans-serif'
    ctx.fillText(fit(ctx, line.value, W - pad * 2 - 330), pad + 330, y - 4)
    y += 66
  }
  if (screen.timeline.length) {
    y += 14
    ctx.fillStyle = '#3a424c'
    ctx.fillRect(pad, y, W - pad * 2, 2)
    y += 22
    ctx.font = '400 40px system-ui, sans-serif'
    for (const line of screen.timeline) {
      if (y > H - 56) break
      ctx.fillStyle = '#c9d1d9'
      ctx.fillText(fit(ctx, line, W - pad * 2), pad, y)
      y += 54
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

export function WallScreen({ screen }: { screen: Screen }) {
  const face = roomScreen(screen.zoneId)
  const texture = useMemo(() => (face ? draw(screen, face.w, face.h) : null), [screen, face])
  useEffect(() => () => texture?.dispose(), [texture])
  const pick = useClientPick((s) => s.pick)
  const setSection = useApp((s) => s.setSection)
  if (!face || !texture) return null
  return (
    <mesh
      name={`wall-screen-${screen.zoneId}`}
      position={[face.x, face.y, face.z]}
      onClick={screen.clientId ? (e) => { e.stopPropagation(); pick(screen.clientId!); setSection('clients') } : undefined}
      onPointerOver={screen.clientId ? () => { document.body.style.cursor = 'pointer' } : undefined}
      onPointerOut={() => { document.body.style.cursor = '' }}
    >
      <planeGeometry args={[face.w * 0.93, face.h * 0.86]} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  )
}

export default function WallScreens() {
  const rooms = useRecords(loadRooms).data
  const clients = useRecords(loadClients).data
  const key = JSON.stringify([rooms, clients])
  const screens = useRecords(() => (rooms && clients ? loadScreens(rooms, clients) : Promise.resolve([])), key).data ?? []
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__wallScreens = screens
  }, [screens])
  return <>{screens.map((s) => <WallScreen key={s.zoneId} screen={s} />)}</>
}
