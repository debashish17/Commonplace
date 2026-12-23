import { useNet } from '../net/room'
import { useApp } from './store'

/** Top bar of both modes: the Office | Workspace toggle, search, notifications and your status. */
export default function TopBar() {
  const mode = useApp((s) => s.mode)
  const setMode = useApp((s) => s.setMode)
  const name = useApp((s) => s.name)
  const status = useNet((s) => s.status)
  return (
    <header className={`topbar ${mode}`}>
      <div className="toggle" role="tablist" aria-label="Mode">
        <button role="tab" aria-selected={mode === 'office'} className={mode === 'office' ? 'on' : ''} onClick={() => setMode('office')}>Office</button>
        <button role="tab" aria-selected={mode === 'workspace'} className={mode === 'workspace' ? 'on' : ''} onClick={() => setMode('workspace')}>Workspace</button>
      </div>
      {mode === 'workspace' && <div className="search" aria-disabled="true">Search or ask · Ctrl K</div>}
      <div className="topbar-end">
        <button className="bell" aria-label="Notifications" title="Notifications arrive in M1">🔔</button>
        <span className="me-chip">
          <span className={`dot ${status === 'online' ? 'ok' : 'off'}`} />
          {name}
          <span className="mut">{status === 'online' ? 'Available' : status === 'connecting' ? 'Connecting…' : 'Offline'}</span>
        </span>
      </div>
    </header>
  )
}
