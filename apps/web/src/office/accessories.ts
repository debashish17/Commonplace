import * as THREE from 'three'
import type { Accessory } from '@office/shared'

/**
 * Small worn and held things for people (M9): glasses, a headset or a cap on the head, and a
 * cup in the hand while having a drink. Simple procedural shapes in the office's flat style.
 * Each is made in metres in the body's bind-pose frame (upright, facing +z), then hung on the
 * bone, so it follows the moves.
 */
const DARK = new THREE.MeshStandardMaterial({ color: '#232323', roughness: 0.55, metalness: 0.2 })
const CAP = new THREE.MeshStandardMaterial({ color: '#33475b', roughness: 0.85 })
const CUP = new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.6 })
const TEA = new THREE.MeshStandardMaterial({ color: '#7a4a2a', roughness: 0.3 })

const q = new THREE.Quaternion()
const s = new THREE.Vector3()
const a = new THREE.Vector3()
const b = new THREE.Vector3()

/** A group hung on `bone` whose children are placed in metres in the model's bind frame. */
function hangOn(bone: THREE.Object3D): THREE.Group {
  const g = new THREE.Group()
  bone.getWorldQuaternion(q)
  bone.getWorldScale(s)
  g.quaternion.copy(q).invert()
  g.scale.setScalar(1 / (s.x || 1))
  return g
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material)
  m.position.set(x, y, z)
  m.castShadow = false
  return m
}

/** Head height from the head bone to the top of the head, in metres (about 0.2). */
function headHeight(head: THREE.Object3D): number {
  const top = head.getObjectByName('HeadTop_End')
  if (!top) return 0.2
  head.getWorldPosition(a)
  top.getWorldPosition(b)
  return Math.min(0.3, Math.max(0.12, a.distanceTo(b)))
}

export function accessoryFor(kind: Accessory, head: THREE.Object3D): THREE.Object3D {
  const g = hangOn(head)
  const h = headHeight(head)
  const c = 0.025            // the skull's centre is a little in front of the head bone
  const eyeY = h * 0.32
  const earY = h * 0.3
  const faceZ = c + 0.088    // the front of the face
  if (kind === 'glasses') {
    const lens = new THREE.TorusGeometry(0.024, 0.004, 6, 20)
    const z = faceZ + 0.02
    g.add(mesh(lens, DARK, 0.035, eyeY, z), mesh(lens, DARK, -0.035, eyeY, z))
    g.add(mesh(new THREE.BoxGeometry(0.02, 0.004, 0.004), DARK, 0, eyeY + 0.006, z))
    const arm = new THREE.BoxGeometry(0.004, 0.004, z - c)
    const side = new THREE.BoxGeometry(0.016, 0.004, 0.004)
    g.add(mesh(arm, DARK, 0.074, eyeY, (z + c) / 2), mesh(arm, DARK, -0.074, eyeY, (z + c) / 2))
    g.add(mesh(side, DARK, 0.066, eyeY, z), mesh(side, DARK, -0.066, eyeY, z))
  } else if (kind === 'headset') {
    const r = 0.1
    const band = mesh(new THREE.TorusGeometry(r, 0.008, 6, 28, Math.PI), DARK, 0, earY, c)
    band.scale.y = (h + 0.03 - earY) / r   // up over the hair
    g.add(band)
    const cup = new THREE.CylinderGeometry(0.032, 0.032, 0.022, 16)
    const left = mesh(cup, DARK, r, earY, c)
    const right = mesh(cup, DARK, -r, earY, c)
    left.rotation.z = right.rotation.z = Math.PI / 2
    const from = new THREE.Vector3(r - 0.004, earY - 0.012, c + 0.015)
    const to = new THREE.Vector3(0.045, h * 0.08, faceZ - 0.025)
    const boom = mesh(new THREE.BoxGeometry(0.005, 0.005, from.distanceTo(to)), DARK, (from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2)
    boom.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), to.clone().sub(from).normalize())
    g.add(left, right, boom)
  } else if (kind === 'cap') {
    const crown = mesh(new THREE.SphereGeometry(0.12, 22, 10, 0, Math.PI * 2, 0, Math.PI / 2), CAP, 0, h * 0.5, c + 0.008)
    crown.scale.y = 1.0
    const brim = mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.008, 20, 1, false, -Math.PI / 2, Math.PI), CAP, 0, h * 0.55, c + 0.09)
    brim.rotation.x = 0.12
    g.add(crown, brim)
  }
  return g
}

/** A tea cup in the left hand (the hand the drink move lifts), shown while having a drink. */
export function cupFor(hand: THREE.Object3D): THREE.Object3D {
  const g = hangOn(hand)
  const body = mesh(new THREE.CylinderGeometry(0.035, 0.028, 0.08, 16), CUP, 0.07, -0.03, 0.04)
  const tea = mesh(new THREE.CircleGeometry(0.032, 16), TEA, 0.07, 0.009, 0.04)
  tea.rotation.x = -Math.PI / 2
  const handle = mesh(new THREE.TorusGeometry(0.018, 0.005, 6, 12), CUP, 0.11, -0.03, 0.04)
  g.add(body, tea, handle)
  return g
}
