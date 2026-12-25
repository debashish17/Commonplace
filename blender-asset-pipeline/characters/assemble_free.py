"""M2 character trial, "free pack": a Quaternius Universal Base Character with a hairstyle and
eyebrows (each rigged to the Head bone) merged onto the body's skeleton, written as one GLB.

blender -b --factory-startup --python assemble_free.py -- <body.gltf> <out.glb> <part.gltf> [<part.gltf> ...]
"""
import sys

import bpy

args = sys.argv[sys.argv.index("--") + 1:]
body, out, extras = args[0], args[1], args[2:]
bpy.ops.wm.read_factory_settings(use_empty=True)

def import_gltf(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]

body_objs = import_gltf(body)
rig = next(o for o in body_objs if o.type == "ARMATURE")
for path in extras:
    objs = import_gltf(path)
    for ob in objs:
        if ob.type != "MESH":
            continue
        mw = ob.matrix_world.copy()
        ob.parent = rig
        ob.matrix_world = mw
        mods = [m for m in ob.modifiers if m.type == "ARMATURE"]
        if not mods:
            mods = [ob.modifiers.new("rig", "ARMATURE")]
            if "Head" not in ob.vertex_groups:
                g = ob.vertex_groups.new(name="Head")
                g.add([v.index for v in ob.data.vertices], 1.0, "REPLACE")
        for m in mods:
            m.object = rig
    for ob in objs:
        if ob.type != "MESH":
            bpy.data.objects.remove(ob, do_unlink=True)

# The importer adds bone-display spheres; they are not part of the character.
for ob in [o for o in bpy.data.objects if o.name.startswith("Icosphere")]:
    bpy.data.objects.remove(ob, do_unlink=True)

bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_animations=False, export_skins=True, export_morph=True)
print("FREE OK", [o.name for o in bpy.data.objects])
