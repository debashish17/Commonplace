import { useState } from 'react'
import { ADMIN_PAGES, AdminMain, type AdminPage } from '../access/AdminSection'
import { ApprovalsMain, ApprovalsSidebar, useNeedsMe } from '../access/ApprovalsSection'
import { ClientsMain, ClientsSidebar } from '../access/ClientsSection'
import { MeetingsMain, MeetingsSidebar } from '../access/MeetingsSection'
import { BrainMain, BrainSidebar } from '../brain/BrainSection'
import { MyDayMain } from '../ada/MyDay'
import { openAda } from '../ada/store'
import { useAuth } from '../auth/store'
import CallControls from '../calls/CallControls'
import MeetingGrid from '../calls/MeetingGrid'
import { myCall, useNet } from '../net/room'
import ChatView from './home/ChatView'
import HomeSidebar from './home/HomeSidebar'
import MembersPanel from './home/MembersPanel'
import RailIcon from './RailIcon'
import { useApp, type Section } from './store'

/**
 * Workspace mode (Q53): rail, a sidebar per section, the main area and a right panel. Home is
 * real from M1; the other sections are placeholders naming the milestone that fills them. The
 * call panel is pinned at the bottom of every sidebar.
 */
const SECTIONS: { id: Section; label: string; milestone: string; sidebar: string[] }[] = [
  { id: 'home', label: 'Home', milestone: 'M1 · calls & chat', sidebar: [] },
  { id: 'clients', label: 'Clients', milestone: 'M4 · rooms are records', sidebar: [] },
  { id: 'meetings', label: 'Meetings', milestone: 'M5 · business meetings', sidebar: [] },
  { id: 'approvals', label: 'Approvals', milestone: 'M4 · rooms are records', sidebar: [] },
  { id: 'myday', label: 'My day', milestone: 'M8 · AI coworker', sidebar: ['Brief', 'My tasks', 'Promises coming due', 'Documents'] },
  { id: 'brain', label: 'Brain', milestone: 'M7 · company brain', sidebar: [] },
  { id: 'admin', label: 'Admin', milestone: 'M3 · roles & sign-in', sidebar: [] },
]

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

export default function Workspace() {
  const section = useApp((s) => s.section)
  const setSection = useApp((s) => s.setSection)
  const stage = useApp((s) => s.stage)
  const requests = useNet((s) => s.requests.length)
  const unread = useNet((s) => Object.values(s.unread).reduce((a, b) => a + b, 0))
  const role = useAuth((s) => s.me?.role)
  const signIn = useAuth((s) => s.phase === 'signedIn')
  const [adminPage, setAdminPage] = useState<AdminPage>('people')
  const needsMe = useNeedsMe()
  const current = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0]
  // Q44: only admins run the office; with sign-in on, others do not see the Admin entry.
  const showAdmin = !signIn || role === 'admin'
  // M11: the rail in groups, order unchanged: home, the records, your day and what the office knows
  const groups: Section[][] = [['home'], ['clients', 'meetings', 'approvals'], ['myday', 'brain']]
  const badge: Partial<Record<Section, number>> = { home: requests + unread, approvals: needsMe }
  const item = (id: Section) => {
    const s = SECTIONS.find((x) => x.id === id)!
    const n = badge[id] ?? 0
    return (
      <button key={id} className={id === section ? 'ri on' : 'ri'} aria-current={id === section ? 'page' : undefined} onClick={() => setSection(id)}>
        <RailIcon id={id} />
        <span className="ri-label">{s.label}</span>
        {n > 0 && <span className="rail-badge">{n > 99 ? '99+' : n}</span>}
      </button>
    )
  }
  return (
    <div className="workspace">
      <nav className="rail" aria-label="Sections">
        <div className="rail-brand" aria-hidden="true">C</div>
        {groups.map((g, i) => (
          <div key={i} className="rail-group">{g.map(item)}</div>
        ))}
        <div className="rail-gap" />
        {showAdmin && item('admin')}
      </nav>
      <aside className="sidebar">
        <div className="sidebar-scroll">
          <div className="sidebar-title">{current.label}</div>
          {section === 'home' ? <HomeSidebar /> : section === 'clients' ? <ClientsSidebar /> : section === 'approvals' ? <ApprovalsSidebar /> : section === 'meetings' ? <MeetingsSidebar /> : section === 'brain' ? <BrainSidebar /> : section === 'admin' ? (
            ADMIN_PAGES.map((p) => (
              <button key={p.id} className={p.id === adminPage ? 'it on' : 'it'} onClick={() => setAdminPage(p.id)}>{p.label}</button>
            ))
          ) : current.sidebar.map((row) => <div className="it muted" key={row}>{row}</div>)}
        </div>
        <CallControls variant="panel" />
      </aside>
      <main className="ws-main">
        {section === 'home' ? (stage ? <Stage /> : <ChatView />) : section === 'clients' ? <ClientsMain /> : section === 'approvals' ? <ApprovalsMain /> : section === 'meetings' ? <MeetingsMain /> : section === 'brain' ? <BrainMain /> : section === 'myday' ? <MyDayMain /> : section === 'admin' ? <AdminMain page={adminPage} /> : (
          <div className="placeholder">
            <h2>{current.label}</h2>
            <p className="mut">This section is built in {current.milestone}. The layout follows the approved mockups.</p>
          </div>
        )}
      </main>
      {/* M11: the people list where it helps (Home); other pages get the full width */}
      {section === 'home' && (
        <aside className="right" aria-label="Members">
          <div className="tabs"><span className="tab on">Members</span><button className="tab" onClick={() => openAda()}>Ada</button></div>
          <MembersPanel />
        </aside>
      )}
    </div>
  )
}
