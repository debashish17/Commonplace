import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { BODIES, WORLD, hipsScale, type Look } from '@office/shared'
import type { Motion } from '../office/moves'
import { place } from '../office/CameraRig'
import { WALK_Y } from '../office/city'
import Cityscape from '../office/Cityscape'
import Person from '../office/Person'
import { Sitter } from '../office/seating'
import { FIRST } from '../office/state'
import { WallScreen, type Screen } from '../office/WallScreens'

/**
 * The stage for the front pages' pictures (`?view=picture`, scripts/pictures.mjs): the office as
 * the app draws it, without the city, with people where the picture wants them, cut out so that
 * the page shows through. Development only.
 */
type Extra = { body: string; look?: Partial<Look>; seat?: string; at?: [number, number]; facing?: number } & Partial<Motion>
export type Picture = {
  /** The floor point in the middle of the picture, in metres, and its pixels per metre. */
  at: [number, number]
  zoom: number
  /** Only this part of it (x0, z0, x1, z1), on a base like a model's. */
  cut?: [number, number, number, number]
  /** With the city: all of it when nothing is cut, else the pavement that the cut takes in. */
  city?: boolean
  people?: Extra[]
  screens?: Screen[]
  /** Points of the office the page puts notes on: x, height, z. */
  points?: Record<string, [number, number, number]>
}
/** `points`: where the picture's points are on it, in percent from the left and the top. */
type Shot = { width: number; height: number; image: string; points: Record<string, number[]> }

const page = window as unknown as { __picture?: Picture; __takePicture?: (width: number, quality: number) => Promise<Shot> }
export const picture: Picture = page.__picture ?? { at: [WORLD.width / 2, WORLD.depth / 2], zoom: 20 }

const BASE = 0.28   // metres: how thick the model's base is

/** One of the people in the picture. They come in one after the other, so nobody moves in step. */
function Someone({ who, i }: { who: Extra; i: number }) {
  const root = useRef<THREE.Group>(null)
  const [here, setHere] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setHere(true), i * 370)
    return () => clearTimeout(t)
  }, [i])
  const [sitter] = useState(() => new Sitter())
  const [x, z] = who.at ?? [0, 0]
  const motion: Motion = { pose: who.pose ?? 'stand', speed: who.speed ?? 0, action: who.action ?? (who.seat ? 'sit' : ''), emote: who.emote ?? '', talking: who.talking ?? false, sitter }
  const scale = hipsScale(BODIES.find((b) => b.id === who.body) ?? BODIES[0])
  useFrame((_, dt) => {
    sitter.update(dt, who.seat ?? '', { x, z, facing: who.facing ?? 0, speed: motion.speed }, scale)
    root.current?.position.set(sitter.x, 0, sitter.z)
    if (root.current) root.current.rotation.y = sitter.facing
  }, FIRST)
  const look = { body: who.body, top: null, bottom: null, shoes: null, hair: null, accessory: 'none', ...who.look } as Look
  return here ? <Person ref={root} name="" bodyId={who.body} look={look} motion={() => motion} /> : null
}

/** What the model stands on, and the shadow it throws on the page. */
function Base() {
  const [x0, z0, x1, z1] = picture.cut ?? [0, 0, WORLD.width, WORLD.depth]
  const slab = (from: number, to: number, top: number) => (
    <mesh position={[(x0 + x1) / 2, (top - BASE) / 2, (from + to) / 2]}>
      <boxGeometry args={[x1 - x0 - 0.004, BASE + top, to - from - 0.004]} />
      <meshStandardMaterial color="#e9e6de" roughness={0.95} />
    </mesh>
  )
  return (
    <>
      {slab(z0, Math.min(z1, WORLD.depth), -0.002)}
      {z1 > WORLD.depth && slab(WORLD.depth, z1, WALK_Y - 0.01)}
      {!picture.cut && (
        <mesh rotation-x={-Math.PI / 2} position={[(x0 + x1) / 2, -BASE, (z0 + z1) / 2]} receiveShadow>
          <planeGeometry args={[x1 - x0 + 40, z1 - z0 + 40]} />
          <shadowMaterial color="#3a2f22" opacity={0.16} />
        </mesh>
      )}
    </>
  )
}

/** The camera, the cut, and `__takePicture`. */
function Camera() {
  const { gl, scene, size } = useThree()
  const camera = useThree((s) => s.camera) as THREE.OrthographicCamera
  const advance = useThree((s) => s.advance)
  const setFrameloop = useThree((s) => s.setFrameloop)

  useLayoutEffect(() => {
    camera.near = 0.1
    camera.far = 300
    place(camera, ...picture.at)
    camera.zoom = picture.zoom
    camera.updateProjectionMatrix()
    if (picture.cut) {
      const [x0, z0, x1, z1] = picture.cut
      gl.clippingPlanes = [new THREE.Plane(new THREE.Vector3(1, 0, 0), -x0), new THREE.Plane(new THREE.Vector3(-1, 0, 0), x1), new THREE.Plane(new THREE.Vector3(0, 0, 1), -z0), new THREE.Plane(new THREE.Vector3(0, 0, -1), z1)]
    }
  }, [camera, gl, size])

  useEffect(() => {
    page.__takePicture = async (width, quality) => {
      // walls and beams are hollow: where they are cut, show their inside and not the page behind them
      if (picture.cut) scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && !Array.isArray(m) && !m.transparent) { m.side = THREE.DoubleSide; m.needsUpdate = true } })
      setFrameloop('never')
      const canvas = gl.domElement
      const [w, h] = [canvas.width, canvas.height]
      const sheet = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
      const on = (ground: string) => {
        scene.background = new THREE.Color(ground)
        advance(0)
        sheet.clearRect(0, 0, w, h)
        sheet.drawImage(canvas, 0, 0)
        return sheet.getImageData(0, 0, w, h)
      }
      if (picture.cut || !picture.city) {
        // The same moment before black and before white: what differs is how much of the page shows through.
        const dark = on('#000000'), light = on('#ffffff')
        const [d, l] = [dark.data, light.data]
        const [d0, l0] = [d[0], l[0]]   // the top left corner is always empty
        for (let i = 0; i < d.length; i += 4) {
          const through = Math.min(1, Math.max(0, (l[i] - d[i] + l[i + 1] - d[i + 1] + l[i + 2] - d[i + 2]) / 3 / (l0 - d0)))
          const solid = 1 - through
          for (let c = 0; c < 3; c += 1) d[i + c] = solid > 0.004 ? Math.min(255, Math.max(0, (d[i + c] - through * d0) / solid)) : 0
          d[i + 3] = solid > 0.004 ? Math.round(solid * 255) : 0
        }
        sheet.putImageData(dark, 0, 0)
      } else on('#dfe5ea')
      const height = Math.round((h * width) / w)
      const out = new OffscreenCanvas(width, height)
      const small = out.getContext('2d')!
      small.imageSmoothingQuality = 'high'
      small.drawImage(sheet.canvas, 0, 0, width, height)
      const blob = await out.convertToBlob({ type: 'image/webp', quality })
      const image = await new Promise<string>((resolve) => { const r = new FileReader(); r.onload = () => resolve((r.result as string).split(',')[1]); r.readAsDataURL(blob) })
      const points = Object.fromEntries(Object.entries(picture.points ?? {}).map(([name, [x, y, z]]) => {
        const p = new THREE.Vector3(x, y, z).project(camera)
        return [name, [+((p.x + 1) * 50).toFixed(2), +((1 - p.y) * 50).toFixed(2)]]
      }))
      return { width, height, image, points }
    }
  }, [gl, scene, camera, advance, setFrameloop])
  return null
}

export default function Stage() {
  const people = useMemo(() => picture.people ?? [], [])
  return (
    <>
      <Camera />
      {picture.city && <Cityscape />}
      {(picture.cut || !picture.city) && <Base />}
      {people.map((who, i) => <Someone key={i} who={who} i={i} />)}
      {picture.screens?.map((s) => <WallScreen key={s.zoneId} screen={s} />)}
    </>
  )
}
