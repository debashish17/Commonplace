import { lazy, Suspense, useEffect } from 'react'
import JoinScreen from './app/JoinScreen'
import { useApp } from './app/store'
import SignInScreen from './auth/SignInScreen'
import { startAuth, useAuth } from './auth/store'
import LoadingCard from './office/LoadingCard'
import OfficeFailed from './OfficeFailed'
import { OVERVIEW, TRIAL } from './view'

/** The office is nearly all of the code (3D engine, calls, every page): fetched while you sign in. */
const loadOffice = () => import('./Office')
const Office = lazy(loadOffice)

export default function App() {
  const name = useApp((s) => s.name)
  const phase = useAuth((s) => s.phase)
  useEffect(() => {
    if (!OVERVIEW && !TRIAL) void startAuth()
    loadOffice().catch(() => {})   // shown by OfficeFailed once the office is needed
  }, [])
  if (!OVERVIEW && !TRIAL) {
    if (phase === 'loading') return <main className="join" />
    if (phase === 'name' && !name) return <JoinScreen />
    if (phase !== 'name' && phase !== 'signedIn') return <SignInScreen />
  }
  return (
    <OfficeFailed>
      <Suspense fallback={<LoadingCard step="Opening the office" pct={0} />}>
        <Office />
      </Suspense>
    </OfficeFailed>
  )
}
