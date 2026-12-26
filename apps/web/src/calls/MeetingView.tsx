import { useEffect, useRef } from 'react'
import type { CallView } from '@office/shared'
import { useApp } from '../app/store'
import { useSpace } from '../app/useSpace'
import { openAsk } from '../ask/store'
import { useGuest } from '../auth/store'
import { myCall, useNet } from '../net/room'
import { Beside, BesideTabs, useBeside } from './Beside'
import CallControls, { CallHead } from './CallControls'
import CallIcon from './CallIcon'
import { enterFull, leaveFull } from './fullScreen'
import { AdaTile, Tile } from './MeetingGrid'
import { fitTiles } from './tiles'
import { CaptionStrip } from './Transcriber'

const GAP = 12

function View({ call, full }: { call: CallView; full: boolean }) {
  const guest = useGuest()
  const setStage = useApp((s) => s.setStage)
  const beside = useBeside(call)
  const { ref, width, height } = useSpace()
  const root = useRef<HTMLElement>(null)
  useEffect(() => { if (full) root.current?.focus() }, [full])
  const business = call.privacy === 'business'
  const tiles = fitTiles(call.members.length + (business ? 1 : 0), width, height, GAP)
  return (
    <section ref={root} tabIndex={-1} className={`meet${full ? ' full' : ''}${beside.open ? ' with-side' : ''}`} aria-label="Meeting"
      onKeyDown={(e) => { if (full && e.key === 'Escape') leaveFull() }}>
      <header className="meet-head">
        <CallHead call={call} words />
        <span className="meet-actions">
          {full && !guest && <button onClick={openAsk}>Ask the office <span className="mut">Ctrl K</span></button>}
          {full
            ? <button onClick={leaveFull}><CallIcon id="shrink" size={16} />Exit full screen</button>
            : <><button onClick={() => setStage(false)}>Back to chat</button><button onClick={enterFull}><CallIcon id="expand" size={16} />Full screen</button></>}
        </span>
      </header>
      <BesideTabs beside={beside} />
      <div className="meet-tiles" ref={ref}>
        <div className="tiles" style={{ gap: GAP, maxWidth: tiles.columns * tiles.width + (tiles.columns - 1) * GAP }}>
          {call.members.map((id) => <Tile key={id} id={id} width={tiles.width} />)}
          {business && <AdaTile width={tiles.width} />}
        </div>
      </div>
      <div className="meet-foot">
        {business && beside.open !== 'transcript' && <CaptionStrip />}
        <CallControls variant="bar" />
      </div>
      <Beside beside={beside} />
    </section>
  )
}

/**
 * The meeting you are in, large (Q56): everyone as big as the space allows, what is said, the chat and
 * the client's record beside them, and the controls below. It fills Workspace's main area, or, `full`,
 * the whole screen over either mode.
 */
export default function MeetingView() {
  const call = useNet((s) => myCall(s))
  const full = useApp((s) => s.full)
  return call ? <View key={call.id} call={call} full={full} /> : null
}
