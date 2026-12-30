/** Names of what draws WebGL on the processor, in place of a graphics card: Chrome's, Mesa's and Windows' own. */
const NO_CARD = /swiftshader|llvmpipe|softpipe|software|basic render/i
export const isSoftware = (renderer: string): boolean => NO_CARD.test(renderer)

let plain: boolean | null = null
/**
 * Whether the office is drawn plainly (2026-12-31). Without a graphics card, drawn in full, it took a
 * minute or more to open and the page hardly answered. Plainly it has no shadows, effects,
 * reflections or street outside, and fewer pixels and frames; everything in it works the same.
 */
export function plainDrawing(): boolean {
  if (plain !== null) return plain
  const gl = document.createElement('canvas').getContext('webgl2')
  if (!gl) return (plain = false)
  const named = gl.getExtension('WEBGL_debug_renderer_info')
  plain = isSoftware(String(gl.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : gl.RENDERER)))
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return plain
}

/** How often a plain office looks whether it is time for the next frame. */
export const PLAIN_TICK_MS = 30
export const PLAIN_DPR = 0.5
/** The longest rest between two frames: the first one makes every program, and takes many seconds. */
export const PLAIN_REST_MS = 1000
/** The longest wait to hear that a frame is drawn: now and then the browser never says so. */
export const PLAIN_WAIT_MS = 1000
