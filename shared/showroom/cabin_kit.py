"""Modelling kit and GLB plumbing for cabin.py. Needs NumPy only; Blender's own Python supplies it."""
import hashlib
import json
import struct
import subprocess
import sys
from math import cos, pi, sin, tau
from pathlib import Path

import numpy as np

from cabin_surfaces import *

HERE = Path(__file__).resolve().parent
BASE = "e04d107:shared/showroom/model.glb"
BASE_SHA = "470468e9"
PIVOT_Y = 0.48  # Chassis_Body_Pivot height; new nodes are its children

raw = subprocess.run(["git", "show", BASE], cwd=HERE, capture_output=True, check=True).stdout
assert hashlib.sha256(raw).hexdigest().startswith(BASE_SHA), "Unexpected base model"
size = struct.unpack_from("<I", raw, 12)[0]
doc = json.loads(raw[20 : 20 + size])
binary = raw[28 + size :]
names = {n["name"]: i for i, n in enumerate(doc["nodes"])}
materials = {m["name"]: i for i, m in enumerate(doc["materials"])}
KIND = {5126: "<f4", 5125: "<u4", 5123: "<u2"}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read(index):
    a = doc["accessors"][index]
    v = doc["bufferViews"][a["bufferView"]]
    return np.frombuffer(binary, KIND[a["componentType"]], a["count"] * WIDTH[a["type"]], v["byteOffset"] + a.get("byteOffset", 0)).reshape(a["count"], -1)


fresh = []  # contents of new buffer views


def view(data, **more):
    doc["bufferViews"].append(dict(buffer=0, fresh=len(fresh), byteLength=len(data), **more))
    fresh.append(data)
    return len(doc["bufferViews"]) - 1


# ---------------------------------------------------------------- new materials
LIGHT_SIZE = 1536  # pixels of the baked light sheet (cabin_light.py): red = open sky, green = screen glow, blue = map lamps


def texture(name):
    kind = "webp" if name == "light" else "jpeg"
    data = (HERE / "textures" / (name + "." + kind.replace("jpeg", "jpg"))).read_bytes()
    doc["images"].append(dict(name="Cabin_" + name, mimeType="image/" + kind, bufferView=view(data)))
    source = dict(source=len(doc["images"]) - 1)
    doc["textures"].append(dict(sampler=0, **(source if kind == "jpeg" else dict(extensions=dict(EXT_texture_webp=source)))))
    return len(doc["textures"]) - 1


def add_materials():
    made = {}

    def use(n):
        if n not in made:
            made[n] = texture(n)
        return made[n]

    for name, (color, metal, rough, base, normal, strength, repeat, _) in SURFACES.items():
        scale = dict(extensions=dict(KHR_texture_transform=dict(scale=[repeat, repeat])))
        m = dict(name=name, pbrMetallicRoughness=dict(baseColorFactor=[*color, 1], metallicFactor=metal, roughnessFactor=rough))
        if base:
            m["pbrMetallicRoughness"]["baseColorTexture"] = dict(index=use(base + "_color"), **scale)
        if normal:
            m["normalTexture"] = dict(index=use(normal + "_normal"), scale=strength, **scale)
        m["occlusionTexture"] = dict(index=use("light"), texCoord=1)
        materials[name] = len(doc["materials"])
        doc["materials"].append(m)
    # Dark tinted glass that reflects the scene's existing environment map
    materials[GLASS] = len(doc["materials"])
    doc["materials"].append(dict(name=GLASS, pbrMetallicRoughness=dict(baseColorFactor=[0.035, 0.040, 0.046, 1], metallicFactor=1, roughnessFactor=0.10)))
    # labels.mjs swaps in the painted sheet
    materials[LABELS] = len(doc["materials"])
    doc["materials"].append(dict(name=LABELS, alphaMode="BLEND", pbrMetallicRoughness=dict(baseColorFactor=[1, 1, 1, 0], metallicFactor=0, roughnessFactor=1)))
    assert doc["samplers"][0].get("wrapS", 10497) == 10497
    doc["extensionsUsed"] = sorted({*doc.get("extensionsUsed", []), "KHR_texture_transform", "EXT_texture_webp"})


add_materials()


BOX = place()


def label(part, name, frame, c=0.0, bend=0.0, turn=0.0):
    """A printed mark: a flat piece just above the surface, or wrapped around the frame's a axis with radius bend."""
    x, y, w, h = BOX[name]
    W, H = (v / 1000 for v in CELLS[name][:2])
    n = 6 if bend else 1
    t = np.linspace(0.5, -0.5, n + 1)
    P, U = [], []
    for v in t:
        for a in (-0.5, 0.5):
            p, q = a * W, v * H
            p, q = p * cos(turn) - q * sin(turn), p * sin(turn) + q * cos(turn)
            P.append(frame(p, bend * sin(q / bend), c - bend * (1 - cos(q / bend))) if bend else frame(p, q, c))
            U.append(((x + (a + 0.5) * w) / SHEET[0], (y + (0.5 - v) * h) / SHEET[1]))
    part.chart(LABELS, P, U, [k for i in range(n) for k in ((2 * i, 2 * i + 2, 2 * i + 1), (2 * i + 1, 2 * i + 2, 2 * i + 3))], frame.c, 80, True)


def append(values, indices=False, unorm=False):
    """New accessor. unorm stores 0..1 as 16-bit fractions."""
    wide = indices and np.max(values) > 65535
    if unorm:
        assert np.min(values) >= 0 and np.max(values) <= 1
        data = np.round(np.asarray(values) * 65535).astype("<u2")
        view(data.tobytes(), target=34962)
        doc["accessors"].append(dict(bufferView=len(doc["bufferViews"]) - 1, componentType=5123, normalized=True, count=len(data), type="VEC%d" % data.shape[1]))
        return len(doc["accessors"]) - 1
    data = np.array(values, dtype=("<u4" if wide else "<u2") if indices else "<f4")
    assert np.isfinite(data).all()
    view(data.tobytes(), target=34963 if indices else 34962)
    data = data.reshape(len(data), -1)
    doc["accessors"].append(dict(bufferView=len(doc["bufferViews"]) - 1, componentType=(5125 if wide else 5123) if indices else 5126, count=len(data),
                                 type="SCALAR" if indices else "VEC%d" % data.shape[1], min=data.min(0).tolist(), max=data.max(0).tolist()))
    return len(doc["accessors"]) - 1


# ---------------------------------------------------------------- small modelling kit
A = np.array


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def catmull(points, n):
    """n samples along a smooth curve through the points (arrays of any shape)."""
    p = np.asarray(points, float)
    p = np.concatenate([[2 * p[0] - p[1]], p, [2 * p[-1] - p[-2]]])
    out = []
    for t in np.linspace(0, len(p) - 3 - 1e-9, n):
        i = int(t)
        u = t - i
        a, b, c, d = p[i : i + 4]
        # Finite-difference tangents limited to the shorter neighbour keep tight corners from overshooting.
        m1, m2 = (c - a) / 2, (d - b) / 2
        length = np.linalg.norm(c - b, axis=-1, keepdims=True)
        m1, m2 = [m * np.minimum(1, 1.2 * length / (np.linalg.norm(m, axis=-1, keepdims=True) + 1e-9)) for m in (m1, m2)]
        out.append((2 * u**3 - 3 * u**2 + 1) * b + (u**3 - 2 * u**2 + u) * m1 + (3 * u**2 - 2 * u**3) * c + (u**3 - u**2) * m2)
    return A(out)


def rounded(poly, radius, seg=4):
    """Closed polygon (counter-clockwise) with filleted corners."""
    poly = [A(p, float) for p in poly]
    radius = radius if hasattr(radius, "__len__") else [radius] * len(poly)
    out = []
    for i, p in enumerate(poly):
        a, b = unit(poly[i - 1] - p), unit(poly[(i + 1) % len(poly)] - p)
        half = np.arccos(np.clip(a @ b, -1, 1)) / 2
        d = radius[i] / np.tan(half)
        c = p + unit(a + b) * radius[i] / sin(half)
        s, e = p + a * d - c, p + b * d - c
        w = np.arccos(np.clip(unit(s) @ unit(e), -1, 1))
        for k in range(seg + 1):
            t = k / seg
            out.append(c + ((sin((1 - t) * w) * s + sin(t * w) * e) / sin(w) if w > 1e-6 else s))
    return A(out)


def rect(w, h, r, seg=4):
    return rounded([(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)], r, seg)


def circle(r, n=32, ry=None):
    t = np.arange(n) / n * tau
    return np.stack([r * np.cos(t), (ry or r) * np.sin(t)], 1)


def inset(o, d):
    """Offset a closed counter-clockwise outline inwards by d."""
    e = np.roll(o, -1, 0) - o
    e = unit(np.where(np.linalg.norm(e, axis=1, keepdims=True) < 1e-9, 1e-9, e))
    n = np.stack([-e[:, 1], e[:, 0]], 1)
    m = unit(n + np.roll(n, 1, 0))
    return o + m * d / np.maximum(0.5, (m * n).sum(1, keepdims=True))


def polar(poly, angles, centre=(0, 0)):
    """Where rays from centre cross a closed polygon."""
    out = []
    P = np.asarray(poly, float) - centre
    for t in angles:
        d = A([cos(t), sin(t)])
        best = 0
        for a, b in zip(P, np.roll(P, -1, 0)):
            m = np.stack([d, a - b], 1)
            if abs(np.linalg.det(m)) > 1e-12:
                r, s = np.linalg.solve(m, a)
                if -1e-9 <= s <= 1 + 1e-9:
                    best = max(best, r)
        out.append(d * best + centre)
    return A(out)


class Frame:
    """Local a = viewer's right, b = up, c = towards the viewer (out of the surface)."""

    def __init__(self, origin, normal, up=(0, 1, 0)):
        self.o, self.c = A(origin, float), unit(normal)
        self.a = unit(np.cross(up, self.c))
        self.b = np.cross(self.c, self.a)

    def __call__(self, a, b, c=0.0):
        a, b, c = np.broadcast_arrays(*(np.asarray(v, float) for v in (a, b, c)))
        return self.o + a[..., None] * self.a + b[..., None] * self.b + c[..., None] * self.c

    def quaternion(self):
        m = np.stack([self.a, self.b, self.c], 1)
        w = np.sqrt(max(0, 1 + m[0, 0] + m[1, 1] + m[2, 2])) / 2
        if w > 1e-4:
            return [(m[2, 1] - m[1, 2]) / (4 * w), (m[0, 2] - m[2, 0]) / (4 * w), (m[1, 0] - m[0, 1]) / (4 * w), w]
        y = np.sqrt(max(0, 1 - m[0, 0] + m[1, 1] - m[2, 2])) / 2
        return [(m[0, 1] + m[1, 0]) / (4 * y), y, (m[1, 2] + m[2, 1]) / (4 * y), (m[0, 2] - m[2, 0]) / (4 * y)]


UV_SCALE = 2.0  # texture units per metre, the same everywhere


class Part:
    """One node: charts are packed side by side so UVs never overlap and keep a real-world scale."""

    def __init__(self, name):
        self.name, self.charts, self.packed = name, [], False

    def chart(self, mat, pos, uv, tris, hint=None, crease=38, unit_uv=False):
        pos, uv, tris = np.asarray(pos, float), np.asarray(uv, float), np.asarray(tris, int)
        area = np.linalg.norm(np.cross(pos[tris[:, 1]] - pos[tris[:, 0]], pos[tris[:, 2]] - pos[tris[:, 0]]), axis=1)
        tris = tris[area > 1e-10]
        if hint is not None:
            n = np.cross(pos[tris[:, 1]] - pos[tris[:, 0]], pos[tris[:, 2]] - pos[tris[:, 0]]).sum(0)
            if n @ A(hint, float) < 0:
                tris = tris[:, ::-1]
        self.charts.append([mat, pos, uv, tris, crease, unit_uv, len(self.charts)])

    def grid(self, mat, P, hint=None, closed=False, crease=38, skip=None):
        """P[row][column] of points; rows run across, columns along."""
        P = np.asarray(P, float)
        if closed:
            P = np.concatenate([P, P[:, :1]], 1)
        r, c = P.shape[:2]
        u = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=1), axis=2).max(0))])
        v = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=2).mean(1))])
        uv = np.stack(np.meshgrid(u, v), 2)
        q = [(i * c + j, i * c + j + 1, (i + 1) * c + j + 1, (i + 1) * c + j) for i in range(r - 1) for j in range(c - 1) if not (skip and skip(i, j))]
        self.chart(mat, P.reshape(-1, 3), uv.reshape(-1, 2), [t for a, b, d, e in q for t in ((a, b, d), (a, d, e))], hint, crease)

    def patch(self, mat, stations, nu, nv, hint, crease=60):
        """Smooth surface through a net of control points, stations[u][v]."""
        rows = A([catmull(s, nv) for s in stations])
        self.grid(mat, catmull(rows, nu).transpose(1, 0, 2), hint, crease=crease)

    def rings(self, mat, frame, profile, cap=True, crease=38, capmat=None, capuv=None):
        """Outlines [(outline, c), ...] listed from behind, towards the viewer, then inwards. The last one is capped."""
        P = A([frame(o[:, 0], o[:, 1], c if np.ndim(c) == 0 else np.asarray(c)) for o, c in profile])
        if len(P) > 1:
            Q = np.concatenate([P, P[:, :1]], 1)
            r, c = Q.shape[:2]
            u = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(Q, axis=1), axis=2).max(0))])
            v = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(Q, axis=0), axis=2).mean(1))])
            uv = np.stack(np.meshgrid(u, v), 2).reshape(-1, 2)
            q = [(i * c + j, i * c + j + 1, (i + 1) * c + j + 1, (i + 1) * c + j) for i in range(r - 1) for j in range(c - 1)]
            self.chart(mat, Q.reshape(-1, 3), uv, [t for a, b, d, e in q for t in ((a, b, d), (a, d, e))], None, crease)
        if cap:
            o = profile[-1][0]
            pts = np.concatenate([P[-1], P[-1].mean(0)[None]])
            flat = np.concatenate([o, o.mean(0)[None]])
            n = len(o)
            tris = [(i, (i + 1) % n, n) for i in range(n)]
            if capuv is not None:
                self.chart(capmat or mat, pts, capuv(flat), tris, None, crease, True)
            else:
                self.chart(capmat or mat, pts, flat * [-1, 1], tris, None, crease)

    def slab(self, mat, frame, outline, depth, bevel=0.0012, back=0.0, cap=True):
        """A raised piece with a rounded front edge."""
        self.rings(mat, frame, [(outline, back), (outline, back + depth - bevel), (inset(outline, bevel * 0.3), back + depth - bevel * 0.3), (inset(outline, bevel), back + depth)], cap, 50)

    def tube(self, mat, path, section, up, closed=False, crease=50, caps=False):
        """Sweep a closed section (points across, up) along a path. section may be a function of 0..1."""
        path = np.asarray(path, float)
        n = len(path)
        t = unit(np.roll(path, -1, 0) - np.roll(path, 1, 0)) if closed else unit(np.gradient(path, axis=0))
        rows = []
        for i in range(n):
            side = unit(np.cross(up[i] if np.ndim(up) == 2 else up, t[i]))
            top = np.cross(t[i], side)
            s = np.asarray(section(i / (n - 1)) if callable(section) else section)
            rows.append(path[i] + s[:, :1] * side + s[:, 1:] * top)
        rows = A(rows + rows[:1] if closed else rows)
        P = np.concatenate([rows, rows[:, :1]], 1)
        mid = P[:-1, :-1] - path[: len(P) - 1, None]
        face = np.cross(P[1:, :-1] - P[:-1, :-1], P[:-1, 1:] - P[:-1, :-1])
        flip = (face * mid).sum() < 0
        self.grid(mat, P[:, ::-1] if flip else P, hint=None, crease=crease)
        # grid() winds rows x columns; make sure it faces outwards
        m, pos, uv, tris, *_ = self.charts[-1]
        fn = np.cross(pos[tris[:, 1]] - pos[tris[:, 0]], pos[tris[:, 2]] - pos[tris[:, 0]])
        near = path[np.minimum(tris[:, 0] // P.shape[1], n - 1)]
        if (fn * (pos[tris].mean(1) - near)).sum() < 0:
            self.charts[-1][3] = tris[:, ::-1]
        if caps:
            for row, d in ((rows[0], -t[0]), (rows[-1], t[-1])):
                q = np.concatenate([row, row.mean(0)[None]])
                k = len(row)
                e1 = unit(row[0] - row.mean(0))
                e2 = np.cross(d, e1)
                self.chart(mat, q, np.stack([(q - row.mean(0)) @ e1, (q - row.mean(0)) @ e2], 1), [(i, (i + 1) % k, k) for i in range(k)], d)

    def dashes(self, mat, path, normal, length=0.0052, pitch=0.0082, width=0.0011, height=0.0007):
        """Stitches: short flat strips just above a surface. At phone size a rounded thread looks the same and costs far more."""
        path = np.asarray(path, float)
        s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
        normal = np.broadcast_to(A(normal, float), path.shape)
        at = lambda x, v: A([np.interp(x, s, v[:, k]) for k in range(3)])
        for x in np.arange(pitch, s[-1] - pitch, pitch):
            a, b, n = at(x - length / 2, path), at(x + length / 2, path), unit(at(x, normal))
            side = unit(np.cross(b - a, n)) * width / 2
            v = [a - side, a + side, b + side, b - side]
            self.chart(mat, A(v) + n * height * 0.6, [(0, 0), (0, width), (length, width), (length, 0)], [(0, 1, 2), (0, 2, 3)], n, 80)

    def seamline(self, mat, path, normal, width=0.0022, height=0.0006):
        """A thin raised line lying on a surface: piping, or the shadow line of a seam."""
        path = np.asarray(path, float)
        n = unit(np.broadcast_to(A(normal, float), path.shape))
        side = unit(np.cross(np.gradient(path, axis=0), n)) * width / 2
        self.grid(mat, [path - side, path + n * height, path + side], n.sum(0), crease=80)

    def port(self, mat, P, rows, cols, frame, hole):
        """Close the gap between a block of cells left out of grid P and an outline in frame."""
        (i0, i1), (j0, j1) = rows, cols
        loop = [P[i0, j] for j in range(j0, j1)] + [P[i, j1] for i in range(i0, i1)] + [P[i1, j] for j in range(j1, j0, -1)] + [P[i, j0] for i in range(i1, i0, -1)]
        loop = A(loop) - frame.o
        flat, c = np.stack([loop @ frame.a, loop @ frame.b], 1), loop @ frame.c
        m = hole.mean(0)
        at = lambda q: np.arctan2(*(q - m).T[::-1])
        # Corners of the block always count; outline points right beside one would only make slivers.
        edge = at(flat)
        ang = np.sort(np.concatenate([edge, [q for q in at(hole) if np.abs(np.angle(np.exp(1j * (edge - q)))).min() > 0.04]]))
        order = np.argsort(at(flat))
        outer = polar(flat, ang, m)
        depth = np.interp(ang, at(flat)[order], c[order], period=tau)
        # Along an edge the depth is linear in position, not in angle, so take it from the edge itself.
        for k, q in enumerate(outer):
            for a, b, ca, cb in zip(flat, np.roll(flat, -1, 0), c, np.roll(c, -1)):
                d = b - a
                t = (q - a) @ d / (d @ d)
                if -1e-6 <= t <= 1 + 1e-6 and np.linalg.norm(a + d * t - q) < 1e-6:
                    depth[k] = ca + (cb - ca) * t
        inner = polar(hole, ang, m)
        halfway = outer * 0.45 + inner * 0.55
        self.grid(mat, [frame(*outer.T, depth), frame(*halfway.T, depth * 0.35), frame(*inner.T, 0.0)], frame.c, closed=True, crease=80)

    def mirrored(self, name):
        """The same shapes on the other side of the car (used for the coarse stand-in)."""
        other = Part(name)
        other.charts = [[c[0], c[1] * [-1, 1, 1], c[2], c[3][:, ::-1], *c[4:]] for c in self.charts]
        return other

    def build(self, parent="Chassis_Body_Pivot", origin=(0, PIVOT_Y, 0)):
        self.pack()
        groups, smooth = {}, {}
        for mat, pos, uv, tris, crease, _, _, *rest in self.charts:
            light = rest[0] if rest else np.zeros((len(uv), 2))
            smooth.setdefault((mat, crease), []).append((pos, np.concatenate([uv, light], 1), tris))
        for (mat, crease), parts in smooth.items():  # charts that touch share normals, so UV seams do not show
            at = np.cumsum([0] + [len(p[0]) for p in parts])
            groups.setdefault(mat, []).append(shade(np.concatenate([p[0] for p in parts]), np.concatenate([p[1] for p in parts]), np.concatenate([p[2] + o for p, o in zip(parts, at)]), crease))
        prims = []
        for mat, parts in groups.items():
            base, P, N, U, I = 0, [], [], [], []
            for p, n, u, i in parts:
                P.append(p), N.append(n), U.append(u), I.append(i + base)
                base += len(p)
            P = np.concatenate(P) - A(origin)
            U = np.concatenate(U)
            attributes = dict(POSITION=append(P), NORMAL=append(np.concatenate(N)), TEXCOORD_0=append(U[:, :2]))
            if mat in SURFACES:
                attributes["TEXCOORD_1"] = append(U[:, 2:], unorm=True)
            prims.append(dict(attributes=attributes, indices=append(np.concatenate(I).ravel(), True), material=materials[mat]))
        doc["meshes"].append(dict(name=self.name, primitives=prims))
        add_node(dict(name=self.name, mesh=len(doc["meshes"]) - 1), parent)
        print("%-26s %6d triangles, %d materials" % (self.name, sum(len(c[3]) for c in self.charts), len(prims)))

    def pack(self):
        """Shelf packing in metres, then one constant scale."""
        if self.packed:
            return
        self.packed = True
        gap = 0.004
        items = [c for c in self.charts if not c[5]]
        for c in items:
            c[2] = c[2] - c[2].min(0)
            if c[2][:, 1].max() > c[2][:, 0].max():
                c[2] = np.stack([c[2][:, 1], c[2][:, 0].max() - c[2][:, 0]], 1)
        width = max([1.6] + [c[2][:, 0].max() + gap for c in items])
        x = y = tall = 0
        for c in sorted(items, key=lambda c: -c[2][:, 1].max()):
            w, h = c[2].max(0) + gap
            if x + w > width:
                x, y, tall = 0, y + tall, 0
            c[2] = (c[2] + [x, y]) * UV_SCALE
            x, tall = x + w, max(tall, h)


def light_sheet(parts):
    """Give every piece its own place in one square sheet for the baked light. parts lists (part, density)."""
    items = []
    for part, density in parts:
        part.pack()
        for c in part.charts:
            if c[0] in SURFACES:
                at = (c[2] - c[2].min(0)) / (1 if c[5] else UV_SCALE)
                items.append((c, at, at.max(0) * density))
    items.sort(key=lambda i: (-round(i[2][1], 6), -round(i[2][0], 6)))
    edge = 2  # clear pixels around each piece; the bake grows its colours into them

    def lay(scale, put=False):
        x = y = tall = 0
        for c, at, size in items:
            w, h = [min(max(2.0, v * scale), LIGHT_SIZE - 2 * edge - 1) for v in size]
            if x + w + 2 * edge > LIGHT_SIZE:
                x, y, tall = 0, y + tall, 0
            if put:
                span = np.maximum(at.max(0), 1e-9)
                c.append((at / span * [w, h] + [x + edge, y + edge]) / LIGHT_SIZE)
            x, tall = x + int(np.ceil(w)) + 2 * edge, max(tall, int(np.ceil(h)) + 2 * edge)
        return y + tall

    low, high = 50.0, 2000.0
    for _ in range(40):
        mid = (low + high) / 2
        low, high = (mid, high) if lay(mid) <= LIGHT_SIZE else (low, mid)
    lay(low, True)
    print("Light sheet: %d pieces, %.1f mm per pixel" % (len(items), 1000 / low))


class Sheet:
    """A grid of points that can be asked for a position and a normal anywhere, in row and column units."""

    def __init__(self, P, out):
        self.P = np.asarray(P, float)
        n = np.cross(np.gradient(self.P, axis=1), np.gradient(self.P, axis=0))
        n = unit(n + 1e-12)
        self.N = n if (n @ A(out, float)).sum() > 0 else -n

    def __call__(self, i, j, lift=0.0):
        i, j = np.broadcast_arrays(np.asarray(i, float), np.asarray(j, float))
        r, c = self.P.shape[:2]
        i, j = np.clip(i, 0, r - 1 - 1e-9), np.clip(j, 0, c - 1 - 1e-9)
        a, b = i.astype(int), j.astype(int)
        s, t = (i - a)[..., None], (j - b)[..., None]
        mix = lambda M: (M[a, b] * (1 - t) + M[a, b + 1] * t) * (1 - s) + (M[a + 1, b] * (1 - t) + M[a + 1, b + 1] * t) * s
        n = unit(mix(self.N))
        return mix(self.P) + n * lift, n

    def at(self, u, v, lift=0.0):
        """The same with row and column given as fractions of the sheet."""
        return self(np.asarray(u, float) * (self.P.shape[0] - 1), np.asarray(v, float) * (self.P.shape[1] - 1), lift)


def shade(pos, uv, tris, crease):
    """Area-weighted normals, split where faces meet at more than the crease angle."""
    key = np.unique(np.round(pos / 2e-5).astype(np.int64), axis=0, return_inverse=True)[1].reshape(-1)
    fn = np.cross(pos[tris[:, 1]] - pos[tris[:, 0]], pos[tris[:, 2]] - pos[tris[:, 0]])
    nn = unit(fn)
    at = {}
    for f, t in enumerate(tris):
        for v in t:
            at.setdefault(key[v], []).append(f)
    limit = cos(crease * pi / 180)
    cache, P, N, U, I = {}, [], [], [], []
    for f, t in enumerate(tris):
        for v in t:
            near = [g for g in at[key[v]] if nn[g] @ nn[f] >= limit]
            n = unit(fn[near].sum(0))
            k = (int(v), *np.round(n, 3))
            if k not in cache:
                cache[k] = len(P)
                P.append(pos[v]), N.append(n), U.append(uv[v])
            I.append(cache[k])
    return A(P), A(N), A(U), A(I).reshape(-1, 3)


def add_node(node, parent):
    doc["nodes"].append(node)
    doc["nodes"][names[parent]].setdefault("children", []).append(len(doc["nodes"]) - 1)
    names[node["name"]] = len(doc["nodes"]) - 1


def anchor(name, frame, c=0.0):
    """An empty the runtime uses to place its live canvas faces; local +Z points at the viewer."""
    add_node(dict(name=name, translation=(frame(0, 0, c) - [0, PIVOT_Y, 0]).tolist(), rotation=[float(v) for v in frame.quaternion()]), "Chassis_Body_Pivot")


def coarse(name, parts, cell, small=0.0):
    """Stand-in with corners merged on a grid; every cell has one shared corner, so no cracks open between materials.
    Pieces shorter than small are left out."""
    charts = [c for p in parts for c in p.charts if np.ptp(c[1], axis=0).max() > small]
    pos = np.concatenate([c[1] for c in charts])
    at = np.cumsum([0] + [len(c[1]) for c in charts])
    cells, key = np.unique(np.round(pos / cell).astype(int), axis=0, return_inverse=True)
    key = key.reshape(-1)
    mean = np.stack([np.bincount(key, pos[:, k]) for k in range(3)], 1) / np.bincount(key)[:, None]
    out, seen = Part(name), set()
    plain = [FAR.get(c[0], c[0]) for c in charts]  # the outside view keeps the materials it always had
    for mat in dict.fromkeys(plain):
        tris = []
        for c, o, name_ in zip(charts, at, plain):
            if name_ == mat:
                for t in key[c[3] + o]:
                    k = tuple(sorted(t))
                    if len(set(k)) == 3 and k not in seen:
                        seen.add(k)
                        tris.append(t)
        if tris:
            used, index = np.unique(A(tris), return_inverse=True)
            out.chart(mat, mean[used], mean[used][:, [0, 2]], index.reshape(-1, 3), None, 60)
    return out


def write(path):
    """Drop everything no node refers to, then write the file. Kept data is copied unchanged."""
    global doc
    root = [n for n in range(len(doc["nodes"]))]
    used = sorted({n["mesh"] for n in doc["nodes"] if "mesh" in n})
    doc["meshes"], mesh = [doc["meshes"][i] for i in used], {m: i for i, m in enumerate(used)}
    for i in root:
        if "mesh" in doc["nodes"][i]:
            doc["nodes"][i]["mesh"] = mesh[doc["nodes"][i]["mesh"]]

    def keep(kind, found, visit):
        ids = sorted(set(found))
        table = {old: new for new, old in enumerate(ids)}
        doc[kind] = [doc[kind][i] for i in ids]
        visit(table)

    prims = [p for m in doc["meshes"] for p in m["primitives"]]
    keep("materials", [p["material"] for p in prims], lambda t: [p.update(material=t[p["material"]]) for p in prims])

    def slots(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if k.endswith("Texture") and isinstance(v, dict):
                    yield v
                yield from slots(v)

    tex = [s for m in doc["materials"] for s in slots(m)]
    keep("textures", [s["index"] for s in tex], lambda t: [s.update(index=t[s["index"]]) for s in tex])
    pictures = [t if "source" in t else t["extensions"]["EXT_texture_webp"] for t in doc["textures"]]
    keep("images", [t["source"] for t in pictures], lambda t: [x.update(source=t[x["source"]]) for x in pictures])
    refs = [(p["attributes"], k) for p in prims for k in p["attributes"]] + [(p, "indices") for p in prims]
    keep("accessors", [o[k] for o, k in refs], lambda t: [o.update({k: t[o[k]]}) for o, k in refs])
    views = doc["accessors"] + doc["images"]
    keep("bufferViews", [o["bufferView"] for o in views], lambda t: [o.update(bufferView=t[o["bufferView"]]) for o in views])
    data = bytearray()
    for v in doc["bufferViews"]:
        data.extend(bytes(-len(data) % 4))
        at = v.get("byteOffset", 0)
        chunk = fresh[v.pop("fresh")] if "fresh" in v else binary[at : at + v["byteLength"]]
        v["byteOffset"] = len(data)
        data.extend(chunk)
    data.extend(bytes(-len(data) % 4))
    doc["buffers"] = [dict(byteLength=len(data))]
    text = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()
    text += b" " * (-len(text) % 4)
    Path(path).write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(data)) + struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(data), b"BIN\0") + data)


def islands(pos, tris):
    """Triangle ids of each connected piece, joined where corners coincide."""
    key = np.unique(np.round(pos / 1e-5).astype(np.int64), axis=0, return_inverse=True)[1].reshape(-1)[tris]
    up = list(range(key.max() + 1))

    def find(x):
        while up[x] != x:
            up[x] = up[up[x]]
            x = up[x]
        return x

    for a, b, c in key:
        up[find(b)] = find(a)
        up[find(c)] = find(a)
    label = A([find(t[0]) for t in key])
    return [np.where(label == v)[0] for v in np.unique(label)]


def drop_nodes(which):
    """Remove nodes with their children and renumber the rest."""
    gone = set()

    def walk(i):
        gone.add(i)
        for c in doc["nodes"][i].get("children", []):
            walk(c)

    for n in which:
        walk(names[n])
    table = {old: new for new, old in enumerate(i for i in range(len(doc["nodes"])) if i not in gone)}
    for owner, k in [(n, "children") for n in doc["nodes"] if "children" in n] + [(s, "nodes") for s in doc["scenes"]]:
        owner[k] = [table[c] for c in owner[k] if c in table]
    doc["nodes"] = [n for i, n in enumerate(doc["nodes"]) if i in table]
    for n in doc["nodes"]:
        if not n.get("children", True):
            del n["children"]
    names.clear()
    names.update({n["name"]: i for i, n in enumerate(doc["nodes"])})


def loft(part, mat, rows, caps=(True, True), crease=38):
    """Closed sections joined in order, faces outwards."""
    P = np.asarray(rows, float)
    n = len(P)
    P = np.concatenate([P, P[:, :1]], 1)
    part.grid(mat, P, crease=crease)
    chart = part.charts[-1]
    pos, tris = chart[1], chart[3]
    mid = P[:, :-1].mean(1)
    fn = np.cross(pos[tris[:, 1]] - pos[tris[:, 0]], pos[tris[:, 2]] - pos[tris[:, 0]])
    if (fn * (pos[tris].mean(1) - mid[tris[:, 0] // P.shape[1]])).sum() < 0:
        chart[3] = tris[:, ::-1]
    for want, row, d in ((caps[0], P[0, :-1], mid[0] - mid[1]), (caps[1], P[-1, :-1], mid[-1] - mid[-2])):
        if not want:
            continue
        k, c = len(row), row.mean(0)
        e1 = unit(row[0] - c)
        e2 = unit(np.cross(d, e1))
        q = np.concatenate([row, c[None]])
        part.chart(mat, q, np.stack([(q - c) @ e1, (q - c) @ e2], 1), [(i, (i + 1) % k, k) for i in range(k)], d, crease)
