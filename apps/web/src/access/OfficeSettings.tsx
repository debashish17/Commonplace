import { useState } from 'react'
import { LAYOUT_PRESETS, THEMES, inDemoCopy } from '@office/shared'
import { supabase, useAuth } from '../auth/store'
import { send, useNet } from '../net/room'
import { act, useRecords } from './data'

type Call = { tool: string; connector: string; ok: boolean; at: string; people: { name: string } | null }
type Connectors = { on: boolean; calls: Call[] }

const loadConnectors = async (): Promise<Connectors> => {
  const [settings, calls] = await Promise.all([
    supabase!.from('office_settings').select('connectors').maybeSingle(),
    supabase!.from('connector_calls').select('tool, connector, ok, at, people(name)').order('at', { ascending: false }).limit(15),
  ])
  if (settings.error || calls.error) throw new Error('Could not load the connectors.')
  return { on: Boolean(settings.data?.connectors), calls: (calls.data ?? []) as unknown as Call[] }
}
const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** M12: whether people may connect Claude or ChatGPT to this office, and what those did lately (QUESTIONNAIRE Q63). */
function ConnectorSwitch() {
  const demo = useAuth((s) => inDemoCopy(s.me?.email ?? null))
  const { data, error } = useRecords(loadConnectors, 'connectors')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  if (!supabase) return null
  const flip = async () => {
    setBusy(true)
    setFailed(await act('set_connectors', { turn_on: !data?.on }))
    setBusy(false)
  }
  return (
    <section>
      <h3>Connectors</h3>
      <p className="mut">
        Let people use Commonplace from Claude or ChatGPT: read what they may see, follow a meeting they are in, propose changes,
        approve everyday ones and write in the chat, marked as sent from there. Never important approvals or anything an admin does.
        What they read goes to that app, under their own account with it.
      </p>
      {demo ? <p className="mut">The demo office takes no connectors.</p> : !data ? <p className="mut">{error ?? 'Loading…'}</p> : (
        <>
          <label className="switch-row">
            <input type="checkbox" checked={data.on} disabled={busy} onChange={() => void flip()} />
            {data.on ? 'On: people may connect Claude or ChatGPT' : 'Off: no app may use this office'}
          </label>
          {failed && <p className="error" role="alert">{failed}</p>}
          {data.calls.length > 0 && (
            <table className="admin-table">
              <thead><tr><th>When</th><th>Who</th><th>From</th><th>Did</th></tr></thead>
              <tbody>
                {data.calls.map((c, i) => (
                  <tr key={i}><td>{when.format(new Date(c.at))}</td><td>{c.people?.name ?? 'Someone who left'}</td><td>{c.connector}</td><td>{c.tool.replace(/_/g, ' ')}{c.ok ? '' : ' (refused)'}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  )
}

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
      <ConnectorSwitch />
    </>
  )
}
