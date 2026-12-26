import { useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { WORLD } from '@office/shared'
import { CITY, EXTENT, ROAD_Y, type Car } from './city'
import { useTextures } from './Plants'

/**
 * The cars near the office as models (CC0, from tevy.dev: public/assets/cars/LICENSE.txt): parked
 * ones along the kerbs, and the traffic while it passes the office, its wheels turning as it goes.
 * Farther out, and the rest of the traffic's way, the simple cars of Cityscape.tsx stand in.
 * Every model has its front along +z and its wheels on the ground at y = 0.
 *
 * Cheap to draw: each model is two pieces (its paint and the rest) and its four wheels one wheel
 * drawn four times, and only the cars inside the camera's view are drawn at all.
 */

/** Metres round the office's block within which a car is drawn as a model. */
const NEAR = 16
const { width: W, depth: D } = WORLD
export const carNear = (x: number, z: number): boolean => x > -6 - NEAR && x < W + 6 + NEAR && z > -6 - NEAR && z < D + 6 + NEAR

/** Taxis stay taxis; the rest share out the others. */
const KINDS = ['suv', 'classic-coupe', 'hatchback', 'pickup-truck', 'muscle-car', 'suv', 'delivery-van', 'hatchback'] as const
const TAXI = 'yellow-taxi'
const SLUGS = [...new Set([...KINDS, TAXI])]
type Slug = (typeof SLUGS)[number]
const kindOf = (car: Car, i: number): Slug => (car.colour === '#e2b640' ? TAXI : KINDS[(i * 5 + 2) % KINDS.length])

/** Parts nobody sees from up here, or through the tinted glass. */
const UNSEEN = /^(caliper_|steering_wheel|interior)/

/**
 * Each material's colour goes into the model itself, and a car is drawn with two plain materials:
 * the paint, tinted per car, and everything else. The files' glass lets light through (three then
 * renders the whole scene a second time, each frame, for it), their paint has a clear coat, and each
 * part has its own material: some twenty draws a car. From up here none of that shows.
 */
const PAINTED = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.15 })
const REST = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2 })
/** The body colour's material, white here, tinted per car (city.ts's car colours). */
const PAINT = /^paint(_body)?(\.\d+)?$/
const GLASS = new THREE.Color('#1d2329')

function colourOf(source: THREE.Material): { colour: THREE.Color; paint: boolean } {
  const m = source as THREE.MeshStandardMaterial & { transmission?: number }
  if (m.transmission || /glass/.test(m.name)) return { colour: GLASS, paint: false }
  if (PAINT.test(m.name)) return { colour: new THREE.Color(0.92, 0.92, 0.92), paint: true }
  const colour = m.color.clone()
  // lamps: their glow, as a lighter colour
  if (m.emissive && m.emissiveIntensity > 0) colour.add(m.emissive.clone().multiplyScalar(0.6))
  return { colour, paint: false }
}
/** Round a car, for the test whether it is in view (metres). */
const REACH = 3.6

/** Where a driving car is at time t: on its lane, wrapping round at the edge of the city. */
export function driving(car: Car, t: number): { x: number; z: number; travelled: number } {
  const [lo, hi] = car.along === 'z' ? [EXTENT.z0, EXTENT.z1] : [EXTENT.x0, EXTENT.x1]
  const span = hi - lo
  const along = lo + ((((car.along === 'z' ? car.z : car.x) - lo + car.speed! * t) % span) + span) % span
  return { x: car.along === 'z' ? car.x : along, z: car.along === 'z' ? along : car.z, travelled: Math.abs(car.speed!) * t }
}

/** Which way the model's front (+z) points. */
function heading(car: Car, i: number): number {
  const sign = car.speed !== undefined ? Math.sign(car.speed) : (i % 3 === 0 ? -1 : 1)
  return car.along === 'z' ? (sign > 0 ? 0 : Math.PI) : (sign > 0 ? Math.PI / 2 : -Math.PI / 2)
}

type Piece = { geometry: THREE.BufferGeometry; material: THREE.Material; paint: boolean }
type Prepared = { body: Piece[]; wheel: Piece[]; hubs: { matrix: THREE.Matrix4; roll: number }[]; radius: number }

/** A copy with plain float attributes (the files store them quantized) and its colour, moved by `m`. */
function moved(geometry: THREE.BufferGeometry, m: THREE.Matrix4, colour: THREE.Color): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry()
  for (const name of ['position', 'normal']) {
    const a = geometry.getAttribute(name)
    if (!a) continue
    const values = new Float32Array(a.count * a.itemSize)
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) values[i * a.itemSize + k] = a.getComponent(i, k)
    out.setAttribute(name, new THREE.BufferAttribute(values, a.itemSize))
  }
  const count = out.getAttribute('position').count
  out.setIndex(geometry.index ? Array.from(geometry.index.array) : Array.from({ length: count }, (_, i) => i))
  if (!out.getAttribute('normal')) out.computeVertexNormals()
  const colours = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) colour.toArray(colours, i * 3)
  out.setAttribute('color', new THREE.BufferAttribute(colours, 3))
  out.applyMatrix4(m)
  return out
}

/** All the paint as one piece, and all the rest as another. */
function merged(pieces: { geometry: THREE.BufferGeometry; paint: boolean }[]): Piece[] {
  return [true, false].flatMap((paint) => {
    const geometries = pieces.filter((p) => p.paint === paint).map((p) => p.geometry)
    const one = geometries.length > 1 ? mergeGeometries(geometries) : geometries[0]
    return one ? [{ geometry: one, material: paint ? PAINTED : REST, paint }] : []
  })
}

function prepare(scene: THREE.Object3D): Prepared {
  scene.updateMatrixWorld(true)
  const hubOf = (o: THREE.Object3D): THREE.Object3D | null => {
    for (let p = o.parent; p; p = p.parent) if (/^wheel_(FL|FR|RL|RR)$/.test(p.name)) return p
    return null
  }
  const named = (o: THREE.Object3D) => { for (let p: THREE.Object3D | null = o; p; p = p.parent) if (UNSEEN.test(p.name)) return true; return false }
  const body: { geometry: THREE.BufferGeometry; paint: boolean }[] = [], wheel: typeof body = []
  const hubs = new Map<THREE.Object3D, { matrix: THREE.Matrix4; roll: number }>()
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh || named(mesh)) return
    const { colour, paint } = colourOf(mesh.material as THREE.Material)
    const hub = hubOf(mesh)
    if (!hub) { body.push({ geometry: moved(mesh.geometry, mesh.matrixWorld, colour), paint }); return }
    // the hub's x points out on the left and in on the right: a right wheel rolls the other way round its x
    hubs.set(hub, { matrix: hub.matrixWorld.clone(), roll: Math.sign(new THREE.Vector3().setFromMatrixColumn(hub.matrixWorld, 0).x) || 1 })
    // one wheel stands for all four
    if (hub.name === 'wheel_FL') wheel.push({ geometry: moved(mesh.geometry, hub.matrixWorld.clone().invert().multiply(mesh.matrixWorld), colour), paint: false })
  })
  const any = [...hubs.values()][0]
  return { body: merged(body), wheel: merged(wheel), hubs: [...hubs.values()], radius: any ? new THREE.Vector3().setFromMatrixPosition(any.matrix).y : 0.35 }
}

type Placed = { car: Car; yaw: number }
const UP = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0)

function Model({ slug, cars }: { slug: Slug; cars: Placed[] }) {
  const extend = useTextures()
  const { scene } = useGLTF(`/assets/cars/${slug}.glb`, false, true, extend)
  const model = useMemo(() => prepare(scene), [scene])
  const bodies = useRef<(THREE.InstancedMesh | null)[]>([])
  const wheels = useRef<(THREE.InstancedMesh | null)[]>([])
  const colours = useMemo(() => cars.map((p) => new THREE.Color(p.car.colour)), [cars])
  const tmp = useMemo(() => ({
    frustum: new THREE.Frustum(), view: new THREE.Matrix4(), sphere: new THREE.Sphere(new THREE.Vector3(), REACH),
    place: new THREE.Matrix4(), wheel: new THREE.Matrix4(), spin: new THREE.Matrix4(),
    q: new THREE.Quaternion(), v: new THREE.Vector3(), one: new THREE.Vector3(1, 1, 1),
  }), [])
  useFrame(({ camera, clock }) => {
    tmp.frustum.setFromProjectionMatrix(tmp.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    let n = 0
    for (let j = 0; j < cars.length; j++) {
      const p = cars[j]
      const at = p.car.speed !== undefined ? driving(p.car, clock.elapsedTime) : { x: p.car.x, z: p.car.z, travelled: 0 }
      if (p.car.speed !== undefined && !carNear(at.x, at.z)) continue
      tmp.sphere.center.set(at.x, ROAD_Y + 1, at.z)
      if (!tmp.frustum.intersectsSphere(tmp.sphere)) continue   // off the screen: not drawn
      tmp.place.compose(tmp.v.set(at.x, ROAD_Y, at.z), tmp.q.setFromAxisAngle(UP, p.yaw), tmp.one)
      bodies.current.forEach((m, i) => {
        if (!m) return
        m.setMatrixAt(n, tmp.place)
        if (model.body[i].paint) m.setColorAt(n, colours[j])
      })
      model.hubs.forEach((hub, k) => {
        tmp.wheel.multiplyMatrices(tmp.place, hub.matrix).multiply(tmp.spin.makeRotationAxis(X, (hub.roll * at.travelled) / model.radius))
        for (const m of wheels.current) m?.setMatrixAt(n * model.hubs.length + k, tmp.wheel)
      })
      n++
    }
    for (const m of bodies.current) if (m) { m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true }
    for (const m of wheels.current) if (m) { m.count = n * model.hubs.length; m.instanceMatrix.needsUpdate = true }
  })
  if (!cars.length) return null
  return (
    <>
      {model.body.map((p, i) => <instancedMesh key={`b${i}`} ref={(m) => { bodies.current[i] = m }} args={[p.geometry, p.material, cars.length]} frustumCulled={false} />)}
      {model.wheel.map((p, i) => <instancedMesh key={`w${i}`} ref={(m) => { wheels.current[i] = m }} args={[p.geometry, p.material, cars.length * model.hubs.length]} frustumCulled={false} />)}
    </>
  )
}

export default function CarModels() {
  const bySlug = useMemo(() => {
    const out = new Map<Slug, Placed[]>(SLUGS.map((s) => [s, []]))
    CITY.cars.forEach((car, i) => {
      const near = car.speed !== undefined
        ? (car.along === 'z' ? carNear(car.x, D / 2) : carNear(W / 2, car.z))   // a lane that passes the office
        : carNear(car.x, car.z)
      if (near) out.get(kindOf(car, i))!.push({ car, yaw: heading(car, i) })
    })
    return out
  }, [])
  return <>{[...bySlug].map(([slug, cars]) => <Model key={slug} slug={slug} cars={cars} />)}</>
}
