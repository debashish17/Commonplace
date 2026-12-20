import { lazy, Suspense, useEffect } from 'react'
import { redirectFor } from './app/flow'
import { PATHS, navigate, useRoute } from './app/route'
import AuthGate from './auth/AuthGate'
import { authMode, useAuth } from './auth/session'
import { EntryShell } from './entry/EntryShell'
import { InvitePage } from './entry/Invite'
import { Landing } from './entry/Landing'
import { Link } from './entry/Link'
import { SignInPage } from './entry/SignIn'
import { Waiting } from './entry/Waiting'
import { WelcomePage } from './entry/Welcome'

/** The 3D office is the heavy part of the bundle: the account pages never load it. */
const OfficeScene = lazy(() => import('./office/OfficeScene'))

function Office() {
  return (
    <AuthGate>
      <Suspense fallback={<Waiting />}>
        <OfficeScene />
      </Suspense>
    </AuthGate>
  )
}

/** Verified builds host the demo separately; until then they say so instead of failing. */
function DemoUnavailable() {
  return (
    <EntryShell label="Demo" title="The demo isn't available here yet">
      <p className="entry-lead">This build has no demo office. You can still create your own.</p>
      <div className="entry-row">
        <Link className="entry-button" href={PATHS.signup}>Create your office</Link>
        <Link className="entry-button secondary" href={PATHS.login}>Sign in</Link>
      </div>
    </EntryShell>
  )
}

/**
 * The app: one route table (`app/route.ts`), one flow (`app/flow.ts`), one session
 * (`auth/session.ts`). The asset library's review sheet is a static page the asset pipeline
 * writes: /assets/catalogue/review.html (linked from the office's HUD in development).
 */
export default function App() {
  const route = useRoute()
  const status = useAuth((s) => s.status)
  const mode = authMode()
  const here = window.location.pathname + window.location.search
  const redirect = redirectFor(route, status, mode, here)

  useEffect(() => {
    if (mode === 'supabase') void useAuth.getState().restoreSession()
  }, [mode])

  useEffect(() => {
    if (redirect) navigate(redirect, { replace: true })
  }, [redirect])

  if (redirect) return <Waiting />
  switch (route.name) {
    case 'landing':
      return <Landing />
    case 'demo':
      return mode === 'supabase' ? <DemoUnavailable /> : <Office />
    case 'login':
    case 'signup':
      return <SignInPage mode={route.name} next={route.next} />
    case 'welcome':
      return status === 'loading' ? <Waiting label="Loading…" /> : <WelcomePage />
    case 'invite':
      return <InvitePage />
    case 'office':
      return <Office />
  }
}
