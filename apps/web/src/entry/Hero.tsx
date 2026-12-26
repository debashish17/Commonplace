import { Suspense, lazy, useEffect, useState } from 'react'
import Picture from './Picture'

const HeroScene = lazy(() => import('./HeroScene'))

/** Wide enough that the picture is shown whole, motion is welcome, data is not scarce, and there is WebGL. */
function live(): boolean {
  if (typeof window === 'undefined') return false
  const saving = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
  if (saving || !matchMedia('(min-width: 1180px)').matches || matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  try { return !!document.createElement('canvas').getContext('webgl2') } catch { return false }
}

/**
 * The top of the front page: the picture of the office, and once the page is up, the same part of
 * the office live on top of it (HeroScene), where people move and wave back when clicked. On a
 * narrow screen, with less motion asked for, or saving data, the picture stays.
 */
export default function Hero() {
  const [on, setOn] = useState(false)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!live()) return
    // after the page has been drawn and its picture has come: the scene's files do not hold it up
    const idle = (window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback
    const later = () => {
      if (idle) idle(() => setOn(true), { timeout: 1500 })
      else setTimeout(() => setOn(true), 300)
    }
    if (document.readyState === 'complete') later()
    else window.addEventListener('load', later, { once: true })
  }, [])
  return (
    <Picture name="office" first sizes="(min-width: 1180px) 100vw, 230vw" className={ready ? 'is-live' : ''}
      notes={{ theo: <span className="speaker">Theo</span> }}
      alt="A cut-away model of an office: glass meeting rooms along a corridor, with people meeting, working and walking.">
      {on && <Suspense fallback={null}><HeroScene onReady={() => setReady(true)} /></Suspense>}
    </Picture>
  )
}
