import { Suspense, useEffect } from 'react'
import JoinScreen from './app/JoinScreen'
import { useApp } from './app/store'
import Consent from './auth/Consent'
import SignInScreen from './auth/SignInScreen'
import { startAuth, useAuth } from './auth/store'
import DemoScreen from './demo/DemoScreen'
import Features from './entry/Features'
import HowItWorks from './entry/HowItWorks'
import Landing from './entry/Landing'
import Pricing from './entry/Pricing'
import Security from './entry/Security'
import { Office, prepareOffice } from './entry/office'
import { CONSENT_PAGE, detour, go, usePath } from './entry/route'
import LoadingCard from './office/LoadingCard'
import OfficeFailed from './OfficeFailed'
import { OVERVIEW, TRIAL } from './view'

export default function App() {
  const path = usePath()
  useEffect(() => {
    if (OVERVIEW || TRIAL) return
    const elsewhere = detour(window.location.pathname, window.location.hash)
    if (elsewhere) go(elsewhere + window.location.hash, { replace: true }) // the hash is read a moment later
    void startAuth()
  }, [])
  if (OVERVIEW || TRIAL) return <TheOffice />
  if (path === CONSENT_PAGE) return <Consent />
  if (path === '/demo') return <DemoScreen />
  if (path === '/features') return <Features />
  if (path === '/how-it-works') return <HowItWorks />
  if (path === '/pricing') return <Pricing />
  if (path === '/security') return <Security />
  if (path === '/login' || path === '/office') return <Inside />
  return <Landing />
}

/** The office, and its door while nobody is signed in: the address follows. */
function Inside() {
  const name = useApp((s) => s.name)
  const phase = useAuth((s) => s.phase)
  const inside = phase === 'signedIn' || (phase === 'name' && Boolean(name))
  useEffect(prepareOffice, [])
  useEffect(() => {
    if (inside) go('/office', { replace: true })
    else if (phase === 'signedOut') go('/login', { replace: true })
  }, [inside, phase])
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
