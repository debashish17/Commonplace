"""M2 character trial, "own build": a stylised office worker made entirely from script.

Run headless:  blender -b --factory-startup --python build_own.py -- <out.glb> [--apose DEG]

Soft, simple shapes and a slightly large head (Q24). Every part is its own mesh, named part_*, so
hair, top, trousers, shoes and accessories can be swapped or recoloured (Q26). The rig uses
Unreal-style bone names (pelvis, spine_01, upperarm_l ...) and the face has shape keys
(mouthOpen, smile, blink) for talking. Three clips of its own: idle, walk, wave.
"""
import math
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = argv[0] if argv else "own.glb"
APOSE = float(argv[argv.index("--apose") + 1]) if "--apose" in argv else 0.0  # arm drop from T-pose, degrees

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ------------------------------------------------------------------ colours (match the office palette)
def material(name, rgb, rough=0.8):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = rough
    return m

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)

SKIN = material("skin", srgb("#d9a57e"), 0.7)
HAIR = material("hair", srgb("#3a2a22"), 0.6)
TOP = material("sweater", srgb("#c9c4bb"), 0.95)
PANTS = material("chinos", srgb("#2f3a4f"), 0.9)
SHOES = material("shoes", srgb("#f1eee8"), 0.6)
SOLE = material("sole", srgb("#8b8277"), 0.8)
DARK = material("eyes", srgb("#241e1a"), 0.35)
LIPS = material("mouth", srgb("#8a4a44"), 0.6)
FRAME = material("glasses", srgb("#2b2b2b"), 0.4)

# ------------------------------------------------------------------ proportions (after the Meshy concept)
# Metres before the app scales to 1.75 m. Head about a fifth of the height; legs a little short.
HEAD_C = Vector((0, 0, 1.555))      # head centre
HEAD_R = 0.165
HEAD_S = (0.95, 0.92, 1.05)
SHOULDER_Z = 1.29
HIP_Z = 0.80
LEG_X = 0.09
ARM = (0.255, 0.235, 0.10)          # upper arm, forearm, hand
S = 1.0
arm_drop = math.radians(APOSE)
def arm_point(dist):  # along the left arm from the shoulder joint, dropped by APOSE
    return Vector((0.17 + dist * math.cos(arm_drop), 0, SHOULDER_Z - dist * math.sin(arm_drop)))

def head_front(x, z, proud=0.004):
    """y of the face surface at (x, z), pushed out by `proud`."""
    rx, ry, rz = (HEAD_R * s for s in HEAD_S)
    k = 1 - (x / rx) ** 2 - ((z - HEAD_C.z) / rz) ** 2
    return HEAD_C.y - ry * math.sqrt(max(k, 0.0)) - proud

# ------------------------------------------------------------------ skeleton
BONES = [  # name, head, tail, parent
    ("pelvis", (0, 0, HIP_Z + 0.03), (0, 0, HIP_Z + 0.11), None),
    ("spine_01", (0, 0, HIP_Z + 0.11), (0, 0, HIP_Z + 0.24), "pelvis"),
    ("spine_02", (0, 0, HIP_Z + 0.24), (0, 0, HIP_Z + 0.37), "spine_01"),
    ("spine_03", (0, 0, HIP_Z + 0.37), (0, 0, SHOULDER_Z + 0.02), "spine_02"),
    ("neck_01", (0, 0, SHOULDER_Z + 0.02), (0, 0, 1.40), "spine_03"),
    ("head", (0, 0, 1.40), (0, 0, 1.74), "neck_01"),
]
for side, sx in (("l", 1), ("r", -1)):
    def m(v):
        return (v[0] * sx, v[1], v[2])
    sh, el = arm_point(0), arm_point(ARM[0])
    wr, tip = arm_point(ARM[0] + ARM[1]), arm_point(sum(ARM))
    BONES += [
        (f"clavicle_{side}", m((0.03, 0, SHOULDER_Z - 0.01)), m(tuple(sh)), "spine_03"),
        (f"upperarm_{side}", m(tuple(sh)), m(tuple(el)), f"clavicle_{side}"),
        (f"lowerarm_{side}", m(tuple(el)), m(tuple(wr)), f"upperarm_{side}"),
        (f"hand_{side}", m(tuple(wr)), m(tuple(tip)), f"lowerarm_{side}"),
        (f"thigh_{side}", m((LEG_X, 0, HIP_Z)), m((LEG_X, 0, 0.43)), "pelvis"),
        (f"calf_{side}", m((LEG_X, 0, 0.43)), m((LEG_X, 0.0, 0.085)), f"thigh_{side}"),
        (f"foot_{side}", m((LEG_X, 0, 0.085)), m((LEG_X, -0.11, 0.03)), f"calf_{side}"),
        (f"ball_{side}", m((LEG_X, -0.11, 0.03)), m((LEG_X, -0.19, 0.03)), f"foot_{side}"),
    ]

arm_data = bpy.data.armatures.new("rig")
rig = bpy.data.objects.new("rig", arm_data)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode="EDIT")
for name, head, tail, parent in BONES:
    b = arm_data.edit_bones.new(name)
    b.head, b.tail = Vector(head) * S, Vector(tail) * S
    b.roll = 0
    if parent:
        b.parent = arm_data.edit_bones[parent]
        b.use_connect = False
bpy.ops.object.mode_set(mode="OBJECT")
SEG = {name: (Vector(h) * S, Vector(t) * S) for name, h, t, _ in BONES}

# ------------------------------------------------------------------ mesh helpers
def tube(name, a, b, radii, segs=16, sx=1.0, sy=1.0, cap=True):
    """A soft tube from a to b; radii is a list of (t, r) along it. sx/sy squash the cross-section."""
    bm = bmesh.new()
    a, b = Vector(a), Vector(b)
    axis = (b - a)
    rot = axis.normalized().to_track_quat("Z", "Y").to_matrix()
    rings = []
    for t, r in radii:
        ring = []
        for i in range(segs):
            ang = 2 * math.pi * i / segs
            p = Vector((math.cos(ang) * r * sx, math.sin(ang) * r * sy, 0))
            ring.append(bm.verts.new(a + axis * t + rot @ p))
        rings.append(ring)
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(segs):
            bm.faces.new((r0[i], r0[(i + 1) % segs], r1[(i + 1) % segs], r1[i]))
    if cap:
        for ring, t in ((rings[0], radii[0][0]), (rings[-1], radii[-1][0])):
            c = bm.verts.new(a + axis * t)
            for i in range(segs):
                f = (ring[i], ring[(i + 1) % segs], c) if t > 0.5 else (ring[(i + 1) % segs], ring[i], c)
                bm.faces.new(f)
    return finish(name, bm)

def blob(name, center, radius, scale=(1, 1, 1), segs=20, rings=14, keep=None):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
    for v in bm.verts:
        v.co = Vector((v.co.x * scale[0], v.co.y * scale[1], v.co.z * scale[2])) + Vector(center)
    if keep:
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not keep(v.co)], context="VERTS")
    return finish(name, bm)

def finish(name, bm):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    return ob

def paint(ob, mat):
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    return ob

# ------------------------------------------------------------------ body parts
parts = []  # (object, candidate bones)
SPINE = ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01"]
HC = HEAD_C

# Head, ears, nose, neck.
head = paint(blob("part_head", HC, HEAD_R, HEAD_S, 24, 16), SKIN)
parts.append((head, ["head"]))
nose = paint(blob("part_nose", (0, head_front(0, HC.z - 0.01, -0.006), HC.z - 0.01), 0.02, (0.9, 0.8, 1.0), 10, 8), SKIN)
parts.append((nose, ["head"]))
for sx in (1, -1):
    ear = paint(blob(f"part_ear_{'l' if sx > 0 else 'r'}", (HEAD_R * HEAD_S[0] * 0.97 * sx, 0.005, HC.z - 0.005), 0.032, (0.45, 0.75, 1.1), 10, 8), SKIN)
    parts.append((ear, ["head"]))
neck = paint(tube("part_neck", (0, 0, SHOULDER_Z - 0.04), (0, 0, HC.z - 0.08), [(0, 0.058), (1, 0.052)], 12), SKIN)
parts.append((neck, ["spine_03", "neck_01", "head"]))

# Hair: a cap over the top, back and sides, plus a soft side-parted quiff on top.
cap_c = Vector((0, 0.012, HC.z + 0.018))
hair = paint(blob("part_hair", cap_c, HEAD_R * 1.07, (0.98, 1.0, 1.02), 28, 18,
                  keep=lambda co: (co.z > HC.z + 0.075 + max(0.0, -co.y) * 0.15)
                  or (co.y > -0.04 and co.z > HC.z - 0.09 + max(0.0, abs(co.x) - 0.12) * 0.6)), HAIR)
parts.append((hair, ["head"]))
quiff = paint(blob("part_hair_top", (0.015, -0.03, HC.z + 0.135), HEAD_R * 0.86, (1.1, 1.08, 0.5), 24, 14), HAIR)
parts.append((quiff, ["head"]))

# Face: eyes, brows, mouth (with talking shape keys).
EYE_Z, EYE_X = HC.z + 0.0, 0.058
for sx, side in ((1, "l"), (-1, "r")):
    eye = paint(blob(f"face_eye_{side}", (EYE_X * sx, head_front(EYE_X, EYE_Z, 0.001), EYE_Z), 0.016, (0.85, 0.45, 1.25), 10, 8), DARK)
    parts.append((eye, ["head"]))
    bz = EYE_Z + 0.04
    brow = paint(blob(f"face_brow_{side}", (0.06 * sx, head_front(0.06, bz, 0.0), bz), 0.026, (1.1, 0.3, 0.22), 10, 6), HAIR)
    parts.append((brow, ["head"]))
MZ = HC.z - 0.07
mouth = paint(blob("face_mouth", (0, head_front(0, MZ, 0.0), MZ), 0.026, (1.0, 0.35, 0.16), 12, 8), LIPS)
parts.append((mouth, ["head"]))

# Glasses (an accessory, its own part; hidden by default would be a runtime choice).
glasses_bm = bmesh.new()
for sx in (1, -1):
    y = head_front(EYE_X, EYE_Z, 0.012)
    m = Matrix.Translation((EYE_X * sx, y, EYE_Z)) @ Matrix.Rotation(math.pi / 2, 4, "X")
    bmesh.ops.create_cone(glasses_bm, segments=18, radius1=0.034, radius2=0.034, depth=0.005, cap_ends=False, matrix=m)
bmesh.ops.create_cube(glasses_bm, size=1, matrix=Matrix.Translation((0, head_front(0, EYE_Z, 0.014), EYE_Z + 0.004)) @ Matrix.Diagonal((0.04, 0.005, 0.005, 1)))
glasses = paint(finish("acc_glasses", glasses_bm), FRAME)
parts.append((glasses, ["head"]))

# Sweater: a boxy body with a ribbed hem, sleeves with cuffs.
TOP_Y = 0.66
torso = paint(tube("part_top", (0, 0, HIP_Z - 0.04), (0, 0, SHOULDER_Z + 0.06),
                   [(0, 0.178), (0.25, 0.18), (0.6, 0.185), (0.85, 0.18), (0.95, 0.14), (1, 0.07)], 22, 1.0, TOP_Y), TOP)
parts.append((torso, SPINE + ["clavicle_l", "clavicle_r", "upperarm_l", "upperarm_r", "thigh_l", "thigh_r"]))
hem = paint(tube("part_top_hem", (0, 0, HIP_Z - 0.06), (0, 0, HIP_Z - 0.0), [(0, 0.176), (0.5, 0.186), (1, 0.182)], 22, 1.0, TOP_Y + 0.02), TOP)
parts.append((hem, ["pelvis", "spine_01", "thigh_l", "thigh_r"]))
for side, sx in (("l", 1), ("r", -1)):
    def mm(v):
        return Vector((v.x * sx, v.y, v.z))
    sh, wr = mm(arm_point(-0.03)), mm(arm_point(ARM[0] + ARM[1] - 0.04))
    sleeve = paint(tube(f"part_sleeve_{side}", sh, wr, [(0, 0.075), (0.35, 0.068), (0.75, 0.06), (1, 0.056)], 16), TOP)
    parts.append((sleeve, [f"clavicle_{side}", f"upperarm_{side}", f"lowerarm_{side}", "spine_03"]))
    cuff = paint(tube(f"part_cuff_{side}", mm(arm_point(ARM[0] + ARM[1] - 0.07)), mm(arm_point(ARM[0] + ARM[1] - 0.005)),
                      [(0, 0.06), (0.5, 0.064), (1, 0.058)], 16), TOP)
    parts.append((cuff, [f"lowerarm_{side}", f"hand_{side}"]))
    hc = mm(arm_point(ARM[0] + ARM[1] + 0.055))
    hand = paint(blob(f"part_hand_{side}", hc, 0.048, (1.2, 0.62, 1.0), 14, 10), SKIN)
    parts.append((hand, [f"hand_{side}"]))
    thumb = paint(blob(f"part_thumb_{side}", hc + Vector((-0.01 * sx, -0.032, 0.0)), 0.02, (1.3, 0.9, 0.9), 10, 8), SKIN)
    parts.append((thumb, [f"hand_{side}"]))

# Chinos: hips, straight legs, rolled cuffs.
hips = paint(tube("part_pants_hips", (0, 0, HIP_Z - 0.1), (0, 0, HIP_Z + 0.03), [(0, 0.168), (0.5, 0.172), (1, 0.168)], 22, 1.0, 0.7, cap=False), PANTS)
parts.append((hips, ["pelvis", "spine_01", "thigh_l", "thigh_r"]))
for side, sx in (("l", 1), ("r", -1)):
    leg = paint(tube(f"part_pants_{side}", (LEG_X * sx, 0, HIP_Z - 0.02), (LEG_X * sx, 0, 0.10),
                     [(0, 0.088), (0.35, 0.078), (0.6, 0.07), (1, 0.066)], 16), PANTS)
    parts.append((leg, ["pelvis", f"thigh_{side}", f"calf_{side}"]))
    roll = paint(tube(f"part_pants_cuff_{side}", (LEG_X * sx, 0, 0.085), (LEG_X * sx, 0, 0.13), [(0, 0.071), (0.5, 0.074), (1, 0.071)], 16), PANTS)
    parts.append((roll, [f"calf_{side}", f"foot_{side}"]))
    shoe = paint(blob(f"part_shoe_{side}", (LEG_X * sx, -0.045, 0.048), 0.064, (0.88, 1.95, 0.8), 16, 12,
                      keep=lambda co: co.z > 0.016), SHOES)
    parts.append((shoe, [f"foot_{side}", f"ball_{side}", f"calf_{side}"]))
    sole = paint(tube(f"part_sole_{side}", (LEG_X * sx, -0.045 - 0.125, 0.0), (LEG_X * sx, -0.045 + 0.125, 0.0),
                      [(0, 0.04), (0.15, 0.056), (0.85, 0.056), (1, 0.04)], 14, 1.0, 0.3), SOLE)
    sole.location.z = 0.016
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    sole.select_set(True)
    bpy.context.view_layer.objects.active = sole
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    parts.append((sole, [f"foot_{side}", f"ball_{side}"]))

# ------------------------------------------------------------------ skin weights (distance to bone segments)
def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
    return (a + ab * t - p).length

for ob, cands in parts:
    me = ob.data
    for bname in cands:
        ob.vertex_groups.new(name=bname)
    for v in me.vertices:
        p = ob.matrix_world @ v.co
        ws = sorted(((1.0 / (seg_dist(p, *SEG[b]) ** 4 + 1e-7), b) for b in cands), reverse=True)[:3]
        total = sum(w for w, _ in ws)
        for w, b in ws:
            ob.vertex_groups[b].add([v.index], w / total, "REPLACE")
    ob.parent = rig
    mod = ob.modifiers.new("rig", "ARMATURE")
    mod.object = rig

# ------------------------------------------------------------------ face shape keys
def keys(ob, shapes):
    ob.shape_key_add(name="Basis")
    c = sum((v.co for v in ob.data.vertices), Vector()) / len(ob.data.vertices)
    for name, f in shapes.items():
        k = ob.shape_key_add(name=name)
        for i, v in enumerate(ob.data.vertices):
            k.data[i].co = f(v.co, c)

keys(mouth, {
    "mouthOpen": lambda co, c: Vector((c.x + (co.x - c.x) * 0.75, co.y, c.z + (co.z - c.z) * 4.0 - 0.006)),
    "smile": lambda co, c: Vector((c.x + (co.x - c.x) * 1.2, co.y, co.z + (co.x - c.x) ** 2 * 14)),
})
for side in ("l", "r"):
    eye = bpy.data.objects[f"face_eye_{side}"]
    keys(eye, {"blink": lambda co, c: Vector((co.x, co.y, c.z + (co.z - c.z) * 0.12))})

# ------------------------------------------------------------------ clips of its own
def pose_action(name, length, keyfn):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    rig.animation_data_create()
    rig.animation_data.action = act
    for f in range(0, length + 1, 2):
        for pb in rig.pose.bones:
            pb.rotation_mode = "XYZ"
            pb.rotation_euler = (0, 0, 0)
            pb.location = (0, 0, 0)
        keyfn(f / length)
        for pb in rig.pose.bones:
            pb.keyframe_insert("rotation_euler", frame=f)
            if pb.name == "pelvis":
                pb.keyframe_insert("location", frame=f)
    return act

P = rig.pose.bones
TAU = 2 * math.pi
def idle(t):
    s = math.sin(t * TAU)
    P["spine_02"].rotation_euler.x = 0.015 * s
    P["spine_03"].rotation_euler.x = 0.02 * s
    P["head"].rotation_euler.z = 0.05 * math.sin(t * TAU + 1)
def walk(t):
    s = math.sin(t * TAU)
    P["pelvis"].location.y = 0.015 * abs(math.cos(t * TAU))
    for side, sx in (("l", 1), ("r", -1)):
        ph = s * sx
        P[f"thigh_{side}"].rotation_euler.x = 0.45 * ph
        P[f"calf_{side}"].rotation_euler.x = -0.5 * max(0.0, -math.cos(t * TAU + (0 if sx > 0 else math.pi)))
        P[f"upperarm_{side}"].rotation_euler.z = -0.3 * ph * sx
def wave(t):
    s = math.sin(t * TAU * 2)
    P["upperarm_r"].rotation_euler.y = -1.2
    P["lowerarm_r"].rotation_euler.y = -0.9 + 0.35 * s
pose_action("own_idle", 80, idle)
pose_action("own_walk", 32, walk)
pose_action("own_wave", 48, wave)
rig.animation_data.action = None

# ------------------------------------------------------------------ export
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_animations=True, export_animation_mode="ACTIONS",
                          export_skins=True, export_morph=True, export_yup=True, export_apply=False)
tris = sum(sum(len(p.vertices) - 2 for p in ob.data.polygons) for ob, _ in parts)
print(f"OWN BUILD OK: {len(parts)} parts, {tris} triangles, {len(arm_data.bones)} bones -> {OUT}")
