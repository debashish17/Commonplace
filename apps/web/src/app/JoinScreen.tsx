import { useState } from 'react'
import { useApp } from './store'

/** M0 has no accounts (roles and sign-in arrive in M3): you enter with a display name. */
export default function JoinScreen() {
  const setName = useApp((s) => s.setName)
  const [value, setValue] = useState('')
  const name = value.trim()
  return (
    <main className="join">
      <form className="join-card" onSubmit={(e) => { e.preventDefault(); if (name) setName(name) }}>
        <h1>Commonplace</h1>
        <p className="mut">Your team's office: rooms, calls and the records behind them.</p>
        <label>
          Your name
          <input autoFocus maxLength={40} value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. Maya" />
        </label>
        <button type="submit" className="btn-dark" disabled={!name}>Enter the office</button>
      </form>
    </main>
  )
}
