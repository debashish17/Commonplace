import type { ReactNode } from 'react'
import Wordmark from '../pals/Wordmark'
import Picture from './Picture'
import { usePage } from './usePage'
import './entry.css'

const PLACES = {
  acme: { alt: 'The Acme room: Theo and Priya sit at a round table, and one chair is free.', notes: { theo: <span className="speaker">Theo</span>, chair: <span className="speaker free">Your chair</span> } },
  entrance: { alt: 'The front door of the office, with somebody at the reception.', notes: {} },
}

/** The two pages before the office, signing in and the demo: what to do there, beside a picture of the place. */
export default function Door({ place, title, hello = false, children }: { place: keyof typeof PLACES; title: string; hello?: boolean; children: ReactNode }) {
  usePage(`${title} · Commonplace`)
  return (
    <div className="entry">
      <header className="top"><Wordmark first={hello ? 'hello' : undefined} /></header>
      <main className="entry-words">{children}</main>
      <Picture name={place} first sizes="(min-width: 900px) 60vw, 100vw" {...PLACES[place]} />
    </div>
  )
}
