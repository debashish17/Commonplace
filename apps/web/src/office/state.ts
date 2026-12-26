import { create } from 'zustand'
import { WORLD, type Zone } from '@office/shared'
import type { Sitter } from './seating'

/** Where the local avatar is, updated every frame by Me and read by the camera, the sun's
 * shadow frustum and wall fading. A plain object, so moving does not re-render React. */
export const avatar = {
  x: WORLD.spawn.x,
  z: WORLD.spawn.z,
  facing: Math.PI * 0.75,   // radians about +y; starts looking into the office (north-east)
  pose: 'stand' as string,
  speed: 0,   // m/s over the last step
  /** M9: as the server has it: sit | type | "", and an emote playing. */
  action: '',
  emote: '',
  talking: false,
  sitter: undefined as Sitter | undefined,
}

/** Priority of the frame callback that moves a person, so that their body is posed after it. */
export const FIRST = -1

/** What somebody does as it is drawn: in a call nobody types, they listen. */
export const doing = (p: { action: string; callId: string } | undefined): string =>
  p?.action === 'type' && p.callId ? 'sit' : p?.action ?? ''

/** The camera's look-at point, which eases after the avatar. */
export const view = { x: WORLD.spawn.x, z: WORLD.spawn.z, zoom: 62 }

type OfficeUi = {
  zone: Zone | null
  setZone: (zone: Zone | null) => void
}

export const useOfficeUi = create<OfficeUi>((set) => ({
  zone: null,
  setZone: (zone) => set({ zone }),
}))
