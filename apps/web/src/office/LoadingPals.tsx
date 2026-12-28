/**
 * The pals going round and round on the loading screen (owner, 2026-12-28), from a sheet of frames
 * (`pnpm pals:sheet`) stepped through with CSS transforms. The compositor plays those apart from the
 * page, so they stay smooth while the office is being built, which an animated SVG did not.
 * 85 frames, 17 across and 5 down, 25 a second: one loop is LOADING_LOOP_MS.
 * With reduced motion turned on, the still logo.
 */
export default function LoadingPals() {
  return (
    <span className="loading-pals" aria-hidden="true">
      <span className="loading-pals-rows"><img src="/pals/loading-sheet.webp" alt="" draggable={false} /></span>
      <img className="loading-pals-still" src="/pals/soft.svg" alt="" />
    </span>
  )
}
