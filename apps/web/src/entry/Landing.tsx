import { useAuth } from '../auth/store'
import { link } from './route'

export default function Landing() {
  const inside = useAuth((s) => s.phase === 'signedIn')
  return (
    <main>
      <h1>The office that remembers</h1>
      <a {...link('/demo')}>Try the demo</a>
      <a {...link(inside ? '/office' : '/login')}>{inside ? 'Open my office' : 'Sign in'}</a>
    </main>
  )
}
