import { create } from 'zustand'

/** `?trial` shows the M2 character trial instead of the normal office (docs/rethink/CHARACTER_TRIAL.md). */
export const TRIAL = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('trial')

export type SlotId = 'free' | 'own' | 'mixamo' | 'paid'
export const SLOTS: { id: SlotId; label: string; note: string }[] = [
  { id: 'free', label: 'Free pack', note: 'Quaternius · CC0' },
  { id: 'own', label: 'Own build', note: 'Blender, our rig' },
  { id: 'mixamo', label: 'Mixamo', note: 'Adobe · free, no redistribution' },
  { id: 'paid', label: 'Paid kit', note: 'not trialled' },
]
/** Where each candidate and the shared animations are served from (not committed: see .gitignore). */
export const slotUrl = (id: SlotId) => `/assets/trial/${id}.glb`
/** Shared animation sets: every candidate is retargeted onto each. */
export const ANIMATION_SOURCES = [
  { url: '/assets/trial/animations.glb', prefix: '' },
  { url: '/assets/trial/mixamo-moves.glb', prefix: 'Mixamo · ' },
]

export type SlotInfo = {
  state: 'loading' | 'missing' | 'ready' | 'failed'
  triangles?: number
  bones?: number
  /** Share of the 16 main body bones the shared animations can drive (0..1). */
  coverage?: number
  morphs?: number
  materials?: number
  /** Separate parts in the file, and meshes left after merging per material. */
  parts?: number
  meshes?: number
}

type Trial = {
  clips: string[]
  clip: string | null
  crowd: SlotId | null
  slots: Record<SlotId, SlotInfo>
  stats: { fps: number; triangles: number; calls: number }
  animations: 'loading' | 'missing' | 'ready'
}

export const useTrial = create<Trial>(() => ({
  clips: [],
  clip: null,
  crowd: null,
  slots: { free: { state: 'loading' }, own: { state: 'loading' }, mixamo: { state: 'loading' }, paid: { state: 'loading' } },
  stats: { fps: 0, triangles: 0, calls: 0 },
  animations: 'loading',
}))

export function setSlot(id: SlotId, info: SlotInfo) {
  useTrial.setState((s) => ({ slots: { ...s.slots, [id]: info } }))
}
