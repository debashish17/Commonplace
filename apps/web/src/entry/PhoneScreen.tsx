import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { link } from './route'
import Site from './Site'

/** Narrower than a small tablet: the office, the demo and signing in show PhoneScreen first. */
const NARROW = '(max-width: 759px)'
const ANYWAY = 'commonplace.phone-anyway'

const watch = (tell: () => void) => {
  const q = matchMedia(NARROW)
  q.addEventListener('change', tell)
  return () => q.removeEventListener('change', tell)
}
export const usePhone = (): boolean => useSyncExternalStore(watch, () => matchMedia(NARROW).matches, () => false)

/**
 * On a phone (product review, 2026-12-28): the office is a 3D floor beside a workspace, and a phone
 * gets a broken page of it. This says so, offers the link for a computer, and still lets you in.
 */
export function PhoneFirst({ children }: { children: ReactNode }) {
  const phone = usePhone()
  const [anyway, setAnyway] = useState(() => sessionStorage.getItem(ANYWAY) === '1')
  if (!phone || anyway) return <>{children}</>
  const go = () => { sessionStorage.setItem(ANYWAY, '1'); setAnyway(true) }
  return <PhoneScreen anyway={go} />
}

function PhoneScreen({ anyway }: { anyway: () => void }) {
  const [copied, setCopied] = useState(false)
  const address = `${window.location.origin}/demo`
  const share = async () => {
    if (navigator.share) { await navigator.share({ title: 'Commonplace', url: address }).catch(() => undefined); return }
    await navigator.clipboard?.writeText(address)
    setCopied(true)
  }
  return (
    <Site title="Commonplace is made for a computer" className="doc">
      <section className="phone-first" aria-labelledby="phone-head">
        <h1 id="phone-head">Commonplace is made for a computer</h1>
        <p>The office is a 3D floor, with calls, meetings and the client list beside it. A phone is too small for it to work well. Open the demo on a computer to walk in.</p>
        <div className="phone-go">
          <button className="btn-dark" onClick={() => void share()}>{copied ? 'Link copied' : 'Send the link to a computer'}</button>
          <a className="btn-plain" {...link('/')}>Read about it</a>
        </div>
        <p className="small">Want it for your team, or have a thought about it? <a {...link('/contact?kind=feedback&from=phone')}>Get in touch</a>.</p>
        <button className="btn-text" onClick={anyway}>Open it here anyway</button>
      </section>
    </Site>
  )
}
