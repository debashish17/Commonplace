import { zoneDisplayName } from '@office/shared'
import { useOfficeUi } from '../office/state'
import { useNet } from '../net/room'
import { useApp } from './store'

/**
 * Office mode's bubbles over the full-screen 3D view (Q52): where you are, who is here, a
 * messages bubble that jumps to Workspace, the AI bar, and the menu of a clicked person.
 */
export default function OfficeOverlay() {
  const zone = useOfficeUi((s) => s.zone)
  const count = useNet((s) => Object.keys(s.players).length)
  const status = useNet((s) => s.status)
  const error = useNet((s) => s.error)
  const selected = useApp((s) => s.selected)
  const select = useApp((s) => s.selectPerson)
  const setSection = useApp((s) => s.setSection)
  return (
    <div className="overlay">
      <div className="bubble where">{zone ? zoneDisplayName(zone.id) : 'Office floor'}</div>
      <div className="bubbles-right">
        <button className="bubble" onClick={() => setSection('home')}>{count || 1} here</button>
        <button className="bubble" onClick={() => setSection('home')}>Messages</button>
      </div>
      {status === 'offline' && (
        <div className="bubble warn" role="status">Offline: walking on your own{error ? ` (${error})` : ''}</div>
      )}
      {selected && (
        <div className="person-menu" role="dialog" aria-label={selected.name}>
          <div className="person-head"><b>{selected.name}</b><button aria-label="Close" onClick={() => select(null)}>×</button></div>
          <button disabled title="Calls arrive in M1">Call</button>
          <button disabled title="Messages arrive in M1">Message</button>
          <button disabled title="Profiles arrive in M3">Profile</button>
        </div>
      )}
      <div className="ai-bar" aria-disabled="true"><span className="ada">Ada</span>Ask the office… (arrives in M6)</div>
      <div className="hint mut">WASD or click to walk · Shift jogs · scroll to zoom · click a person for options</div>
    </div>
  )
}
