/**
 * M11: people ease round to their heading instead of snapping to it. Only the drawn body turns
 * smoothly; the simulated facing (and the server's) is unchanged. Rate in 1/s: 10 turns half a
 * circle in about a third of a second.
 */
export function turnToward(current: number, target: number, dt: number, rate = 10): number {
  const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current))
  if (Math.abs(delta) < 1e-3) return target
  return current + delta * Math.min(1, dt * rate)
}
