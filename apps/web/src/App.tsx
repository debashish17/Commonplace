import { useEffect } from 'react'
import JoinScreen from './app/JoinScreen'
import Connection from './app/Connection'
import OfficeOverlay from './app/OfficeOverlay'
import TopBar from './app/TopBar'
import Workspace from './app/Workspace'
import SignInScreen from './auth/SignInScreen'
import { credentials, startAuth, useAuth } from './auth/store'
import Alerts from './calls/Alerts'
import Attention from './calls/Attention'
import { MediaBridge } from './calls/media'
import Transcriber from './calls/Transcriber'
import AskPanel from './ask/AskPanel'
import AdaChat from './ada/AdaChat'
import CharacterCreator from './character/CharacterCreator'
import { useApp } from './app/store'
import { stayIn } from './net/stay'
import OfficeScene from './office/OfficeScene'
import { OVERVIEW } from './office/state'
import TrialHud from './trial/TrialHud'
import { TRIAL } from './trial/store'

export default function App() {
  const name = useApp((s) => s.name)
  const mode = useApp((s) => s.mode)
  const phase = useAuth((s) => s.phase)
  const me = useAuth((s) => s.me)
  useEffect(() => {
    if (!OVERVIEW && !TRIAL) void startAuth()
  }, [])
  useEffect(() => {
    if (phase === 'name' && name) return stayIn(async () => ({ displayName: name }))
  }, [phase, name])
  const myId = me?.id
  const myName = me?.name
  useEffect(() => {
    if (myName) useApp.setState({ name: myName })
  }, [myName])
  useEffect(() => {
    // The room checks who you are as you join; a role or team changed later reaches it by itself.
    if (phase === 'signedIn' && myId) return stayIn(credentials)
  }, [phase, myId])
  if (OVERVIEW) return <OfficeScene />
  if (TRIAL) return <><OfficeScene /><TrialHud /></>
  if (phase === 'loading') return <main className="join" />
  if (phase === 'name' && !name) return <JoinScreen />
  if (phase !== 'name' && phase !== 'signedIn') return <SignInScreen />
  return (
    <>
      <OfficeScene />
      {mode === 'office' ? <OfficeOverlay /> : <Workspace />}
      <TopBar />
      <Connection />
      <Alerts />
      <Attention />
      <MediaBridge />
      <Transcriber />
      <AskPanel />
      <AdaChat />
      <CharacterCreator />
    </>
  )
}
