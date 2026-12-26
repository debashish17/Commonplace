import { Canvas, useFrame } from '@react-three/fiber'
import { Suspense, useEffect, useRef, useState } from 'react'
import type * as THREE from 'three'
import { ACCESSORIES, ACCESSORY_LABEL, BODIES, DISPLAY_NAME_MAX, EMOTES, EMOTE_LABEL, LOOK_SWATCHES, canRecolour, type Look, type LookPart } from '@office/shared'
import { saveName, useAuth } from '../auth/store'
import { browserUserId, send, useNet } from '../net/room'
import Body from '../office/Body'
import { lookOf } from '../office/look'
import type { Motion } from '../office/moves'
import { closeCreator, useCreator } from './store'

/**
 * Your name and character (M9, owner decision 2026-12-24): pick one of the office's bodies (it sets face,
 * skin and hairstyle), recolour top, trousers, shoes and hair, and wear an accessory. A live
 * preview turns slowly and can try the emotes. Saved looks show to everyone and are kept.
 */
const PART_LABEL: Record<LookPart, string> = { top: 'Top', bottom: 'Trousers', shoes: 'Shoes', hair: 'Hair' }

function Turntable({ look, emote }: { look: Look; emote: string }) {
  const root = useRef<THREE.Group>(null)
  const motion = useRef<Motion>({ pose: 'stand', speed: 0 })
  motion.current.emote = emote
  useFrame((_, dt) => { if (root.current) root.current.rotation.y += dt * 0.35 })
  return (
    <group ref={root} rotation={[0, -0.5, 0]}>
      <Body bodyId={look.body} look={look} motion={() => motion.current} />
    </group>
  )
}

function Preview({ look, emote }: { look: Look; emote: string }) {
  return (
    <Canvas className="creator-preview" camera={{ position: [0, 1.15, 3.4], fov: 32 }} onCreated={({ camera }) => camera.lookAt(0, 0.92, 0)} dpr={[1, 2]}>
      <color attach="background" args={['#efe9df']} />
      <ambientLight intensity={1.2} />
      <directionalLight position={[2, 4, 3]} intensity={2.2} />
      <directionalLight position={[-3, 2, -2]} intensity={0.6} />
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.7, 40]} />
        <meshStandardMaterial color="#ddd3c4" />
      </mesh>
      <Suspense fallback={null}><Turntable look={look} emote={emote} /></Suspense>
    </Canvas>
  )
}

export default function CharacterCreator() {
  const open = useCreator((s) => s.open)
  const selfId = useNet((s) => s.selfId)
  const me = useAuth((s) => s.me)
  const [look, setLook] = useState<Look | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [emote, setEmote] = useState('')
  useEffect(() => {
    if (!open) return setLook(null)
    // The saved name and look are read once, when the creator opens.
    const { selfId: id, players } = useNet.getState()
    setLook(lookOf((id && players[id]) || { id: '', userId: browserUserId(), look: '' }))
    setName(useAuth.getState().me?.name ?? '')
    setError(null)
  }, [open])
  useEffect(() => {
    if (!emote) return
    const t = setTimeout(() => setEmote(''), 2600)
    return () => clearTimeout(t)
  }, [emote])
  if (!open || !look) return null
  const body = BODIES.find((b) => b.id === look.body) ?? BODIES[0]
  const set = (patch: Partial<Look>) => setLook({ ...look, ...patch })
  const save = async () => {
    const renamed = me && name.trim() !== me.name
    const problem = renamed ? await saveName(name) : null
    if (problem) return setError(problem)
    send.look(look)
    closeCreator()
  }
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) closeCreator() }}>
      <section className="creator" role="dialog" aria-modal="true" aria-label="Your character">
        <header><h2>Your character</h2><button className="ghost" aria-label="Close" onClick={closeCreator}>×</button></header>
        <div className="creator-body">
          <div className="creator-left">
            <Preview look={look} emote={emote} />
            <div className="creator-emotes" aria-label="Try an emote">
              {EMOTES.map((e) => <button key={e} className="chip" onClick={() => setEmote(e)}>{EMOTE_LABEL[e]}</button>)}
            </div>
          </div>
          <div className="creator-right">
            {me && !me.isDemo && (
              <label className="creator-name"><h3>Name</h3>
                <input value={name} maxLength={DISPLAY_NAME_MAX} autoComplete="name" onChange={(e) => setName(e.target.value)} />
              </label>
            )}
            <h3>Body</h3>
            <div className="creator-bodies" role="radiogroup" aria-label="Body">
              {BODIES.map((b) => (
                <button key={b.id} role="radio" aria-checked={b.id === look.body} className={b.id === look.body ? 'on' : ''}
                  onClick={() => set({ body: b.id, top: null, bottom: null, shoes: null, hair: null })}>{b.name}</button>
              ))}
            </div>
            <p className="mut small">The body sets face, skin and hairstyle.</p>
            {(Object.keys(PART_LABEL) as LookPart[]).map((part) => (
              <div key={part} className="creator-row">
                <h3>{PART_LABEL[part]}</h3>
                {canRecolour(body, part) ? (
                  <div className="swatches" role="radiogroup" aria-label={`${PART_LABEL[part]} colour`}>
                    <button role="radio" aria-checked={look[part] === null} aria-label="Original" className={`swatch original${look[part] === null ? ' on' : ''}`} onClick={() => set({ [part]: null })}>As made</button>
                    {LOOK_SWATCHES[part].map((hex) => (
                      <button key={hex} role="radio" aria-checked={look[part] === hex} aria-label={hex} className={`swatch${look[part] === hex ? ' on' : ''}`} style={{ background: hex }} onClick={() => set({ [part]: hex })} />
                    ))}
                    <input type="color" aria-label={`Any ${PART_LABEL[part].toLowerCase()} colour`} value={look[part] ?? '#888888'} onChange={(e) => set({ [part]: e.target.value })} />
                  </div>
                ) : <p className="mut small">This body is one piece: it keeps its own colours.</p>}
              </div>
            ))}
            <h3>Accessory</h3>
            <div className="creator-bodies" role="radiogroup" aria-label="Accessory">
              {ACCESSORIES.map((a) => <button key={a} role="radio" aria-checked={look.accessory === a} className={look.accessory === a ? 'on' : ''} onClick={() => set({ accessory: a })}>{ACCESSORY_LABEL[a]}</button>)}
            </div>
          </div>
        </div>
        <footer>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="ghost" onClick={closeCreator}>Cancel</button>
          <button className="btn-dark" onClick={() => void save()} disabled={!selfId || (me !== null && !name.trim())}>Save</button>
        </footer>
      </section>
    </div>
  )
}
