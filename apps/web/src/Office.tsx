import { lazy, useEffect } from 'react'
import AdaChat from './ada/AdaChat'
import Connection from './app/Connection'
import OfficeOverlay from './app/OfficeOverlay'
import { useApp } from './app/store'
import TopBar from './app/TopBar'
import Workspace from './app/Workspace'
import AskPanel from './ask/AskPanel'
import { credentials, useAuth, useGuest } from './auth/store'
import Alerts from './calls/Alerts'
import Attention from './calls/Attention'
import { MediaBridge } from './calls/media'
import MeetingView from './calls/MeetingView'
import Transcriber from './calls/Transcriber'
import CharacterCreator from './character/CharacterCreator'
import { myCall, send, useNet } from './net/room'
import { stayIn } from './net/stay'
import { useLoading } from './office/loading'
import OfficeScene from './office/OfficeScene'
import { OVERVIEW, TRIAL } from './view'

const TrialHud = TRIAL ? lazy(() => import('./trial/TrialHud')) : null

/** Everything behind the sign-in screen. It is a script of its own, so signing in never waits for it (App.tsx). */
export default function Office() {
  if (OVERVIEW) return <OfficeScene />
  if (TrialHud) return <><OfficeScene /><TrialHud /></>
  return <SignedIn />
}

function SignedIn() {
  const name = useApp((s) => s.name)
  const mode = useApp((s) => s.mode)
  const full = useApp((s) => s.full)
  const phase = useAuth((s) => s.phase)
  const me = useAuth((s) => s.me)
  const guest = useGuest()
  useEffect(() => {
    if (phase === 'name' && name) return stayIn(async () => ({ displayName: name }))
  }, [phase, name])
  const shown = useLoading((s) => s.gone)
  const floorUp = useLoading((s) => s.leaving)
  const online = useNet((s) => s.status === 'online')
  useEffect(() => {
    if (shown && online) send.onScreen()
  }, [shown, online])
  const inCall = useNet((s) => Boolean(myCall(s)))
  useEffect(() => {
    if (!inCall) useApp.setState({ stage: false, full: false, folded: false })
  }, [inCall])
  const myId = me?.id
  const myName = me?.name
  useEffect(() => {
    if (myName) useApp.setState({ name: myName })
  }, [myName])
  useEffect(() => {
    // The room checks who you are as you join; a role or team changed later reaches it by itself.
    if (phase === 'signedIn' && myId) return stayIn(credentials)
  }, [phase, myId])
  return (
    <>
      <OfficeScene />
      {/* the office's own buttons and tabs come with the office, not over its loading screen */}
      {full ? <MeetingView /> : mode === 'workspace' ? <><Workspace /><TopBar /></> : floorUp ? <div className="office-chrome"><OfficeOverlay /><TopBar /></div> : null}
      <Connection />
      <Alerts />
      <Attention />
      <MediaBridge />
      <Transcriber />
      {!guest && <><AskPanel /><AdaChat /></>}
      <CharacterCreator />
    </>
  )
}
