import type { ComponentType } from 'react'
import { AdminMain, AdminSidebar } from '../access/AdminSection'
import { ApprovalsMain, ApprovalsSidebar, useNeedsMe } from '../access/ApprovalsSection'
import { ClientsMain, ClientsSidebar } from '../access/ClientsSection'
import { changed, useLoadFailed } from '../access/data'
import { MeetingsMain, MeetingsSidebar } from '../access/MeetingsSection'
import { MyDayMain, MyDaySidebar } from '../ada/MyDay'
import { openAda } from '../ada/store'
import { useAuth, useGuest } from '../auth/store'
import { BrainMain, BrainSidebar } from '../brain/BrainSection'
import CallControls from '../calls/CallControls'
import MeetingGrid from '../calls/MeetingGrid'
import { useInCopy } from '../demo/door'
import TryThis from '../demo/TryThis'
import { myCall, useNet } from '../net/room'
import FirstSteps from './FirstSteps'
import ChatView from './home/ChatView'
import HomeSidebar from './home/HomeSidebar'
import MembersPanel from './home/MembersPanel'
import RailIcon from './RailIcon'
import { openSection, sectionsFor } from './sections'
import { useApp, type Section } from './store'

function Stage() {
  const setStage = useApp((s) => s.setStage)
  const inCall = useNet((s) => Boolean(myCall(s)))
  return (
    <section className="stage" aria-label="Call stage">
      <header className="chat-head"><h2>Call</h2><button className="mini" onClick={() => setStage(false)}>Back to chat</button></header>
      {inCall ? <MeetingGrid /> : <p className="mut">You're not in a call.</p>}
    </section>
  )
}

function HomeMain() {
  const stage = useApp((s) => s.stage)
  const inCopy = useInCopy()
  return stage ? <Stage /> : <>{inCopy ? <TryThis /> : <FirstSteps />}<ChatView /></>
}

/** Workspace mode (Q53): each section's sidebar and main area. */
const SECTIONS: Record<Section, { label: string; Sidebar: ComponentType; Main: ComponentType }> = {
  home: { label: 'Home', Sidebar: HomeSidebar, Main: HomeMain },
  clients: { label: 'Clients', Sidebar: ClientsSidebar, Main: ClientsMain },
  meetings: { label: 'Meetings', Sidebar: MeetingsSidebar, Main: MeetingsMain },
  approvals: { label: 'Approvals', Sidebar: ApprovalsSidebar, Main: ApprovalsMain },
  myday: { label: 'My day', Sidebar: MyDaySidebar, Main: MyDayMain },
  brain: { label: 'Brain', Sidebar: BrainSidebar, Main: BrainMain },
  admin: { label: 'Admin', Sidebar: AdminSidebar, Main: AdminMain },
}

/** Said once for the whole page, whichever part of it did not load. */
function LoadProblem() {
  if (!useLoadFailed()) return null
  return <p className="load-problem" role="alert">Some of this page could not be loaded. <button className="mini" onClick={changed}>Try again</button></p>
}

/** Rail, a sidebar per section, the main area, and people beside Home; your call stays pinned under the sidebar. */
export default function Workspace() {
  const asked = useApp((s) => s.section)
  const setSection = useApp((s) => s.setSection)
  const requests = useNet((s) => s.requests.length)
  const unread = useNet((s) => Object.values(s.unread).reduce((a, b) => a + b, 0))
  const role = useAuth((s) => s.me?.role)
  const guest = useGuest()
  const needsMe = useNeedsMe()
  const groups = sectionsFor(role)
  const section = openSection(asked, role)
  const { label, Sidebar, Main } = SECTIONS[section]
  const badge: Partial<Record<Section, number>> = { home: requests + unread, approvals: needsMe }
  const item = (id: Section) => {
    const n = badge[id] ?? 0
    return (
      <button key={id} className={id === section ? 'ri on' : 'ri'} aria-current={id === section ? 'page' : undefined} onClick={() => setSection(id)}>
        <RailIcon id={id} />
        <span className="ri-label">{SECTIONS[id].label}</span>
        {n > 0 && <span className="rail-badge">{n > 99 ? '99+' : n}</span>}
      </button>
    )
  }
  return (
    <div className="workspace">
      <nav className="rail" aria-label="Sections">
        <div className="rail-brand" aria-hidden="true">C</div>
        {groups.filter((g) => !g.includes('admin')).map((g, i) => <div key={i} className="rail-group">{g.map(item)}</div>)}
        <div className="rail-gap" />
        {groups.flat().includes('admin') && item('admin')}
      </nav>
      <aside className="sidebar">
        <div className="sidebar-scroll">
          <div className="sidebar-title">{label}</div>
          <Sidebar />
        </div>
        <CallControls variant="panel" />
      </aside>
      <main className="ws-main">
        <LoadProblem />
        <Main />
      </main>
      {/* M11: the people list where it helps (Home); other pages get the full width */}
      {section === 'home' && (
        <aside className="right" aria-label="Members">
          <div className="tabs"><span className="tab on">Members</span>{!guest && <button className="tab" onClick={() => openAda()}>Ada</button>}</div>
          <MembersPanel />
        </aside>
      )}
    </div>
  )
}
