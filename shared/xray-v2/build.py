"""Blender 4.3 (or its bpy module): model, audit, unwrap, bake occlusion, export build/powertrain.raw.glb.
Options: --audit stops after the checks, --draft bakes quickly at low quality."""

import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import bpy

OUT = HERE / "build"
OUT.mkdir(exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
import chassis
import kit
import powertrain
from audit import audit, strip_sealed

t0 = time.time()
powertrain.build()
chassis.build()
audited, problems, touch = audit()
tris = {}
for (group, mat), shells in kit.parts.items():
    tris[group] = tris.get(group, 0) + sum(len(f) - 2 for s in shells for f in s[1])
print("shells", len(audited), "triangles", sum(tris.values()), tris)
print("\n".join(problems) or "Every shell is closed, faces outward and touches the assembly.")
print(f"modelled in {time.time() - t0:.1f}s")
# Groups that meet where they should not. Everything listed here must be an intended joint.
JOINTS = {tuple(sorted(p)) for p in [
    ("Engine", "Accessories"), ("Engine", "Turbo_L"), ("Engine", "Turbo_R"), ("Engine", "Cooler_L"), ("Engine", "Cooler_R"), ("Engine", "Gearbox"),
    ("Turbo_L", "Cooler_L"), ("Turbo_R", "Cooler_R"), ("Turbo_L", "AirBox_L"), ("Turbo_R", "AirBox_R"), ("Turbo_L", "Exhaust"), ("Turbo_R", "Exhaust"),
    ("HeatExchanger", "Cooler_L"), ("HeatExchanger", "Cooler_R"), ("Gearbox", "Driveshaft"), ("Driveshaft", "Differential"), ("Differential", "HalfShaft_L"), ("Differential", "HalfShaft_R"),
    ("Suspension", "Engine"), ("Suspension", "Differential"), ("Suspension", "HalfShaft_L"), ("Suspension", "HalfShaft_R"), ("Suspension", "StrutBar"), ("Suspension", "Brakes"),
    *((g, "Wheels_" + c) for g in ("Suspension", "Brakes") for c in ("FL", "FR", "RL", "RR"))]}
for pair, names in sorted(touch.items()):
    if pair[0] != pair[1]:
        tag = "joint" if pair in JOINTS else "CLIP "
        print(tag, *pair, sorted(names))
        if tag == "CLIP ":
            problems.append("clip " + str(pair))
if "--audit" in sys.argv:
    sys.exit(1 if problems else 0)
assert not problems, "fix the audit first"

import numpy as np

import textures

DRAFT = "--draft" in sys.argv
TEX = OUT / "tex"
TEX.mkdir(exist_ok=True)


def save(name, rgb):
    """rgb is float 0..1, top row first."""
    h, w = rgb.shape[:2]
    im = bpy.data.images.new(name, w, h, alpha=False)
    im.colorspace_settings.name = "Non-Color"
    im.pixels.foreach_set(np.dstack([np.clip(rgb[::-1], 0, 1), np.ones((h, w))]).astype("f4").ravel())
    im.filepath_raw, im.file_format = str(TEX / f"{name}.png"), "PNG"
    im.save()
    bpy.data.images.remove(im)


for name, rgb in textures.maps().items():
    save(name, rgb)

sealed = strip_sealed(audited)
objects = kit.build_objects()
scene = bpy.context.scene
view = bpy.context.view_layer

print(f"dropped {sealed} triangles sealed inside other parts, at {time.time() - t0:.1f}s")
# One occlusion atlas for every part, on a second UV set.
for ob in objects:
    atlas = ob.data.uv_layers.new(name="Atlas")
    ob.data.uv_layers.active = atlas
    ob.select_set(True)
view.objects.active = objects[0]
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
bpy.ops.uv.select_all(action="SELECT")
bpy.ops.uv.pack_islands(rotate=True, rotate_method="AXIS_ALIGNED", margin_method="FRACTION", margin=0.0011, shape_method="CONVEX")
bpy.ops.object.mode_set(mode="OBJECT")
print(f"unwrapped at {time.time() - t0:.1f}s")

scene.render.engine = "CYCLES"
scene.cycles.samples = 24 if DRAFT else 128
scene.cycles.use_denoising = False
scene.world = bpy.data.worlds.new("World")
scene.world.light_settings.distance = 0.12
SIZE = 1024 if DRAFT else 2048
ao = bpy.data.images.new("ao", SIZE, SIZE, alpha=False, float_buffer=True)
ao.colorspace_settings.name = "Non-Color"
ao.generated_color = (1, 1, 1, 1)


def bake_into(material, image):
    material.use_nodes = True
    node = material.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = image
    material.node_tree.nodes.active = node


for mat in bpy.data.materials:
    bake_into(mat, ao)
# Bake one joined copy: a single pass instead of one per part.
whole = [ob.copy() for ob in objects]
for ob, src in zip(whole, objects):
    ob.data = src.data.copy()
    scene.collection.objects.link(ob)
    src.hide_render = True
    src.select_set(False)
    ob.select_set(True)
view.objects.active = whole[0]
bpy.ops.object.join()
whole = view.objects.active
bpy.ops.object.bake(type="AO", margin=3, use_clear=False)
ao.filepath_raw, ao.file_format = str(TEX / "ao.png"), "PNG"
ao.save()
print(f"baked parts at {time.time() - t0:.1f}s")

bpy.data.objects.remove(whole)
for ob in objects:
    ob.hide_render = False

# Contact shadow: how much of the overhead light each patch of floor loses to the drivetrain.
bpy.ops.object.select_all(action="DESELECT")
bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0.1, 0))
floor = bpy.context.object
floor.scale = (2.4, 5.2, 1)
floor.data.materials.append(bpy.data.materials.new("Floor"))
shadow = bpy.data.images.new("shadow", 256, 512, alpha=False, float_buffer=True)
shadow.colorspace_settings.name = "Non-Color"
bake_into(floor.data.materials[0], shadow)
scene.world.light_settings.distance = 1.2
scene.cycles.samples = 64 if DRAFT else 512
bpy.ops.object.bake(type="AO", margin=0)
shadow.filepath_raw, shadow.file_format = str(TEX / "shadow.png"), "PNG"
shadow.save()
bpy.data.objects.remove(floor)

for ob in objects:
    ob.data.uv_layers.active = ob.data.uv_layers["Detail"]
    ob.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(OUT / "powertrain.raw.glb"), use_selection=True, export_apply=True, export_vertex_color="ACTIVE",
                          export_all_vertex_colors=False, export_materials="EXPORT", export_image_format="NONE", export_animations=False)
print(f"exported at {time.time() - t0:.1f}s")
