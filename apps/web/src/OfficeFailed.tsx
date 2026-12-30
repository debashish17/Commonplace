import { Component, type ReactNode } from 'react'
import { countFault } from './entry/count'
import Pal from './pals/Pal'

/**
 * The office's script did not arrive: no network, or a newer version was put online while this page
 * was open and the old files are gone. A reload fetches the current page and its files.
 */
export default class OfficeFailed extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(fault: unknown) {
    countFault(fault)
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="join">
        <div className="join-card" role="alert">
          <Pal size={56} play="meltdown" className="door-pal" />
          <h1>The office did not load</h1>
          <p className="mut">Check your connection, then reload the page.</p>
          <button className="btn-dark" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </main>
    )
  }
}
