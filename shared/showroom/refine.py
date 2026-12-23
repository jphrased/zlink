"""Blender 4.3: refine a disposable copy without re-exporting the telemetry rig."""

import hashlib
import json
import struct
from math import cos, sin, tau
from pathlib import Path

import bpy
import bmesh
from mathutils import Matrix, Vector
import numpy as np

HERE = Path(__file__).resolve().parent
source = HERE.parent / "viewer/zlink_nissan_z.glb"
target = HERE / "dist/zlink_nissan_z.glb"
raw = source.read_bytes()
assert (
    hashlib.sha256(raw).hexdigest()
    == "c525339176619823edfdaa379badbd0e4244a2ea05588ec0024194fca240da12"
)
assert target.resolve() != source.resolve() and not target.is_symlink()
length = struct.unpack_from("<I", raw, 12)[0]
doc = json.loads(raw[20 : 20 + length])
binary = bytearray(raw[28 + length :])
nodes = {o["name"]: o for o in doc["nodes"]}
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(source))


def read(index, dtype, width):
    a = doc["accessors"][index]
    view = doc["bufferViews"][a["bufferView"]]
    assert "byteStride" not in view
    return np.frombuffer(
        raw,
        dtype,
        a["count"] * width,
        28 + length + view["byteOffset"] + a.get("byteOffset", 0),
    ).reshape(-1, width)


def append(values, indices=False):
    data = np.array(values, dtype="<u4" if indices else "<f4")
    assert np.isfinite(data).all()
    binary.extend(bytes(-len(binary) % 4))
    views = doc["bufferViews"]
    views.append(
        dict(
            buffer=0,
            byteOffset=len(binary),
            byteLength=data.nbytes,
            target=34963 if indices else 34962,
        )
    )
    binary.extend(data.tobytes())
    item = dict(
        bufferView=len(views) - 1,
        componentType=5125 if indices else 5126,
        count=len(data),
        type="SCALAR" if indices else "VEC" + str(data.shape[1]),
        min=data.min(axis=0).tolist(),
        max=data.max(axis=0).tolist(),
    )
    doc["accessors"].append(item)
    return len(doc["accessors"]) - 1


def refine_body():
    # Shared edges get one midpoint. Keep panel boundaries and split normals
    # fixed; project interior midpoints onto the two tangent planes.
    p = doc["meshes"][nodes["GunMetallic"]["mesh"]]["primitives"][0]
    attrs = p["attributes"]
    xyz, normals, uv = [
        read(attrs[k], "<f4", w)
        for k, w in [("POSITION", 3), ("NORMAL", 3), ("TEXCOORD_0", 2)]
    ]
    faces = read(p["indices"], "<u2", 1).reshape(-1, 3)
    pairs = np.stack((faces, np.roll(faces, -1, axis=1)), axis=-1).reshape(-1, 2)
    edges, ids, counts = np.unique(
        np.sort(pairs), axis=0, return_inverse=True, return_counts=True
    )
    i, j = edges.T
    delta = xyz[j] - xyz[i]

    def dot(a, b):
        return np.sum(a * b, axis=1, keepdims=True)

    na, nb = normals[i], normals[j]
    offset = (nb * dot(delta, nb) - na * dot(delta, na)) / 8
    valid = (
        (counts[:, None] == 2)
        & (dot(na, nb) > 0.91)
        & (dot(offset, offset) < 0.0025**2)
        & (dot(delta, delta) < 0.24**2)
    )
    midpoint = (xyz[i] + xyz[j]) * 0.5 + np.where(valid, offset, 0)
    n = na + nb
    n = np.where(dot(n, n) < 1e-8, na, n)
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    a, b, c = faces.T
    u, v, w = (ids.reshape(-1, 3) + len(xyz)).T
    tris = np.vstack(
        [np.column_stack(t) for t in [(a, u, w), (b, v, u), (c, w, v), (u, v, w)]]
    )
    positions = np.vstack([xyz, midpoint])

    # Keep the original triangle if curvature would fold a thin panel.
    def cross(f):
        x, y, z = positions[f].transpose(1, 0, 2)
        return np.cross(y - x, z - x)

    for _ in range(8):
        folded = (
            (dot(cross(tris), np.tile(cross(faces), (4, 1))) < 0)
            .reshape(4, -1)
            .any(axis=0)
        )
        if not folded.any():
            break
        reset = ids.reshape(-1, 3)[folded].ravel()
        positions[reset + len(xyz)] = (xyz[i[reset]] + xyz[j[reset]]) * 0.5
    assert not folded.any()
    attrs.update(
        POSITION=append(positions),
        NORMAL=append(np.vstack([normals, n])),
        TEXCOORD_0=append(np.vstack([uv, (uv[i] + uv[j]) * 0.5])),
    )
    p["indices"] = append(tris.reshape(-1, 1), True)
    print("Body triangles", len(faces), len(tris), "curved edges", int(valid.sum()))


def material(name, color, metal, rough):
    doc["materials"].append(
        dict(
            name="Mat_" + name,
            pbrMetallicRoughness=dict(
                baseColorFactor=[*color, 1], metallicFactor=metal, roughnessFactor=rough
            ),
        )
    )
    return len(doc["materials"]) - 1


def box(bm, center, size, radius, angle=0):
    matrix = (
        Matrix.Translation(center)
        @ Matrix.Rotation(angle, 4, "X")
        @ Matrix.Diagonal((*size, 1))
    )
    verts = bmesh.ops.create_cube(bm, size=1, matrix=matrix)["verts"]
    if radius:
        edges = list({edge for vert in verts for edge in vert.link_edges})
        bmesh.ops.bevel(
            bm, geom=verts + edges, offset=radius, segments=3, affect="EDGES"
        )


def ring(bm, center, radius, wire, axis):
    rows = []
    for i in range(64):
        a = i * tau / 64
        radial = (
            Vector((0, cos(a), sin(a))) if axis == 0 else Vector((cos(a), sin(a), 0))
        )
        rows.append(
            [
                bm.verts.new(
                    Vector(center)
                    + radial * (radius + wire * cos(k * tau / 6))
                    + Vector((1, 0, 0) if axis == 0 else (0, 0, 1))
                    * wire
                    * sin(k * tau / 6)
                )
                for k in range(6)
            ]
        )
    for i in range(64):
        for k in range(6):
            face = bm.faces.new(
                (rows[i - 1][k - 1], rows[i][k - 1], rows[i][k], rows[i - 1][k])
            )
            face.smooth = True


def attach(bm, name, mat, parent=None, origin=(0, 0, 0)):
    # Geometry is already expressed in glTF axes, in metres.
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    bm.normal_update()
    verts, normals, indices, cache = [], [], [], {}
    for face in bm.faces:
        for vert in face.verts:
            normal = tuple(vert.normal if face.smooth else face.normal)
            key = (vert, normal)
            if key not in cache:
                cache[key] = len(verts)
                verts.append(tuple(vert.co))
                normals.append(normal)
            indices.append([cache[key]])
    bm.free()
    primitive = dict(
        attributes=dict(POSITION=append(verts), NORMAL=append(normals)),
        indices=append(indices, True),
        material=mat,
    )
    node = dict(name=name, translation=list(origin), mesh=len(doc["meshes"]))
    doc["meshes"].append(dict(name=name, primitives=[primitive]))
    owner = (
        nodes[parent].setdefault("children", [])
        if parent
        else doc["scenes"][doc["scene"]]["nodes"]
    )
    owner.append(len(doc["nodes"]))
    doc["nodes"].append(node)


refine_body()
# Both front covers and the rear lenses use the same dark transparent shell.
# Split its triangle indices only, retaining UVs and original rear material.
covers = doc["meshes"][nodes["TailLens"]["mesh"]]["primitives"]
cover = covers[0]
xyz = read(cover["attributes"]["POSITION"], "<f4", 3)
assert doc["accessors"][cover["indices"]]["componentType"] == 5123
faces = read(cover["indices"], "<u2", 1).reshape(-1, 3)
front_mask = xyz[faces, 2] > 0
assert np.all(front_mask.all(axis=1) == front_mask.any(axis=1))
front_mask = front_mask.all(axis=1)
assert front_mask.any() and not front_mask.all()
cover["indices"] = append(faces[~front_mask].reshape(-1, 1), True)
covers.append(
    dict(
        cover,
        indices=append(faces[front_mask].reshape(-1, 1), True),
        material=material("FrontCover", (0.09, 0.13, 0.16), 0, 0.12),
    )
)
red = material("CaliperRed", (0.48, 0.009, 0.006), 0.26, 0.27)
steel = material("MachinedEdge", (0.23, 0.25, 0.26), 0.84, 0.29)
dark = material("RadiatorCore", (0.004, 0.006, 0.008), 0.08, 0.76)
rubber = material("Sidewall", (0.014, 0.016, 0.018), 0, 0.72)
for corner in ["FL", "FR", "RL", "RR"]:
    spin = "Wheel_" + corner + "_Spin"
    front = corner[0] == "F"
    sign = 1 if corner[1] == "L" else -1
    steer = "Wheel_" + corner + "_Steer" if front else None
    origin = (0, 0, 0) if front else nodes[spin]["translation"]
    rotor = bpy.data.objects["Rotor_" + corner]
    r = rotor.dimensions.y / 2
    x = nodes["Rotor_" + corner]["translation"][0]
    bm = bmesh.new()
    box(bm, (x, 0, -r * 0.87), (0.065, 0.173, 0.077), 0.016)
    for y in [-0.049, 0.049]:
        box(bm, (x + sign * 0.031, y, -r * 0.88), (0.018, 0.059, 0.065), 0.008)
    attach(bm, "Caliper_" + corner, red, steer, origin)
    bm = bmesh.new()
    for radius in [r - 0.006, r - 0.046]:
        ring(
            bm, (x + sign * (rotor.dimensions.x / 2 + 0.0005), 0, 0), radius, 0.0012, 0
        )
    attach(bm, "RotorEdge_" + corner, steel, spin)
    bm = bmesh.new()
    tire = bpy.data.objects[corner + "_Tire"]
    points = [
        tire.matrix_world @ v.co - tire.matrix_world.translation
        for v in tire.data.vertices
    ]
    for radius in [0.293, 0.302, 0.325]:
        outer = max(
            sign * p.x
            for p in points
            if abs((p.y * p.y + p.z * p.z) ** 0.5 - radius) < 0.009
        )
        ring(bm, (sign * outer, 0, 0), radius, 0.0013, 0)
    attach(bm, "TireRib_" + corner, rubber, spin)

pivot = "Chassis_Body_Pivot"
base = nodes[pivot]["translation"][1]
bm = bmesh.new()
box(bm, (0, 0.413 - base, 1.943), (0.90, 0.317, 0.013), 0.003)
for i in range(24):
    box(bm, (0, 0.272 + i * 0.012 - base, 1.955), (0.873, 0.004, 0.008), 0)
attach(bm, "RadiatorFins", dark, pivot)
bm = bmesh.new()
for sign in [-1, 1]:
    ring(bm, (sign * 0.693, 0.68 - base, 1.73), 0.031, 0.0026, 2)
attach(bm, "ProjectorBezels", steel, pivot)


# 2025 Nissan Z OM WAA0400X. Horizontal landmark fractions measured on
# the 850px page rendering, using the two bay edges at 50 and 520.
# This is an oblique illustration: no depth/height inferred from pixels.
def bay_x(pixel):
    return (285 - pixel) * (1.704 / 470)


def barrel(mesh, center, radius, depth, axis):
    rot = Matrix.Rotation(-tau / 4, 4, "X") if axis == "Y" else Matrix.Identity(4)
    bmesh.ops.create_cone(
        mesh,
        cap_ends=True,
        segments=8 if radius < 0.001 else 48,
        radius1=radius,
        radius2=radius,
        depth=depth,
        matrix=Matrix.Translation(center) @ rot,
    )


# Engine-only geometry. Use the existing rig as the depth datum, not OEM CAD.
coal = material("VRCast", (0.027, 0.035, 0.047), 0.22, 0.59)
silver = material("VRAlloy", (0.32, 0.37, 0.42), 0.69, 0.40)
for side, px in [("L", 143), ("R", 428)]:
    sign = 1 if side == "L" else -1
    tx, ty, tz = nodes["Turbo_" + side]["translation"]
    ax = bay_x(px)
    bm = bmesh.new()
    box(bm, (ax, 0.562 - base, 1.678), (0.235, 0.185, 0.232), 0.018)
    box(bm, (ax, 0.662 - base, 1.678), (0.245, 0.044, 0.243), 0.01)
    for i in range(6):
        box(bm, (ax, 0.687 - base, 1.591 + 0.035 * i), (0.19, 0.010, 0.013), 0.004)
    barrel(bm, (ax, 0.585 - base, 1.526), 0.052, 0.092, "Z")
    # Air intake exploded view, items 6, 8 and 10: clips, MAF and ribbed duct.
    for lip in [-0.078, 0.078]:
        box(bm, (ax + lip, 0.657 - base, 1.553), (0.023, 0.048, 0.019), 0.004)
    box(bm, (ax, 0.639 - base, 1.528), (0.041, 0.024, 0.041), 0.004)
    for k in range(6):
        ring(bm, (ax, 0.585 - base, 1.48 + k * 0.009), 0.052, 0.003, 2)
    attach(bm, "VR_AirCleaner_" + side, coal, pivot)
    # Twin charge coolers beside the centre plenum. Z1 fig. 27.
    bm = bmesh.new()
    cx = sign * 0.242
    box(bm, (cx, 0.766 - base, 1.158), (0.164, 0.117, 0.411), 0.021)
    for i in range(12):
        box(bm, (cx, 0.826 - base, 1.003 + 0.028 * i), (0.141, 0.009, 0.009), 0.003)
    # Turbo diagram 2, callout 1: forward inlet and upper outlet.
    barrel(bm, (tx, ty - base, tz + 0.102), 0.052, 0.098, "Z")
    barrel(bm, (tx, ty + 0.102 - base, tz), 0.045, 0.108, "Y")
    ring(bm, (tx, ty - base, tz + 0.14), 0.055, 0.006, 2)
    attach(bm, "VR_ChargeCooler_" + side, silver, pivot)

# SAA2277: fan, temperature and mode. WAA0399X: spacing and centre
# hazard switch. The original three knob positions were measured in Blender.
trim = material("ControlSoftBlack", (0.012, 0.016, 0.022), 0.035, 0.76)
edge = material("ControlSatin", (0.17, 0.195, 0.22), 0.69, 0.39)
bm = bmesh.new()
box(bm, (0.001, 0.635 - base, 0.199), (0.225, 0.103, 0.052), 0.016)
box(bm, (0.003, 0.893 - base, 0.24), (0.037, 0.056, 0.032), 0.008)
for x in [0.066, 0.001, -0.064]:
    barrel(bm, (x, 0.64 - base, 0.167), 0.028, 0.027, "Z")
for x in [0.121, -0.119]:
    barrel(bm, (x, 0.724 - base, 0.194), 0.011, 0.023, "Z")
attach(bm, "ControlPanel", trim, pivot)
bm = bmesh.new()
for x in [0.066, 0.001, -0.064]:
    ring(bm, (x, 0.64 - base, 0.154), 0.0267, 0.0019, 2)
    for i in range(48):
        a = i * tau / 48
        barrel(
            bm,
            (x + 0.0279 * cos(a), 0.64 - base + 0.0279 * sin(a), 0.164),
            0.00058,
            0.014,
            "Z",
        )
for x in [0.121, -0.119]:
    ring(bm, (x, 0.724 - base, 0.182), 0.010, 0.0013, 2)
attach(bm, "ControlBezels", edge, pivot)

doc["buffers"][0]["byteLength"] = len(binary)
meta = json.dumps(doc, separators=(",", ":")).encode()
meta += b" " * (-len(meta) % 4)
target.write_bytes(
    struct.pack(
        "<4sIIII", b"glTF", 2, 28 + len(meta) + len(binary), len(meta), 0x4E4F534A
    )
    + meta
    + struct.pack("<I4s", len(binary), b"BIN\0")
    + binary
)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(target))
for o in bpy.context.scene.objects:
    if o.type == "MESH" and o.name.startswith(
        (
            "Caliper_",
            "TireRib_",
            "ProjectorBezels",
            "RotorEdge_",
            "RadiatorFins",
            "GunMetallic",
        )
    ):
        assert not o.data.validate(), o.name
print("Refined GLB verified", target.stat().st_size)
