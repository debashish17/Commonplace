import type { ReactNode } from 'react'
import { useAuth } from '../auth/store'
import Wordmark from '../pals/Wordmark'
import { link, usePath } from './route'
import { usePage } from './usePage'
import './entry.css'

/** The parts of the front page and the pages about the product, in the order the header names them. */
export const SITE = [
  { to: '/#features', label: 'Features' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/security', label: 'Security' },
  { to: '/engineering', label: 'Under the hood' },
] as const

/** How a visitor gets in: the demo, or an invitation on a server that opens no demo offices. */
export const DEMO = {
  to: '/demo', label: 'Try the demo', note: 'No account needed',
  title: 'Theo and Priya are about to start',
  text: 'In the demo you are Maya. You walk in, Theo calls you into the Acme room, and a minute later there is something for you to decide.',
}
export const INVITED: typeof DEMO = {
  to: '/login', label: 'Sign in', note: 'By invitation',
  title: 'Your team is in there',
  text: 'An office is by invitation: an admin adds your address, and you sign in with a link that comes by email. There is no password. For an office of your own, request access.',
}
export const useWayIn = (): typeof DEMO => useAuth((s) => (s.demo || s.phase === 'loading' || s.phase === 'waiting' ? DEMO : INVITED))

function Header() {
  const inside = useAuth((s) => s.phase === 'signedIn')
  const path = usePath()
  return (
    <header className="top">
      <Wordmark home={path === '/'} />
      <nav className="site-nav" aria-label="Product">
        {SITE.map((p) => <a key={p.to} {...link(p.to)} aria-current={path === p.to ? 'page' : undefined}>{p.label}</a>)}
      </nav>
      <a className="btn-plain" {...link(inside ? '/office' : '/login')}>{inside ? 'Open my office' : 'Sign in'}</a>
    </header>
  )
}

function Footer() {
  return (
    <footer className="foot">
      <nav className="foot-nav" aria-label="More">
        <a {...link('/')}>Commonplace</a>
        {SITE.map((p) => <a key={p.to} {...link(p.to)}>{p.label}</a>)}
        <a {...link('/demo')}>Demo</a>
        <a {...link('/contact')}>Get in touch</a>
        <a {...link('/privacy')}>Privacy</a>
        <a {...link('/terms')}>Terms</a>
      </nav>
    </footer>
  )
}

/** A page of the site: its header, its main part, its footer. `title`: for the tab. */
export default function Site({ title, className = '', children }: { title: string; className?: string; children: ReactNode }) {
  usePage(title)
  return (
    <div className={`front ${className}`.trim()}>
      <Header />
      <main>{children}</main>
      <Footer />
    </div>
  )
}

/** The way in, at the end of a page. */
export function WayIn({ heading }: { heading?: string }) {
  const way = useWayIn()
  return (
    <section className="way-in" aria-labelledby="way-in">
      <h2 id="way-in">{heading ?? way.title}</h2>
      <p>{way.text}</p>
      <p><a className="btn-dark" {...link(way.to)}>{way.label}</a> <span className="small">{way.note}</span></p>
    </section>
  )
}
