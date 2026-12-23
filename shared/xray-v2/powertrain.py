"""VR30DDTT, FS6R31A, driveline and exhaust. See README.md for what each source supports and what is simplified."""

from math import cos, pi, radians, sin, tau

from mathutils import Matrix, Vector

from kit import *

CRANK = 0.36
BANK = radians(30)  # 60 degree V6
Z_REAR, Z_FRONT = 0.86, 1.42


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def lin(h):
    return tuple(((c / 255 + 0.055) / 1.055) ** 2.4 for c in bytes.fromhex(h))


# Heat tint, stored as a multiplier over the stainless base colour.
BASE = lin("B59A7A")  # brightest value of every channel, so multipliers stay below 1
STOPS = [lin("6F6A78"), lin("A8896C"), lin("B59A7A"), lin("8C7D70")]


def heat(origin, reach):
    o = Vector(origin)

    def f(p):
        t = (p - o).length / reach * 3
        i = min(2, int(t))
        c = mix(STOPS[i], STOPS[i + 1], t - i) if t < 3 else STOPS[3]
        return tuple(a / b for a, b in zip(c, BASE))

    return f


def bank(side):
    """Matrix from bank space (across, up the bore, z) to car space."""
    return Matrix.Translation((0, CRANK, 0)) @ Matrix.Rotation(-side * BANK, 4, "Z")


def poly_round(points, n=3, r=0.012):
    """Round the corners of a 2D polygon."""
    out = []
    m = len(points)
    for i in range(m):
        p, a, b = (Vector(points[k % m]) for k in (i, i - 1, i + 1))
        d0, d1 = (a - p), (b - p)
        q = min(r, d0.length * 0.45, d1.length * 0.45)
        s, e = p + d0.normalized() * q, p + d1.normalized() * q
        for k in range(n + 1):
            t = k / n
            c = s * (1 - t) ** 2 + p * 2 * t * (1 - t) + e * t * t
            out.append((c.x, c.y))
    return out


def engine():
    G = "Engine"
    length = Z_FRONT - Z_REAR
    mid = (Z_FRONT + Z_REAR) / 2
    # Aluminium block: skirted crankcase with two decks at 60 degrees.
    outline = []
    for side in (1, -1):
        m = bank(side)
        pts = [m @ Vector((side * 0.082, 0.05, 0)), m @ Vector((side * 0.082, 0.2, 0)), m @ Vector((-side * 0.07, 0.2, 0))]
        pts = [(p.x, p.y) for p in pts]
        if side == 1:
            outline += [(0.145, CRANK - 0.075), (0.15, CRANK - 0.01), *pts, (0.012, CRANK + 0.12)]
        else:
            outline += [(-0.012, CRANK + 0.12), *reversed(pts), (-0.15, CRANK - 0.01), (-0.145, CRANK - 0.075)]
    prism(G, "Cast", "block", poly_round(outline, 2, 0.012), Z_REAR, Z_FRONT, 0.005)
    for side in (1, -1):
        m = bank(side)
        r3 = m.to_3x3()
        up, out = r3 @ Vector((0, 1, 0)), r3 @ Vector((side, 0, 0))
        at = lambda x, y, z: m @ Vector((side * x, y, z))
        # Crankcase ribs and bosses on the visible flank.
        for i in range(7):
            z = Z_REAR + 0.05 + i * (length - 0.1) / 6
            box(G, "Cast", "block rib", (side * 0.147, CRANK - 0.03, z), (0.018, 0.085, 0.009), 0)
            box(G, "Cast", "block rib", at(0.083, 0.12, z), (0.016, 0.13, 0.009), 0.003, r3)
        box(G, "Cast", "block rail", (side * 0.147, CRANK - 0.066, mid), (0.022, 0.018, length - 0.01), 0.004)
        box(G, "Cast", "water rail", at(0.084, 0.155, mid), (0.014, 0.022, length - 0.03), 0.005, r3)
        # Cylinder head with the exhaust manifold cast inside it: one collector flange, no runners.
        head = poly_round([(-0.078, 0.196), (0.086, 0.196), (0.104, 0.218), (0.104, 0.262), (0.09, 0.3), (-0.082, 0.3)], 2, 0.01)
        head = [(side * x, y) for x, y in head]
        prism(G, "Cast", "cylinder head", head, Z_REAR + 0.004, Z_FRONT - 0.004, 0.004, m)
        prism(G, "Machined", "head gasket seam", [(side * x, y) for x, y in [(-0.079, 0.1945), (0.0875, 0.1945), (0.0875, 0.1975), (-0.079, 0.1975)]], Z_REAR + 0.002, Z_FRONT - 0.002, 0, m)
        loft(G, "Cast", "integrated manifold collector", [(at(0.075, 0.236, z), a, b, 3) for z, a, b in
             [(1.0, 0.02, 0.016), (1.07, 0.036, 0.024), (1.16, 0.042, 0.03), (1.26, 0.046, 0.034), (1.32, 0.042, 0.032), (1.37, 0.026, 0.02)]], 18, r3 @ Vector((1, 0, 0)), up)
        for i in range(8):
            bolt(G, at(0.0985, 0.285 if i % 2 else 0.222, Z_REAR + 0.045 + i * 0.066), out, 0.005, 0.005)
        # Cam cover, composite, ribbed, with coil wells and perimeter bolts.
        cover = poly_round([(-0.074, 0.296), (0.082, 0.296), (0.082, 0.33), (0.058, 0.352), (-0.056, 0.352), (-0.074, 0.334)], 3, 0.012)
        prism(G, "Composite", "cam cover", [(side * x, y) for x, y in cover], Z_REAR + 0.012, Z_FRONT - 0.012, 0.006, m)
        for i in range(3):
            z = 0.965 + i * 0.165
            cyl(G, "Composite", "coil pack", at(0.004, 0.345, z), at(0.004, 0.362, z), 0.019, 14, 0.003)
        for i in range(4):
            bolt(G, at(0.076, 0.335, Z_REAR + 0.05 + i * 0.115), out, 0.0045, 0.004)
        for i in range(7):
            box(G, "Composite", "cam cover rib", at(0.069, 0.341, Z_REAR + 0.06 + i * 0.062), (0.006, 0.026, 0.006), 0, r3 @ Matrix.Rotation(side * radians(42), 3, "Z"))
        # Motor mount bracket.
        box(G, "Cast", "engine mount bracket", (side * 0.185, CRANK - 0.035, 1.12), (0.085, 0.022, 0.09), 0.006, ("Z", -side * 0.25))
        cyl(G, "Rubber", "engine mount", (side * 0.215, CRANK - 0.105, 1.12), (side * 0.215, CRANK - 0.035, 1.12), 0.036, 18, 0.006)

    # Front timing case: one casting that follows both banks down to the pan.
    face = [(0.13, CRANK - 0.09), (0.152, CRANK - 0.01)]
    for x, y in [(0.092, 0.12), (0.106, 0.215), (0.104, 0.27), (0.084, 0.345), (-0.07, 0.35)]:
        p = bank(1) @ Vector((x, y, 0))
        face.append((p.x, p.y))
    face += [(0.0, CRANK + 0.23)]
    face += [(-x, y) for x, y in reversed(face[:-1])]
    prism(G, "Cast", "front timing case", poly_round(face, 3, 0.02), Z_FRONT - 0.002, Z_FRONT + 0.034, 0.006)
    m = Z_FRONT + 0.033
    # Stiffening ribs fan out from the crank boss.
    for a in (22, 48, 74, 106, 132, 158):
        d = Vector((cos(radians(a)), sin(radians(a)), 0))
        reach = 0.145 if a in (22, 158) else 0.2
        c = Vector((0, CRANK, m)) + d * (reach / 2 + 0.035)
        box(G, "Cast", "timing case rib", c, (reach - 0.03, 0.007, 0.012), 0.002, ("Z", radians(a)), 1)
    lathe(G, "Cast", "crank seal boss", (0, CRANK, m - 0.004), (0, CRANK, 2), [(0, 0.062), (0.012, 0.058), (0.016, 0.05)], 28)
    for side in (1, -1):
        for x in (-0.034, 0.046):
            p = bank(side) @ Vector((side * x, 0.29, 0))
            lathe(G, "Cast", "cam phaser cover", (p.x, p.y, m - 0.004), (p.x, p.y, 2), [(0, 0.034), (0.013, 0.033), (0.017, 0.029), (0.017, 0.016), (0.02, 0.014)], 16)
    n = len(face)
    centre = Vector((0, CRANK + 0.1))
    for i in range(n):
        a, b = Vector(face[i]), Vector(face[(i + 1) % n])
        for t in ((0.5,) if (b - a).length < 0.11 else (0.25, 0.75)):
            p = a.lerp(b, t)
            p += (centre - p).normalized() * 0.012
            bolt(G, (p.x, p.y, m + 0.001), (0, 0, 1), 0.0048, 0.005)

    # Oil pan: cast upper, deeper cast sump behind the crossmember, drain plug, filter.
    loft(G, "Cast", "upper oil pan", [((0, y, mid), a, b, 9) for y, a, b in [(0.287, 0.15, 0.284), (0.262, 0.15, 0.284), (0.256, 0.138, 0.272), (0.226, 0.128, 0.262), (0.222, 0.122, 0.255)]], 36, (1, 0, 0), (0, 0, 1))
    ring_z = [0.89 + i * 0.075 for i in range(7)]
    for side in (1, -1):
        for z in ring_z:
            bolt(G, (side * 0.138, 0.2625, z), (0, -1, 0), 0.0045, 0.004)
        for i in range(6):
            box(G, "Cast", "pan rib", (side * 0.13, 0.244, 0.92 + i * 0.09), (0.012, 0.034, 0.007), 0)
    loft(G, "Cast", "oil sump", [((0, y, 1.07), a, b, 6) for y, a, b in [(0.228, 0.118, 0.165), (0.2, 0.116, 0.162), (0.176, 0.106, 0.15), (0.168, 0.095, 0.138)]], 32, (1, 0, 0), (0, 0, 1))
    for i in range(7):
        box(G, "Cast", "sump cooling rib", (0, 0.168, 0.965 + i * 0.035), (0.15, 0.01, 0.006), 0)
    bolt(G, (0.05, 0.17, 0.935), (0, -1, -0.2), 0.009, 0.007)
    lathe(G, "Composite", "oil filter", (-0.115, 0.235, 1.3), (-0.215, 0.205, 1.3), [(0, 0.03), (0.012, 0.036), (0.07, 0.036), (0.076, 0.033), (0.078, 0.02)], 24)

    # Charge-air plenum in the valley and the two throttle bodies feeding it.
    loft(G, "Cast", "intake plenum", [((0, y, 1.13), a, b, 7) for y, a, b in [(0.545, 0.055, 0.225), (0.66, 0.092, 0.24), (0.7, 0.112, 0.245), (0.765, 0.118, 0.245), (0.775, 0.108, 0.235)]], 32, (1, 0, 0), (0, 0, 1))
    for side in (1, -1):
        lathe(G, "Machined", "throttle body", (side * 0.066, 0.735, 0.9), (side * 0.07, 0.742, 0.83), [(0, 0.036), (0.012, 0.036), (0.013, 0.042), (0.02, 0.042), (0.021, 0.036), (0.052, 0.036), (0.053, 0.032), (0.062, 0.032)], 24)
        box(G, "Composite", "throttle actuator", (side * 0.066, 0.692, 0.868), (0.05, 0.036, 0.036), 0.006)

    # Rear face: flexplate-side seal carrier and coolant outlet, so the back is not a blank slab.
    for side in (1, -1):
        for x, y in ((0.0, 0.25), (0.05, 0.325), (-0.045, 0.325)):
            p = bank(side) @ Vector((side * x, y, 0))
            lathe(G, "Cast", "head rear plug", (p.x, p.y, Z_REAR + 0.016), (p.x, p.y, 0), [(0, 0.024), (0.02, 0.024), (0.024, 0.02), (0.024, 0.01)], 18)
    tube(G, "Cast", "coolant crossover", [(0.12, 0.62, 0.862), (0.06, 0.6, 0.842), (0, 0.595, 0.838), (-0.06, 0.6, 0.842), (-0.12, 0.62, 0.862)], 0.015, 14, 0.02)

    accessories()


def between(x, x0, x1):
    return max(0.0, min(1.0, (x - x0) / (x1 - x0)))


def shell(name, stations, thick=0.005, skirt=0.012):
    """Moulded cover: stations are (z, [(x, y), ...]) top profiles of equal length, closed underneath with turned-down sides."""
    rr = []
    for z, top in stations:
        (xa, ya), (xb, yb) = top[0], top[-1]
        under = [(x + (thick if k == 0 else -thick if k == len(top) - 1 else 0), y - thick) for k, (x, y) in enumerate(top)]
        rr.append([Vector((x, y, z)) for x, y in [(xa, ya - skirt), *top, (xb, yb - skirt)]] + [Vector((x, y, z)) for x, y in [(xb - thick, yb - skirt), *reversed(under), (xa + thick, ya - skirt)]])
    rows("Engine", "Composite", name, rr)


def engine_cover():
    """Two-piece factory cover, shaped from Jay's engine-bay photos: tall V6 section at the back, Nissan section in front of the strut bar."""
    G = "Engine"
    # Rear section. Fractions of the half-width: spine, recessed honeycomb panel, sculpted ridge, falling shoulder.
    rear = lambda t: 0.225 + 0.15 * t ** 0.85
    crown = lambda t: 0.872 + 0.012 * sin(pi * min(1, 0.25 + t * 0.6))
    def section(t):
        w, y = rear(t), crown(t)
        spine = 0.052 + 0.03 * between(t, 0.62, 1)
        half = [(spine, y), (spine + 0.006, y - 0.008), (0.40 * w + 0.022, y - 0.009), (0.40 * w + 0.03, y + 0.001), (0.66 * w, y - 0.001), (0.72 * w, y - 0.009), (0.97 * w, y - 0.017), (w, y - 0.022)]
        return [(-x, h) for x, h in reversed(half)] + half
    n = 9
    shell("engine cover rear", [(0.838, [(x * 0.985, y - 0.012) for x, y in section(0)])] + [(0.85 + 0.345 * k / n, section(k / n)) for k in range(n + 1)])
    # Front section: raised badge block, and a wing each side that drops towards the radiator.
    zf, zb = 1.215, 1.365
    block = lambda y, x: [(-x, y - 0.012), (-x + 0.01, y), (x - 0.01, y), (x, y - 0.012)]
    shell("engine cover badge block", [(zf, block(0.874, 0.1)), (1.35, block(0.87, 0.1)), (zb, block(0.86, 0.095))], skirt=0.01)
    for side in (1, -1):
        st = []
        for k in range(8):
            z = zf + 0.25 * k / 7
            inner = 0.097 + 0.062 * between(z, 1.35, 1.45)
            outer = 0.375 - 0.085 * between(z, 1.24, 1.465) ** 1.3
            y = 0.867 - 0.03 * between(z, 1.26, 1.465) ** 1.5
            mid = inner + (outer - inner) * 0.42
            top = [(inner, y), (inner + 0.012, y - 0.001), (inner + 0.018, y - 0.007), (mid, y - 0.007), (mid + 0.008, y), (outer - 0.02, y - 0.004), (outer, y - 0.012)]
            st.append((z, [(side * x, h) for x, h in (top if side > 0 else reversed(top))]))
        shell("engine cover wing", st, skirt=0.008)
        # Ribbed panels either side of the spine and the badge block.
        for k in range(11):
            t = 0.1 + 0.082 * k
            a, b = 0.062 + 0.03 * between(t, 0.62, 1), 0.40 * rear(t) + 0.02
            box(G, "Composite", "cover panel rib", (side * (a + b) / 2, crown(t) - 0.0075, 0.85 + 0.345 * t), (b - a, 0.006, 0.007), 0)
        for k in range(7):
            z = 1.232 + 0.027 * k
            a = 0.119 + 0.062 * between(z, 1.35, 1.45)
            b = 0.097 + 0.062 * between(z, 1.35, 1.45)
            b += (0.375 - 0.085 * between(z, 1.24, 1.465) ** 1.3 - b) * 0.42
            box(G, "Composite", "cover panel rib", (side * (a + b) / 2, 0.8605 - 0.03 * between(z, 1.26, 1.465) ** 1.5, z), (b - a, 0.006, 0.007), 0)
        # Fasteners and the grommet posts that carry the cover on the plenum.
        bolt(G, (side * 0.115, 0.872, 1.135), (0, 1, 0), 0.009, 0.004)
        bolt(G, (side * 0.17, 0.8585, 1.31), (0, 1, 0), 0.009, 0.004)
        cyl(G, "Rubber", "cover grommet post", (side * 0.055, 0.77, 0.95), (side * 0.055, 0.8745, 0.95), 0.008, 10)
        cyl(G, "Rubber", "cover grommet post", (side * 0.06, 0.77, 1.28), (side * 0.06, 0.868, 1.28), 0.008, 10)
        tube(G, "Rubber", "cover wing grommet", [(side * 0.06, 0.842, 1.28), (side * 0.085, 0.845, 1.28), (side * 0.11, 0.8565, 1.28)], 0.005, 8, 0.02)
    # Oil filler: collar and cap in the car-left wing, as in the photos.
    c = Vector((0.262, 0.862, 1.29))
    ring(G, "Composite", "oil filler collar", c, (0, 1, 0), 0.052, 0.045, 0.01, 28, 0.0015)
    lathe(G, "Rubber", "oil filler cap", c - Vector((0, 0.008, 0)), c + Vector((0, 1, 0)), [(0, 0.03), (0.012, 0.03), (0.014, 0.027), (0.015, 0.012)], 20)
    box(G, "Rubber", "oil filler cap grip", c + Vector((0, 0.01, 0)), (0.05, 0.012, 0.011), 0.002)
    # Badges, raised 2 mm, reading from the nose of the car.
    lettering(G, "V6", (0, 0.8835, 1.098), 0.052, 0.088)
    lettering(G, "TWIN TURBO", (0, 0.8815, 1.158), 0.0125, 0.112)
    c = Vector((0, 0.8705, 1.285))
    ring(G, "Badge", "Nissan emblem ring", c, (0, 1, 0), 0.037, 0.0325, 0.005, 36, 0.001)
    lettering(G, "NISSAN", (0, 0.872, 1.285), 0.0125, 0.074)


def lettering(group, text, centre, height, width):
    """Raised letters lying on a cover, sized by cap height and overall width."""
    import bmesh
    import bpy

    curve = bpy.data.curves.new("text", "FONT")
    curve.body, curve.extrude, curve.resolution_u = text, 0.02, 2
    ob = bpy.data.objects.new("text", curve)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.update()
    mesh = ob.to_mesh()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    ob.to_mesh_clear()
    lo = [min(v.co[k] for v in bm.verts) for k in range(3)]
    hi = [max(v.co[k] for v in bm.verts) for k in range(3)]
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    for v in bm.verts:
        x, y, z = ((v.co[k] - (lo[k] + hi[k]) / 2) / (hi[k] - lo[k]) for k in range(3))
        v.co = (centre[0] + x * width, centre[1] + z * 0.005, centre[2] - y * height)
    from_bmesh(group, "Badge", "lettering " + text, bm)
    bpy.data.objects.remove(ob)
    bpy.data.curves.remove(curve)


def strut_bar():
    """Straight tube between the front strut towers, with the looped three-stud brackets from the photos. It bolts to the body, not the engine."""
    G = "StrutBar"
    tube(G, "Composite", "strut tower bar", [(-0.5, 0.868, 1.2), (-0.44, 0.892, 1.203), (-0.3, 0.899, 1.205), (0.3, 0.899, 1.205), (0.44, 0.892, 1.203), (0.5, 0.868, 1.2)], 0.0115, 14, 0.02)
    for side in (1, -1):
        c = Vector((side * 0.585, 0.838, 1.185))
        loop = [c + Vector((side * x, y, z)) for x, y, z in [(-0.09, 0.024, 0.022), (-0.045, 0.004, 0.05), (0.03, 0, 0.055), (0.056, 0, 0.02), (0.05, 0, -0.045), (0.01, 0, -0.062), (-0.05, 0.004, -0.03), (-0.09, 0.024, 0.006)]]
        path = spline(loop + loop[:1], 0.02)[:-1]
        rr = []
        for k, p in enumerate(path):
            t = (path[(k + 1) % len(path)] - path[k - 1]).normalized()
            s = t.cross(Vector((0, 1, 0))).normalized() * 0.011
            u = Vector((0, 0.004, 0))
            rr.append([p - s - u, p + s - u, p + s + u, p - s + u])
        rows(G, "Composite", "strut bar bracket", rr, caps=False, closed=True)
        lathe(G, "Cast", "strut tower top", (c.x, 0.792, c.z), (c.x, 1, c.z), [(0, 0.078), (0.03, 0.076), (0.038, 0.07), (0.043, 0.055), (0.043, 0.028), (0.034, 0.024)], 30)
        for x, z in ((0.03, 0.04), (0.04, -0.035), (-0.035, -0.012)):
            bolt(G, c + Vector((side * x * 0.98, 0.0, z)), (0, 1, 0), 0.0085, 0.009)


def accessories():
    G = "Accessories"
    z = 1.5
    # (x, y, belt radius, +1 ribbed side / -1 back side) in belt order, clockwise in x-y.
    P = dict(crank=(0, CRANK, 0.076, 1), ac=(-0.236, 0.4, 0.052, 1), idler_r=(-0.142, 0.522, 0.032, 1), pump=(0, 0.566, 0.056, 1),
             idler_l=(0.142, 0.522, 0.032, 1), alt=(0.232, 0.41, 0.029, 1), tens=(0.136, 0.318, 0.034, -1))
    # Damper pulley with ribbed belt track, rubber isolator groove and crank bolt.
    x, y, r, _ = P["crank"]
    lathe(G, "Machined", "crank damper pulley", (x, y, z - 0.034), (x, y, 2),
          [(0, 0.05), (0.01, 0.052), (0.012, r + 0.008), (0.02, r + 0.008), (0.021, r - 0.002), (0.025, r - 0.005), (0.028, r - 0.002), (0.032, r - 0.005), (0.035, r - 0.002), (0.039, r - 0.005), (0.042, r - 0.002),
           (0.043, r + 0.006), (0.05, r + 0.006), (0.051, r - 0.006), (0.044, r - 0.014), (0.044, r - 0.019), (0.05, r - 0.022), (0.048, 0.036), (0.038, 0.03), (0.038, 0.02), (0.045, 0.019), (0.045, 0.01)], 40)
    bolt(G, (x, y, z + 0.011), (0, 0, 1), 0.012, 0.01)
    for i in range(5):
        a = i * tau / 5
        cyl(G, "Rubber", "damper window", (x + 0.045 * cos(a), y + 0.045 * sin(a), z + 0.009), (x + 0.045 * cos(a), y + 0.045 * sin(a), z + 0.016), 0.007, 10, 0.001)

    def pulley(name, key, back, mat="Machined"):
        x, y, r, _ = P[key]
        lathe(G, mat, name, (x, y, z - 0.016), (x, y, 2), [(0, r * 0.45), (0.002, r + 0.004), (0.005, r + 0.004), (0.006, r - 0.002), (0.027, r - 0.002), (0.028, r + 0.004), (0.031, r + 0.004), (0.032, r * 0.82), (0.024, r * 0.74), (0.024, r * 0.4), (0.029, r * 0.36), (0.029, r * 0.2)], 28)
        cyl(G, "Cast", name + " boss", (x, y, back), (x, y, z - 0.012), max(0.012, r * 0.42), 16)
        bolt(G, (x, y, z + 0.012), (0, 0, 1), 0.0065, 0.006)

    pulley("water pump pulley", "pump", 1.45)
    pulley("idler pulley left", "idler_l", 1.45)
    pulley("idler pulley right", "idler_r", 1.45)
    pulley("tensioner pulley", "tens", 1.452, "Composite")
    pulley("alternator pulley", "alt", 1.455)
    pulley("compressor pulley", "ac", 1.455)
    lathe(G, "Cast", "water pump housing", (0, 0.566, 1.44), (0, 0.566, 2), [(0, 0.056), (0.012, 0.056), (0.022, 0.04), (0.03, 0.034)], 28)
    # Spring tensioner arm, pivoted on the timing case.
    box(G, "Cast", "tensioner arm", (0.113, 0.326, 1.468), (0.075, 0.026, 0.016), 0.005, ("Z", -0.36))
    lathe(G, "Cast", "tensioner spring housing", (0.09, 0.335, 1.448), (0.09, 0.335, 2), [(0, 0.03), (0.022, 0.03), (0.026, 0.026)], 24)
    # Alternator: vented cast body, stator band.
    x, y = P["alt"][:2]
    lathe(G, "Cast", "alternator", (x, y, 1.335), (x, y, 2), [(0, 0.035), (0.004, 0.05), (0.02, 0.058), (0.04, 0.06), (0.041, 0.063), (0.075, 0.063), (0.076, 0.06), (0.1, 0.058), (0.115, 0.048), (0.12, 0.03)], 32)
    for i in range(12):
        a = i * tau / 12
        d = Vector((cos(a), sin(a), 0))
        box(G, "Rubber", "alternator vent", Vector((x, y, 1.4405)) + d * 0.0535, (0.012, 0.008, 0.012), 0.001, ("Z", a), 1)
    box(G, "Cast", "alternator bracket", (x - 0.052, y - 0.01, 1.405), (0.08, 0.03, 0.07), 0.006)
    # A/C compressor with mounting ears and hose manifold.
    x, y = P["ac"][:2]
    lathe(G, "Cast", "A/C compressor", (x, y, 1.28), (x, y, 2), [(0, 0.03), (0.005, 0.046), (0.03, 0.05), (0.055, 0.05), (0.056, 0.054), (0.066, 0.054), (0.067, 0.05), (0.11, 0.052), (0.111, 0.057), (0.12, 0.057), (0.121, 0.05), (0.165, 0.05), (0.172, 0.04)], 30)
    for dz in (1.32, 1.41):
        box(G, "Cast", "compressor mount", (x + 0.055, y - 0.006, dz), (0.08, 0.03, 0.024), 0.005)
    box(G, "Cast", "compressor hose block", (x - 0.012, y - 0.052, 1.35), (0.05, 0.026, 0.04), 0.005)
    belt(G, "serpentine belt", list(P.values()), z)


def turbos():
    for side, tag in ((1, "L"), (-1, "R")):
        G = "Turbo_" + tag
        c = Vector((side * 0.375, 0.5, 0))
        X = lambda x, y, z: (c.x + side * x, c.y + y, z)
        # Bolted straight to the head flange: a short cast throat, no external header.
        m = bank(side)
        flange = m @ Vector((side * 0.1, 0.238, 1.25))
        out = (m.to_3x3() @ Vector((side, 0, 0))).normalized()
        up = (m.to_3x3() @ Vector((0, 1, 0))).normalized()
        box(G, "Steel", "turbine flange", flange + out * 0.006, (0.014, 0.074, 0.092), 0.004, m.to_3x3())
        for a in (-1, 1):
            for b in (-1, 1):
                bolt(G, flange + out * 0.013 + up * a * 0.028 + Vector((0, 0, b * 0.037)), out, 0.0055, 0.006)
        inlet = flange + out * 0.008
        loft_pts = [inlet, inlet + out * 0.03 + Vector((side * 0.004, 0, 0)), Vector(X(-0.052, -0.026, 1.25)), Vector(X(-0.03, -0.04, 1.25))]
        tube(G, "Cast", "turbine throat", loft_pts, 0.027, 18, 0.01)
        # Volutes: spiral housings whose section shrinks round the wheel.
        def volute(mat, name, z, R, r0, r1, start, tail, width=0.036):
            path, rad = [], []
            steps = 18
            for i in range(steps + 1):
                t = i / steps
                a = start - side * t * tau * 0.96
                q = r0 + (r1 - r0) * t
                path.append(Vector((c.x + (R + q * 0.35) * cos(a), c.y + (R + q * 0.35) * sin(a), z)))
                rad.append(q)
            lead = (path[0] - path[1]).normalized()
            pre = [path[0] + lead * tail * k / 4 for k in (4, 3, 2, 1)]
            if tail:
                path, rad = pre + path, [rad[0]] * 4 + rad
            tube(G, mat, name, path, 0, 14, raw=True, radius=lambda t, d, it=iter(rad): next(it))
            lathe(G, mat, name + " hub", (c.x, c.y, z - width / 2), (c.x, c.y, 9), [(0, R * 0.72), (0.004, R * 0.98), (width - 0.004, R * 0.98), (width, R * 0.72)], 28)
            return pre[0], lead

        volute("Cast", "turbine housing", 1.25, 0.036, 0.024, 0.01, -pi / 2 if side > 0 else -pi / 2, 0.0)
        tip, lead = volute("Machined", "compressor housing", 1.375, 0.04, 0.022, 0.008, 0 if side > 0 else pi, 0.05)
        # Centre housing between the wheels with oil and water ports.
        lathe(G, "Cast", "centre housing", X(0, 0, 1.262), X(0, 0, 9), [(0, 0.032), (0.008, 0.032), (0.012, 0.024), (0.07, 0.024), (0.075, 0.034), (0.085, 0.044), (0.1, 0.044)], 24)
        tube(G, "Steel", "oil feed pipe", [X(-0.002, 0.022, 1.3), X(-0.004, 0.05, 1.3), X(-0.04, 0.07, 1.29), X(-0.085, 0.062, 1.28), X(-0.112, 0.045, 1.275)], 0.0042, 8, 0.012)
        tube(G, "Steel", "oil return pipe", [X(0, -0.02, 1.312), X(0, -0.06, 1.312), X(-0.03, -0.12, 1.305), X(-0.1, -0.17, 1.29), X(-0.19, -0.185, 1.28), X(-0.235, -0.18, 1.275)], 0.0085, 10, 0.018)
        tube(G, "Rubber", "turbo water hose", [X(0.018, 0.012, 1.325), X(0.035, 0.05, 1.325), X(0.0, 0.085, 1.3), X(-0.07, 0.085, 1.22), X(-0.12, 0.07, 1.17), X(-0.15, 0.052, 1.14)], 0.0075, 10, 0.016)
        # Compressor cover and inlet snout (duct seats over it).
        lathe(G, "Machined", "compressor cover", X(0, 0, 1.385), X(0, 0, 9), [(0, 0.05), (0.01, 0.05), (0.018, 0.041), (0.024, 0.037), (0.05, 0.036), (0.052, 0.039), (0.058, 0.039), (0.06, 0.036), (0.06, 0.03), (0.03, 0.028), (0.026, 0.01)], 28)
        for i in range(6):
            a = i * tau / 6 + 0.3
            bolt(G, X(0.0455 * cos(a), 0.0455 * sin(a), 1.394), (0, 0, 1), 0.0035, 0.004)
        # Discharge elbow: compressor outlet up into the charge pipe.
        flow = [tip - lead * 0.012, tip + lead * 0.02, Vector((side * 0.392, 0.655, 1.383)), Vector((side * 0.345, 0.703, 1.385)), Vector((side * 0.285, 0.712, 1.365)), Vector((side * 0.25, 0.732, 1.335)), Vector((side * 0.243, 0.765, 1.32))]
        path = tube("Cooler_" + tag, "Rubber", "charge pipe", flow, 0.0235, 18, 0.012, radius=lambda t, d: 0.0255 if t < 0.12 or t > 0.93 else 0.0235)
        clamp("Cooler_" + tag, path[1], path[2] - path[0], 0.0255)
        clamp("Cooler_" + tag, path[-5], path[-4] - path[-6], 0.0245)
        # Electronic wastegate: motor body, bracket, rod and lever on the turbine housing.
        box(G, "Composite", "wastegate actuator", X(0.074, 0.024, 1.335), (0.044, 0.066, 0.056), 0.008)
        cyl(G, "Machined", "wastegate motor cap", X(0.09, 0.032, 1.335), X(0.105, 0.032, 1.335), 0.021, 20, 0.003)
        box(G, "Steel", "wastegate bracket", X(0.05, 0.0, 1.348), (0.05, 0.03, 0.006), 0.001)
        tube(G, "Steel", "wastegate rod", [X(0.068, 0.0, 1.312), X(0.066, -0.012, 1.28), X(0.062, -0.02, 1.215)], 0.0032, 8, 0.02)
        box(G, "Steel", "wastegate lever", X(0.055, -0.012, 1.214), (0.012, 0.03, 0.006), 0.0015)
        cyl(G, "Steel", "wastegate spindle", X(0.036, 0.0, 1.214), X(0.064, 0.0, 1.214), 0.006, 12, 0.001)
        # Turbine outlet and the stamped shield that wraps the top and outside of the hot housing.
        lathe(G, "Cast", "turbine outlet", X(0, 0, 1.236), X(0, -0.05, 1.05), [(0, 0.034), (0.03, 0.034), (0.034, 0.042), (0.046, 0.042), (0.047, 0.034)], 26)
        shield(G, side, c)
        exhaust_leg(side, tag, c)


def shield(G, side, c):
    """Folded sheet over the turbine: an open arc with real thickness, stood off the housing and tabbed to it."""
    rings_ = []
    a0, a1 = radians(-52), radians(158)
    prof = [(1.172, 0.058), (1.18, 0.07), (1.205, 0.076), (1.262, 0.076), (1.283, 0.071), (1.292, 0.06)]
    n = 22
    for i in range(n + 1):
        a = a0 + (a1 - a0) * i / n
        d = Vector((side * cos(a), sin(a), 0))
        edge = 0.004 if i in (0, n) else 0
        outer = [Vector((c.x, c.y, z)) + d * (r + edge) for z, r in prof]
        inner = [Vector((c.x, c.y, z)) + d * (r + edge - 0.0018) for z, r in reversed(prof)]
        rings_.append(outer + inner)
    rows(G, "Shield", "turbine heat shield", rings_)
    for a in (-30, 50, 130):
        d = Vector((side * cos(radians(a)), sin(radians(a)), 0))
        cyl(G, "Steel", "shield standoff", Vector((c.x, c.y, 1.235)) + d * 0.05, Vector((c.x, c.y, 1.235)) + d * 0.0765, 0.006, 10, 0.001)
        bolt(G, Vector((c.x, c.y, 1.235)) + d * 0.0755, d, 0.0055, 0.005)


# Y-pipe merge and the single mid-pipe sit on the passenger side of the carbon shaft.
MERGE = Vector((-0.1, 0.186, -0.07))


def exhaust_leg(side, tag, c):
    G = "Exhaust"
    tint = heat((c.x, c.y - 0.012, 1.19), 0.62)
    top = Vector((c.x, c.y - 0.0125, 1.19))
    fl = Vector((c.x, c.y - 0.0185, 1.176))
    axis = Vector((0, -0.05, -0.186)).normalized()
    ring(G, "Steel", "downpipe V-band", fl + axis * -0.012, axis, 0.047, 0.033, 0.014, 28)
    # Primary catalyst close to the turbo, then the secondary catalyst before the Y-pipe.
    a = fl - axis * 0.016
    b = Vector((side * 0.352, 0.375, 1.0))
    tube(G, "Stainless", "downpipe neck", [a, a + axis * 0.03, Vector((side * 0.372, 0.442, 1.105)), Vector((side * 0.368, 0.425, 1.075))], 0.033, 20, 0.012, colour=tint)
    d = (Vector((side * 0.318, 0.31, 0.9)) - Vector((side * 0.369, 0.43, 1.082))).normalized()
    s = Vector((side * 0.369, 0.43, 1.082))
    lathe(G, "Stainless", "primary catalyst", s, s + d, [(0, 0.032), (0.006, 0.036), (0.03, 0.054), (0.036, 0.0565), (0.045, 0.0545), (0.13, 0.0545), (0.139, 0.0565), (0.145, 0.054), (0.17, 0.036), (0.176, 0.031)], 30, tint)
    e = s + d * 0.172
    # Shield half-shell over the catalyst, on three standoffs.
    u, w = frame(d)
    outer_dir = Vector((side, 0.25, 0))
    outer_dir = (outer_dir - d * outer_dir.dot(d)).normalized()
    across = d.cross(outer_dir)
    rr = []
    for i in range(17):
        ang = radians(-80 + 160 * i / 16)
        q = outer_dir * cos(ang) + across * sin(ang)
        prof = [(0.03, 0.06), (0.036, 0.0655), (0.085, 0.067), (0.136, 0.0655), (0.142, 0.06)]
        rr.append([s + d * z + q * r for z, r in prof] + [s + d * z + q * (r - 0.0016) for z, r in reversed(prof)])
    rows(G, "Shield", "catalyst heat shield", rr)
    for z, ang in ((0.05, -45), (0.12, 0), (0.05, 45)):
        q = outer_dir * cos(radians(ang)) + across * sin(radians(ang))
        cyl(G, "Steel", "catalyst shield stud", s + d * z + q * 0.052, s + d * z + q * 0.067, 0.005, 10, 0.001)
        bolt(G, s + d * z + q * 0.0665, q, 0.005, 0.004)
    cyl(G, "Steel", "oxygen sensor boss", s + d * 0.018 - across * 0.038, s + d * 0.018 - across * 0.056, 0.009, 12, 0.001)
    cyl(G, "Machined", "oxygen sensor", s + d * 0.018 - across * 0.054, s + d * 0.018 - across * 0.09, 0.0065, 12, 0.001)
    tube(G, "Rubber", "oxygen sensor lead", [s + d * 0.018 - across * 0.088, s + d * 0.018 - across * 0.11, s + d * 0.05 - across * 0.118 + Vector((-side * 0.03, 0.02, 0)), Vector((side * 0.2, 0.36, 0.95 if side > 0 else 0.955))], 0.0028, 6, 0.02)
    # Pipe to the flex bellows and secondary catalyst.
    g = Vector((side * 0.252, 0.212, 0.7))
    run = tube(G, "Stainless", "converter pipe", [e - d * 0.006, e + d * 0.03, Vector((side * 0.29, 0.25, 0.83)), Vector((side * 0.262, 0.216, 0.76)), g], 0.0305, 20, 0.016, colour=tint)
    h = Vector((side * 0.236, 0.2, 0.6))
    bellows(G, "Stainless", "flex bellows", [g + (g - h) * 0.05, g.lerp(h, 0.5), h], 0.039, 0.006, 0.0125, 18, 0.008)
    for q in (g, h):
        ring(G, "Steel", "bellows collar", q, h - g, 0.0415, 0.03, 0.012, 24, 0)
    k = (Vector((side * 0.205, 0.19, 0.38)) - h).normalized()
    lathe(G, "Stainless", "secondary catalyst", h - k * 0.004, h + k, [(0, 0.03), (0.01, 0.034), (0.035, 0.05), (0.04, 0.052), (0.15, 0.052), (0.155, 0.05), (0.18, 0.034), (0.19, 0.031), (0.225, 0.031)], 28, heat(h, 0.4))
    j = h + k * 0.222
    for off in (-0.0045, 0.0045):
        loft(G, "Steel", "Y-pipe flange", [(j + k * (off + s2 * 0.004), 0.056, 0.037, 2.4) for s2 in (-1, 1)], 24)
    for sx in (-1, 1):
        cyl(G, "Steel", "flange stud", j + Vector((sx * 0.045, 0, 0)) - k * 0.02, j + Vector((sx * 0.045, 0, 0)) + k * 0.018, 0.0045, 8, 0.0008)
        bolt(G, j + Vector((sx * 0.045, 0, 0)) + k * 0.0085, k, 0.006, 0.006)
    legs = [j - k * 0.002, j + k * 0.03, Vector((side * 0.185 - 0.01, 0.187, 0.25)), MERGE + Vector((side * 0.062, 0.0, 0.16)), MERGE + Vector((side * 0.031, 0, 0.055)), MERGE + Vector((side * 0.018, 0, -0.0))]
    tube(G, "Stainless", "Y-pipe leg " + tag, legs, 0.0305, 20, 0.018, colour=heat(j, 0.7))


def exhaust():
    G = "Exhaust"
    weld = heat(MERGE, 0.5)
    # Two legs into one: oval collector that necks down to the single mid-pipe.
    loft(G, "Stainless", "Y-pipe collector", [(MERGE + Vector((0, 0, z)), a, b, 2.2) for z, a, b in [(0.066, 0.063, 0.031), (0.058, 0.0665, 0.0345), (0.03, 0.062, 0.0345), (-0.02, 0.049, 0.0345), (-0.06, 0.038, 0.034), (-0.075, 0.0345, 0.0335)]], 30, colour=weld)
    a = MERGE + Vector((0, 0, -0.07))
    tube(G, "Stainless", "mid pipe front", [a, a + Vector((0, 0, -0.06)), Vector((-0.106, 0.186, -0.25)), Vector((-0.108, 0.187, -0.36))], 0.0325, 22, 0.02, colour=weld)
    j = Vector((-0.106, 0.186, -0.235))
    for z in (-0.0045, 0.0045):
        loft(G, "Steel", "mid pipe flange", [(j + Vector((0, 0, z + q)), 0.058, 0.04, 2.4) for q in (-0.004, 0.004)], 24)
    for sx in (-1, 1):
        cyl(G, "Steel", "flange stud", j + Vector((sx * 0.047, 0, 0.018)), j + Vector((sx * 0.047, 0, -0.02)), 0.0045, 8, 0.0008)
        bolt(G, j + Vector((sx * 0.047, 0, -0.0085)), (0, 0, -1), 0.006, 0.006)
    # Single centre resonator beside the driveshaft tunnel.
    loft(G, "Stainless", "centre resonator", [(Vector((-0.112, 0.188, z)), a, b, e) for z, a, b, e in
         [(-0.345, 0.033, 0.033, 2), (-0.36, 0.05, 0.043, 2.2), (-0.375, 0.071, 0.052, 2.6), (-0.38, 0.0735, 0.054, 2.6), (-0.388, 0.071, 0.052, 2.6), (-0.76, 0.071, 0.052, 2.6), (-0.768, 0.0735, 0.054, 2.6), (-0.773, 0.071, 0.052, 2.6), (-0.79, 0.05, 0.043, 2.2), (-0.805, 0.033, 0.033, 2)]], 32)
    rear = [(-0.112, 0.188, -0.795), (-0.116, 0.188, -0.86), (-0.15, 0.182, -1.0), (-0.21, 0.176, -1.15), (-0.225, 0.176, -1.32), (-0.19, 0.19, -1.47), (-0.13, 0.225, -1.56), (-0.1, 0.25, -1.64), (-0.1, 0.262, -1.7)]
    tube(G, "Stainless", "mid pipe rear", rear, 0.0325, 22, 0.022)
    j = Vector((-0.1, 0.2545, -1.655))
    ax = Vector((0, 0.012, -0.06)).normalized()
    ring(G, "Steel", "muffler inlet flange", j, ax, 0.05, 0.031, 0.016, 28)
    for sx in (-1, 1):
        bolt(G, j + Vector((sx * 0.041, 0, 0)) - ax * 0.0075, -ax, 0.0055, 0.005)
    # Transverse muffler: one shell across the car, inlet off-centre, one outlet each end.
    c = Vector((0, 0.268, -1.775))
    X, Y, Z = (0, 0, 1), (0, 1, 0), Vector((1, 0, 0))
    loft(G, "Stainless", "rear muffler", [(c + Z * x, a, b, 3) for x, a, b in
         [(-0.43, 0.06, 0.05), (-0.427, 0.087, 0.075), (-0.42, 0.0935, 0.081), (-0.412, 0.0935, 0.081), (-0.408, 0.09, 0.078), (-0.15, 0.09, 0.078), (-0.146, 0.0925, 0.0805), (-0.138, 0.0925, 0.0805), (-0.134, 0.09, 0.078),
          (0.134, 0.09, 0.078), (0.138, 0.0925, 0.0805), (0.146, 0.0925, 0.0805), (0.15, 0.09, 0.078), (0.408, 0.09, 0.078), (0.412, 0.0935, 0.081), (0.42, 0.0935, 0.081), (0.427, 0.087, 0.075), (0.43, 0.06, 0.05)]], 36, X, Y)
    for side in (1, -1):
        p = [(side * 0.34, 0.275, -1.85), (side * 0.35, 0.28, -1.9), (side * 0.375, 0.292, -1.95), (side * 0.38, 0.295, -2.01)]
        tube(G, "Stainless", "tailpipe", p, 0.031, 20, 0.014)
        # Rolled tip: open end, inner wall, lip.
        t = Vector((side * 0.38, 0.295, -1.985))
        lathe(G, "Machined", "exhaust tip", t, t + Vector((0, 0, -1)), [(0, 0.033), (0.004, 0.04), (0.02, 0.047), (0.135, 0.0495), (0.142, 0.051), (0.148, 0.0495), (0.148, 0.046), (0.14, 0.0445), (0.03, 0.043), (0.028, 0.02)], 40, fine=True)
        # Hangers into rubber isolators.
        h = Vector((side * 0.3, 0.34, -1.775))
        tube(G, "Steel", "muffler hanger", [h, h + Vector((0, 0.03, 0)), h + Vector((side * 0.02, 0.055, 0.01)), h + Vector((side * 0.06, 0.06, 0.012))], 0.0055, 8, 0.015)
        box(G, "Rubber", "hanger isolator", h + Vector((side * 0.06, 0.075, 0.012)), (0.022, 0.05, 0.032), 0.007)
    tube(G, "Steel", "mid pipe hanger", [(-0.135, 0.205, -0.83), (-0.165, 0.222, -0.83), (-0.195, 0.232, -0.83)], 0.0055, 8, 0.015)
    tube(G, "Steel", "mid pipe hanger seat", [(-0.114, 0.2, -0.83), (-0.137, 0.206, -0.83)], 0.0055, 8, 0.015)
    box(G, "Rubber", "hanger isolator", (-0.2, 0.245, -0.83), (0.022, 0.05, 0.032), 0.007)


def intake():
    for side, tag in ((1, "L"), (-1, "R")):
        G = "AirBox_" + tag
        c = Vector((side * 0.512, 0.58, 1.71))
        # Two-piece airbox: lower tray, upper lid, clip line, stiffening ribs, front snorkel.
        loft(G, "Composite", "airbox tray", [((c.x, y, c.z), a, b, 7) for y, a, b in [(0.478, 0.082, 0.084), (0.484, 0.094, 0.096), (0.57, 0.108, 0.108), (0.576, 0.108, 0.108)]], 36, (1, 0, 0), (0, 0, 1))
        loft(G, "Composite", "airbox seam", [((c.x, y, c.z), 0.115, 0.115, 7) for y in (0.572, 0.585)], 36, (1, 0, 0), (0, 0, 1))
        loft(G, "Composite", "airbox lid", [((c.x, y, c.z), a, b, 7) for y, a, b in [(0.58, 0.108, 0.108), (0.65, 0.102, 0.102), (0.668, 0.096, 0.096), (0.674, 0.086, 0.086)]], 36, (1, 0, 0), (0, 0, 1))
        for i in range(7):
            box(G, "Composite", "lid rib", (c.x, 0.674, c.z - 0.066 + i * 0.022), (0.16, 0.009, 0.007), 0)
        for i in range(5):
            o = -0.07 + i * 0.035
            for k in (1, -1):
                box(G, "Composite", "tray rib", (c.x + k * 0.104, 0.53, c.z + o), (0.012, 0.075, 0.006), 0)
                if k > 0 or abs(o) > 0.05:
                    box(G, "Composite", "tray rib", (c.x + o, 0.53, c.z + k * 0.104), (0.006, 0.075, 0.012), 0)
        for k in (-0.06, 0.06):
            box(G, "Steel", "airbox clip", (c.x + side * 0.114, 0.578, c.z + k), (0.007, 0.04, 0.018), 0)
            box(G, "Steel", "airbox clip", (c.x + k, 0.578, c.z + 0.114), (0.018, 0.04, 0.007), 0)
        loft(G, "Composite", "intake snorkel", [((c.x - side * q, 0.625, z), a, 0.024, 5) for q, z, a in [(0.0, 1.8, 0.05), (0.004, 1.835, 0.056), (0.02, 1.87, 0.062), (0.03, 1.9, 0.066)]], 24)
        # Outlet with the MAF housing, then the corrugated duct to the compressor.
        o = Vector((side * 0.5, 0.585, 1.61))
        lathe(G, "Composite", "MAF housing", o, o + Vector((0, 0, -1)), [(0, 0.05), (0.012, 0.048), (0.016, 0.04), (0.062, 0.04), (0.064, 0.037)], 26)
        box(G, "Composite", "MAF sensor", o + Vector((0, 0.045, -0.036)), (0.024, 0.026, 0.03), 0.004)
        ends = [o + Vector((0, 0, -0.045)), o + Vector((0, -0.002, -0.075)), Vector((side * 0.452, 0.553, 1.494)), Vector((side * 0.398, 0.514, 1.463)), Vector((side * 0.375, 0.5, 1.425))]
        bellows(G, "Rubber", "intake duct", ends, 0.0425, 0.006, 0.0145, 22, 0.016)
        clamp(G, o + Vector((0, 0, -0.052)), (0, 0, 1), 0.0425)
        clamp(G, Vector((side * 0.3755, 0.5, 1.434)), (0, 0.1, 1), 0.0425)


HX = 0.34  # centre height of the front heat exchanger


def coolers():
    for side, tag in ((1, "L"), (-1, "R")):
        G = "Cooler_" + tag
        x = side * 0.236
        y = 0.792
        # Tube-and-fin aluminium core between crimped composite end tanks.
        box(G, "Core", "cooler core", (x, y, 1.135), (0.146, 0.078, 0.262), 0.002)
        for k in (1, -1):
            box(G, "Machined", "core side plate", (x, y + k * 0.0395, 1.135), (0.15, 0.004, 0.268), 0.0012)
        for i in range(16):
            box(G, "Machined", "core tube", (x, y, 1.014 + i * 0.0161), (0.1495, 0.07, 0.003), 0)
        for k, z in ((1, 1.268), (-1, 1.002)):
            box(G, "Machined", "crimp rail", (x, y, z), (0.158, 0.09, 0.011), 0.003)
            for i in range(9):
                box(G, "Machined", "crimp tab", (x - 0.066 + i * 0.0165, y + 0.045, z + k * 0.004), (0.009, 0.005, 0.012), 0)
            zs = [(0.0, 0.074, 0.041, 6), (0.018, 0.072, 0.04, 5), (0.048, 0.058, 0.036, 4), (0.064, 0.046, 0.03, 3.4), (0.069, 0.036, 0.022, 3)]
            loft(G, "Composite", "end tank", [((x, y, z + k * (0.004 + d)), a, b, e) for d, a, b, e in zs], 28)
            for i in range(4):
                box(G, "Composite", "tank rib", (x - side * 0.0 + (-0.042 + i * 0.028), y + 0.0375, z + k * 0.028), (0.0045, 0.009, 0.042), 0)
        # Charge inlet from below (Z1 step 72), charge outlet to the throttle body at the rear.
        cyl(G, "Composite", "charge inlet neck", (side * 0.243, 0.738, 1.32), (side * 0.243, 0.78, 1.318), 0.021, 20)
        out = [(side * 0.228, 0.79, 0.945), (side * 0.215, 0.788, 0.905), (side * 0.172, 0.772, 0.842), (side * 0.11, 0.75, 0.812), (side * 0.073, 0.744, 0.822), (side * 0.0695, 0.7415, 0.852)]
        path = tube(G, "Rubber", "throttle coupler", out, 0.036, 22, 0.012, radius=lambda t, d: 0.0315 + 0.0065 * min(1, t * 1.3))
        clamp(G, path[1], path[2] - path[0], 0.0325)
        clamp(G, path[-2], path[-1] - path[-3], 0.038)
        box(G, "Composite", "boost sensor", (x + side * 0.03, y + 0.043, 0.965), (0.024, 0.02, 0.03), 0.004)
        # Brackets to the cam cover: two above, two below in the service instructions, shown as feet.
        for z in (1.05, 1.22):
            box(G, "Steel", "cooler bracket", (side * 0.236, 0.7, z), (0.03, 0.11, 0.004), 0.001)
            box(G, "Steel", "cooler bracket foot", (side * 0.236, 0.7535, z + 0.008), (0.03, 0.004, 0.02), 0.001)
        # Low-temperature water circuit: heat exchanger tank -> cooler front, cooler -> pump return.
        w = side * 0.2
        cyl(G, "Composite", "water inlet", (w, 0.797, 1.325), (w, 0.8, 1.36), 0.0115, 14)
        feed = [(w, 0.8, 1.345), (w, 0.801, 1.38), (side * 0.215, 0.79, 1.47), (side * 0.29, 0.72, 1.6), (side * 0.34, 0.58, 1.74), (side * 0.352, 0.455, 1.835), (side * 0.352, HX + 0.08, 1.892)]
        path = tube(G, "Rubber", "charge coolant feed", feed, 0.0135, 12, 0.026)
        clamp(G, path[1], path[2] - path[0], 0.0135)
        clamp(G, path[-2], path[-1] - path[-2], 0.0135)
        cyl(G, "Composite", "water outlet", (side * 0.285, 0.79, 1.3), (side * 0.325, 0.79, 1.305), 0.0115, 14)
        back = [(side * 0.312, 0.79, 1.3035), (side * 0.34, 0.788, 1.31), (side * 0.352, 0.765, 1.4), (side * 0.345, 0.66, 1.56), (side * 0.29, 0.5, 1.66), (side * 0.225, 0.385, 1.725)]
        path = tube(G, "Rubber", "charge coolant return", back, 0.0135, 12, 0.026)
        clamp(G, path[1], path[2] - path[0], 0.0135)
        # Electric pump, one per side (the 400 hp engine carries two), then on to the exchanger.
        p = Vector((side * 0.215, 0.355, 1.742))
        lathe(G, "Composite", "charge coolant pump", p + Vector((0, 0.045, -0.012)), p + Vector((0, -0.5, 0.12)), [(0, 0.012), (0.012, 0.014), (0.016, 0.03), (0.04, 0.031), (0.044, 0.026), (0.092, 0.026), (0.096, 0.02)], 22)
        clamp(G, path[-2], path[-1] - path[-2], 0.0135)
        tube(G, "Rubber", "pump outlet hose", [(side * 0.235, 0.365, 1.752), (side * 0.27, 0.345, 1.765), (side * 0.33, 0.29, 1.83), (side * 0.352, HX - 0.073, 1.892)], 0.0125, 12, 0.02)

    G = "HeatExchanger"
    # Thin and wide: finned core, tubes, end tanks, mounting tabs.
    box(G, "Core", "heat exchanger core", (0, HX, 1.91), (0.66, 0.2, 0.024), 0.001)
    for i in range(14):
        box(G, "Machined", "exchanger tube", (0, HX - 0.091 + i * 0.014, 1.91), (0.664, 0.0028, 0.027), 0)
    for k in (1, -1):
        box(G, "Machined", "exchanger rail", (0, HX + k * 0.103, 1.91), (0.68, 0.01, 0.032), 0.002)
        loft(G, "Machined", "exchanger end tank", [((k * 0.348, y, 1.91), a, b, 4) for y, a, b in [(HX - 0.109, 0.016, 0.014), (HX - 0.104, 0.022, 0.019), (HX + 0.104, 0.022, 0.019), (HX + 0.109, 0.016, 0.014)]], 20, (1, 0, 0), (0, 0, 1))
        for y in (HX - 0.073, HX + 0.08):
            cyl(G, "Machined", "exchanger port", (k * 0.352, y, 1.9), (k * 0.352, y, 1.872), 0.0115, 14)
        for y in (HX - 0.085, HX + 0.085):
            box(G, "Steel", "exchanger tab", (k * 0.378, y, 1.91), (0.03, 0.026, 0.004), 0.001)
            bolt(G, (k * 0.383, y, 1.9125), (0, 0, 1), 0.005, 0.005)


TAIL = Vector((0, 0.322, -0.165))
PINION = Vector((0, 0.345, -1.09))


def gearbox():
    G = "Gearbox"
    # Bellhousing: engine-width flange necking down to the gear case.
    flange = [(0, 0.862, 0.186, 0.176, 3.2), (0, 0.848, 0.186, 0.176, 3.2), (0, 0.844, 0.174, 0.166, 3), (0, 0.78, 0.166, 0.157, 2.8), (0, 0.7, 0.14, 0.132, 2.8), (0, 0.64, 0.112, 0.114, 3), (0, 0.62, 0.104, 0.11, 3.4)]
    loft(G, "Cast", "bellhousing", [((x, CRANK + 0.005, z), a, b, e) for x, z, a, b, e in flange], 44)
    for i in range(14):
        a = (i + 0.5) * tau / 14
        q = superellipse(Vector((0, CRANK + 0.005, 0.8465)), V((1, 0, 0)), V((0, 1, 0)), 0.18, 0.17, 3.2, 28)[(i * 2 + 1) % 28]
        bolt(G, q, (0, 0, -1), 0.0065, 0.007)
    for i in range(12):
        a = i * tau / 12 + 0.26
        d = Vector((cos(a), sin(a), 0))
        # Each rib follows the casting's own surface from the engine flange to the gear case.
        rr = []
        for _, z, w, h, e in flange[2:]:
            k = (abs(d.x / w) ** e + abs(d.y / h) ** e) ** (-1 / e)
            p, side = Vector((d.x * k, CRANK + 0.005 + d.y * k, z)), Vector((-d.y, d.x, 0)) * 0.0038
            rr.append([p - d * 0.006 - side, p - d * 0.006 + side, p + d * 0.007 + side * 0.6, p + d * 0.007 - side * 0.6])
        rows(G, "Cast", "bellhousing rib", rr)
    # Main case: deep, ribbed, countershaft bulge below, seam flanges at both ends.
    case = [(0.63, 0.104, 0.108, 4), (0.61, 0.104, 0.108, 4), (0.606, 0.096, 0.1, 4), (0.52, 0.096, 0.1, 4), (0.4, 0.093, 0.098, 4), (0.27, 0.09, 0.094, 4), (0.266, 0.1, 0.103, 4), (0.232, 0.1, 0.103, 4)]
    loft(G, "Cast", "gear case", [((0, 0.352, z), a, b, e) for z, a, b, e in case], 36)
    for i in range(6):
        z = 0.572 - i * 0.056
        # A band that stands 6 mm out of the case, not a full disc buried in it.
        at = lambda q, grow: superellipse(Vector((0, 0.352, z + q)), V((1, 0, 0)), V((0, 1, 0)), 0.1012 - i * 0.0008 + grow, 0.1052 - i * 0.0008 + grow, 4, 24)
        band = [at(-0.0035, -0.012), at(-0.0035, 0), at(0.0035, 0), at(0.0035, -0.012)]
        rows(G, "Cast", "case rib", [list(r) for r in zip(*band)], caps=False, closed=True)
    for side in (1, -1):
        for y in (0.3, 0.352, 0.404):
            box(G, "Cast", "case long rib", (side * 0.096, y, 0.438), (0.013, 0.007, 0.335), 0)
        box(G, "Cast", "case web", (side * 0.04, 0.2515, 0.438), (0.007, 0.012, 0.335), 0)
        box(G, "Cast", "case web", (side * 0.04, 0.4525, 0.438), (0.007, 0.012, 0.335), 0)
    for z in (0.6215, 0.2495):
        for i in range(10):
            q = superellipse(Vector((0, 0.352, z)), V((1, 0, 0)), V((0, 1, 0)), 0.1, 0.103, 4, 20)[i * 2]
            d = (q - Vector((0, 0.352, z))).normalized()
            cyl(G, "Cast", "seam boss", q + Vector((0, 0, 0.019)), q - Vector((0, 0, 0.019)), 0.0095, 10, 0.0015)
            bolt(G, q - Vector((0, 0, 0.018)), (0, 0, -1), 0.0055, 0.006)
    # Rear extension tapering to the tail seal.
    loft(G, "Cast", "rear extension", [((0, y, z), a, b, e) for z, y, a, b, e in
         [(0.24, 0.352, 0.099, 0.102, 4), (0.224, 0.352, 0.096, 0.099, 4), (0.2, 0.35, 0.084, 0.089, 3.4), (0.13, 0.344, 0.072, 0.076, 3), (0.02, 0.335, 0.06, 0.062, 2.6), (-0.1, 0.326, 0.05, 0.05, 2.2), (-0.118, 0.325, 0.05, 0.05, 2), (-0.122, 0.324, 0.043, 0.043, 2), (-0.15, 0.3225, 0.041, 0.041, 2), (-0.153, 0.322, 0.035, 0.035, 2)]], 32)
    for a in (35, 90, 145, 215, 270, 325):
        d = Vector((cos(radians(a)), sin(radians(a)), 0))
        spoke(G, "extension rib", Vector((0, 0.349, 0.2)) + d * 0.083, Vector((0, 0.326, -0.09)) + d * 0.048, d, 0.0065, 0.014)
    ring(G, "Rubber", "tail seal", (0, 0.322, -0.153), (0, -0.01, -1), 0.037, 0.022, 0.012, 26)
    # Control lever housing on top of the extension, right behind the main case. The lever itself is left out on request.
    loft(G, "Cast", "shifter turret", [((0, y, z), a, b, e) for y, z, a, b, e in
         [(0.375, 0.09, 0.05, 0.075, 4), (0.425, 0.085, 0.045, 0.068, 4), (0.448, 0.08, 0.042, 0.06, 4), (0.449, 0.08, 0.05, 0.068, 5), (0.459, 0.08, 0.05, 0.068, 5)]], 28, (1, 0, 0), (0, 0, 1))
    for sx, z in ((1, 0.13), (-1, 0.13), (0, 0.022)):
        bolt(G, (sx * 0.04, 0.46, z), (0, 1, 0), 0.0055, 0.006)
    # Starter, drain and fill plugs, transmission mount and crossmember.
    lathe(G, "Cast", "starter motor", (-0.165, 0.29, 0.855), (-0.165, 0.29, 0), [(0, 0.03), (0.02, 0.036), (0.05, 0.036), (0.052, 0.033), (0.13, 0.033), (0.135, 0.028)], 24)
    cyl(G, "Steel", "starter solenoid", (-0.165, 0.342, 0.835), (-0.165, 0.342, 0.74), 0.0185, 18)
    box(G, "Cast", "starter bracket", (-0.158, 0.316, 0.822), (0.05, 0.05, 0.02), 0.005)
    bolt(G, (0.094, 0.325, 0.55), (1, 0, 0), 0.01, 0.007)
    bolt(G, (0.03, 0.253, 0.36), (0, -1, 0), 0.01, 0.007)
    box(G, "Rubber", "transmission mount", (0, 0.257, -0.03), (0.08, 0.034, 0.07), 0.008)
    box(G, "Steel", "transmission crossmember", (0, 0.2405, -0.03), (0.52, 0.012, 0.075), 0.004)
    for side in (1, -1):
        bolt(G, (side * 0.23, 0.2465, -0.03), (0, 1, 0), 0.008, 0.007)


def spoke(group, name, a, b, up, width, height):
    """A straight cast rib from a to b, standing out along `up`, half buried in its casting."""
    a, b, up = V(a), V(b), V(up)
    t = (b - a).normalized()
    up = (up - t * up.dot(t)).normalized()
    s = t.cross(up) * width / 2
    rr = []
    for p, k in ((a, 0.35), (a + t * 0.012, 1), (b - t * 0.012, 1), (b, 0.35)):
        lo, hi = p - up * height / 2, p + up * height / 2 * k
        rr.append([lo - s, lo + s, hi + s * 0.6, hi - s * 0.6])
    rows(group, "Cast", name, rr)


def driveline():
    G = "Driveshaft"
    axis = (PINION - TAIL).normalized()
    L = (PINION - TAIL).length
    at = lambda d: TAIL + axis * d
    # Slip yoke into the tail housing, carbon tube, bonded aluminium ends, four-bolt flange at the differential.
    lathe(G, "Machined", "slip yoke", at(-0.03), at(9), [(0, 0.02), (0.045, 0.02), (0.05, 0.03), (0.062, 0.032), (0.07, 0.026)], 24)
    joint(G, at(0.065), axis)
    lathe(G, "Machined", "front end fitting", at(0.09), at(9), [(0, 0.024), (0.012, 0.036), (0.03, 0.043), (0.055, 0.0445), (0.075, 0.0425)], 32)
    lathe(G, "Carbon", "carbon fibre driveshaft", at(0.14), at(9), [(0, 0.0435), (0.004, 0.0455), (L - 0.264, 0.0455), (L - 0.26, 0.0435)], 40)
    lathe(G, "Machined", "rear end fitting", at(L - 0.14), at(9), [(0, 0.0425), (0.02, 0.0445), (0.045, 0.043), (0.062, 0.036), (0.072, 0.024)], 32)
    joint(G, at(L - 0.045), axis)
    lathe(G, "Machined", "companion flange", at(L - 0.018), at(9), [(0, 0.03), (0.003, 0.05), (0.0135, 0.052), (0.015, 0.05), (0.0155, 0.052), (0.028, 0.052), (0.03, 0.03), (0.05, 0.026)], 30)
    u, w = frame(axis)
    for i in range(4):
        d = u * cos(i * tau / 4 + 0.78) + w * sin(i * tau / 4 + 0.78)
        bolt(G, at(L - 0.0145) + d * 0.041, -axis, 0.006, 0.007)

    G = "Differential"
    c = Vector((0, 0.345, -1.3))
    loft(G, "Cast", "differential carrier", [((0, y, z), a, b, e) for z, y, a, b, e in
         [(-1.108, 0.345, 0.034, 0.034, 2), (-1.112, 0.345, 0.042, 0.042, 2), (-1.135, 0.345, 0.045, 0.045, 2), (-1.17, 0.345, 0.058, 0.056, 2.2), (-1.205, 0.346, 0.088, 0.08, 2.5), (-1.24, 0.348, 0.112, 0.1, 2.7), (-1.3, 0.35, 0.12, 0.108, 2.8), (-1.36, 0.35, 0.12, 0.108, 3), (-1.363, 0.35, 0.128, 0.116, 3.2), (-1.377, 0.35, 0.128, 0.116, 3.2)]], 40)
    loft(G, "Cast", "finned rear cover", [((0, 0.35, z), a, b, e) for z, a, b, e in [(-1.375, 0.128, 0.116, 3.2), (-1.39, 0.128, 0.116, 3.2), (-1.393, 0.115, 0.103, 3), (-1.425, 0.105, 0.093, 3), (-1.44, 0.088, 0.077, 3), (-1.445, 0.07, 0.06, 3)]], 40)
    for i in range(11):
        x = -0.085 + i * 0.017
        h = 0.165 * (1 - (x / 0.15) ** 2) ** 0.5
        box(G, "Cast", "cooling fin", (x, 0.35, -1.434), (0.0055, h, 0.046), 0.0015)
    ringpts = superellipse(Vector((0, 0.35, -1.3895)), V((1, 0, 0)), V((0, 1, 0)), 0.1215, 0.1095, 3.2, 24)
    for i in range(12):
        bolt(G, ringpts[i * 2], (0, 0, -1), 0.0055, 0.006)
    for a in (30, 90, 150, 210, 270, 330):
        d = Vector((cos(radians(a)), sin(radians(a)), 0))
        spoke(G, "carrier rib", Vector((0, 0.345, -1.13)) + d * 0.045, Vector((0, 0.348, -1.25)) + d * (0.1 if a % 180 == 90 else 0.108), d, 0.0075, 0.016)
    for side in (1, -1):
        X = Vector((side, 0, 0))
        lathe(G, "Cast", "side bearing housing", c + X * 0.1, c + X * 9, [(0, 0.075), (0.02, 0.072), (0.024, 0.062), (0.04, 0.06), (0.044, 0.05), (0.052, 0.048)], 30)
        for i in range(6):
            a = i * tau / 6
            bolt(G, c + X * 0.1225 + Vector((0, 0.067 * cos(a), 0.067 * sin(a))), X, 0.0045, 0.005)
        box(G, "Cast", "differential mount ear", (side * 0.105, 0.44, -1.235), (0.06, 0.036, 0.05), 0.007)
        cyl(G, "Rubber", "differential bushing", (side * 0.105, 0.455, -1.235), (side * 0.105, 0.487, -1.235), 0.024, 18)
        # Half-shaft: inner CV, boot, bar, boot, outer CV, stub into the hub at wheel height.
        S = "HalfShaft_" + ("L" if side > 0 else "R")
        a, b = c + X * 0.145, Vector((side * 0.665, 0.339, -1.3))
        d = (b - a).normalized()
        n = (b - a).length
        lathe(S, "Machined", "inner CV joint", a, b, [(0, 0.03), (0.006, 0.046), (0.05, 0.048), (0.054, 0.045), (0.056, 0.04)], 28)
        boot = [(0, 0.041), (0.006, 0.044), (0.012, 0.037), (0.018, 0.041), (0.024, 0.033), (0.03, 0.037), (0.036, 0.028), (0.042, 0.032), (0.048, 0.023), (0.055, 0.026), (0.061, 0.017), (0.074, 0.0165)]
        lathe(S, "Rubber", "inner CV boot", a + d * 0.052, b, boot, 28)
        cyl(S, "Steel", "half-shaft bar", a + d * 0.11, b - d * 0.1, 0.0135, 20)
        lathe(S, "Rubber", "outer CV boot", b - d * 0.045, a, boot, 28)
        lathe(S, "Machined", "outer CV joint", b - d * 0.048, b + d, [(0, 0.04), (0.004, 0.046), (0.035, 0.048), (0.048, 0.04), (0.052, 0.022), (0.09, 0.02), (0.092, 0.016)], 28)
        ring(S, "Steel", "boot band", a + d * 0.057, d, 0.0465, 0.04, 0.008, 28, 0)
        ring(S, "Steel", "boot band", b - d * 0.05, d, 0.0465, 0.04, 0.008, 28, 0)


def joint(G, c, axis):
    """Cardan joint: two forked yokes and a cross."""
    u, w = frame(axis)
    for d, s in ((u, -1), (w, 1)):
        for k in (1, -1):
            m = Matrix((d * k, axis, (d * k).cross(axis))).transposed()
            box(G, "Machined", "yoke ear", c + d * k * 0.026 + axis * s * 0.012, (0.011, 0.05, 0.03), 0.004, m)
        cyl(G, "Steel", "joint cross", c - d * 0.033, c + d * 0.033, 0.0085, 14)


def build():
    engine()
    engine_cover()
    strut_bar()
    turbos()
    intake()
    coolers()
    gearbox()
    driveline()
    exhaust()
