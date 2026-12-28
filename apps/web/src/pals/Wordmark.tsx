import { useEffect, useState } from 'react'
import { link } from '../entry/route'
import Pal, { palMs, type PalName } from './Pal'

/** What the front page's logo does now and then, after its bump: never the same twice in a row. */
const TURNS: PalName[] = ['hello', 'sneeze', 'dance']
const EVERY_MS = 20_000
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The logo and name at the top of the site's pages, a way home. On the front page it bumps in, then
 * every 20 seconds or so takes a turn (only while the tab is in view, and never with reduced motion).
 * Clicked, it sneezes. `first`: what it does when the page opens, on a page other than the front one.
 */
export default function Wordmark({ home = false, first }: { home?: boolean; first?: PalName }) {
  // the front page bumps in; a page can ask for its own first move (sign-in: peekaboo, owner 2026-12-28)
  const [play, setPlay] = useState<{ name: PalName | null; key: number }>({ name: first ?? (home ? 'bump' : null), key: 0 })
  useEffect(() => {
    if (!home || still()) return
    let turn = 0
    let back: ReturnType<typeof setTimeout> | undefined
    const every = setInterval(() => {
      if (document.hidden) return
      const name = TURNS[turn++ % TURNS.length]!
      setPlay((p) => ({ name, key: p.key + 1 }))
      // a loop plays twice and steps back to the still logo; a play-once ends on it by itself
      if (name === 'dance') back = setTimeout(() => setPlay((p) => ({ name: null, key: p.key })), palMs(name) * 2)
    }, EVERY_MS)
    return () => { clearInterval(every); clearTimeout(back) }
  }, [home])
  const to = link('/')
  return (
    <a className="wordmark" {...to} onClick={(e) => { setPlay((p) => ({ name: 'sneeze', key: p.key + 1 })); to.onClick(e) }}>
      <Pal size={30} play={play.name} playKey={play.key} />
      Commonplace
    </a>
  )
}
