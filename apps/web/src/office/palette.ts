import * as THREE from 'three'

/** Colour tokens from DESIGN_SPEC.md section 4. */
export const PALETTE = {
  floor: '#B9BBBE',
  floorLight: '#D2D3D4',
  wallWhite: '#F4F4F2',
  frameDark: '#1E2126',
  glass: '#BFD9E6',
  background: '#DFE5EA',
} as const

/** The fixed camera: true isometric from the south-west (azimuth 45, elevation 35.264 degrees). */
export const VIEW_DIR = new THREE.Vector3(-1, 1, 1).normalize()
export const ELEVATION = Math.asin(VIEW_DIR.y)
/** Upright cut-outs turn to face the camera's azimuth (their normal points south-west). */
export const SPRITE_YAW = Math.atan2(VIEW_DIR.x, VIEW_DIR.z)

export const TONES = ['#c8894a', '#6f8fa8', '#7c9a6e', '#b07a8c', '#8a7fb0', '#c9a14a', '#5f9e98']
/** The same name always gets the same colour. */
export function toneFor(name: string): string {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return TONES[h % TONES.length]
}
