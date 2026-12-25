import { useEffect, useState } from 'react'
import { EMOTES, EMOTE_LABEL, emoteClip } from '@office/shared'
import { send } from '../net/room'
import { eAction } from './Me'
import { avatar } from './state'

/**
 * Office HUD for M9: what E does where you stand (sit, stand up, have a drink) and the emotes
 * (keys 1 to 6). Seated, only the emotes with a seated move are offered.
 */
export default function ActionBar() {
  const [now, setNow] = useState<{ label: string; run: () => void } | null>(null)
  const [seated, setSeated] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const t = setInterval(() => {
      const a = eAction()
      setNow((prev) => (prev?.label === a?.label ? prev : a))
      setSeated(avatar.action === 'sit' || avatar.action === 'type')
    }, 250)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="action-bar">
      {now && <button className="act-btn" onClick={() => now.run()}><kbd>E</kbd> {now.label}</button>}
      <div className="emotes">
        <button className="act-btn" aria-expanded={open} aria-label="Emotes" onClick={() => setOpen(!open)}>☺</button>
        {open && (
          <div className="emote-menu" role="menu" aria-label="Emotes">
            {EMOTES.map((e, i) => (
              <button key={e} role="menuitem" disabled={!emoteClip(e, seated)} onClick={() => { send.emote(e); setOpen(false) }}>
                <kbd>{i + 1}</kbd> {EMOTE_LABEL[e]}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
