import { LAYOUT_PRESETS, THEMES } from '@office/shared'
import { send, useNet } from '../net/room'

/** M10: an admin picks the office's layout preset and theme; everyone in the office sees it at once. */
export default function OfficeSettings() {
  const layout = useNet((s) => s.layout)
  const theme = useNet((s) => s.theme)
  const online = useNet((s) => s.status === 'online')
  return (
    <>
      <section>
        <h3>Layout</h3>
        <p className="mut">How the team floors are furnished. Rooms, kitchens and the library stay where they are. Anyone sitting stands up when it changes.</p>
        <div className="office-picks" role="radiogroup" aria-label="Layout">
          {LAYOUT_PRESETS.map((p) => (
            <button key={p.id} role="radio" aria-checked={layout === p.id} className={layout === p.id ? 'office-pick on' : 'office-pick'}
              disabled={!online} onClick={() => send.office({ layout: p.id })}>
              <strong>{p.name}</strong><span>{p.about}</span>
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3>Theme</h3>
        <p className="mut">The light, the sky and the floor colours.</p>
        <div className="office-picks" role="radiogroup" aria-label="Theme">
          {THEMES.map((t) => (
            <button key={t.id} role="radio" aria-checked={theme === t.id} className={theme === t.id ? 'office-pick on' : 'office-pick'}
              disabled={!online} onClick={() => send.office({ theme: t.id })}>
              <i className="office-swatch" style={{ background: `linear-gradient(135deg, ${t.background} 0 45%, ${t.sun.color} 45% 70%, ${t.finishes.oak ?? '#cbb293'} 70%)` }} />
              <strong>{t.name}</strong><span>{t.about}</span>
            </button>
          ))}
        </div>
      </section>
      {!online && <p className="mut">Join the office to change it.</p>}
    </>
  )
}
