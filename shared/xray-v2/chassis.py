"""Wheels, tyres, brakes, front and rear suspension of the RZ34 Performance. Same axes as powertrain.py; README.md lists what is simplified."""

from math import cos, pi, radians, sin, tau

from mathutils import Matrix, Vector

from kit import *

INCH = 0.0254
FRONT_Z, REAR_Z = 1.25, -1.30  # 100.4 in wheelbase
# Published sizes: half track, tyre width and radius, rim width, rotor radius and thickness.
FRONT = dict(x=61.2 / 2 * INCH, w=0.255, r=0.2413 + 0.255 * 0.40, rim=9.5 * INCH, disc=7.0 * INCH, thick=1.3 * INCH, z=FRONT_Z)
REAR = dict(x=61.6 / 2 * INCH, w=0.275, r=0.2413 + 0.275 * 0.35, rim=10 * INCH, disc=6.9 * INCH, thick=0.8 * INCH, z=REAR_Z)
DISC_X = 0.765
FACE_X = 0.82  # where the wheel bolts to the hub


def spin(group, mat, name, side, c, loop, seg, dip=None):
    """Turn a closed (x outboard, radius) outline round the wheel axis. dip(point, k) lowers single vertices for tread slots."""
    rings = []
    for k in range(seg):
        a = k * tau / seg
        rings.append([Vector((side * (c[0] + x), c[1] + (r - (dip(i, k) if dip else 0)) * cos(a), c[2] + (r - (dip(i, k) if dip else 0)) * sin(a))) for i, (x, r) in enumerate(loop)])
    rows(group, mat, name, rings, caps=False, closed=True)


def beam(group, mat, name, points, size, up=(0, 1, 0), bow=2.6, seg=10):
    """Forged arm: rounded section along straight stations. size is (half width, half height) or one pair per point."""
    pts = [Vector(p) for p in points]
    sizes = size if isinstance(size, list) else [size] * len(pts)
    rr = []
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        s = t.cross(Vector(up)).normalized()
        rr.append(superellipse(p, s, s.cross(t), *sizes[i], bow, seg))
    rows(group, mat, name, rr)


def bush(c, axis, r=0.02, half=0.02):
    """Rubber-bonded pivot with its steel sleeve."""
    c, axis = Vector(c), Vector(axis).normalized()
    cyl("Suspension", "Rubber", "arm bush", c - axis * half, c + axis * half, r, 12, 0.002)
    cyl("Suspension", "Steel", "bush sleeve", c - axis * (half + 0.006), c + axis * (half + 0.006), r * 0.45, 10, 0.001)


def ball(c, axis=(0, 1, 0), r=0.017):
    """Ball joint: socket and stud."""
    c, axis = Vector(c), Vector(axis).normalized()
    lathe("Suspension", "Steel", "ball joint", c - axis * 0.016, c + axis, [(0, r * 0.7), (0.004, r), (0.02, r), (0.024, r * 0.75), (0.034, r * 0.5)], 14)


def coil(group, name, a, b, r, wire, turns, seg=7):
    """Spring with closed ground ends."""
    a, b = Vector(a), Vector(b)
    axis = (b - a).normalized()
    u, w = frame(axis)
    n = round(turns * 14)
    path = []
    for i in range(n + 1):
        t = i / n * turns
        # Half a turn lies flat at each end, the rest rises evenly.
        rise = min(max(t - 0.5, 0), turns - 1) / (turns - 1)
        path.append(a + (b - a) * rise + (u * cos(t * tau) + w * sin(t * tau)) * r)
    rr = [[p + (q * cos(k * tau / seg) + s * sin(k * tau / seg)) * wire for k in range(seg)] for p, q, s in sweep(path)]
    rows(group, "Steel", name, rr)


def corner(side, spec):
    """Everything that turns with one wheel is its own draw group, so the app can spin and steer it."""
    return "Wheels_" + ("F" if spec is FRONT else "R") + ("L" if side > 0 else "R")


def wheel(side, spec):
    c = (spec["x"], spec["r"], spec["z"])
    G = corner(side, spec)
    w, R = spec["w"] / 2, spec["r"]
    # Tyre: bead, sidewall, shoulder, tread with three water grooves.
    half = [(w - 0.012, 0.238), (w - 0.004, 0.258), (w, 0.285), (w - 0.002, 0.308), (w - 0.010, R - 0.012), (w - 0.022, R - 0.002), (w - 0.040, R)]
    tread = []
    for g in (0.05, 0.0, -0.05):
        tread += [(g + 0.0065, R), (g + 0.003, R - 0.008), (g - 0.003, R - 0.008), (g - 0.0065, R)]
    loop = half + tread + [(-x, r) for x, r in reversed(half)]
    shoulder = {4, 5, len(loop) - 5, len(loop) - 6}
    spin(G, "Tyre", "tyre", side, c, loop, 60, lambda i, k: 0.005 if i in shoulder and k % 3 == 0 else 0)
    h = spec["rim"] / 2
    rim = [(-h - 0.012, 0.252), (-h, 0.254), (-h + 0.002, 0.2415), (-h + 0.036, 0.239), (-h + 0.062, 0.223), (h - 0.08, 0.223), (h - 0.055, 0.239), (h - 0.002, 0.2415), (h, 0.254), (h + 0.012, 0.252),
           (h + 0.010, 0.243), (h - 0.004, 0.233), (h - 0.06, 0.229), (h - 0.085, 0.2155), (-h + 0.062, 0.2155), (-h + 0.034, 0.231), (-h - 0.006, 0.236)]
    spin(G, "Alloy", "rim", side, c, rim, 48)
    X = Vector((side, 0, 0))
    hub = Vector((side * FACE_X, c[1], c[2]))
    lathe(G, "Alloy", "wheel centre", hub, hub + X, [(0, 0.074), (0.004, 0.078), (0.022, 0.076), (0.034, 0.062), (0.036, 0.034), (0.026, 0.031), (0.026, 0.02)], 30)
    lathe(G, "Composite", "centre cap", hub + X * 0.02, hub + X, [(0, 0.03), (0.011, 0.03), (0.014, 0.024)], 20)
    lip = side * (c[0] + h - 0.022)
    for i in range(10):
        # Five pairs, like the wheel on the app's car.
        a = (i // 2) * tau / 5 + (0.17 if i % 2 else -0.17)
        b = (i // 2) * tau / 5 + (0.235 if i % 2 else -0.235)
        at = lambda ang, r, x: Vector((x, c[1] + r * cos(ang), c[2] + r * sin(ang)))
        across = Vector((0, -sin(a), cos(a)))
        stations = [(a, 0.055, hub.x + side * 0.016, 0.0155, 0.013), (a, 0.095, hub.x + side * 0.024, 0.0115, 0.013), (b, 0.16, lip - side * 0.012, 0.009, 0.0125), (b, 0.215, lip, 0.0105, 0.013), (b, 0.236, lip + side * 0.002, 0.014, 0.012)]
        rr = []
        for ang, r, x, sw, sd in stations:
            p = at(ang, r, x)
            rr.append([p + across * sw - X * sd, p + across * sw * 0.72 + X * sd * 0.8, p - across * sw * 0.72 + X * sd * 0.8, p - across * sw - X * sd])
        rows(G, "Alloy", "spoke", rr)
    for i in range(5):
        a = i * tau / 5 + tau / 10
        p = hub + Vector((0, 0.05715 * cos(a), 0.05715 * sin(a)))
        lathe(G, "Steel", "wheel nut", p + X * 0.012, p + X, [(0, 0.0105), (0.024, 0.0105), (0.03, 0.007)], 6)


def brake(side, spec, pistons):
    G = "Brakes"
    W = corner(side, spec)
    X = Vector((side, 0, 0))
    c = Vector((side * DISC_X, spec["r"], spec["z"]))
    R, t = spec["disc"], spec["thick"] / 2
    face = min(0.007, t * 0.6)
    inner = R - 0.062
    for k in (1, -1):
        ring(W, "Machined", "rotor face", c + X * k * (t - face / 2), X, R, inner, face, 48, 0.001)
    # Cooling vanes join the two faces.
    for i in range(30):
        a = i * tau / 30
        d = Vector((0, cos(a), sin(a)))
        box(W, "Machined", "rotor vane", c + d * (R - 0.031), (2 * (t - face) + 0.002, 0.056, 0.004), 0, ("X", a))
    # Hat: from the outer face to the hub flange.
    out = FACE_X - DISC_X
    lathe(W, "Cast", "rotor hat", c + X * (t - face), c + X * 9, [(0, inner - 0.02), (0.001, inner + 0.003), (face, inner + 0.003), (face + 0.004, 0.083), (out - t + face - 0.003, 0.08), (out - t + face, 0.077), (out - t + face, 0.036), (out - t + face - 0.007, 0.036)], 40)
    # Fixed caliper: one casting that straddles the rotor behind the axle, as on the app's car.
    long = len(pistons) > 1
    span = radians(37 if long else 27)
    top, low = R + 0.027, R - 0.062
    wide = t + (0.043 if long else 0.036)
    gap = t + 0.0125
    u_shape = [(-wide, low), (-wide, top - 0.012), (-wide + 0.012, top), (wide - 0.012, top), (wide, top - 0.012), (wide, low), (gap, low), (gap, R + 0.006), (-gap, R + 0.006), (-gap, low)]
    mid = -pi / 2
    rr = []
    n = 10
    for i in range(n + 1):
        f = 2 * i / n - 1
        a = mid + span * f
        pinch = 1 - 0.16 * abs(f) ** 5
        rr.append([c + X * (x if abs(x) <= gap else (gap + (abs(x) - gap) * pinch) * (1 if x > 0 else -1)) + Vector((0, cos(a), sin(a))) * r for x, r in u_shape])
    rows(G, "Alloy", "brake caliper", rr)
    for k in (1, -1):
        for off in pistons:
            a = mid + off
            p = c + Vector((0, cos(a), sin(a))) * (R - 0.034)
            cyl(G, "Alloy", "piston housing", p + X * k * (gap + 0.01), p + X * k * (wide + (0.007 if k < 0 else 0.004)), 0.0225, 18, 0.003)
        pad = []
        for z0 in (t + 0.0002, t + 0.0135):
            pad.append([c + X * k * z0 + Vector((0, cos(mid + span * q * 0.72), sin(mid + span * q * 0.72))) * r for q, r in [(-1, R - 0.056), (-1, R - 0.004), (0, R - 0.003), (1, R - 0.004), (1, R - 0.056), (0, R - 0.057)]])
        rows(G, "Composite", "brake pad", pad)
    for q in (-0.55, 0.55):
        a = mid + span * q
        p = c + Vector((0, cos(a), sin(a))) * (R + 0.012)
        cyl(G, "Steel", "pad pin", p - X * (wide - 0.004), p + X * (wide - 0.004), 0.004, 8, 0.0008)
    # Two ears carry the caliper on the knuckle.
    for q in (-0.62, 0.62):
        a = mid + span * q
        d = Vector((0, cos(a), sin(a)))
        rr = []
        for r, x in ((R - 0.03, wide - 0.004), (R - 0.075, wide + 0.006), (0.052, wide + 0.012)):
            p = c - X * x + d * r
            e = Vector((0, -sin(a), cos(a))) * 0.012
            rr.append([p - e - X * 0.007, p + e - X * 0.007, p + e + X * 0.007, p - e + X * 0.007])
        rows("Suspension", "Alloy", "caliper mount", rr)
        bolt("Suspension", c - X * (wide + 0.0055) + d * (R - 0.034), -X, 0.0065, 0.007)
    # Flexible hose from the inner body.
    a = mid - span * 0.2
    p = c - X * wide + Vector((0, cos(a), sin(a))) * (R + 0.004)
    tube(G, "Rubber", "brake hose", [p + X * 0.004, p - X * 0.022, p + Vector((-side * 0.055, 0.045, -0.012)), p + Vector((-side * 0.085, 0.13, -0.02))], 0.005, 8, 0.02)


def hub(side, spec):
    """Unit bearing and its five-stud flange."""
    X = Vector((side, 0, 0))
    c = Vector((side * 0.69, spec["r"], spec["z"]))
    lathe("Suspension", "Steel", "hub bearing", c, c + X, [(0, 0.036), (0.003, 0.043), (0.05, 0.043), (0.054, 0.036), (0.09, 0.034), (0.11, 0.05), (0.113, 0.068), (0.1235, 0.068), (0.1235, 0.035), (0.148, 0.03)], 32)


def damper(foot, head, r_body, spring=None):
    """Monotube damper. spring = (start, end) distances of a coil-over spring."""
    a, b = Vector(foot), Vector(head)
    n = (b - a).length
    d = (b - a) / n
    G = "Suspension"
    cut = n * 0.56
    lathe(G, "Machined", "damper body", a, b, [(0, r_body * 0.6), (0.006, r_body), (cut - 0.008, r_body), (cut, r_body * 0.6)], 22)
    cyl(G, "Steel", "damper rod", a + d * (cut - 0.02), b, 0.0075, 12)
    lathe(G, "Rubber", "bump stop", b - d * 0.075, b, [(0, 0.012), (0.004, 0.017), (0.018, 0.018), (0.021, 0.014), (0.026, 0.02), (0.046, 0.022), (0.05, 0.016), (0.056, 0.024), (0.074, 0.026)], 16)
    if spring:
        s0, s1, r, wire, turns = spring
        lathe(G, "Steel", "lower spring seat", a + d * (s0 - wire - 0.004), b, [(0, r_body - 0.003), (0, r + wire + 0.001), (0.005, r + wire + 0.003), (0.0055, r_body - 0.003)], 28)
        coil(G, "coil spring", a + d * s0, a + d * s1, r, wire, turns)
        lathe(G, "Rubber", "upper spring seat", a + d * (s1 + wire - 0.002), b, [(0, 0.02), (0, r + wire + 0.001), (0.01, r + wire + 0.002), (n - s1 - wire + 0.004, 0.036)], 28)


def anti_roll(half, name, r):
    """Bent bar from one end to the other; half lists the car-left points from the middle outwards."""
    pts = [(-x, y, z) for x, y, z in reversed(half)] + list(half)
    tube("Suspension", "Steel", name, pts, r, 12, 0.022)


def drop_link(a, b):
    a, b = Vector(a), Vector(b)
    cyl("Suspension", "Steel", "drop link", a, b, 0.0055, 10, 0.001)
    for p in (a, b):
        cyl("Suspension", "Rubber", "drop link joint", p - Vector((0.012, 0, 0)), p + Vector((0.012, 0, 0)), 0.0115, 12, 0.002)


def front():
    G = "Suspension"
    # Aluminium subframe: dropped crossmember under the sump with the engine mounts on its shoulders.
    y0 = 0.196
    pts = [(-0.42, y0, 1.12), (-0.30, 0.205, 1.12), (-0.215, 0.232, 1.12), (-0.15, 0.17, 1.12), (-0.11, 0.142, 1.12), (0, 0.139, 1.12)]
    pts += [(-x, y, z) for x, y, z in reversed(pts[:-1])]
    size = [(0.05, 0.024), (0.048, 0.024), (0.045, 0.024), (0.042, 0.021), (0.042, 0.02), (0.042, 0.02)]
    beam(G, "Alloy", "front subframe", pts, size + size[-2::-1], bow=4, seg=16)
    cyl(G, "Alloy", "steering rack housing", (-0.31, 0.196, 1.4), (0.31, 0.196, 1.4), 0.0235, 18, 0.003)
    cyl(G, "Alloy", "steering rack motor", (-0.24, 0.16, 1.385), (-0.09, 0.16, 1.385), 0.032, 20, 0.004)
    lathe(G, "Alloy", "rack pinion housing", (0.225, 0.165, 1.4), (0.225, 1, 1.4), [(0, 0.024), (0.004, 0.03), (0.055, 0.03), (0.06, 0.022), (0.075, 0.02)], 18)
    anti_roll([(0.2, 0.193, 1.525), (0.4, 0.193, 1.525), (0.5, 0.188, 1.505), (0.528, 0.168, 1.45), (0.53, 0.162, 1.4), (0.53, 0.163, 1.325)], "front anti-roll bar", 0.0135)
    for side in (1, -1):
        S = lambda x, y, z: Vector((side * x, y, z))
        beam(G, "Alloy", "subframe side rail", [S(0.405, 0.2, 0.93), S(0.405, y0, 1.05), S(0.405, y0, 1.25), S(0.385, 0.163, 1.33), S(0.365, 0.146, 1.4), S(0.345, 0.153, 1.525), S(0.34, 0.163, 1.61)], [(0.026, 0.022), (0.03, 0.022), (0.03, 0.022), (0.027, 0.02), (0.024, 0.018), (0.021, 0.018), (0.02, 0.018)], bow=4, seg=12)
        for z, x, y in ((0.95, 0.405, 0.19), (1.588, 0.341, 0.165)):
            cyl(G, "Rubber", "subframe mount", S(x, y, z), S(x, y + 0.045, z), 0.021, 18, 0.003)
        box(G, "Alloy", "steering rack saddle", S(0.31, 0.16, 1.4), (0.07, 0.03, 0.03), 0.004)
        cyl(G, "Rubber", "anti-roll bar bush", S(0.33, 0.193, 1.525), S(0.365, 0.193, 1.525), 0.024, 16)
        # Lower wishbone: lateral leg and rearward leg meeting at the outer ball joint.
        low = S(0.685, 0.176, 1.25)
        beam(G, "Alloy", "lower wishbone", [S(0.452, 0.19, 1.215), S(0.53, 0.186, 1.22), S(0.62, 0.178, 1.237), low], [(0.02, 0.018), (0.028, 0.014), (0.024, 0.0125), (0.019, 0.012)], bow=3)
        beam(G, "Alloy", "lower wishbone leg", [S(0.452, 0.192, 0.965), S(0.50, 0.19, 1.05), S(0.58, 0.182, 1.17), S(0.645, 0.178, 1.236)], [(0.02, 0.017), (0.019, 0.013), (0.02, 0.0125), (0.018, 0.012)], bow=3)
        bush(S(0.452, 0.19, 1.215), (0, 0, 1), 0.023, 0.022)
        bush(S(0.452, 0.192, 0.965), (0, 0, 1), 0.023, 0.022)
        ball(low, (0, 1, 0), 0.019)
        # Upper wishbone loops round the damper.
        high = S(0.612, 0.6, 1.25)
        for name, leg in (("upper wishbone rear leg", [S(0.468, 0.634, 1.035), S(0.52, 0.63, 1.045), S(0.6, 0.62, 1.085), S(0.633, 0.607, 1.16), high]), ("upper wishbone front leg", [S(0.468, 0.634, 1.335), S(0.525, 0.628, 1.335), S(0.58, 0.613, 1.3), high])):
            beam(G, "Alloy", name, leg, [(0.012, 0.012)] * (len(leg) - 1) + [(0.016, 0.013)], bow=2.4)
            bush(leg[0], (0, 0, 1), 0.0165, 0.018)
        ball(high - Vector((0, 0.006, 0)), (0, -1, 0), 0.015)
        # Knuckle: bearing carrier with a tall neck to the upper ball joint and a steering arm ahead of the axle.
        y = FRONT["r"]
        X = Vector((side, 0, 0))
        lathe(G, "Alloy", "front knuckle bearing carrier", S(0.692, y, 1.25), S(9, y, 1.25), [(0, 0.045), (0.004, 0.056), (0.03, 0.056), (0.034, 0.05), (0.034, 0.038), (0.002, 0.036)], 28)
        beam(G, "Alloy", "front knuckle neck", [S(0.708, y + 0.045, 1.25), S(0.694, 0.455, 1.25), S(0.66, 0.53, 1.25), S(0.622, 0.568, 1.25), S(0.612, 0.584, 1.25)], [(0.034, 0.013), (0.024, 0.014), (0.019, 0.014), (0.017, 0.013), (0.017, 0.012)], (side, 0.3, 0), 3)
        beam(G, "Alloy", "front knuckle foot", [S(0.708, y - 0.045, 1.25), S(0.7, 0.24, 1.25), low + Vector((0, 0.018, 0))], [(0.034, 0.013), (0.022, 0.014), (0.02, 0.014)], (side, 0, 0), 3)
        beam(G, "Alloy", "steering arm", [S(0.705, y - 0.038, 1.285), S(0.692, 0.27, 1.335), S(0.68, 0.246, 1.385)], [(0.016, 0.012), (0.013, 0.011), (0.013, 0.011)], bow=3)
        hub(side, FRONT)
        end = S(0.675, 0.222, 1.395)
        ball(end, (0, 1, 0), 0.015)
        cyl(G, "Steel", "tie rod", S(0.35, 0.197, 1.4), end, 0.0075, 12)
        cyl(G, "Steel", "tie rod end", S(0.565, 0.2128, 1.397), end, 0.011, 12)
        lathe(G, "Rubber", "rack boot", S(0.302, 0.196, 1.4), S(0.44, 0.2025, 1.399), [(0, 0.026), (0.012, 0.027), (0.016, 0.022)] + [q for i in range(6) for q in ((0.022 + i * 0.015, 0.0265 - i * 0.002), (0.0295 + i * 0.015, 0.0205 - i * 0.0018))] + [(0.114, 0.0095), (0.122, 0.0095)], 20)
        # Coil-over damper from the wishbone fork to the strut tower.
        foot, head = S(0.536, 0.255, 1.205), S(0.585, 0.795, 1.185)
        damper(foot, head, 0.0235, (0.175, 0.475, 0.036, 0.006, 6.2))
        for k in (1, -1):
            box(G, "Alloy", "damper fork", S(0.531, 0.228, 1.212 + k * 0.03), (0.026, 0.09, 0.009), 0.003)
        cyl(G, "Alloy", "damper fork clamp", S(0.534, 0.25, 1.206), S(0.5375, 0.285, 1.2045), 0.037, 18, 0.003)
        drop_link(S(0.53, 0.165, 1.332), S(0.518, 0.19, 1.262))
        box(G, "Alloy", "drop link lug", S(0.518, 0.19, 1.248), (0.018, 0.018, 0.03), 0.003)


def rear():
    G = "Suspension"
    # Subframe over the differential; its front beam sits on the two differential bushings.
    beam(G, "Alloy", "rear subframe front beam", [(-0.42, 0.485, -1.235), (-0.2, 0.507, -1.235), (0.2, 0.507, -1.235), (0.42, 0.485, -1.235)], (0.034, 0.024), bow=4, seg=16)
    beam(G, "Alloy", "rear subframe rear beam", [(-0.42, 0.455, -1.55), (-0.2, 0.432, -1.525), (0.2, 0.432, -1.525), (0.42, 0.455, -1.55)], (0.028, 0.024), bow=4, seg=16)
    box(G, "Alloy", "differential rear mount", (0, 0.405, -1.482), (0.07, 0.06, 0.075), 0.008)
    anti_roll([(0.2, 0.375, -1.575), (0.44, 0.375, -1.575), (0.565, 0.368, -1.57), (0.603, 0.355, -1.53), (0.606, 0.34, -1.44)], "rear anti-roll bar", 0.0105)
    for side in (1, -1):
        S = lambda x, y, z: Vector((side * x, y, z))
        X = Vector((side, 0, 0))
        beam(G, "Alloy", "rear subframe side rail", [S(0.45, 0.43, -0.93), S(0.43, 0.45, -1.02), S(0.405, 0.48, -1.2), S(0.405, 0.475, -1.4), S(0.425, 0.455, -1.6)], [(0.028, 0.026), (0.028, 0.026), (0.03, 0.026), (0.03, 0.026), (0.028, 0.024)], bow=4, seg=14)
        for x, y, z in ((0.45, 0.43, -0.95), (0.425, 0.455, -1.585)):
            cyl(G, "Rubber", "subframe mount", S(x, y - 0.035, z), S(x, y + 0.05, z), 0.033, 20, 0.004)
        # Link brackets hang from the rail, one plate each side of the bush.
        for z, y, top, x in ((-1.19, 0.262, 0.47, 0.4), (-1.455, 0.262, 0.465, 0.395)):
            for k in (1, -1):
                rr = [[Vector((side * (x + q), yy, z + k * 0.026 + e)) for q, e in ((-hw, -0.003), (hw, -0.003), (hw, 0.003), (-hw, 0.003))] for yy, hw in ((y - 0.024, 0.016), (y, 0.024), (top, 0.03))]
                rows(G, "Alloy", "link bracket", rr)
            bush((side * x, y, z), (0, 0, 1), 0.02, 0.0245)
        y = REAR["r"]
        # Knuckle: bearing carrier with ears for each link.
        lathe(G, "Alloy", "rear knuckle bearing carrier", S(0.692, y, REAR_Z), S(9, y, REAR_Z), [(0, 0.052), (0.004, 0.06), (0.03, 0.06), (0.034, 0.052), (0.034, 0.038), (0, 0.038)], 28)
        beam(G, "Alloy", "rear knuckle neck", [S(0.71, y + 0.048, REAR_Z), S(0.695, 0.435, REAR_Z), S(0.665, 0.49, REAR_Z), S(0.632, 0.525, REAR_Z)], [(0.034, 0.013), (0.022, 0.014), (0.018, 0.014), (0.018, 0.012)], (side, 0.3, 0), 3)
        for z, zz in ((-1.19, -1.235), (-1.42, -1.362)):
            beam(G, "Alloy", "rear knuckle ear", [S(0.71, y - 0.034, zz), S(0.695, 0.25, (z + zz) / 2), S(0.668, 0.218, z)], [(0.02, 0.013), (0.017, 0.013), (0.017, 0.013)], (side, 0, 0), 3)
            bush(S(0.655, 0.212, z), (0, 0, 1), 0.017, 0.018)
        hub(side, REAR)
        # Upper arm.
        high = S(0.628, 0.537, REAR_Z)
        for z in (-1.225, -1.385):
            beam(G, "Alloy", "rear upper arm", [S(0.462, 0.527, z), S(0.53, 0.536, z + (REAR_Z - z) * 0.3), high], [(0.014, 0.012), (0.013, 0.011), (0.019, 0.012)], bow=2.6)
            bush(S(0.462, 0.527, z), (0, 0, 1), 0.017, 0.018)
            box(G, "Alloy", "upper arm bracket", S(0.437, 0.512, z), (0.034, 0.04, 0.03), 0.005)
        ball(high, (0, -1, 0), 0.015)
        # Front lower link, radius rod, and the wide rear lower link that carries the spring.
        beam(G, "Alloy", "front lower link", [S(0.4, 0.262, -1.19), S(0.52, 0.232, -1.19), S(0.655, 0.212, -1.19)], (0.0125, 0.014), bow=3)
        beam(G, "Alloy", "radius rod", [S(0.47, 0.3, -0.945), S(0.55, 0.258, -1.045), S(0.645, 0.216, -1.165)], (0.012, 0.013), bow=2.6)
        bush(S(0.47, 0.3, -0.945), (0.6, 0, 0.8), 0.02, 0.02)
        box(G, "Alloy", "radius rod bracket", S(0.452, 0.355, -0.945), (0.03, 0.12, 0.04), 0.005)
        beam(G, "Alloy", "rear lower link", [S(0.395, 0.262, -1.455), S(0.45, 0.244, -1.46), S(0.52, 0.226, -1.465), S(0.59, 0.216, -1.45), S(0.655, 0.212, -1.42)], [(0.018, 0.015), (0.045, 0.014), (0.056, 0.014), (0.042, 0.013), (0.016, 0.014)], bow=3, seg=16)
        s0, s1 = S(0.525, 0.247, -1.468), S(0.518, 0.468, -1.468)
        d = (s1 - s0).normalized()
        lathe(G, "Rubber", "rear spring lower seat", s0 - d * 0.012, s1, [(0, 0.05), (0.006, 0.05), (0.007, 0.034), (0.03, 0.03)], 24)
        coil(G, "rear coil spring", s0, s1, 0.043, 0.0068, 5.6)
        lathe(G, "Rubber", "rear spring upper seat", s1 + d * 0.005, s1 + d, [(0, 0.03), (0, 0.05), (0.008, 0.051), (0.018, 0.045)], 24)
        # Separate monotube damper ahead of the axle.
        damper(S(0.592, 0.262, -1.178), S(0.56, 0.74, -1.12), 0.0225)
        lathe(G, "Rubber", "rear damper top mount", S(0.5605, 0.732, -1.121), S(0.5575, 0.777, -1.1155), [(0, 0.03), (0.004, 0.036), (0.022, 0.036), (0.026, 0.028)], 20)
        box(G, "Alloy", "damper lower bracket", S(0.594, 0.236, -1.182), (0.034, 0.05, 0.034), 0.006)
        cyl(G, "Rubber", "anti-roll bar bush", S(0.3, 0.375, -1.575), S(0.335, 0.375, -1.575), 0.019, 16)
        box(G, "Alloy", "anti-roll bar bracket", S(0.3175, 0.404, -1.565), (0.03, 0.05, 0.02), 0.004)
        drop_link(S(0.606, 0.338, -1.445), S(0.606, 0.225, -1.44))


def build():
    front()
    rear()
    for side in (1, -1):
        for spec, pistons in ((FRONT, (-0.3, 0.3)), (REAR, (0.0,))):
            wheel(side, spec)
            brake(side, spec, pistons)
