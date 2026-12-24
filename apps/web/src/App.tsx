import { useEffect } from 'react'
import JoinScreen from './app/JoinScreen'
import OfficeOverlay from './app/OfficeOverlay'
import TopBar from './app/TopBar'
import Workspace from './app/Workspace'
import Alerts from './calls/Alerts'
import { MediaBridge } from './calls/media'
import { useApp } from './app/store'
import { connect } from './net/room'
import OfficeScene from './office/OfficeScene'
import { OVERVIEW } from './office/state'
import TrialHud from './trial/TrialHud'
import { TRIAL } from './trial/store'

export default function App() {
  const name = useApp((s) => s.name)
  const mode = useApp((s) => s.mode)
  useEffect(() => {
    if (name && !OVERVIEW && !TRIAL) void connect(name)
  }, [name])
  if (OVERVIEW) return <OfficeScene />
  if (TRIAL) return <><OfficeScene /><TrialHud /></>
  if (!name) return <JoinScreen />
  return (
    <>
      <OfficeScene />
      {mode === 'office' ? <OfficeOverlay /> : <Workspace />}
      <TopBar />
      <Alerts />
      <MediaBridge />
    </>
  )
}
