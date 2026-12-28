import { useState } from 'react'
import { DEMO_PEOPLE, ROLE_LABEL, demoKeyOf, inDemoCopy, type DemoKey } from '@office/shared'
import { signOut, switchDemo, useAuth } from './store'
import { openCreator } from '../character/store'
import { viewAs, viewLabel } from '../demo/TryThis'

/** In the top bar when signed in: your role, a "view as" switcher for demo sessions, sign out. */
export default function AccountMenu() {
  const me = useAuth((s) => s.me)
  const [leaving, setLeaving] = useState(false)
  if (!me) return null
  // a visitor's copy of the demo cannot be signed into again: leaving it is asked about first
  const copy = inDemoCopy(me.email)
  const demoKey = me.isDemo ? demoKeyOf(me.email) : null
  const become = copy ? viewAs : switchDemo
  return (
    <span className="account">
      <span className={`role-badge ${me.role}`} title={me.isOwner ? 'Owner of this office' : undefined}>
        {me.isOwner ? 'Owner' : ROLE_LABEL[me.role]}
      </span>
      {demoKey && (
        <select aria-label="View as" value={demoKey} onChange={(e) => void become(e.target.value as DemoKey)}>
          {DEMO_PEOPLE.map((p) => <option key={p.key} value={p.key}>{viewLabel(p)}</option>)}
        </select>
      )}
      {/* M11: icon buttons with their names as labels and tooltips, to declutter the bar */}
      <button className="icon-btn" aria-label="Character" title="Your name and character" onClick={openCreator}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" /></svg>
      </button>
      <button className="icon-btn" aria-label={copy ? 'Leave demo' : 'Sign out'} title={copy ? 'Leave demo' : 'Sign out'} aria-expanded={copy ? leaving : undefined}
        onClick={() => (copy ? setLeaving((l) => !l) : void signOut())}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 5h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h9" /></svg>
      </button>
      {/* asked in a box under the bar, so the bar itself never squeezes (2026-12-28) */}
      {leaving && (
        <span className="leave-ask" role="group" aria-label="Leave the demo?" onKeyDown={(e) => { if (e.key === 'Escape') setLeaving(false) }}>
          <span>Leave? This demo office and what you did in it are gone once you do.</span>
          <span className="leave-ask-do">
            <button className="mini" onClick={() => void signOut()}>Leave demo</button>
            <button className="mini ghost" autoFocus onClick={() => setLeaving(false)}>Stay</button>
          </span>
        </span>
      )}
    </span>
  )
}
