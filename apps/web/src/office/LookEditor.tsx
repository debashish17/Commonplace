import { useEffect, useRef } from 'react'
import { BODY_IDS, LOOK_PRESETS, bodyOf, type AvatarLook, type BodyId } from '@office/shared'
import { useMe } from './me'
import { view } from './state'

/**
 * "Your look" on the profile page, kept short on purpose (owner, 2026-12-20): a colleague to
 * start from, the outfit, and a top and trouser colour from small palettes (and, without
 * accounts, the name). Height, shoes and the second colour keep the starting look's values. Changes show on the avatar straight away and are kept
 * in this browser (me.ts). While it is shown the camera zooms in on the avatar, framed beside the
 * page (CameraRig); Escape closes the page.
 */

const OUTFIT: Record<BodyId, string> = { casual: 'Blouse', suit: 'Blazer', suit_tie: 'Suit & tie' }
/** Subsets of the shared CLOTHING palette, so every pick stays a valid look. */
const TOPS = ['#34495e', '#4f7393', '#3f7f7a', '#7d9a7a', '#c99a3d', '#b5654a', '#7d3a45', '#e8e1d3'] as const
const TROUSERS = ['#24262a', '#3a3d42', '#34495e', '#4a5d78', '#7a7d82', '#a89a7a', '#6b4e3a', '#e8e1d3'] as const

function Swatches<T extends string>({ label, values, value, onPick }: { label: string; values: readonly T[]; value: string; onPick: (v: T) => void }) {
  return (
    <div className="look-row" role="radiogroup" aria-label={label}>
      {values.map((v) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} aria-label={`${label} ${v}`}
          className={v === value ? 'look-swatch on' : 'look-swatch'} style={{ background: v }} onClick={() => onPick(v)} />
      ))}
    </div>
  )
}

function Chips<T extends string>({ label, values, value, names, onPick }: { label: string; values: readonly T[]; value: T; names: Record<T, string>; onPick: (v: T) => void }) {
  return (
    <div className="look-row" role="radiogroup" aria-label={label}>
      {values.map((v) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} className={v === value ? 'look-chip on' : 'look-chip'} onClick={() => onPick(v)}>
          {names[v]}
        </button>
      ))}
    </div>
  )
}

export default function LookEditor({ editName = true, onClose }: { editName?: boolean; onClose?: () => void }) {
  const { name, look, setName, setLook, setEditing } = useMe()
  const zoomBefore = useRef(view.zoom)
  useEffect(() => {
    zoomBefore.current = view.zoom
    view.zoom = 115
    setEditing(true)
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', close)
    return () => { view.zoom = zoomBefore.current; setEditing(false); window.removeEventListener('keydown', close) }
  }, [setEditing, onClose])

  const edit = (patch: Partial<AvatarLook>) => setLook({ ...look, ...patch })
  const roles = new Set(bodyOf(look.body).meshes.map((m) => m.role))
  return (
    <section className="look-form" aria-label="Your look">
      {editName && (
        <label className="look-field">
          <span>Name</span>
          <input value={name} maxLength={24} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <h3>Start from</h3>
      <div className="look-row">
        {LOOK_PRESETS.slice(0, 6).map((p) => (
          <button key={p.id} type="button" className="look-chip" title={p.role} onClick={() => setLook(p.look)}>{p.name}</button>
        ))}
      </div>
      <h3>Outfit</h3>
      <Chips label="Outfit" values={BODY_IDS} value={look.body} names={OUTFIT} onPick={(body) => edit({ body })} />
      <h3>{look.body === 'casual' ? 'Blouse' : 'Jacket'}</h3>
      <Swatches label="Top" values={TOPS} value={look.top} onPick={(top) => edit({ top })} />
      {roles.has('bottom') && <>
        <h3>Trousers</h3>
        <Swatches label="Bottoms" values={TROUSERS} value={look.bottom} onPick={(bottom) => edit({ bottom })} />
      </>}
    </section>
  )
}
