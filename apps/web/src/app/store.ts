import { create } from 'zustand'

/** The app frame (layout decisions Q52–Q58): Office | Workspace toggle and the rail sections. */
export type Mode = 'office' | 'workspace'
export type Section = 'home' | 'clients' | 'meetings' | 'approvals' | 'myday' | 'brain' | 'admin'
export type PersonRef = { id: string; name: string }

type AppState = {
  name: string
  mode: Mode
  section: Section
  /** The person clicked in the office: their options menu shows (no proximity popups). */
  selected: PersonRef | null
  /** The chat channel open in Workspace Home. */
  channel: string
  /** Workspace: the meeting you are in fills Home's main area. */
  stage: boolean
  /** The meeting you are in fills the screen, over either mode (calls/fullScreen.ts). */
  full: boolean
  /** Office: the faces of your meeting are put away, and the pill brings them back. */
  folded: boolean
  setName: (name: string) => void
  setMode: (mode: Mode) => void
  setSection: (section: Section) => void
  selectPerson: (person: PersonRef | null) => void
  openChannel: (channel: string) => void
  setStage: (stage: boolean) => void
}

const NAME_KEY = 'commonplace.name'
// Dev and e2e: ?name=Maya enters as Maya without the join screen.
const urlName = import.meta.env.DEV && typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('name')?.trim().slice(0, 40) : undefined
const saved = urlName || (typeof localStorage !== 'undefined' ? localStorage.getItem(NAME_KEY) ?? '' : '')

export const useApp = create<AppState>((set) => ({
  name: saved,
  mode: 'office',
  section: 'home',
  selected: null,
  channel: 'office',
  stage: false,
  full: false,
  folded: false,
  setName: (name) => {
    localStorage.setItem(NAME_KEY, name)
    set({ name })
  },
  setMode: (mode) => set({ mode, selected: null, full: false }),
  setSection: (section) => set({ section, mode: 'workspace', full: false }),
  selectPerson: (selected) => set({ selected }),
  openChannel: (channel) => set({ channel, mode: 'workspace', section: 'home', stage: false, full: false, selected: null }),
  setStage: (stage) => set(stage ? { stage, mode: 'workspace', section: 'home' } : { stage }),
}))

/** Whether the 3D office is what you see: not under Workspace, nor under a meeting over the whole screen. */
export const inOffice = (s: Pick<AppState, 'mode' | 'full'>): boolean => s.mode === 'office' && !s.full
