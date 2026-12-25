import { Component, type ReactNode } from 'react'

/**
 * The office's script did not arrive: no network, or a newer version was put online while this page
 * was open and the old files are gone. A reload fetches the current page and its files.
 */
export default class OfficeFailed extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="join">
        <div className="join-card" role="alert">
          <h1>The office did not load</h1>
          <p className="mut">Check your connection, then reload the page.</p>
          <button className="btn-dark" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </main>
    )
  }
}
