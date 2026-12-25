import type { ReactNode } from 'react'
import { link } from './route'

/** The two pages before the office, signing in and the demo: a place in the office, and what to do there. */
export default function Door({ place, children }: { place: 'acme' | 'entrance'; children: ReactNode }) {
  return (
    <div className="door">
      <main className="door-card">
        <a className="wordmark" {...link('/')}>Commonplace</a>
        {children}
      </main>
      <div className={`door-view ${place}`} aria-hidden="true" />
    </div>
  )
}
