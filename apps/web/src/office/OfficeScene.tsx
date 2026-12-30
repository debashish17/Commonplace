import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { BrightnessContrast, EffectComposer, HueSaturation, N8AO, SMAA, ToneMapping, Vignette } from '@react-three/postprocessing'
import { ToneMappingMode } from 'postprocessing'
import { lazy, Suspense, useEffect, useRef } from 'react'
import * as THREE from 'three'
import { inOffice, useApp } from '../app/store'
import Architecture from './Architecture'
import CameraRig from './CameraRig'
import Cityscape from './Cityscape'
import Desktops from './Desktops'
import Furniture, { preloadFurniture } from './Furniture'
import Lighting, { refreshShadows } from './Lighting'
import LoadingScreen from './LoadingScreen'
import { awaited, useLoading } from './loading'
import { useNet } from '../net/room'
import Me, { walkTo } from './Me'
import './office.css'
import Others from './Others'
import { PLAIN_DPR, PLAIN_REST_MS, PLAIN_TICK_MS, PLAIN_WAIT_MS, plainDrawing } from './graphics'
import { askFor, programsMade, rehearse } from './programs'
import Crowd, { CROWD } from './Crowd'
import Pedestrians from './Pedestrians'
import Extras from './Extras'
import Sprites from './Sprites'
import WallScreens from './WallScreens'
import BrainWall from './BrainWall'
import Ada from './Ada'
import Seats from './Seats'
import { useLayout, useTheme } from './theme'
import { OVERVIEW, PICTURE, TRIAL } from '../view'

const TrialStage = TRIAL ? lazy(() => import('../trial/TrialStage')) : null
preloadFurniture()

const PictureStage = PICTURE ? lazy(() => import('../picture/Stage')) : null

/**
 * The 3D office, full screen under Office mode's bubbles. The camera follows the local person;
 * `?view=overview` frames the whole floor. While Workspace or a full-screen meeting covers it, it stops rendering.
 */

/** While the loading screen is up, frames are rehearsed instead of drawn (programs.ts). */
const rehearsal: { end: (() => void) | null } = { end: null }
function Rehearsal() {
  const begun = useRef(false)
  useFrame(({ gl, scene }) => {
    if (begun.current) return
    begun.current = true
    rehearsal.end = rehearse(gl, scene)
  })
  return null
}

/** With everything here: ends the rehearsal, lifts the loading screen, then sets window.__officeReady. */
function ReadySignal() {
  const frames = useRef(0)
  const complete = useRef(0)   // frames in a row with nothing left to wait for
  const drawn = useRef(0)
  const told = useRef(false)
  useFrame(({ gl, scene, camera }) => {
    frames.current += 1
    if (rehearsal.end) {
      if (frames.current === 1) askFor(scene, gl, scene, camera, plainDrawing() ? null : undefined)   // also what the camera does not see yet
      const here = useNet.getState().status !== 'connecting' && awaited.count() === 0 && programsMade(gl)
      complete.current = here ? complete.current + 1 : 0
      if (complete.current < 3 && frames.current < 1200) return   // about 20 s at most
      rehearsal.end()
      rehearsal.end = null
      refreshShadows()
      return
    }
    drawn.current += 1
    if (drawn.current === 6) useLoading.setState({ shown: true })
    if (told.current || !useLoading.getState().gone) return
    told.current = true
    ;(window as unknown as { __officeReady?: boolean }).__officeReady = true
  })
  return null
}

function renderer(defaults: THREE.WebGLRendererParameters) {
  const gl = new THREE.WebGLRenderer({ ...defaults, antialias: false, powerPreference: 'high-performance' })
  // Asked now, this takes no time; asked by the first texture, it waits for all the work queued before it.
  gl.capabilities.getMaxAnisotropy()
  gl.debug.checkShaderErrors = import.meta.env.DEV && !plainDrawing()   // each check waits for the program
  return gl
}

/**
 * A frame now and then, for plain drawing (graphics.ts): none is asked for before the last one is
 * drawn, and then a rest of up to twice the time it took, so that other pages get their turn too.
 */
function Frames() {
  const invalidate = useThree((s) => s.invalidate)
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    const context = gl.getContext() as WebGL2RenderingContext
    let drawing: WebGLSync | null = null
    let asked = 0, next = 0
    const timer = setInterval(() => {
      const now = performance.now()
      if (drawing) {
        if (context.getSyncParameter(drawing, context.SYNC_STATUS) === context.UNSIGNALED && now - asked < PLAIN_WAIT_MS) {
          context.flush()
          return
        }
        context.deleteSync(drawing)
        drawing = null
        next = now + Math.min(PLAIN_REST_MS, 2 * (now - asked))
      }
      if (now < next) return
      asked = now
      invalidate()
      // once that frame has been handed over
      requestAnimationFrame(() => requestAnimationFrame(() => {
        drawing ??= context.fenceSync(context.SYNC_GPU_COMMANDS_COMPLETE, 0)
        context.flush()
      }))
      next = Infinity
    }, PLAIN_TICK_MS)
    return () => clearInterval(timer)
  }, [gl, invalidate])
  return null
}

/** The furniture, desk tops and props of the current layout; remounted when an admin changes it. */
function LayoutParts() {
  useEffect(() => { refreshShadows() }, [])
  return <><Furniture /><Desktops /><Sprites /></>
}

export default function OfficeScene() {
  const active = useApp(inOffice)
  const deselect = useApp((s) => s.selectPerson)
  const theme = useTheme()
  const layout = useLayout()
  const plain = plainDrawing()
  return (
    <div style={{ position: 'fixed', inset: 0, background: theme.background, visibility: active ? 'visible' : 'hidden' }} aria-hidden={!active}>
      <Canvas orthographic shadows={plain ? false : 'soft'} dpr={PICTURE ? 3 : plain ? PLAIN_DPR : [1, 2]} frameloop={!active ? 'never' : plain ? 'demand' : 'always'}
        gl={renderer} onCreated={({ gl }) => { if (plain) gl.toneMapping = THREE.NeutralToneMapping }}
        camera={{ position: [0, 50, 0], zoom: 60 }} style={{ isolation: 'isolate' }}>
        <color key={theme.id} attach="background" args={[theme.background]} />
        <CameraRig />
        <Lighting />
        <Rehearsal />
        {plain && active && <Frames />}
        {/* Painted here, not loaded: outside the Suspense, where a wait for some file would paint them again. */}
        <Architecture key={`walls-${theme.id}`} onPick={OVERVIEW || TRIAL ? undefined : (p) => { deselect(null); walkTo({ x: p.x, z: p.z }) }} />
        {!PictureStage && !plain && <Cityscape />}
        <Suspense fallback={null}>
          <LayoutParts key={`parts-${layout}`} />
          {!OVERVIEW && !TRIAL && <WallScreens />}
          {!TRIAL && <BrainWall />}
          {!OVERVIEW && !TRIAL && <Ada />}
          {!OVERVIEW && !TRIAL && <Extras />}
          {!OVERVIEW && !TRIAL && <Me />}
          {!OVERVIEW && !TRIAL && <Seats key={`seats-${layout}`} />}
          {TrialStage ? <TrialStage /> : PictureStage ? <PictureStage /> : <Others />}
          {CROWD > 0 && <Crowd />}
          {!PictureStage && !TRIAL && !plain && <Pedestrians />}
          <ReadySignal />
        </Suspense>
        {/* M11: SMAA instead of 4x MSAA: same edges at this zoom, 24 -> 16.7 ms a frame at DPR 1.5 */}
        {!plain && <EffectComposer multisampling={0}>
          <N8AO aoRadius={0.8} distanceFalloff={0.8} intensity={3.4} quality="medium" halfRes color="#1e2a3a" />
          <ToneMapping mode={ToneMappingMode.NEUTRAL} />
          <HueSaturation saturation={0.04} />
          <BrightnessContrast contrast={0.06} />
          {PICTURE ? <></> : <Vignette offset={0.3} darkness={0.3} />}
          <SMAA />
        </EffectComposer>}
      </Canvas>
      <LoadingScreen />
    </div>
  )
}
