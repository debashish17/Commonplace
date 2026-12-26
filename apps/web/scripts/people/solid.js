import * as THREE from 'three'

/**
 * A piece of furniture as a block of small cells, each full or empty, to ask how deep a point is
 * inside it. A cell is full when most of three straight lines through it, along x, y and z, are
 * inside the model there (they have gone in more often than out).
 */
const CELL = 0.01, DEEPEST = 12

export function solid(scene) {
  scene.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(scene).expandByScalar(2 * CELL)
  const low = box.min.toArray(), n = box.getSize(new THREE.Vector3()).toArray().map((s) => Math.ceil(s / CELL))
  const at = (i, j, k) => (k * n[1] + j) * n[0] + i
  const votes = new Uint8Array(n[0] * n[1] * n[2])
  const triangles = []
  const p = new THREE.Vector3()
  scene.traverse((o) => {
    if (!o.isMesh || !o.visible) return
    const { position } = o.geometry.attributes, index = o.geometry.index
    const count = index ? index.count : position.count, flip = o.matrixWorld.determinant() < 0
    for (let i = 0; i < count; i += 3) {
      const t = [0, 1, 2].map((c) => p.fromBufferAttribute(position, index ? index.getX(i + c) : i + c).applyMatrix4(o.matrixWorld).toArray())
      triangles.push(flip ? [t[0], t[2], t[1]] : t)
    }
  })
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3   // the line's axis, and the two across it
    const lines = new Map()
    for (const [a, b, c] of triangles) {
      const area = (b[u] - a[u]) * (c[v] - a[v]) - (b[v] - a[v]) * (c[u] - a[u])   // its sign: which way the face looks along the axis
      if (Math.abs(area) < 1e-12) continue
      const [u0, u1] = [Math.min(a[u], b[u], c[u]), Math.max(a[u], b[u], c[u])], [v0, v1] = [Math.min(a[v], b[v], c[v]), Math.max(a[v], b[v], c[v])]
      // a hair off the middle of the cells: models like to have edges at round numbers
      const mid = (k, d) => low[d] + (k + 0.5013) * CELL
      for (let i = Math.max(0, Math.floor((u0 - low[u]) / CELL - 1)); i < n[u] && mid(i, u) <= u1; i++) {
        if (mid(i, u) < u0) continue
        for (let j = Math.max(0, Math.floor((v0 - low[v]) / CELL - 1)); j < n[v] && mid(j, v) <= v1; j++) {
          const [x, y] = [mid(i, u), mid(j, v)]
          if (y < v0) continue
          const wb = ((x - a[u]) * (c[v] - a[v]) - (y - a[v]) * (c[u] - a[u])) / area
          const wc = ((b[u] - a[u]) * (y - a[v]) - (b[v] - a[v]) * (x - a[u])) / area
          if (wb < 0 || wc < 0 || wb + wc > 1) continue
          const line = j * n[u] + i
          if (!lines.has(line)) lines.set(line, [])
          lines.get(line).push([a[axis] + wb * (b[axis] - a[axis]) + wc * (c[axis] - a[axis]), Math.sign(area)])
        }
      }
    }
    const cell = [0, 0, 0]
    for (const [line, hits] of lines) {
      cell[u] = line % n[u]
      cell[v] = Math.floor(line / n[u])
      hits.sort((a, b) => a[0] - b[0])
      let inside = 0
      for (let h = 0; h < hits.length - 1; h++) {
        inside -= hits[h][1]   // a face that looks back along the line is a way in
        if (inside <= 0) continue
        for (let k = Math.ceil((hits[h][0] - low[axis]) / CELL - 0.5); low[axis] + (k + 0.5) * CELL < hits[h + 1][0]; k++) { cell[axis] = k; votes[at(...cell)]++ }
      }
    }
  }
  const full = (i, j, k) => i >= 0 && j >= 0 && k >= 0 && i < n[0] && j < n[1] && k < n[2] && votes[at(i, j, k)] >= 2
  const known = new Map()
  /** Metres from a point (in the model's frame) inside it to the nearest way out; 0 outside. */
  const depth = (x, y, z) => {
    const [i, j, k] = [Math.floor((x - low[0]) / CELL), Math.floor((y - low[1]) / CELL), Math.floor((z - low[2]) / CELL)]
    if (!full(i, j, k)) return 0
    const key = at(i, j, k)
    if (known.has(key)) return known.get(key)
    let nearest = DEEPEST
    for (let r = 1; r <= nearest; r++) for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) {
      if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) === r && !full(i + a, j + b, k + c)) nearest = Math.min(nearest, Math.hypot(a, b, c))
    }
    known.set(key, (nearest - 0.5) * CELL)
    return known.get(key)
  }
  return { depth, box }
}
