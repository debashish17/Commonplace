import { useEffect } from 'react'
import JoinScreen from './app/JoinScreen'
import OfficeOverlay from './app/OfficeOverlay'
import TopBar from './app/TopBar'
import Workspace from './app/Workspace'
import SignInScreen from './auth/SignInScreen'
import { startAuth, useAuth } from './auth/store'
import Alerts from './calls/Alerts'
import { MediaBridge } from './calls/media'
import Transcriber from './calls/Transcriber'
import AskPanel from './ask/AskPanel'
import AdaChat from './ada/AdaChat'
import CharacterCreator from './character/CharacterCreator'
import { useApp } from './app/store'
import { connect } from './net/room'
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
    if (phase === 'name' && name) void connect({ displayName: name })
  }, [phase, name])
  useEffect(() => {
    const token = useAuth.getState().session?.access_token
    if (phase !== 'signedIn' || !me || !token) return
    useApp.setState({ name: me.name })
    // The room checks the token once, at join; later refreshes do not need a new join.
    void connect({ accessToken: token, userId: me.id })
  }, [phase, me])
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
      <Alerts />
      <MediaBridge />
      <Transcriber />
      <AskPanel />
      <AdaChat />
      <CharacterCreator />
    </>
  )
}
