import { useEffect, useState } from 'react'
import { DemoMine, demoKeyOf, inDemoCopy, type DemoKey } from '@office/shared'
import { create } from 'zustand'
import { useAda } from '../ada/store'
import { useAsk } from '../ask/store'
import { useAuth } from '../auth/store'
import { askDemo } from './door'

/** The copy of the demo you are in, while you are in it: how long it lasts, who plays whom, and what you have tried. */
type Mine = { mine: DemoMine | null; tried: ReadonlySet<string> }
export const useMine = create<Mine>(() => ({ mine: null, tried: new Set() }))

export const useMyKey = (): DemoKey | null => useAuth((s) => demoKeyOf(s.me?.email))

const key = (code: string) => `commonplace.tried.${code}`
export async function loadMine(): Promise<void> {
  if (!inDemoCopy(useAuth.getState().me?.email)) return
  const mine = await askDemo('/demo', DemoMine).catch(() => null)
  if (mine) useMine.setState({ mine, tried: new Set(JSON.parse(localStorage.getItem(key(mine.code)) ?? '[]') as string[]) })
}

/** Kept in this browser, over a reload: seeing the office as somebody else is one. */
export function markTried(what: string): void {
  const { mine, tried } = useMine.getState()
  if (!mine || tried.has(what)) return
  const now = new Set([...tried, what])
  localStorage.setItem(key(mine.code), JSON.stringify([...now]))
  useMine.setState({ tried: now })
}

useAsk.subscribe((s) => { if (s.answer) markTried('ask') })
useAda.subscribe((s) => { if (s.turns.some((t) => t.role === 'ada')) markTried('ada') })

/** Whole minutes until it closes, counting down; null when you are in no copy. */
export function useMinutesLeft(): number | null {
  const endsAt = useMine((s) => s.mine?.endsAt)
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 10_000)
    return () => clearInterval(t)
  }, [])
  return endsAt ? Math.max(0, Math.ceil((Date.parse(endsAt) - Date.now()) / 60_000)) : null
}
