"""Upholstered pieces and rugs (Lounge board SOFAS, MOVABLE SEATING, RUGS & FLOOR ACCENTS)."""

import math

from ..materials import mat
from ..parts import back_cushion, blob, cushion_box, disc, rod, slab
from .chairs import UPHOLSTERY

ARM = 0.16
LEG = 0.1      # the board's sofas stand clear of the floor on slim tapered legs
SEAT = 0.44


def _cushion_row(root, material, x, y, z, count, bevel=0.04):
    step = (x[1] - x[0]) / count
    for i in range(count):
        slab(root, material, (x[0] + i * step + 0.006, x[0] + (i + 1) * step - 0.006), y, z, bevel=bevel, segments=3)


def _legs(root, x, y, material):
    """Four tapered legs under the body spanning x=(x0, x1), y=(y0, y1), splayed a little outwards
    (the Lounge board's sofas stand on slim dark legs)."""
    for xx in (x[0] + 0.045, x[1] - 0.045):
        for yy in (y[0] + 0.045, y[1] - 0.045):
            ox, oy = (0.012 if xx > 0 else -0.012), (0.012 if yy > 0 else -0.012)
            run = math.hypot(ox, oy) * 1.4
            foot = 0.013 * run / math.hypot(run, LEG)   # lift the tilted end cap so its low edge meets the floor
            rod(root, material, (xx - ox, yy - oy, LEG), (xx + ox * 0.4, yy + oy * 0.4, foot), 0.02, r_end=0.012,
                segments=8)


def sofa(dims, p, root, rng):
    style, seats = p.get("style", "standard"), int(p.get("seats", 2))
    defaults = {"l": (2.4, 1.6, 0.8), "corner": (1.0, 1.0, 0.8), "high_back": (1.6, 0.9, 1.15)}
    w, d, h = dims.fill(*defaults.get(style, (1.6 if seats <= 2 else 2.2, 0.88, 0.8)))
    cover = mat(UPHOLSTERY.get(p.get("upholstery", "grey"), "fabric_grey"))
    legs = mat("oak" if p.get("legs", "black") == "oak" else "black_metal")   # the board's sofas stand on dark legs
    back_d = 0.2

    if style == "bench":
        slab(root, mat("oak"), (-w / 2, w / 2), (-d / 2, d / 2), (0.0, 0.3), bevel=0.01)
        _cushion_row(root, cover, (-w / 2 + 0.02, w / 2 - 0.02), (-d / 2 + 0.03, d / 2 - 0.02), (0.3, 0.42), 1)
        slab(root, cover, (-w / 2 + 0.02, w / 2 - 0.02), (d / 2 - 0.16, d / 2), (0.42, h), bevel=0.05, segments=3)
        return w, d, h

    if style == "l":
        chaise_w = min(0.85, w * 0.38)
        main_d = min(0.9, d * 0.6)
        cx = (w / 2 - chaise_w, w / 2) if p.get("hand", "right") == "right" else (-w / 2, -w / 2 + chaise_w)
        arm_x = (-w / 2, -w / 2 + ARM) if p.get("hand", "right") == "right" else (w / 2 - ARM, w / 2)
        main_y = (d / 2 - main_d, d / 2)
        _legs(root, (-w / 2, w / 2), main_y, legs)
        _legs(root, cx, (-d / 2, main_y[0] + 0.12), legs)
        slab(root, cover, (-w / 2, w / 2), main_y, (LEG, 0.28), bevel=0.02)
        slab(root, cover, cx, (-d / 2, main_y[0] + 0.05), (LEG, 0.28), bevel=0.02)
        inner = (arm_x[1] if arm_x[0] < 0 else -w / 2, w / 2 if arm_x[0] < 0 else arm_x[0])
        _cushion_row(root, cover, inner, (main_y[0] + 0.02, d / 2 - back_d), (0.28, SEAT), max(2, seats - 1))
        _cushion_row(root, cover, cx, (-d / 2 + 0.02, main_y[0] + 0.02), (0.28, SEAT), 1)
        slab(root, cover, (-w / 2, w / 2), (d / 2 - back_d, d / 2), (0.28, h), bevel=0.05, segments=3)
        slab(root, cover, arm_x, main_y, (LEG, 0.62), bevel=0.05, segments=3)
        return w, d, h

    _legs(root, (-w / 2, w / 2), (-d / 2, d / 2), legs)
    slab(root, cover, (-w / 2, w / 2), (-d / 2, d / 2), (LEG, 0.28), bevel=0.02)
    if style == "corner":
        _cushion_row(root, cover, (-w / 2 + back_d, w / 2), (-d / 2 + 0.02, d / 2 - back_d), (0.28, SEAT), 1)
        slab(root, cover, (-w / 2, w / 2), (d / 2 - back_d, d / 2), (0.28, h), bevel=0.05, segments=3)
        slab(root, cover, (-w / 2, -w / 2 + back_d), (-d / 2, d / 2), (0.28, h), bevel=0.05, segments=3)
        return w, d, h

    high = style == "high_back"
    arm = ARM if not high else 0.11      # the high back's wings are slim upholstered panels
    if high:
        back_d = 0.13
    inner = (-w / 2 + arm, w / 2 - arm)
    count = int(p.get("cushions", seats))   # the 3 seater on the Lounge board has two wide cushions
    step = (inner[1] - inner[0]) / count
    crown = 0.016
    seat_front = -d / 2 + 0.02
    lean, bt = (math.radians(9), 0.11) if high else (math.radians(6), 0.15)   # plump, near-upright backs
    # back cushions rise to the sofa's full height over a lower back frame (high backs: the frame
    # carries on up behind them)
    frame_top = h if high else h - 0.09
    top = (min(h - 0.045, SEAT + 0.355) if high else   # sized so the reclined cushion peaks at h
           SEAT - 0.02 + (h + 0.004 - (SEAT - 0.02) - (bt + 0.018) * math.sin(lean)) / math.cos(lean))
    for i in range(count):   # crowned seat cushions with piped edges, then the back cushions behind them
        x = (inner[0] + i * step + 0.004, inner[0] + (i + 1) * step - 0.004)
        cushion_box(root, cover, x, (seat_front, d / 2 - back_d + 0.01), (0.28, SEAT - crown),
                    radius=0.05, crown=crown, welt=0.003)
        back_cushion(root, cover, x, d / 2 - back_d + 0.02, (SEAT - 0.02, top), bt, lean,
                     radius=0.05, crown=0.018, welt=0.003)
        if not high and p.get("buttons", True):   # two buttons tufted into each back cushion
            cx, face = (x[0] + x[1]) / 2, bt + 0.018 - 0.001
            along = (top - SEAT + 0.02) * 0.6
            y = d / 2 - back_d + 0.02 - face * math.cos(lean) + along * math.sin(lean)
            z = SEAT - 0.02 + along * math.cos(lean) + face * math.sin(lean)
            for bx in (cx - step * 0.22, cx + step * 0.22):
                blob(root, cover, (bx, y, z), (0.014, 0.007, 0.014), segments=8, rings=4)
    slab(root, cover, (-w / 2, w / 2), (d / 2 - back_d, d / 2), (0.28, frame_top), bevel=0.05,
         segments=3)
    arm_top = 0.62 if not high else h       # the high-back sofa's wings rise to its full height
    for sx in (-1, 1):
        x = (-w / 2, -w / 2 + arm) if sx < 0 else (w / 2 - arm, w / 2)
        slab(root, cover, x, (-d / 2, d / 2), (LEG, arm_top), bevel=0.05 if high else 0.032, segments=3)   # crisp box arms
    if high:   # two pale grey scatter cushions, as on the board
        for sx in (-1, 1):
            cx = sx * (inner[1] - inner[0]) * 0.2
            back_cushion(root, mat("fabric_grey_light"), (cx - 0.15, cx + 0.15), d / 2 - back_d - 0.1,
                         (SEAT + 0.01, SEAT + 0.28), 0.07, math.radians(22), radius=0.06, crown=0.02, welt=0.0)
    return w, d, h


def pouf(dims, p, root, rng):
    w, d, h = dims.fill(0.45, 0.45, 0.42)
    cover = mat(UPHOLSTERY.get(p.get("upholstery", "sage"), "fabric_sage"))
    if p.get("shape") == "round":
        r = min(w, d) / 2
        disc(root, cover, 0, 0, (0.0, h - 0.03), r, segments=32)
        disc(root, cover, 0, 0, (h - 0.03, h), r * 0.97, segments=32)
    else:
        slab(root, cover, (-w / 2, w / 2), (-d / 2, d / 2), (0.0, h), bevel=0.06, segments=4)
    return w, d, h


RUG_COLOURS = {"neutral": "rug_neutral", "dark": "rug_dark", "pattern": "rug_pattern"}


def rug(dims, p, root, rng):
    w, d, h = dims.fill(2.0, 3.0, 0.012)
    tone = p.get("tone", "neutral")
    slab(root, mat(RUG_COLOURS.get(tone, "rug_neutral")), (-w / 2, w / 2), (-d / 2, d / 2), (0.0, h * 0.8), bevel=0.004)
    if tone == "pattern":
        stripes = 9
        for i in range(stripes):
            x0 = -w / 2 + (i + 0.3) * w / stripes
            slab(root, mat("rug_dark"), (x0, x0 + w / stripes * 0.35), (-d / 2 + 0.04, d / 2 - 0.04), (h * 0.8, h))
    else:
        slab(root, mat(RUG_COLOURS.get(tone, "rug_neutral")), (-w / 2 + 0.01, w / 2 - 0.01),
             (-d / 2 + 0.01, d / 2 - 0.01), (h * 0.8, h))
    return w, d, h
