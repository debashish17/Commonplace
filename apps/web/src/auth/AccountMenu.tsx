import { DEMO_PEOPLE, ROLE_LABEL, type DemoKey } from '@office/shared'
import { signOut, switchDemo, useAuth } from './store'
import { openCreator } from '../character/store'

/** In the top bar when signed in: your role, a "view as" switcher for demo sessions, sign out. */
export default function AccountMenu() {
  const me = useAuth((s) => s.me)
  if (!me) return null
  const demoKey = me.email?.endsWith('@demo.commonplace.test') ? (me.email.split('@')[0] as DemoKey) : null
  return (
    <span className="account">
      <span className={`role-badge ${me.role}`} title={me.isOwner ? 'Owner of this office' : undefined}>
        {me.isOwner ? 'Owner' : ROLE_LABEL[me.role]}
      </span>
      {me.isDemo && demoKey ? (
        <select aria-label="View as" value={demoKey} onChange={(e) => void switchDemo(e.target.value as DemoKey)}>
          {DEMO_PEOPLE.map((p) => <option key={p.key} value={p.key}>View as {p.name.split(' ')[0]} ({p.key === 'lead' ? 'Lead' : ROLE_LABEL[p.role]})</option>)}
        </select>
      ) : null}
      <button className="mini ghost" onClick={openCreator}>Character</button>
      <button className="mini ghost" onClick={() => void signOut()}>Sign out</button>
    </span>
  )
}
