"""Chairs and stools (Workstation CHAIRS, Lounge LOUNGE CHAIRS, Meeting MEETING CHAIRS).

Proportions follow the boards: frames are slender (3 cm legs, thin arm rails) and hold thick,
rounded cushions that fill them; backs are tall and reclined; stool legs splay past the seat.
"""

import math

from ..materials import mat
from ..parts import (back_cushion, blob, cushion_box, curved_panel, lathe, recline, rod, shell_grid, slab,
                     sweep_arc, tube_path)

UPHOLSTERY = {"leather": "leather", "charcoal": "fabric_dark", "light_fabric": "fabric_cream",
              "grey": "fabric_grey", "sage": "fabric_sage", "rust": "fabric_rust", "graphite": "fabric_graphite"}

LEG = 0.03     # square frame legs
RAIL = 0.024   # seat rails and arm rails


def _reclined(material, root, x, y_back, z_bottom, thick, top, tilt, radius, crown):
    """Back cushion standing on z_bottom with its back face at y_back, reclined by `tilt` (radians)
    about its bottom-back edge and sized so its highest point is `top` and nothing passes y_back.
    Returns (front_y_at_bottom, a function placing points on its crowned front face)."""
    s, c = math.sin(tilt), math.cos(tilt)
    length = (top - z_bottom - thick * s) / c
    pivot_y = y_back - length * s          # pull forward so the reclined top stays inside y_back
    back_cushion(root, material, x, pivot_y, (z_bottom, z_bottom + length), thick, tilt,
                 radius=radius, crown=crown, welt=0.003)

    def on_front(px, along, depth=0.0):
        """(x, y, z) on the front face, `along` 0..1 from bottom to top, `depth` into the crown."""
        ly, lz = -thick - crown * (1 - (2 * along - 1) ** 2) * 0.9 + depth, along * length
        return (px, pivot_y + ly * c + lz * s, z_bottom - ly * s + lz * c)

    return pivot_y - thick * c, on_front


def _beam(root, material, x, a, b, size, bevel=0.006):
    """Square bar of side `size` at x from a=(y, z) to b=(y, z), leaning in the YZ plane."""
    (ya, za), (yb, zb) = a, b
    length = math.hypot(yb - ya, zb - za)
    lean = math.atan2(yb - ya, zb - za)          # radians from vertical towards +Y
    cy, cz = (ya + yb) / 2, (za + zb) / 2
    slab(root, material, (x - size / 2, x + size / 2), (cy - size / 2, cy + size / 2),
         (cz - length / 2, cz + length / 2), bevel=bevel, segments=2, rotate=(-lean, 0.0, 0.0))


def _upholstered(root, w, d, h, frame, cushion, arm_z, seat_z, seat_t, back_t, tilt_deg, tufted=False,
                 split=False, arm_w=0.044, leg=LEG, rake=0.065):
    """Slender four-leg frame: upright front legs carrying flat arm rails, back legs raked so their
    feet kick out behind, rails under the seat; a thick crowned seat cushion with piped edges filling
    it and a reclined back cushion. `split` sews each cushion as two side-by-side halves (the
    Lounge board's channelled backs and seats); tufted backs carry a pair of sunk buttons per half."""
    xi = w / 2 - leg / 2
    yf, yb = -d / 2 + leg / 2, d / 2 - leg / 2
    for sx in (-1, 1):
        x, arm_x = sx * xi, sx * (w / 2 - arm_w / 2)   # arm rails sit flush with the legs' outer faces
        slab(root, frame, (x - leg / 2, x + leg / 2), (yf - leg / 2, yf + leg / 2), (0.0, arm_z - RAIL),
             bevel=0.006, segments=2)
        _beam(root, frame, x, (yb, 0.004), (yb - rake, arm_z - RAIL + 0.004), leg)
        slab(root, frame, (arm_x - arm_w / 2, arm_x + arm_w / 2), (-d / 2, d / 2 - rake * 0.6), (arm_z - RAIL, arm_z),
             bevel=0.01, segments=2)
        rail_z = seat_z - seat_t
        back_at = yb - rake * rail_z / (arm_z - RAIL)
        slab(root, frame, (x - RAIL / 2, x + RAIL / 2), (yf, back_at), (rail_z - RAIL, rail_z), bevel=0.004, segments=1)
    rail_z = seat_z - seat_t
    back_at = yb - rake * rail_z / (arm_z - RAIL)
    for y in ((-d / 2, -d / 2 + RAIL), (back_at - RAIL / 2, back_at + RAIL / 2)):
        slab(root, frame, (-xi, xi), y, (rail_z - RAIL, rail_z), bevel=0.004, segments=1)

    inner = (-w / 2 + leg + 0.003, w / 2 - leg - 0.003)
    lap = 0.045   # halves overlap so only a shallow sewn channel shows between them
    halves = [(inner[0], lap), (-lap, inner[1])] if split else [inner]
    crown = 0.012 if tufted else 0.016
    for hx in halves:
        seat_front, place = _reclined(cushion, root, hx, d / 2 - leg - 0.003, seat_z - seat_t * 0.6, back_t,
                                      h - 0.007, math.radians(tilt_deg), min(0.05, back_t * 0.4), crown)
        cushion_box(root, cushion, hx, (-d / 2 + 0.004, seat_front + 0.02), (seat_z - seat_t, seat_z - crown),
                    radius=min(0.05, seat_t * 0.4), crown=crown, welt=0.003)
        if tufted:  # buttons sunk into the back cushion, as on the board's lounge chairs
            span = hx[1] - hx[0]
            for px in ((-0.25, 0.25) if not split else (0.0,)):
                for along in (0.42, 0.72):
                    blob(root, cushion, place((hx[0] + hx[1]) / 2 + px * span, along, -0.001), (0.015, 0.007, 0.015),
                         segments=8, rings=4)


def armchair(dims, p, root, rng):
    """Lounge / accent chair: channelled (two-half) back and seat cushions, as on the Lounge board."""
    w, d, h = dims.fill(0.72, 0.76, 0.82)
    frame_name = p.get("frame", "oak")
    frame = mat(frame_name)
    cushion = mat(UPHOLSTERY.get(p.get("upholstery", "light_fabric"), "fabric_cream"))
    _upholstered(root, w, d, h, frame, cushion, arm_z=0.6, seat_z=0.45, seat_t=0.16, back_t=0.15,
                 tilt_deg=12, tufted=bool(p.get("tufted")), split=True,
                 arm_w=0.036 if frame_name == "black_metal" else 0.05)
    return w, d, h


def side_chair(dims, p, root, rng):
    """Visitor / conference chair: the same frame, more upright, with broad flat arms and plump
    cushions (Workstation and Meeting boards)."""
    w, d, h = dims.fill(0.56, 0.56, 0.85)
    frame = mat(p.get("frame", "black_metal"))
    cushion = mat(UPHOLSTERY.get(p.get("upholstery", "charcoal"), "fabric_dark"))
    _upholstered(root, w, d, h, frame, cushion, arm_z=0.64, seat_z=0.48, seat_t=0.12, back_t=0.11, tilt_deg=9,
                 arm_w=0.05, leg=0.034)
    return w, d, h


SEAT_FABRIC = {"charcoal": ("fabric_dark", "mesh_dark", "plastic_black", "lumbar_dark"),
               "grey_light": ("fabric_grey_light", "mesh_grey", "plastic_grey", "lumbar_grey")}
WHEEL = 0.032  # caster wheel radius: the boards' chairs roll on chunky twin wheels


def _caster(root, tip, along):
    """Twin-wheel caster under a spoke tip: a wheel on an axle across the spoke, its hood and stem."""
    across = (-along[1], along[0])
    r, half = WHEEL, 0.016
    rod(root, mat("plastic_black"), (tip[0] - across[0] * half, tip[1] - across[1] * half, r),
        (tip[0] + across[0] * half, tip[1] + across[1] * half, r), r, segments=10)
    rod(root, mat("black_metal"), (tip[0], tip[1], r), (tip[0], tip[1], 0.075), 0.01, segments=6)


def _mesh_back(root, d, seat_z, h, frame, mesh, band, plastic):
    """The Workstation board's mesh back: a thin moulded frame round a stretched mesh panel, wrapping
    round the sitter in plan (concave front), S-shaped in profile (a lumbar bulge low down, the top
    reclined) with a pale lumbar band across the bulge, on a spine rising from under the seat."""
    a, b = 0.011, 0.017                   # frame tube: half-width in the back's plane, half-depth
    bottom = seat_z + 0.015
    tall = h - a - bottom                 # tube centreline height: the frame's top reaches h
    wrap, W = 0.095, 0.25                 # plan bow: the edges come forward `wrap` at half-width W
    rec, lum = 0.11, 0.024                # the top leans back `rec`; the lumbar bulges forward `lum`
    y0 = d / 2 - 0.004 - b - rec          # the reclined top stays inside the star's footprint
    hw_b, hw_t, rb, rt = 0.19, 0.258, 0.06, 0.055   # half-widths low and at the shoulders, corner radii

    def side(v):                          # half-width of the straight sides, widening to the shoulders
        return hw_b + (hw_t - hw_b) * min(1.0, v / (0.8 * tall))

    def yc(v):                            # centre-line profile: lumbar bulge low, reclined above
        f = v / tall
        return y0 + rec * f ** 1.5 - lum * math.sin(math.pi * min(1.0, f / 0.62)) ** 2

    def surf(x, v, off=0.0):
        """Point on the back's mid-surface (pushed `off` along its front normal) and that normal."""
        dy = (yc(min(tall, v + 0.002)) - yc(max(0.0, v - 0.002))) / (min(tall, v + 0.002) - max(0.0, v - 0.002))
        n = (-2 * wrap * x / W ** 2, -1.0, dy)
        k = math.sqrt(sum(c * c for c in n))
        n = (n[0] / k, n[1] / k, n[2] / k)
        p = (x, yc(v) - wrap * (x / W) ** 2, bottom + v)
        return tuple(pc + nc * off for pc, nc in zip(p, n)), n

    # right half of the outline from the bottom centre round to the top centre, in (x, v)
    right = [(0.0, 0.0), ((side(0) - rb) * 0.5, 0.0)]
    right += [(side(v) - rb + rb * math.cos(t), v) for t in (math.radians(g) for g in (-90, -72, -54, -36, -18, 0))
              for v in [rb + rb * math.sin(t)]]
    right += [(side(v), v) for v in (rb + (tall - rt - rb) * k / 4 for k in (1, 2, 3))]
    right += [(side(v) - rt + rt * math.cos(t), v) for t in (math.radians(g) for g in (0, 18, 36, 54, 72, 90))
              for v in [tall - rt + rt * math.sin(t)]]
    right += [((side(tall) - rt) * 0.5, tall), (0.0, tall)]
    loop = right + [(-x, v) for x, v in reversed(right[1:-1])]
    path = []
    for x, v in loop:
        p, n = surf(x, v)
        path.append((p, n, a, b))
    tube_path(root, frame, path, sides=8)

    # mesh panel: a thin shell whose rim runs inside the frame tube
    half = {}
    for x, v in right:
        half[round(v, 6)] = max(half.get(round(v, 6), 0.0), x)
    vs = sorted(half)

    def half_of(v):
        for v0, v1 in zip(vs, vs[1:]):
            if v <= v1:
                return half[v0] + (half[v1] - half[v0]) * (v - v0) / (v1 - v0)
        return half[vs[-1]]

    def grid(off, rows, cols, inset=0.0, smile=0.0):
        return [[surf(c * (half_of(v) - inset), v + smile * c * c, off)[0] for c in cols] for v in rows]

    cols = [-1.0, -0.5, 0.0, 0.5, 1.0]
    shell_grid(root, mesh, grid(0.003, vs, cols), grid(-0.003, vs, cols))
    # pale lumbar band across the bulge, its ends tucked into the frame
    cols = [-1.0, -0.66, -0.33, 0.0, 0.33, 0.66, 1.0]
    rows = [tall * f for f in (0.1, 0.17, 0.24)]
    shell_grid(root, band, grid(0.0085, rows, cols, a * 0.5, 0.06), grid(0.0035, rows, cols, a * 0.5, 0.06))

    # spine: from the mechanism under the seat back to behind the frame, then up the back of the mesh
    # to the lumbar, leaning with it
    slab(root, plastic, (-0.035, 0.035), (0.02, y0 + 0.03), (seat_z - 0.135, seat_z - 0.1), bevel=0.01, segments=1)
    top = 0.22 * tall
    (ya, za), (yb, zb) = (y0 + 0.02, seat_z - 0.13), (yc(top) + 0.015, bottom + top)
    length, lean = math.hypot(yb - ya, zb - za), math.atan2(yb - ya, zb - za)
    slab(root, plastic, (-0.03, 0.03), ((ya + yb) / 2 - 0.012, (ya + yb) / 2 + 0.012),
         ((za + zb) / 2 - length / 2, (za + zb) / 2 + length / 2), bevel=0.01, segments=1, rotate=(-lean, 0.0, 0.0))


def task_chair(dims, p, root, rng):
    """5-star swivel chair (Workstation and Meeting boards): chunky twin-wheel casters on broad
    tapered spokes, a gas lift, a thick crowned seat with a piped edge and waterfall front, a curved
    mesh back with rounded shoulders in a moulded frame with a lumbar band, and height-adjustable
    T-arms with broad soft pads."""
    high = p.get("back") == "high"
    w, d, h = dims.fill(0.66, 0.66, 1.22 if high else 1.0)
    fabric_name, mesh_name, frame_name, band_name = SEAT_FABRIC.get(p.get("fabric", "charcoal"), SEAT_FABRIC["charcoal"])
    fabric, mesh, frame = mat(fabric_name), mat(mesh_name), mat(frame_name)
    steel, plastic = mat("black_metal"), mat("plastic_black")
    seat_z = 0.48
    radius = d / 2 - WHEEL

    # base: hub, five broad spokes dipping to the casters, gas lift with its shroud
    lathe(root, plastic, [(0.0, 0.075), (0.055, 0.075), (0.062, 0.092), (0.055, 0.115), (0.034, 0.122),
                          (0.0, 0.122)], segments=14)
    for i in range(5):  # the star's front caster touches -d/2
        a = 2 * math.pi * i / 5
        along = (math.sin(a), -math.cos(a))
        tip = (along[0] * radius, along[1] * radius)
        rod(root, plastic, (along[0] * 0.04, along[1] * 0.04, 0.1), (tip[0], tip[1], 0.08), 0.026, r_end=0.016,
            segments=8)
        _caster(root, tip, along)
    lathe(root, steel, [(0.0, 0.12), (0.032, 0.12), (0.032, 0.27), (0.023, 0.285), (0.023, seat_z - 0.12),
                        (0.0, seat_z - 0.12)], segments=14)
    slab(root, plastic, (-0.12, 0.12), (-0.13, 0.1), (seat_z - 0.145, seat_z - 0.1), bevel=0.014, segments=1)
    slab(root, plastic, (0.11, 0.18), (-0.03, -0.01), (seat_z - 0.135, seat_z - 0.12))   # lever

    # seat: moulded pan and a thick cushion with a rolled waterfall edge
    seat_w = w * 0.8
    sy = (-d * 0.4, d * 0.3)
    slab(root, plastic, (-seat_w / 2 + 0.015, seat_w / 2 - 0.015), (sy[0] + 0.02, sy[1] - 0.01),
         (seat_z - 0.115, seat_z - 0.09), bevel=0.012, segments=1)
    cushion_box(root, fabric, (-seat_w / 2, seat_w / 2), sy, (seat_z - 0.105, seat_z - 0.014),
                radius=0.07, crown=0.014, welt=0.0025)

    if not high:
        _mesh_back(root, d, seat_z, h, frame, mesh, mat(band_name), plastic)
    else:
        # executive: a curved frame with rounded shoulders carrying a padded back, a lumbar roll under
        # a tall upper panel; reclined about its bottom-back edge, rising from just behind the seat
        back_top = h - 0.15
        bottom = seat_z + 0.03
        tall = back_top - bottom
        tilt = math.radians(6)
        y_back = d / 2 - tall * math.sin(tilt) - 0.005      # reclined top stays inside the star's footprint
        lean = recline(-tilt, (y_back, bottom))
        outline = [(0.0, 0.19), (0.08, 0.21), (0.35, 0.228), (0.6, 0.245), (0.8, 0.255), (0.9, 0.256), (0.95, 0.25),
                   (0.98, 0.232), (1.0, 0.2)]

        def width(f):
            for (f0, w0), (f1, w1) in zip(outline, outline[1:]):
                if f <= f1:
                    return w0 + (w1 - w0) * (f - f0) / (f1 - f0)
            return outline[-1][1]

        def rows(inset_w, inset_z, t, forward, fs=None):
            span = tall - 2 * inset_z - 0.006
            out = []
            for f in fs or [f for f, _ in outline]:
                lumbar = 0.018 * math.sin(math.pi * min(1.0, f / 0.7))   # a forward bulge low in the back
                fw = (inset_z + f * span) / tall
                out.append((bottom + inset_z + f * span, max(0.02, width(fw) - inset_w), y_back - forward - lumbar, t))
            return out

        curved_panel(root, frame, rows(0.0, 0.0, 0.032, 0.0), cols=6, wrap=0.05, matrix=lean)
        for f0, f1 in ((0.0, 0.36), (0.36, 1.0)):
            g0, g1 = f0 + 0.006, f1 - 0.006
            fs = [g0, g0 + 0.02, (g0 + g1) / 2, g1 - 0.02, g1]
            curved_panel(root, fabric, rows(0.016, 0.02, 0.03, 0.028, fs), cols=6, wrap=0.047, matrix=lean)
        # spine from the mechanism up behind the back
        slab(root, plastic, (-0.035, 0.035), (0.02, y_back - 0.01), (seat_z - 0.135, seat_z - 0.1), bevel=0.01, segments=1)
        slab(root, plastic, (-0.04, 0.04), (y_back - 0.045, y_back - 0.0), (seat_z - 0.135, bottom + 0.07),
             bevel=0.012, segments=1)
        # a broad padded headrest close above the back on a short stem
        top = back_top + 0.15
        lean_y = tall * math.sin(tilt)
        yb = y_back + lean_y - 0.012
        rod(root, plastic, (0, yb - 0.015, back_top - 0.05), (0, yb - 0.015, top - 0.08), 0.02, segments=8)
        head = [(top - 0.14 + f * 0.14, hw, yb - 0.02 * math.sin(math.pi * f), 0.05)
                for f, hw in ((0.0, 0.15), (0.12, 0.175), (0.5, 0.185), (0.88, 0.175), (1.0, 0.15))]
        curved_panel(root, fabric, head, cols=5, wrap=0.03)

    # T-arms: an L bracket from under the seat rising to a broad soft pad
    for sx in (-1, 1):
        x = sx * (w / 2 - 0.04)   # arm pads reach the chair's full width, posts clear of the seat
        slab(root, plastic, (min(x, sx * seat_w / 2 - sx * 0.05), max(x, sx * seat_w / 2 - sx * 0.05)),
             (-0.05, 0.03), (seat_z - 0.12, seat_z - 0.085), bevel=0.01, segments=1)
        slab(root, plastic, (x - 0.02, x + 0.02), (-0.065, 0.025), (seat_z - 0.12, seat_z + 0.19), bevel=0.01,
             segments=1)
        slab(root, plastic, (x - 0.04, x + 0.04), (-0.17, 0.09), (seat_z + 0.19, seat_z + 0.23), bevel=0.016)
    return w, d, h


def stool(dims, p, root, rng):
    """Thick round oak seat on four sturdy black legs splayed past it (turned a little off the
    diagonal, so all four read in the isometric view as on the boards). The backless stool has a
    round foot ring; the backed bar stool has a scooped lip rising round the back of the seat and
    straight stretchers between the legs (Kitchenette and Lounge boards)."""
    bar, back = p.get("height") == "bar", bool(p.get("back"))
    seat_z = 0.76 if bar else 0.46
    w, d, h = dims.fill(0.42, 0.42, seat_z + 0.065 if back else seat_z)
    seat_z = min(seat_z, h)
    steel, oak = mat("black_metal"), mat("oak")
    r = min(w, d) / 2 * 0.86
    t = 0.055
    lathe(root, oak, [(0.0, seat_z - t), (r * 0.9, seat_z - t), (r * 0.975, seat_z - t + 0.007),
                      (r, seat_z - t + 0.02), (r, seat_z - 0.012), (r * 0.99, seat_z - 0.004), (r * 0.96, seat_z),
                      (r * 0.55, seat_z - 0.008), (0.0, seat_z - 0.009)], segments=32)   # eased rim, dished top
    if back:   # a thick scooped lip round the back half of the seat, rounded over its top
        rise = h - seat_z

        def section(u):   # the lip is tallest at the back and fades into the seat rim at its ends
            k = math.sin(math.pi * u) ** 0.6
            top, lip = seat_z - 0.006 + (rise + 0.006) * k, 0.012 + 0.02 * k
            return [(r - lip - 0.05 * k, seat_z - 0.012), (r, seat_z - 0.012), (r, top - 0.012 * k),
                    (r - 0.005, top - 0.003 * k), (r - lip / 2, top), (r - lip + 0.004, top - 0.006 * k),
                    (r - lip - 0.014 * k, top - 0.03 * k), (r - lip - 0.04 * k, seat_z - 0.004)]

        sweep_arc(root, oak, section, math.radians(-15), math.radians(195), steps=18)
    spin = math.radians(20)   # legs turned off the view diagonal
    spread = (min(w, d) / 2 - 0.0135) / math.cos(math.radians(25))   # feet just inside the footprint
    top_r, under = r * 0.7, seat_z - t
    feet = []
    for i in range(4):
        a = math.pi / 4 + spin + i * math.pi / 2
        c, s_ = math.cos(a), math.sin(a)
        rod(root, steel, (c * top_r, s_ * top_r, under), (c * spread, s_ * spread, 0.0), 0.017, r_end=0.014,
            segments=8)
        feet.append((c, s_))
    ring_z = seat_z * 0.36 if back else seat_z * 0.3
    k = top_r + (spread - top_r) * (1 - ring_z / under)   # leg centre radius at the ring's height
    if back:   # straight stretchers joining neighbouring legs
        for (c0, s0), (c1, s1) in zip(feet, feet[1:] + feet[:1]):
            rod(root, steel, (c0 * k, s0 * k, ring_z), (c1 * k, s1 * k, ring_z), 0.01, segments=8)
    else:
        tube = [(k + 0.012 * math.cos(a), ring_z + 0.012 * math.sin(a))
                for a in (-math.pi / 2 + 2 * math.pi * i / 6 for i in range(7))]
        lathe(root, steel, tube, segments=28, sharp_deg=80.0)   # a round foot ring through the legs
    return w, d, h
