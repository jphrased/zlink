"""Closed-shell modelling helpers. All coordinates are the car's glTF axes in metres: +X car left, +Y up, +Z nose."""

from math import cos, pi, sin, tau

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

# Texture tile size in metres per material; UV0 is laid out in tiles.
TILE = dict(
    Cast=0.06, Machined=0.05, Core=0.021, Composite=0.035, Rubber=0.03,
    Shield=0.055, Stainless=0.08, Carbon=0.024, Steel=0.05, Badge=1.0,
)
# Left and right share draw calls: the app highlights air boxes, turbos and coolers as pairs.
DRAW = {f"{g}_{s}": n for g, n in (("AirBox", "AirBoxes"), ("Turbo", "Turbos"), ("Cooler", "ChargeCoolers"), ("HalfShaft", "Driveline")) for s in "LR"}
DRAW |= dict(Accessories="Engine", Driveshaft="Driveline", Differential="Driveline", HeatExchanger="ChargeCoolers")
COLD = (0.56, 0.63, 0.84)  # unheated stainless (#8C7D70) relative to the hottest tint
parts = {}  # (group, material) -> list of (verts, faces, uvs, colours, part name)


def V(p):
    return Vector(p)


def frame(axis):
    axis = V(axis).normalized()
    ref = Vector((0, 1, 0)) if abs(axis.y) < 0.9 else Vector((0, 0, 1))
    u = ref.cross(axis).normalized()
    return u, axis.cross(u).normalized()


def emit(group, mat, name, verts, faces, uvs=None, colour=None):
    """Store one closed shell. uvs are per face corner in metres; None means box projection."""
    verts = [V(v) for v in verts]
    vol = 0.0
    for f in faces:
        for i in range(1, len(f) - 1):
            vol += verts[f[0]].dot(verts[f[i]].cross(verts[f[i + 1]]))
    if vol < 0:
        faces = [tuple(reversed(f)) for f in faces]
        uvs = [list(reversed(u)) for u in uvs] if uvs else None
    if uvs is None:
        uvs = []
        for f in faces:
            n = Vector((0, 0, 0))
            for i in range(1, len(f) - 1):
                n += (verts[f[i]] - verts[f[0]]).cross(verts[f[i + 1]] - verts[f[0]])
            k = max(range(3), key=lambda a: abs(n[a]))
            a, b = [(2, 1), (0, 2), (0, 1)][k]
            uvs.append([(verts[i][a], verts[i][b]) for i in f])
    if mat == "Badge":  # one picture across the plate, upright from the nose
        lo, hi = [min(v[a] for v in verts) for a in (0, 2)], [max(v[a] for v in verts) for a in (0, 2)]
        uvs = [[((verts[i].x - lo[0]) / (hi[0] - lo[0]), 1 - (verts[i].z - lo[1]) / (hi[1] - lo[1])) for i in f] for f in faces]
    else:
        t = TILE[mat]
        uvs = [[(u / t, v / t) for u, v in f] for f in uvs]
    cols = [colour(v) for v in verts] if colour else [COLD if mat == "Stainless" else (1, 1, 1)] * len(verts)
    parts.setdefault((group, mat), []).append((verts, faces, uvs, cols, name))


def from_bmesh(group, mat, name, bm, colour=None):
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.verts.index_update()
    emit(group, mat, name, [v.co.copy() for v in bm.verts], [tuple(v.index for v in f.verts) for f in bm.faces], None, colour)
    bm.free()


def box(group, mat, name, c, size, r=0.004, rot=None, seg=1):
    """Bevelled box. rot is a 3x3 matrix or (axis, angle)."""
    bm = bmesh.new()
    if isinstance(rot, tuple):
        rot = Matrix.Rotation(rot[1], 3, rot[0])
    bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Diagonal((*size, 1)))
    if r:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(r, min(size) * 0.45), segments=seg, profile=0.5, affect="EDGES")
    m = Matrix.Translation(c) @ (rot.to_4x4() if rot else Matrix.Identity(4))
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    from_bmesh(group, mat, name, bm)


def prism(group, mat, name, outline, z0, z1, r=0.004, xf=None, seg=1):
    """Extrude a 2D (x, y) outline from z0 to z1 with bevelled rims."""
    bm = bmesh.new()
    lo = [bm.verts.new((x, y, z0)) for x, y in outline]
    hi = [bm.verts.new((x, y, z1)) for x, y in outline]
    a, b = bm.faces.new(lo), bm.faces.new(hi)
    for i in range(len(outline)):
        bm.faces.new((lo[i - 1], lo[i], hi[i], hi[i - 1]))
    if r:
        bmesh.ops.bevel(bm, geom=list({*a.edges, *b.edges}), offset=r, segments=seg, profile=0.5, affect="EDGES")
    if xf:
        bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    from_bmesh(group, mat, name, bm)


def rows(group, mat, name, rings, uvs=None, caps=True, closed=False, colour=None, planar=None):
    """Skin a list of equal-length rings into a closed shell. planar(ring, k) gives face-on UVs for end faces."""
    n = len(rings[0])
    verts = [p for ring in rings for p in ring]
    faces, fuv = [], []
    count = len(rings)
    for i in range(count if closed else count - 1):
        j = (i + 1) % count
        for k in range(n):
            q = (k + 1) % n
            faces.append((i * n + k, i * n + q, j * n + q, j * n + k))
            if planar and planar.flat[i]:
                fuv.append([planar(i, k), planar(i, q), planar(j, q), planar(j, k)])
            elif uvs:
                around, along = uvs
                v1 = along[i + 1] if i + 1 < len(along) else along[i] + 0.01
                fuv.append([(around[k], along[i]), (around[k + 1], along[i]), (around[k + 1], v1), (around[k], v1)])
    if caps and not closed:
        for start, flip in ((0, True), ((count - 1) * n, False)):
            f = [start + k for k in range(n)]
            faces.append(tuple(reversed(f)) if flip else tuple(f))
            if uvs:
                p = planar or (lambda _, k: (0.01 * cos(k * tau / n), 0.01 * sin(k * tau / n)))
                e = [p(start // n, k) for k in range(n)]
                fuv.append(list(reversed(e)) if flip else e)
    emit(group, mat, name, verts, faces, fuv if uvs else None, colour)


def lathe(group, mat, name, a, b, profile, seg=28, colour=None, fine=False):
    """Spin [(distance along a->b in metres, radius)] around the a->b axis. Radius 0 is not allowed: use a tiny cap."""
    a, axis = V(a), (V(b) - V(a)).normalized()
    u, w = frame(axis)
    seg = seg if fine else sides(seg, max(r for _, r in profile))
    rings = [[a + axis * d + (u * cos(k * tau / seg) + w * sin(k * tau / seg)) * r for k in range(seg)] for d, r in profile]
    along, run = [0.0], 0.0
    for (d0, r0), (d1, r1) in zip(profile, profile[1:]):
        run += ((d1 - d0) ** 2 + (r1 - r0) ** 2) ** 0.5
        along.append(run)
    big = max(r for _, r in profile)
    around = [k * tau * big / seg for k in range(seg + 1)]
    # Washers and pulley faces are mapped face-on; wrapping them would skew the grain into wedges.
    planar = lambda i, k: (profile[i][1] * cos(k * tau / seg), profile[i][1] * sin(k * tau / seg))
    planar.flat = [abs(q[1] - p[1]) > 1.2 * abs(q[0] - p[0]) for p, q in zip(profile, profile[1:])]
    rows(group, mat, name, rings, (around, along), colour=colour, planar=planar)


def sides(seg, r):
    """Fewer sides on thin parts, where facets cannot be seen."""
    return min(seg, 10 + round(r * 330)) if seg > 6 else seg


def cyl(group, mat, name, a, b, r, seg=20, bev=0.002, colour=None):
    n = (V(b) - V(a)).length
    bev = min(bev, r * 0.4, n * 0.4)
    if r < 0.011:
        return lathe(group, mat, name, a, b, [(0, r), (n, r)], min(seg, 9), colour)
    lathe(group, mat, name, a, b, [(0, r - bev), (bev, r), (n - bev, r), (n, r - bev)], seg, colour)


def ring(group, mat, name, c, axis, ro, ri, width, seg=28, bev=0.0015):
    """Flat ring / clamp band / rim: a closed washer."""
    c, axis = V(c), V(axis).normalized()
    u, w = frame(axis)
    h = width / 2
    seg = sides(seg, ro)
    prof = [(-h, ri), (-h, ro - bev), (0, ro), (h, ro - bev), (h, ri)] if bev else [(-h, ri), (-h, ro), (h, ro), (h, ri)]
    rings = [[c + axis * d + (u * cos(k * tau / seg) + w * sin(k * tau / seg)) * r for d, r in prof] for k in range(seg)]
    rows(group, mat, name, rings, caps=False, closed=True)


def spline(points, step=0.012):
    """Centripetal Catmull-Rom through the points, resampled about every `step` metres."""
    p = [V(q) for q in points]
    p = [p[0] * 2 - p[1], *p, p[-1] * 2 - p[-2]]
    out = []
    for i in range(1, len(p) - 2):
        q0, q1, q2, q3 = p[i - 1 : i + 3]
        t1 = max((q1 - q0).length ** 0.5, 1e-4)
        t2 = t1 + max((q2 - q1).length ** 0.5, 1e-4)
        t3 = t2 + max((q3 - q2).length ** 0.5, 1e-4)
        n = max(2, round((q2 - q1).length / step))
        for k in range(n):
            t = t1 + (t2 - t1) * k / n
            a1 = q0 * ((t1 - t) / t1) + q1 * (t / t1)
            a2 = q1 * ((t2 - t) / (t2 - t1)) + q2 * ((t - t1) / (t2 - t1))
            a3 = q2 * ((t3 - t) / (t3 - t2)) + q3 * ((t - t2) / (t3 - t2))
            b1 = a1 * ((t2 - t) / t2) + a2 * (t / t2)
            b2 = a2 * ((t3 - t) / (t3 - t1)) + a3 * ((t - t1) / (t3 - t1))
            out.append(b1 * ((t2 - t) / (t2 - t1)) + b2 * ((t - t1) / (t2 - t1)))
    out.append(p[-2])
    return out


def sweep(path, closed=False):
    """Parallel-transport frames along a polyline."""
    n = len(path)
    tan = [(path[min(i + 1, n - 1)] - path[max(i - 1, 0)]).normalized() for i in range(n)]
    u, _ = frame(tan[0])
    out = []
    for i in range(n):
        u = (u - tan[i] * u.dot(tan[i])).normalized()
        out.append((path[i], u, tan[i].cross(u)))
    return out


def straighten(path, tol=0.0012, longest=0.12):
    """Drop samples that a straight segment already covers."""
    keep, i = [path[0]], 0
    while i < len(path) - 1:
        j = i + 1
        while j + 1 < len(path) and (path[j + 1] - path[i]).length < longest:
            d = (path[j + 1] - path[i]).normalized()
            if max(((q - path[i]) - d * (q - path[i]).dot(d)).length for q in path[i + 1 : j + 1]) > tol:
                break
            j += 1
        keep.append(path[j])
        i = j
    return keep


def tube(group, mat, name, points, r, seg=16, step=0.014, radius=None, colour=None, raw=False):
    """Capped pipe through points. radius(t, metres) may modulate r (corrugations, swells)."""
    path = [V(p) for p in points] if raw else straighten(spline(points, step))
    seg = sides(seg, r) if r else seg
    dist = [0.0]
    for a, b in zip(path, path[1:]):
        dist.append(dist[-1] + (b - a).length)
    rings = []
    for (c, u, w), d in zip(sweep(path), dist):
        q = radius(d / dist[-1], d) if radius else r
        rings.append([c + (u * cos(k * tau / seg) + w * sin(k * tau / seg)) * q for k in range(seg)])
    around = [k * tau * r / seg for k in range(seg + 1)]
    rows(group, mat, name, rings, (around, dist), colour=colour)
    return path if raw else spline(points, step)


def bellows(group, mat, name, points, r, depth=0.005, pitch=0.013, seg=18, cuff=0.014):
    """Corrugated duct: three samples per rib, plain cuffs at both ends."""
    fine = spline(points, 0.0032)
    length = sum((b - a).length for a, b in zip(fine, fine[1:]))
    n = max(2, round((length - 2 * cuff) / pitch))
    stations = [0, cuff * 0.9] + [cuff + (length - 2 * cuff) * (i + f) / n for i in range(n) for f in (0, 0.36, 0.66)] + [length - cuff * 0.9, length]
    dist, path, i = 0.0, [], 0
    for s in stations:
        while i < len(fine) - 2 and dist + (fine[i + 1] - fine[i]).length < s:
            dist += (fine[i + 1] - fine[i]).length
            i += 1
        e = fine[i + 1] - fine[i]
        path.append(fine[i] + e * min(1, (s - dist) / max(e.length, 1e-9)))
    radii = [r, r] + [q for _ in range(n) for q in (r - depth, r, r)] + [r, r]
    rings = [[c + (u * cos(k * tau / seg) + w * sin(k * tau / seg)) * q for k in range(seg)] for (c, u, w), q in zip(sweep(path), radii)]
    rows(group, mat, name, rings, ([k * tau * r / seg for k in range(seg + 1)], stations))


def superellipse(c, u, w, a, b, e=3.2, seg=28):
    out = []
    for k in range(seg):
        t = (k + 0.5) * tau / seg
        x, y = cos(t), sin(t)
        out.append(c + u * a * abs(x) ** (2 / e) * (1 if x > 0 else -1) + w * b * abs(y) ** (2 / e) * (1 if y > 0 else -1))
    return out


def loft(group, mat, name, sections, seg=28, u=(1, 0, 0), w=(0, 1, 0), colour=None):
    """sections: (centre, half width, half height, exponent). Exponent 2 is round, 6 nearly square."""
    rows(group, mat, name, [superellipse(V(c), V(u), V(w), a, b, e, seg) for c, a, b, e in sections], colour=colour)


def bolt(group, c, axis, r=0.006, h=0.006, mat="Steel"):
    """Flanged hex head, sunk 2 mm into its seat."""
    axis = V(axis).normalized()
    a = V(c) - axis * 0.002
    if r < 0.0062:
        return lathe(group, mat, "bolt", a, a + axis, [(0, r * 1.15), (h + 0.002, r * 0.95)], 6)
    lathe(group, mat, "bolt", a, a + axis, [(0, r * 1.3), (0.004, r * 1.12), (h + 0.002, r * 0.9)], 6)


def clamp(group, c, axis, r):
    ring(group, "Steel", "clamp", c, axis, r + 0.0025, r - 0.003, 0.009, 18, 0)
    u, w = frame(axis)
    box(group, "Steel", "clamp screw", V(c) + u * (r + 0.004), (0.009, 0.008, 0.008), 0)


def belt(group, name, pulleys, z, width=0.021, thick=0.0045, ribs=3):
    """One closed ribbed belt round pulleys [(x, y, r, side)]; side 1 runs inside the loop, -1 presses on the back."""
    pts = []
    n = len(pulleys)
    tang = []
    for i in range(n):
        x0, y0, r0, s0 = pulleys[i]
        x1, y1, r1, s1 = pulleys[(i + 1) % n]
        r0 += thick * 0.5
        r1 += thick * 0.5
        dx, dy = x1 - x0, y1 - y0
        L = (dx * dx + dy * dy) ** 0.5
        ang = np.arctan2(dy, dx)
        beta = np.arcsin((r0 * s0 - r1 * s1) / L)
        # clockwise travel: contact normal sits to the left of the direction of travel
        nrm = ang + pi / 2 - beta * 1.0
        tang.append(((x0 + r0 * s0 * cos(nrm), y0 + r0 * s0 * sin(nrm)), (x1 + r1 * s1 * cos(nrm), y1 + r1 * s1 * sin(nrm))))
    for i in range(n):
        x, y, r, s = pulleys[i]
        p, q = tang[i - 1][1], tang[i][0]
        a0, a1 = np.arctan2(p[1] - y, p[0] - x), np.arctan2(q[1] - y, q[0] - x)
        d = (a1 - a0) % tau
        if s > 0:
            d -= tau if d > 0 else 0
        k = max(2, int(abs(d) / 0.3))
        for j in range(k + 1):
            a = a0 + d * j / k
            pts.append((x + (r + thick / 2) * cos(a), y + (r + thick / 2) * sin(a)))
    prof = [(-width / 2, thick / 2), (width / 2, thick / 2), (width / 2, -thick * 0.15)]
    for k in range(ribs, 0, -1):
        x = -width / 2 + (k - 0.5) * width / ribs
        prof.append((x, -thick / 2))
        prof.append((-width / 2 + (k - 1) * width / ribs, -thick * 0.15))
    rings = []
    m = len(pts)
    for i in range(m):
        a, b = pts[i - 1], pts[(i + 1) % m]
        t = Vector((b[0] - a[0], b[1] - a[1], 0)).normalized()
        nrm = Vector((-t.y, t.x, 0))
        rings.append([Vector((*pts[i], z)) + nrm * h + Vector((0, 0, w)) for w, h in prof])
    rows(group, "Rubber", name, rings, caps=False, closed=True)


def build_objects():
    """One Blender object per (draw group, material), Z-up."""
    out, merged = [], {}
    for (group, mat), shells in parts.items():
        merged.setdefault((DRAW.get(group, group), mat), []).extend(shells)
    for (group, mat), shells in merged.items():
        verts, faces, uvs, cols = [], [], [], []
        for v, f, u, c, _ in shells:
            o = len(verts)
            verts += [(p.x, -p.z, p.y) for p in v]
            cols += c
            faces += [tuple(i + o for i in q) for q in f]
            uvs += [t for q in u for t in q]
        me = bpy.data.meshes.new(group + "." + mat)
        me.from_pydata(verts, [], faces)
        me.uv_layers.new(name="Detail").data.foreach_set("uv", np.array(uvs, "f4").ravel())
        if any(c != (1, 1, 1) for c in cols):
            me.color_attributes.new("Tint", "FLOAT_COLOR", "POINT").data.foreach_set("color", np.array([(*c, 1) for c in cols], "f4").ravel())
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
        me.set_sharp_from_angle(angle=0.74)
        me.materials.append(bpy.data.materials.get(mat) or bpy.data.materials.new(mat))
        ob = bpy.data.objects.new(group + "." + mat, me)
        bpy.context.scene.collection.objects.link(ob)
        mod = ob.modifiers.new("Bevel shading", "WEIGHTED_NORMAL")
        mod.keep_sharp = True
        mod.weight = 80
        out.append(ob)
    return out
