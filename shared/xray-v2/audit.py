"""Checks every modelled shell: closed, outward-facing, and touching the assembly. Prints what fails."""

from collections import Counter

from mathutils import Vector
from mathutils.bvhtree import BVHTree

import kit


def audit():
    shells = []
    problems = []
    for (group, mat), items in kit.parts.items():
        for verts, faces, _, _, name in items:
            edges = Counter()
            for f in faces:
                for a, b in zip(f, f[1:] + f[:1]):
                    edges[(a, b)] += 1
            open_ = sum(1 for (a, b), n in edges.items() if n != 1 or edges.get((b, a)) != 1)
            if open_:
                problems.append(f"open or doubled edges: {group}/{name} ({open_})")
            vol = sum(verts[f[0]].dot(verts[f[i]].cross(verts[f[i + 1]])) for f in faces for i in range(1, len(f) - 1))
            if vol <= 0:
                problems.append(f"inside-out: {group}/{name}")
            lo = Vector([min(v[k] for v in verts) for k in range(3)])
            hi = Vector([max(v[k] for v in verts) for k in range(3)])
            shells.append([group, name, BVHTree.FromPolygons(verts, faces), lo, hi, verts])
    n = len(shells)
    link = list(range(n))

    def root(i):
        while link[i] != i:
            link[i] = link[link[i]]
            i = link[i]
        return i

    touch = {}
    for i in range(n):
        for j in range(i):
            a, b = shells[i], shells[j]
            if any(a[3][k] > b[4][k] + 1e-3 or b[3][k] > a[4][k] + 1e-3 for k in range(3)):
                continue
            hit = bool(a[2].overlap(b[2])) or inside(a, b) or inside(b, a)
            if hit:
                link[root(i)] = root(j)
                touch.setdefault(tuple(sorted((a[0], b[0]))), set()).add(tuple(sorted((a[1], b[1]))))
    islands = Counter(root(i) for i in range(n))
    main = islands.most_common(1)[0][0]
    for r, count in islands.items():
        if r != main:
            names = sorted({f"{shells[i][0]}/{shells[i][1]} at {tuple(round(q, 3) for q in shells[i][5][0])}" for i in range(n) if root(i) == r})
            if all(shells[i][0] == "StrutBar" for i in range(n) if root(i) == r):
                continue  # carried by the body, which this model leaves out
            problems.append(f"not connected to the assembly ({count} shells): {', '.join(names[:8])}")
    return shells, problems, touch


def inside(a, b):
    """True if shell a's first vertex is inside closed shell b."""
    return holds(b, a[5][0])


def holds(b, p):
    """True if point p is inside closed shell b."""
    if any(p[k] < b[3][k] or p[k] > b[4][k] for k in range(3)):
        return False
    hits, o, d = 0, p.copy(), Vector((0.5773, 0.5774, 0.5772))
    while hits < 60:
        loc = b[2].ray_cast(o, d)[0]
        if loc is None:
            break
        hits += 1
        o = loc + d * 1e-6
    return hits % 2 == 1


def strip_sealed(shells):
    """After the audit has passed: drop faces that lie wholly inside one neighbouring shell, where no camera can see them."""
    dropped, index = 0, 0
    for items in kit.parts.values():
        for k, (verts, faces, uvs, cols, name) in enumerate(items):
            own = shells[index]
            index += 1
            near = [b for b in shells if b is not own and not any(own[3][a] > b[4][a] or b[3][a] > own[4][a] for a in range(3))]
            within = [{j for j, b in enumerate(near) if holds(b, v)} for v in verts]
            keep = []
            for i, f in enumerate(faces):
                common = set.intersection(*(within[v] for v in f))
                if common:
                    mid = sum((verts[v] for v in f), Vector()) / len(f)
                    probes = [mid, *((verts[a] + verts[b]) / 2 for a, b in zip(f, f[1:] + f[:1]))]
                    if any(all(holds(near[j], p) for p in probes) for j in common):
                        dropped += len(f) - 2
                        continue
                keep.append(i)
            used = sorted({v for i in keep for v in faces[i]})
            remap = {v: i for i, v in enumerate(used)}
            items[k] = ([verts[v] for v in used], [tuple(remap[v] for v in faces[i]) for i in keep], [uvs[i] for i in keep], [cols[v] for v in used], name)
    return dropped
