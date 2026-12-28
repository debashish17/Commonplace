import { signOut } from '../auth/store'
import { DemoOver } from '../demo/DemoScreen'
import { useInCopy } from '../demo/door'
import { useNet } from '../net/room'
import { tryNow } from '../net/stay'
import Pal from '../pals/Pal'

/** Says when you are out of the office, and offers the way back in (or out). */
export default function Connection() {
  const status = useNet((s) => s.status)
  const lost = useNet((s) => s.lost)
  const ended = useNet((s) => s.ended)
  const inCopy = useInCopy()
  if (ended === 'removed' && inCopy) {
    return <div className="modal-back"><section className="join-card" role="alertdialog" aria-modal="true" aria-labelledby="ended-title"><DemoOver /></section></div>
  }
  if (ended === 'elsewhere') {
    return (
      <div className="modal-back">
        <section className="join-card" role="alertdialog" aria-modal="true" aria-labelledby="ended-title">
          <h1 id="ended-title">Commonplace is open in another tab</h1>
          <p className="mut">You can be in the office in one place at a time, and you came in somewhere else. Nothing you saved is lost.</p>
          <button className="btn-dark" autoFocus onClick={() => window.location.reload()}>Use this tab instead</button>
        </section>
      </div>
    )
  }
  if (ended) {
    return (
      <div className="modal-back">
        <section className="join-card" role="alertdialog" aria-modal="true" aria-labelledby="ended-title">
          <h1 id="ended-title">{ended === 'removed' ? 'You are no longer in this office' : 'The office was updated'}</h1>
          <p className="mut">{ended === 'removed' ? 'An admin removed you, so its rooms, chat and records are closed to you. If that is a mistake, ask them for a new invite.' : 'Reload the page to come back in. Nothing you saved is lost.'}</p>
          <button className="btn-dark" autoFocus onClick={() => (ended === 'removed' ? void signOut() : window.location.reload())}>{ended === 'removed' ? 'Sign out' : 'Reload'}</button>
        </section>
      </div>
    )
  }
  if (!lost) return null
  return (
    <div className="net-lost" role="status">
      {status !== 'reconnecting' && <Pal size={20} play="meltdown" />}
      {status === 'reconnecting' ? 'Connection lost. Getting you back in…' : "You're not connected to the office. Calls and chat are off until it answers."}
      {status === 'offline' && <button className="mini" onClick={tryNow}>Try now</button>}
      {status === 'connecting' && <span className="mut">Trying…</span>}
    </div>
  )
}
