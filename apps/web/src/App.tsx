import { Suspense, lazy, useEffect } from 'react'
import JoinScreen from './app/JoinScreen'
import { useApp } from './app/store'
import Consent from './auth/Consent'
import SignInScreen from './auth/SignInScreen'
import { startAuth, useAuth } from './auth/store'
import DemoScreen from './demo/DemoScreen'
import Landing from './entry/Landing'
import Pricing from './entry/Pricing'
import Contact from './entry/Contact'
import { PhoneFirst } from './entry/PhoneScreen'
import Privacy from './entry/Privacy'
import Terms from './entry/Terms'
import { countClicks, countFaults, countVisit } from './entry/count'
const Operator = lazy(() => import('./operator/Operator'))
import Security from './entry/Security'
import UnderTheHood from './entry/HowItWorks'
import { Office, prepareOffice } from './entry/office'
import { CONSENT_PAGE, afterSignIn, detour, go, inOffice, isPage, keepForSignIn, usePath } from './entry/route'
import NotFound from './entry/NotFound'
import LoadingCard from './office/LoadingCard'
import OfficeFailed from './OfficeFailed'
import { OVERVIEW, TRIAL } from './view'

export default function App() {
  const path = usePath()
  useEffect(() => {
    if (OVERVIEW || TRIAL) return
    const elsewhere = detour(window.location.pathname, window.location.hash)
    if (elsewhere) go(elsewhere.includes('#') ? elsewhere : elsewhere + window.location.hash, { replace: true }) // the hash is read a moment later
    void startAuth()
    const stops = [countClicks(), countFaults()]
    return () => stops.forEach((stop) => stop())
  }, [])
  useEffect(() => { if (!OVERVIEW && !TRIAL) countVisit(path) }, [path])
  if (OVERVIEW || TRIAL) return <TheOffice />
  if (path === CONSENT_PAGE) return <Consent />
  if (path === '/demo') return <PhoneFirst><DemoScreen /></PhoneFirst>
  if (path === '/pricing') return <Pricing />
  if (path === '/security') return <Security />
  if (path === '/engineering') return <UnderTheHood />
  if (path === '/contact') return <Contact />
  if (path === '/privacy') return <Privacy />
  if (path === '/terms') return <Terms />
  if (path === '/operator') return <Suspense fallback={null}><Operator /></Suspense>
  if (path === '/login' || inOffice(path)) return <PhoneFirst><Inside /></PhoneFirst>
  if (!isPage(path)) return <NotFound />
  return <Landing />
}

/** The office, and its door while nobody is signed in: the address follows. */
function Inside() {
  const name = useApp((s) => s.name)
  const phase = useAuth((s) => s.phase)
  const inside = phase === 'signedIn' || (phase === 'name' && Boolean(name))
  useEffect(prepareOffice, [])
  useEffect(() => {
    const here = window.location.pathname
    if (inside) {
      // just signed in (the emailed link comes back to "/office"): to the address you asked for before
      const kept = afterSignIn()
      if (!inOffice(here) || (here === '/office' && kept !== '/office')) go(kept, { replace: true })
    }
    else if (phase === 'signedOut') { keepForSignIn(here); go('/login', { replace: true }) }
  }, [inside, phase])
  // what is open inside the office is in the address, once you are in (app/address.ts)
  useEffect(() => {
    if (!inside) return
    let stop = () => {}
    let gone = false
    void import('./app/address').then((m) => { if (!gone) stop = m.followAddress() })
    return () => { gone = true; stop() }
  }, [inside])
  if (phase === 'loading') return <main className="join" />
  if (inside) return <TheOffice />
  return phase === 'name' ? <JoinScreen /> : <SignInScreen />
}

function TheOffice() {
  return (
    <OfficeFailed>
      <Suspense fallback={<LoadingCard step="Opening the office" pct={0} />}>
        <Office />
      </Suspense>
    </OfficeFailed>
  )
}
