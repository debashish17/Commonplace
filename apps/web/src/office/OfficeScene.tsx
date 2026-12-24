import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { BrightnessContrast, EffectComposer, HueSaturation, N8AO, SMAA, ToneMapping, Vignette } from '@react-three/postprocessing'
import { ToneMappingMode } from 'postprocessing'
import { Suspense, useEffect, useRef } from 'react'
import { useApp } from '../app/store'
import Architecture from './Architecture'
import CameraRig from './CameraRig'
import Cityscape from './Cityscape'
import Desktops from './Desktops'
import Furniture from './Furniture'
import Lighting, { refreshShadows } from './Lighting'
import LoadingScreen from './LoadingScreen'
import { bodiesLoading, useLoading } from './loading'
import { useNet } from '../net/room'
import Me, { walkTo } from './Me'
import './office.css'
import Others from './Others'
import Crowd, { CROWD } from './Crowd'
import Sprites from './Sprites'
import WallScreens from './WallScreens'
import BrainWall from './BrainWall'
import Ada from './Ada'
import Seats from './Seats'
import { OVERVIEW } from './state'
import { useLayout, useTheme } from './theme'
import TrialStage from '../trial/TrialStage'
import { TRIAL } from '../trial/store'

/**
 * The 3D office, full screen under Office mode's bubbles. The camera follows the local person;
 * `?view=overview` frames the whole floor. While Workspace mode covers it, it stops rendering.
 */

/** Lifts the loading screen once the floor has rendered, then sets window.__officeReady. */
function ReadySignal() {
  const frames = useRef(0)
  const ready = useRef(false)
  const settled = useRef(0)   // frames in a row with everyone's body loaded
  useThree((s) => s.gl)
  useFrame(() => {
    frames.current += 1
    if (frames.current === 2) refreshShadows()
    // M11: wait for the people already here (their bodies), then lift the screen; at most ~20 s
    if (frames.current >= 3 && !useLoading.getState().shown) {
      const joining = useNet.getState().status === 'connecting'
      settled.current = !joining && bodiesLoading.count() === 0 ? settled.current + 1 : 0
      if (settled.current >= 15 || frames.current >= 1200) useLoading.setState({ shown: true })
    }
    if (!ready.current && frames.current >= 20 && (useLoading.getState().gone || frames.current >= 300)) {
      ready.current = true
      ;(window as unknown as { __officeReady?: boolean }).__officeReady = true
    }
  })
  return null
}

/** The furniture, desk tops and props of the current layout; remounted when an admin changes it. */
function LayoutParts() {
  useEffect(() => { refreshShadows() }, [])
  return <><Furniture /><Desktops /><Sprites /></>
}

export default function OfficeScene() {
  const active = useApp((s) => s.mode === 'office')
  const deselect = useApp((s) => s.selectPerson)
  const theme = useTheme()
  const layout = useLayout()
  return (
    <div style={{ position: 'fixed', inset: 0, background: theme.background, visibility: active ? 'visible' : 'hidden' }} aria-hidden={!active}>
      <Canvas orthographic shadows="soft" dpr={[1, 2]} frameloop={active ? 'always' : 'never'}
        gl={{ antialias: false, powerPreference: 'high-performance' }}
        camera={{ position: [0, 50, 0], zoom: 60 }} style={{ isolation: 'isolate' }}>
        <color key={theme.id} attach="background" args={[theme.background]} />
        <CameraRig />
        <Lighting />
        <Suspense fallback={null}>
          <Architecture key={theme.id} onPick={OVERVIEW || TRIAL ? undefined : (p) => { deselect(null); walkTo({ x: p.x, z: p.z }) }} />
          <LayoutParts key={`parts-${layout}`} />
          {!OVERVIEW && !TRIAL && <WallScreens />}
          {!TRIAL && <BrainWall />}
          {!OVERVIEW && !TRIAL && <Ada />}
          <Cityscape />
          {!OVERVIEW && !TRIAL && <Me />}
          {!OVERVIEW && !TRIAL && <Seats key={`seats-${layout}`} />}
          {TRIAL ? <TrialStage /> : <Others />}
          {CROWD > 0 && <Crowd />}
          <ReadySignal />
        </Suspense>
        {/* M11: SMAA instead of 4x MSAA: same edges at this zoom, 24 -> 16.7 ms a frame at DPR 1.5 */}
        <EffectComposer multisampling={0}>
          <N8AO aoRadius={0.8} distanceFalloff={0.8} intensity={3.4} quality="medium" halfRes color="#1e2a3a" />
          <ToneMapping mode={ToneMappingMode.NEUTRAL} />
          <HueSaturation saturation={0.04} />
          <BrightnessContrast contrast={0.06} />
          <Vignette offset={0.3} darkness={0.3} />
          <SMAA />
        </EffectComposer>
      </Canvas>
      <LoadingScreen />
    </div>
  )
}
