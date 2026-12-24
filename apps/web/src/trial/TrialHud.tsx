import { SLOTS, useTrial } from './store'

const pct = (n?: number) => (n === undefined ? '-' : `${Math.round(n * 100)}%`)
const num = (n?: number) => (n === undefined ? '-' : n.toLocaleString())

/** The trial's panel: clips, the 15-person crowd switch, live cost, and each candidate's numbers. */
export default function TrialHud() {
  const { clips, clip, crowd, slots, stats, animations } = useTrial()
  return (
    <div className="trial-hud" role="region" aria-label="Character trial">
      <h2>Character trial</h2>
      <p className="trial-stats" aria-label="Frame stats">
        <b>{stats.fps}</b> fps · {num(stats.triangles)} triangles · {stats.calls} draw calls
      </p>
      <label className="trial-field">
        Animation
        <select value={clip ?? ''} onChange={(e) => useTrial.setState({ clip: e.target.value || null })} disabled={!clips.length}>
          {clips.length === 0 && <option value="">{animations === 'loading' ? 'Loading…' : 'No shared animations yet'}</option>}
          {clips.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      <table className="trial-table">
        <thead>
          <tr><th>Source</th><th>Triangles</th><th>Parts → meshes</th><th>Bones</th><th>Body bones</th><th>Face shapes</th><th>15 people</th></tr>
        </thead>
        <tbody>
          {SLOTS.map((slot) => {
            const info = slots[slot.id]
            return (
              <tr key={slot.id}>
                <td><b>{slot.label}</b><br /><small>{info.state === 'ready' ? slot.note : info.state === 'missing' ? 'not added yet' : info.state}</small></td>
                <td>{num(info.triangles)}</td>
                <td>{info.parts === undefined ? "-" : `${info.parts} → ${info.meshes}`}</td>
                <td>{num(info.bones)}</td>
                <td>{pct(info.coverage)}</td>
                <td>{num(info.morphs)}</td>
                <td>
                  <button type="button" disabled={info.state !== 'ready'} aria-pressed={crowd === slot.id}
                    onClick={() => useTrial.setState({ crowd: crowd === slot.id ? null : slot.id })}>
                    {crowd === slot.id ? 'Back' : 'Fill'}
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="trial-note">Left to right: free pack, own build, Mixamo. Scroll to zoom.</p>
    </div>
  )
}
