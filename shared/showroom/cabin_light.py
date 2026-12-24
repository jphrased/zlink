"""Bakes textures/light.webp for the cabin with Cycles: red = open sky, green = light from the two screens, blue = light from the map lamps.

blender -b --factory-startup -P cabin_light.py

Run cabin.py, then this, then cabin.py again (the pieces only move in the sheet when shapes change). The passenger seat and door are the
driver's meshes mirrored, so they share the driver's light; the lamps sit on the centre line, which keeps that true.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
import bpy
import numpy as np
from mathutils import Vector

from cabin_surfaces import SURFACES

HERE = Path(__file__).resolve().parent
SIZE, SAMPLES, REACH = 1536, 192, 0.45  # REACH: metres over which neighbours shade each other
CLEAR = ("Windows", "HeadLens", "MirrorGlass", "Shift_Light_Bar")

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(HERE / "model.glb"))
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = SAMPLES
scene.cycles.seed = 34
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 2
scene.world = bpy.data.worlds.new("Dark")
scene.world.color = (0, 0, 0)
scene.world.light_settings.distance = REACH

image = bpy.data.images.new("light", SIZE, SIZE, float_buffer=True)
image.colorspace_settings.name = "Non-Color"


def save(rgb):
    """Lossless, because JPEG would smear two of the three channels across the pieces. 64 and 48 steps are plenty for soft light."""
    steps = np.array([64, 48, 48])
    px = np.ones((SIZE, SIZE, 4), np.float32)
    px[..., :3] = np.round(np.round(rgb * steps) / steps * 255) / 255
    final = bpy.data.images.new("light_out", SIZE, SIZE)
    final.colorspace_settings.name = "Non-Color"
    final.pixels.foreach_set(px.ravel())
    for kind, tail in (("WEBP", "webp"),):
        final.filepath_raw = str(HERE / "textures" / ("light." + tail))
        final.file_format = kind
        final.save(quality=100)
        print("light." + tail, (HERE / "textures" / ("light." + tail)).stat().st_size)


def plain(name, emit=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    tree = m.node_tree
    tree.nodes.clear()
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    if emit:
        s = tree.nodes.new("ShaderNodeEmission")
        s.inputs["Strength"].default_value = emit
    else:
        s = tree.nodes.new("ShaderNodeBsdfDiffuse")
        s.inputs["Color"].default_value = (0.12, 0.12, 0.12, 1)  # a dark cabin returns little light
    tree.links.new(s.outputs[0], out.inputs["Surface"])
    if name == "Target":
        t = tree.nodes.new("ShaderNodeTexImage")
        t.image = image
        tree.nodes.active = t
    return m


target, other, dark = plain("Target"), plain("Other"), plain("Off")
baked = []
bpy.context.view_layer.update()
for o in list(scene.objects):
    if o.type != "MESH":
        continue
    names = [s.material.name if s.material else "" for s in o.material_slots]
    base = o.name.split(".")[0]
    if base in CLEAR or base == "Cabin_Far" or base.endswith(("Labels", "Label")) or base.startswith(("VR_", "Turbo", "Exhaust", "Heat_", "Contact", "Propeller")):
        bpy.data.objects.remove(o)
        continue
    mirrored = o.matrix_world.determinant() < 0
    if o.data.users > 1:
        o.data = o.data.copy()
    mine = base != "Screens" and any(n in SURFACES for n in names) and not mirrored
    for k, n in enumerate(names):
        o.material_slots[k].material = target if mine and n in SURFACES else other
    if base == "Screens":
        for k in range(len(names)):
            o.material_slots[k].material = dark
        screens = o
    elif mine:
        baked.append(o)

# Two lamp lenses in the overhead console
lamps = []
for s in (-1, 1):
    data = bpy.data.lights.new("Lamp", "AREA")
    data.shape, data.size, data.size_y, data.energy = "RECTANGLE", 0.05, 0.045, 1.0
    lamp = bpy.data.objects.new("Lamp", data)
    scene.collection.objects.link(lamp)
    lamp.location = Vector((s * 0.052, 0.058, 1.190))  # Blender axes: x, -z, y of the car
    lamp.visible_camera = False
    lamps.append(lamp)

for o in scene.objects:
    o.select_set(o in baked)
bpy.context.view_layer.objects.active = baked[0]
bpy.ops.object.join()
baked = [bpy.context.view_layer.objects.active]
baked[0].data.uv_layers.active_index = 1
baked[0].data.uv_layers[1].active_render = True


def bake(kind, **more):
    image.pixels.foreach_set(np.full(SIZE * SIZE * 4, -1, np.float32))  # what stays negative was not covered
    bpy.ops.object.bake(type=kind, margin=0, use_clear=False, uv_layer=baked[0].data.uv_layers[1].name, **more)
    px = np.empty(SIZE * SIZE * 4, np.float32)
    image.pixels.foreach_get(px)
    return px.reshape(SIZE, SIZE, 4)[..., 0].copy()


def light(which):
    for lamp in lamps:
        lamp.hide_render = which != "lamps"
    glow = plain("Glow", 1.0) if which == "screens" else dark
    for slot in screens.material_slots:
        slot.material = glow
    return bake("DIFFUSE", pass_filter={"DIRECT", "INDIRECT"})


sky = bake("AO")
glow, lamp = light("screens"), light("lamps")
print("99th percentile: sky %.3f, screens %.4f, lamps %.4f" % tuple(np.percentile(v[v > 0], 99) for v in (sky, glow, lamp)))



def tidy(v):
    """Smooths the sampling grain inside each piece, then grows its edge colours into the empty pixels around it."""
    near = [((dy, dx), (2 - abs(dy)) * (2 - abs(dx))) for dy in (-1, 0, 1) for dx in (-1, 0, 1)]

    def blur(v, ok):
        total, weight = np.zeros_like(v), np.zeros_like(v)
        for shift, w in near:
            m = np.roll(ok, shift, (0, 1)) * w
            total += np.roll(v, shift, (0, 1)) * m
            weight += m
        return total / np.maximum(weight, 1e-9), weight > 0

    ok = v >= 0
    v = np.where(ok, blur(v, ok)[0], 0)
    for _ in range(4):
        grown, reach = blur(v, ok)
        v, ok = np.where(ok, v, grown), ok | reach
    return v


scaled = lambda v: np.clip(tidy(v) / np.percentile(v[v > 0], 99.5), 0, 1) ** 0.5  # stored as a square root; the shader squares it
rgb = np.stack([np.clip(tidy(sky), 0, 1), scaled(glow), scaled(lamp)], -1)
np.save(sys.argv[-1], rgb.astype(np.float32)) if sys.argv[-1].endswith(".npy") else None
save(rgb)
