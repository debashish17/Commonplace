import { PRESENCE_LABEL, type Status } from '@office/shared'
import { presence } from '../calls/people'
import { selfView, send, useNet } from '../net/room'
import AccountMenu from '../auth/AccountMenu'
import { useGuest } from '../auth/store'
import { openAsk } from '../ask/store'
import { useApp } from './store'

/** Top bar of both modes: the Office | Workspace toggle, search, notifications and your status. */
export default function TopBar() {
  const mode = useApp((s) => s.mode)
  const setMode = useApp((s) => s.setMode)
  const setSection = useApp((s) => s.setSection)
  const name = useApp((s) => s.name)
  const status = useNet((s) => s.status)
  const me = useNet((s) => selfView(s))
  const calls = useNet((s) => s.calls)
  const pending = useNet((s) => s.requests.length + s.knocks.length)
  const shown = me ? presence(me, calls) : null
  const guest = useGuest()
  return (
    <header className={`topbar ${mode}`}>
      <div className="toggle" role="tablist" aria-label="Mode">
        <button role="tab" aria-selected={mode === 'office'} className={mode === 'office' ? 'on' : ''} onClick={() => setMode('office')}>Office</button>
        <button role="tab" aria-selected={mode === 'workspace'} className={mode === 'workspace' ? 'on' : ''} onClick={() => setMode('workspace')}>Workspace</button>
      </div>
      {mode === 'workspace' && !guest && <button className="search" onClick={openAsk}>Ask the office · Ctrl K</button>}
      <div className="topbar-end">
        <button className="bell" aria-label={`Notifications${pending ? `: ${pending}` : ''}`} onClick={() => setSection('home')}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" /></svg>
          {pending > 0 && <span className="bell-badge">{pending}</span>}
        </button>
        <span className="me-chip">
          <span className={`dot ${shown ?? 'off'}`} />
          {name}
          {status !== 'online' || !me ? (
            <span className="mut">{status === 'connecting' ? 'Connecting…' : status === 'reconnecting' ? 'Reconnecting…' : 'Offline'}</span>
          ) : shown === 'in_call' || shown === 'in_meeting' ? (
            <span className="mut">{PRESENCE_LABEL[shown]}</span>
          ) : (
            <select aria-label="Status" value={me.status} onChange={(e) => send.status(e.target.value as Status)}>
              <option value="available">Available</option>
              <option value="busy">Busy</option>
              <option value="dnd">Do not disturb</option>
            </select>
          )}
        </span>
        <AccountMenu />
      </div>
    </header>
  )
}
