import { lazy, Suspense, useEffect } from 'react'
import { redirectFor } from './app/flow'
import { navigate, useRoute } from './app/route'
import AuthGate from './auth/AuthGate'
import { authMode, useAuth } from './auth/session'
import { GuestDemo } from './entry/Demo'
import { InvitePage } from './entry/Invite'
import { Landing } from './entry/Landing'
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

/**
 * `/demo`: with a server API, a private guest copy of the demo office hosted by the server
 * (user-flow step 4); with the in-browser mock API (local development) the office itself,
 * which is already the demo.
 */
function Demo() {
  if (import.meta.env.VITE_API !== 'http') return <Office />
  return (
    <GuestDemo>
      <Suspense fallback={<Waiting label="Preparing your demo office…" />}>
        <OfficeScene />
      </Suspense>
    </GuestDemo>
  )
}

/**
 * The app: one route table (`app/route.ts`), one flow (`app/flow.ts`), one session
 * (`auth/session.ts`). The asset library's review sheet is a static page the asset pipeline
 * writes: /assets/catalogue/review.html (opened by its address; the office no longer links to it).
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
      return <Demo />
    case 'login':
    case 'signup':
      return <SignInPage mode={route.name} next={route.next} />
    case 'welcome':
      return status === 'loading' ? <Waiting label="Loading…" /> : <WelcomePage />
    case 'invite':
      return <InvitePage />
    case 'office':
    case 'myday':
    case 'approvals':
    case 'customers':
    case 'notes':
    case 'team':
    case 'profile':
      // One mount for the office and its pages: moving between them never reconnects.
      return <Office />
  }
}
