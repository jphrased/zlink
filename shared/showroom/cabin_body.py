"""Doors, footwells, pedals, rear and roof lining. Measured from photographs unless a comment says estimate."""
from cabin_kit import *


rows_at = lambda table, x: A([np.interp(x, *A(sorted((r[0], r[k]) for r in table)).T) for k in range(1, len(table[0]))])


# ---------------------------------------------------------------- doors (driver's side; the passenger door is the mirrored node)
# Along the door (z): band top, band bottom, armrest top, armrest bottom, map pocket lip
DOOR = [(0.36, 0.802, 0.752, 0.606, 0.606, 0.486), (0.20, 0.808, 0.757, 0.606, 0.606, 0.488), (0.08, 0.812, 0.778, 0.608, 0.600, 0.492), (-0.03, 0.813, 0.783, 0.613, 0.582, 0.496),
        (-0.19, 0.791, 0.768, 0.632, 0.577, 0.524), (-0.35, 0.770, 0.751, 0.644, 0.592, 0.555), (-0.50, 0.752, 0.735, 0.650, 0.611, 0.560), (-0.62, 0.742, 0.727, 0.654, 0.622, 0.562)]
# The card is wider at the top: front and rear edge by height
FRONT = [(0.28, 0.400), (0.42, 0.392), (0.60, 0.365), (0.70, 0.320), (0.75, 0.268), (0.80, 0.268), (0.86, 0.300), (0.90, 0.330), (0.935, 0.358)]
REAR = [(0.28, -0.290), (0.42, -0.345), (0.60, -0.490), (0.80, -0.562), (0.92, -0.602), (0.94, -0.606)]
POD_AT, POD_R = (0.881, 0.053), (0.124, 0.046)  # handle and vent pod: centre (y, z), half length and height
VENT_AT, BOWL_AT = 0.072, -0.066  # from the pod centre, along the door


SWITCH_AT = (0.6120, 0.676, 0.018)


def door_switches(part, marks, s):
    """Keys on the armrest panel; s = 1 driver, -1 passenger. The passenger has one window key and a lock key (photos jal_04, jal_08)."""
    f = Frame(SWITCH_AT * A([s, 1, 1]), unit(A([-s * 0.90, 0.44, 0])))
    ang = s * np.arctan(0.52)
    turn = A([[cos(ang), sin(ang)], [-sin(ang), cos(ang)]])
    spot = lambda a, b: A([s * (a - b * 0.45), 0.010 + a * 0.52 + b])  # a = forwards along the panel, b = across it
    two = s > 0
    wide = 0.0310 if two else 0.0170
    well = rect(0.0400, wide, 0.0025, 2) @ turn + spot(-0.022, 0)
    part.rings(PIANO, f, [(well, 0.0055), (well, 0.0072), (inset(well, 0.0008), 0.0075), (inset(well, 0.0018), 0.0063)], True, 45)
    for b in (-0.0072, 0.0072) if two else (0,):
        at = spot(-0.0305, b)
        key = rect(0.0190, 0.0132, 0.0018, 2) @ turn + at
        part.slab(SOFT, f, key, 0.0048, 0.0012, 0.0060)
        label(marks, "Window", Frame(f(*at), f.c), 0.0111, turn=ang)
    for b, mark in ((-0.0070, "Lock"), (0.0078, "Lock")) if two else ((0, "Lock"),):
        at = spot(0.0130, b)
        key = rect(0.0165, 0.0115, 0.0018, 2) @ turn + at
        part.slab(PLASTIC, f, key, 0.0034, 0.0010, 0.0060)
        label(marks, mark, Frame(f(*at), f.c), 0.0097, turn=ang)
    if two:  # mirror joystick
        g = Frame(f(*spot(0.0480, 0.002)), f.c)
        part.rings(PLASTIC, g, [(circle(0.0095, 18), 0.0055), (circle(0.0095, 18), 0.0072), (circle(0.0066, 18), 0.0074), (circle(0.0060, 18), 0.0110), (circle(0.0070, 18), 0.0125), (circle(0.0070, 18), 0.0165), (circle(0.0060, 18), 0.0178)], True, 45)
        label(marks, "Mirror", g, 0.0181)


def door(part):
    COLS = 20
    u = np.linspace(0, 1, COLS)

    def run(levels, n):
        """levels(z) lists (x, y) down the door; every level is cut to its own front and rear edge."""
        P = np.zeros((n, COLS, 3))
        for j, t in enumerate(u):
            z = 0.35 - 0.95 * t
            pts = catmull(A(levels(z), float), n) if n > 2 else A(levels(z), float)
            for i, (x, y) in enumerate(pts):
                f, r = np.interp(y, *A(FRONT).T), np.interp(y, *A(REAR).T)
                zz = f + (r - f) * t
                P[i, j] = (x + 0.010 * max(0, (zz - 0.16) / 0.2) - 0.006 * max(0, (-0.35 - zz) / 0.25), y, zz)
        return P

    d = lambda z: rows_at(DOOR, z)
    arm = lambda z: np.clip((0.09 - z) / 0.16, 0, 1) ** 0.7  # how far the armrest stands out of the card
    HIP = 0.616
    upper = run(lambda z: [(0.708, 0.9365), (0.684, 0.9355), (0.655, 0.929), (0.637, 0.916), (0.628, 0.895), (0.6235, 0.865), (0.619, 0.838), (0.612, d(z)[0] + 0.004), (HIP, d(z)[0])], 12)
    band = run(lambda z: [(HIP, d(z)[0]), (HIP - 0.0065, d(z)[0] * 0.86 + d(z)[1] * 0.14), (HIP - 0.0100, d(z)[0] * 0.5 + d(z)[1] * 0.5), (HIP - 0.0065, d(z)[0] * 0.14 + d(z)[1] * 0.86), (HIP, d(z)[1])], 6)
    inset_ = run(lambda z: [(HIP, d(z)[1]), (0.625, d(z)[1] - 0.012), (0.634, d(z)[1] * 0.55 + d(z)[2] * 0.45), (0.634 - 0.010 * arm(z), d(z)[2] + 0.022), (0.618 - 0.014 * arm(z), d(z)[2] + 0.005), (0.612 - 0.028 * arm(z), d(z)[2])], 8)
    rest = run(lambda z: [(0.612 - 0.028 * arm(z), d(z)[2]), (0.612 - 0.035 * arm(z), d(z)[2] * 0.75 + d(z)[3] * 0.25), (0.612 - 0.034 * arm(z), d(z)[2] * 0.3 + d(z)[3] * 0.7), (0.612 - 0.024 * arm(z), d(z)[3])], 5)
    lower = run(lambda z: [(0.612 - 0.024 * arm(z), d(z)[3]), (0.620, d(z)[3] - 0.008), (0.634, d(z)[3] * 0.6 + d(z)[4] * 0.4), (0.640, d(z)[4] + 0.004)], 5)
    pocket = run(lambda z: [(0.640, d(z)[4] + 0.004), (0.622, d(z)[4] + 0.002), (0.6165, d(z)[4] - 0.004), (0.6155, d(z)[4] - 0.030), (0.617, 0.420), (0.608, 0.355), (0.604, 0.300), (0.603, 0.286)], 8)
    # Rows and columns of the upper card that the pod replaces
    mid = upper[6, :, 2]
    j0, j1 = int(np.searchsorted(-mid, -(POD_AT[1] + POD_R[0] + 0.004)) - 1), int(np.searchsorted(-mid, -(POD_AT[1] - POD_R[0] - 0.004)))
    ys = upper[:, (j0 + j1) // 2, 1]
    i0, i1 = int(np.searchsorted(-ys, -(POD_AT[0] + POD_R[1] + 0.001)) - 1), int(np.searchsorted(-ys, -(POD_AT[0] - POD_R[1] - 0.001)))
    i1 = min(i1, len(ys) - 2)
    IN = (-1, 0, 0)
    part.grid(SOFT, upper, IN, crease=60, skip=lambda i, j: i0 <= i < i1 and j0 <= j < j1)
    for mat, P in ((RED, band), (SUEDE, inset_), (RED, rest), (SOFT, lower), (SOFT, pocket)):
        part.grid(mat, P, IN, crease=60)
    for P in (upper, band, inset_, rest, lower, pocket):  # returns at both ends, so the card has thickness
        for j, dz in ((0, 0.006), (-1, -0.006)):
            part.grid(SOFT, [P[:, j], P[:, j] + [0.030, 0, dz]], (0, 0, dz), crease=60)

    # Pod: a shallow oval dish with the round vent at the front and the handle bowl behind it
    pod = Frame((0.6215, *POD_AT), unit(A([-1, 0.10, 0])))
    oval = circle(POD_R[0], 32, POD_R[1])
    part.port(SOFT, upper, (i0, i1), (j0, j1), pod, oval)
    floor_ = -0.017
    part.rings(SOFT, pod, [(oval, 0.0), (inset(oval, 0.0015), -0.0012), (inset(oval, 0.0060), floor_ + 0.004), (inset(oval, 0.0110), floor_)], True, 60, PLASTIC)
    r = 0.0335
    ring = lambda q: circle(q, 24) + [VENT_AT, 0]
    part.rings(GUNMETAL, pod, [(ring(r), floor_), (ring(r), 0.0005), (ring(r - 0.0010), 0.0018), (ring(r - 0.0030), 0.0018), (ring(r - 0.0042), 0.0002)], False, 45)
    part.rings(PLASTIC, pod, [(ring(r - 0.0042), 0.0002), (ring(r - 0.0050), -0.0100)], True, 45)
    for b in (-0.0185, -0.0093, 0.0, 0.0093, 0.0185):
        w = ((r - 0.0052) ** 2 - b * b) ** 0.5
        part.slab(SOFT, pod, rect(2 * w, 0.0030, 0.0010, 1) + [VENT_AT, b], 0.0085, 0.0008, -0.0100)
    bowl = lambda x, y: circle(x, 26, y) + [BOWL_AT, 0]
    part.rings(SATIN, pod, [(bowl(0.0480, 0.0385), floor_), (bowl(0.0480, 0.0385), -0.0010), (bowl(0.0468, 0.0373), 0.0008), (bowl(0.0425, 0.0330), 0.0002), (bowl(0.0370, 0.0275), -0.0090), (bowl(0.0330, 0.0235), -0.0150)], True, 50, PLASTIC)
    t = np.linspace(-1, 1, 7)
    grip = [pod(BOWL_AT + 0.0165 + 0.006 * (1 - q * q), 0.0290 * q, -0.0040 + 0.0085 * (1 - q * q)) for q in t]
    part.tube(SATIN, grip, rect(0.0060, 0.0150, 0.0025, 2), pod.a, caps=True)
    part.slab(PLASTIC, pod, rect(0.0170, 0.0120, 0.0035, 3) + [BOWL_AT - 0.012, 0.002], 0.0100, 0.0012, -0.0150)
    part.slab(GUNMETAL, pod, rect(0.0110, 0.0060, 0.0020, 2) + [BOWL_AT - 0.012, 0.002], 0.0022, 0.0008, -0.0052)

    # Switch panel let into the armrest, and the finger pocket behind it
    sw = Frame(SWITCH_AT, unit(A([-0.90, 0.44, 0])))
    lens = lambda pts: catmull(A(pts + pts[:3]), (len(pts) + 2) * 3 + 1)[3:-6]
    slope = lambda z: 0.010 + (z - 0.018) * 0.52
    outline = [(z - 0.018, slope(z) + h) for z, h in ((0.118, -0.004), (0.060, -0.028), (-0.030, -0.031), (-0.082, -0.022), (-0.094, 0.004), (-0.066, 0.025), (0.010, 0.026), (0.080, 0.016))][::-1]
    o = lens(outline)
    area = np.cross(np.append(o[8] - o[0], 0), np.append(o[16] - o[8], 0))[2]
    o = o if area > 0 else o[::-1]
    part.rings(PLASTIC, sw, [(inset(o, -0.004), -0.016), (inset(o, -0.001), 0.0030), (inset(o, 0.0008), 0.0052), (inset(o, 0.0030), 0.0060)], True, 50)
    dent = rounded([(-0.075, -0.013), (0.078, -0.015), (0.078, 0.014), (-0.075, 0.003)], [0.005, 0.010, 0.010, 0.005], 3)
    pull = Frame((0.6105, 0.655, -0.160), unit(A([-0.90, 0.44, 0])))
    part.rings(PLASTIC, pull, [(inset(dent, -0.002), -0.010), (inset(dent, -0.001), 0.0018), (dent, 0.0024), (inset(dent, 0.0016), 0.0008), (inset(dent, 0.0042), -0.0100)], True, 50)

    # Speaker grille: a tall three-cornered panel ahead of the armrest (shape from photo jal_04, size an estimate)
    spk = Frame((0.6120, 0.430, 0.245), unit(A([-1, -0.02, 0])))
    tri = rounded([(-0.070, -0.095), (0.100, -0.095), (0.078, 0.110), (0.050, 0.110)], [0.016, 0.016, 0.010, 0.010], 4)
    part.rings(PLASTIC, spk, [(tri, -0.012), (tri, 0.0030), (inset(tri, 0.0014), 0.0044), (inset(tri, 0.0040), 0.0044), (inset(tri, 0.0052), 0.0024)], True, 50, PERFORATED)
    lamp = Frame((0.6120, 0.532, -0.415), unit(A([-1, 0.05, 0])))
    part.slab(RED, lamp, rect(0.056, 0.022, 0.006, 3), 0.0060, 0.0020)
    # Stitch lines under the band and along the armrest
    for S, row, a, b in ((Sheet(inset_, IN), 0.055, 0.02, 0.97), (Sheet(inset_, IN), 0.90, 0.36, 0.95)):
        q, n = S.at(row, np.linspace(a, b, 40), 0.0003)
        part.dashes(STITCH, q, n, 0.0062, 0.0105, 0.0012, 0.0006)


# ---------------------------------------------------------------- footwells
FLOOR = [(0.752, 0.592), (0.700, 0.490), (0.655, 0.402), (0.622, 0.338), (0.590, 0.302), (0.545, 0.288), (0.40, 0.2875), (0.17, 0.2900), (0.00, 0.2985), (-0.09, 0.3025), (-0.20, 0.288), (-0.32, 0.268), (-0.42, 0.262), (-0.475, 0.268), (-0.515, 0.345), (-0.572, 0.478)]
floor_y = lambda z: np.interp(z, *A(FLOOR[::-1]).T)
z_badge = [(-0.5, -0.36), (0.30, -0.36), (0.5, -0.12), (-0.02, -0.12), (0.5, 0.36), (-0.30, 0.36), (-0.5, 0.12), (0.02, 0.12)]


def badge(part, frame, width, mat=ALUMINIUM):
    """The small Z emblem: three bars, corners cut as on the real badge."""
    w = width
    for bar in ([(-0.46, 0.20), (0.50, 0.20), (0.50, 0.34), (-0.34, 0.34)], [(-0.50, -0.34), (-0.26, -0.34), (0.50, 0.20), (0.26, 0.20)], [(-0.50, -0.34), (0.34, -0.34), (0.46, -0.20), (-0.50, -0.20)]):
        part.rings(mat, frame, [(A(bar) * w, 0.0), (A(bar) * w, 0.0012)], True, 40)


def footwell(part):
    path = catmull(A(FLOOR), 20)
    for s in (-1, 1):
        rows = []
        for z, y in path:
            t = np.clip((y - 0.30) / 0.28, 0, 1)
            inner = 0.150 - 0.035 * np.clip((0.25 - z) / 0.35, 0, 1)
            out = 0.034 * np.clip((z - 0.40) / 0.10, 0, 1)  # the footwell widens ahead of the door
            wall = lambda h: max(y, min(y + h, 0.60))
            rows.append([(s * x, h, z) for x, h in ((inner - 0.006, wall(0.150)), (inner, wall(0.075)), (inner + 0.012, wall(0.022)), (inner + 0.034, wall(0.004)), (0.24, y), (0.35, y - 0.001), (0.46, y), (0.555 + out, wall(0.003)), (0.583 + out, wall(0.016)), (0.597 + out, wall(0.052)), (0.602 + out, wall(0.110)))])
        part.grid(CARPET, catmull(A(rows).transpose(1, 0, 2), 12).transpose(1, 0, 2), (0, 1, -0.2), crease=60)
        # Sill trim between the carpet and the door opening
        sill = [[(s * x, floor_y(z) + h, z) for x, h in ((0.590, 0.030), (0.592, 0.066), (0.600, 0.080), (0.622, 0.084), (0.640, 0.070))] for z in np.linspace(0.52, -0.47, 9)]
        part.grid(PLASTIC, catmull(A(sill), 13), (-s, 1, 0), crease=60)

        # Kick panel ahead of the door and the jamb behind it close the footwell to the body
        part.grid(PLASTIC, [[(s * x, y, z) for y in (0.27, 0.45, 0.62, 0.70)] for x, z in ((0.641, 0.755), (0.641, 0.50), (0.644, 0.42), (0.668, 0.372), (0.672, 0.300))], (-s, 0, 0))
        # Backing strip behind the joint of dash and door
        part.grid(PLASTIC, [[(s * x, y, z) for x in (0.585, 0.640, 0.704)] for y, z in ((0.560, 0.420), (0.690, 0.340), (0.780, 0.300), (0.850, 0.345), (0.905, 0.385), (0.937, 0.420))], (0, 0, -1))
        part.grid(PLASTIC, [[(s * 0.624, y, z) for y in (0.27, 0.45, 0.64)] for z in (-0.24, -0.45, -0.60)], (-s, 0, 0))

        # Mat: 7 mm thick with a rolled edge. The driver's mat is cut out for the pedals and has a ribbed heel pad.
        if s > 0:
            shape = [(0.180, 0.120), (0.180, 0.375), (0.205, 0.420), (0.262, 0.452), (0.380, 0.470), (0.520, 0.470), (0.548, 0.440), (0.562, 0.300), (0.568, 0.120)]
        else:
            shape = [(-0.565, 0.120), (-0.560, 0.400), (-0.530, 0.520), (-0.470, 0.548), (-0.260, 0.548), (-0.205, 0.520), (-0.180, 0.400), (-0.180, 0.120)]
        o = A([(-x, z) for x, z in shape])
        o = o if np.cross(np.append(o[1] - o[0], 0), np.append(o[3] - o[1], 0))[2] > 0 else o[::-1]
        o = rounded(o, 0.030, 3)
        lie = lambda q, c: A([(-a, floor_y(b) + c, b) for a, b in q])
        base = Frame((0, 0, 0), (0, 1, 0), (0, 0, 1))
        for mat, prof, cap in ((PLASTIC, ((0.0, 0.0), (0.0004, 0.0060), (0.0030, 0.0085), (0.0080, 0.0085), (0.0095, 0.0070)), False), (CARPET, ((0.0095, 0.0070), (0.0100, 0.0070)), True)):
            part.rings(mat, base, [(inset(o, d), floor_y(inset(o, d)[:, 1]) + c) for d, c in prof], cap, 50)
        if s > 0:
            for k in range(7):
                z = 0.235 + 0.026 * k
                part.grid(PLASTIC, [[(x, floor_y(z + d) + c, z + d) for x in (0.262, 0.350, 0.440)] for d, c in ((-0.0105, 0.0072), (-0.0085, 0.0108), (0.0085, 0.0108), (0.0105, 0.0072))], (0, 1, 0), crease=30)
        up = A([0, 1, 0.01])
        f = Frame((s * 0.225, floor_y(0.180) + 0.0082, 0.180), up, (0, 0, 1))
        badge(part, f, 0.036)

    # Dead pedal, hard against the outer wall (photos jal_08, yank_27)
    rest = Frame((0.602, 0.352, 0.578), unit(A([-0.12, 0.44, -0.90])))
    plate = rounded([(-0.032, -0.112), (0.024, -0.112), (0.028, 0.112), (-0.020, 0.112)], 0.008, 3)
    part.slab(PLASTIC, rest, inset(plate, -0.007), 0.014, 0.004, -0.030)
    part.slab(ALUMINIUM, rest, plate, 0.0045, 0.0015, -0.016)
    for a in (-0.014, 0.001, 0.016):
        part.slab(PLASTIC, rest, rect(0.0065, 0.184, 0.0030, 2) + [a, 0], 0.0030, 0.0010, -0.0125)


# ---------------------------------------------------------------- pedals, in world space; cabin.py moves them under their pivots
PEDALS = dict(Clutch=0.526, Brake=0.424, Throttle=0.294)  # photo positions, brought forward along the line of sight to clear the carpet
PEDAL_PIVOT = dict(Clutch=(0.700, 0.600), Brake=(0.700, 0.600), Throttle=(0.520, 0.630))


def pedal(name):
    part = Part("Pedal_" + name)
    x = PEDALS[name]
    if name == "Throttle":
        f = Frame((x, 0.392, 0.548), unit(A([0, 0.36, -0.93])))
        body = rounded([(-0.0170, -0.085), (0.0320, -0.085), (0.0320, -0.052), (0.0225, -0.045), (0.0180, 0.085), (-0.0125, 0.085)], [0.004, 0.004, 0.004, 0.006, 0.005, 0.005], 2)
        part.slab(PLASTIC, f, rounded([(-0.0185, -0.087), (0.0335, -0.087), (0.0290, 0.087), (-0.0140, 0.087)], 0.005, 2), 0.0070, 0.0015, -0.0090)
        part.slab(ALUMINIUM, f, body, 0.0040, 0.0012, -0.0025)
        for a in (-0.0072, 0.0022, 0.0116):
            part.slab(PLASTIC, f, rounded([(a - 0.0032, -0.070), (a + 0.0024, -0.070), (a + 0.0024, 0.078), (a - 0.0024, 0.078)], 0.0014, 1), 0.0024, 0.0008, 0.0012)
        part.tube(PLASTIC, [(x, 0.440, 0.560), (x, 0.520, 0.600), (x, 0.600, 0.622)], rect(0.020, 0.012, 0.003, 2), (0, 0, 1), caps=True)
        return part
    y = 0.452
    f = Frame((x, y, 0.520), unit(A([0, 0.30, -0.95])))
    shape = rounded([(-0.0205, -0.034), (0.0205, -0.034), (0.0330, 0.002), (0.0330, 0.032), (-0.0330, 0.032), (-0.0330, 0.002)], [0.007, 0.007, 0.014, 0.006, 0.006, 0.014], 3)
    part.slab(PLASTIC, f, inset(shape, -0.0012), 0.0070, 0.0020, -0.0085)
    part.slab(ALUMINIUM, f, shape, 0.0042, 0.0014, -0.0020)
    for k, w in enumerate((0.054, 0.054, 0.052, 0.046)):
        part.slab(PLASTIC, f, rect(w, 0.0062, 0.0020, 1) + [0, 0.0235 - 0.0118 * k], 0.0030, 0.0010, 0.0014)
    foot = rounded([(-0.0165, -0.0325), (0.0165, -0.0325), (0.0205, -0.0185), (-0.0205, -0.0185)], 0.003, 2)
    part.slab(PLASTIC, f, foot, 0.0034, 0.0012, 0.0014)
    part.tube(PLASTIC, catmull([f(0, 0, -0.006), (x, y + 0.045, 0.575), (x, 0.590, 0.596), (x, 0.715, 0.600)], 7), rect(0.012, 0.024, 0.004, 2), (1, 0, 0), caps=False)
    return part


# ---------------------------------------------------------------- behind the seats
def rear(part):
    # Carpeted step, bulkhead and shelf across the full width, then the cargo floor
    hump = lambda x, h: h * np.clip((0.13 - abs(x)) / 0.05, 0, 1)
    xs = (-0.598, -0.575, -0.45, -0.30, -0.14, -0.11, -0.07, 0, 0.07, 0.11, 0.14, 0.30, 0.45, 0.575, 0.598)
    step = [(-0.560, 0.466, 1.0, 0.10), (-0.620, 0.523, 0.995, 0.06), (-0.690, 0.566, 0.985, 0.050), (-0.735, 0.568, 0.955, 0.050), (-0.800, 0.560, 0.93, 0.065), (-0.842, 0.565, 0.90, 0.075), (-0.858, 0.600, 0.87, 0.070), (-0.860, 0.700, 0.86, 0.0), (-0.864, 0.752, 0.86, 0.0), (-0.882, 0.768, 0.86, 0.0), (-0.945, 0.768, 0.86, 0.0), (-0.966, 0.757, 0.86, 0.0), (-0.984, 0.692, 0.86, 0.0), (-1.000, 0.676, 0.86, 0.0)]
    part.grid(CARPET, catmull(A([[(x * w, y + hump(x, h), z) for x in xs] for z, y, w, h in step]), 17), (0, 1, 0.6), crease=60)
    part.grid(CARPET, [[(x, 0.6745 + (abs(x) < 0.4) * 0.001, z) for x in (-0.500, -0.35, 0, 0.35, 0.500)] for z in (-0.995, -1.2, -1.45, -1.70, -1.870)], (0, 1, 0), crease=60)
    badge(part, Frame((0.0, 0.6765, -1.715), (0, 1, 0), (0, 0, 1)), 0.060)
    # Brushed bar between the padded mounts, with three grooves along its rear face
    sec = rounded([(-0.050, -0.020), (0.050, -0.026), (0.052, 0.016), (-0.044, 0.026)], [0.016, 0.018, 0.016, 0.018], 4)
    n = len(sec)
    bar = Frame((0, 0.828, -0.930), (1, 0, 0), (0, 1, 0))
    axis = [(x, 0.826, -0.930) for x in (-0.455, 0.455)]
    part.tube(ALUMINIUM, axis, sec, (0, 0.94, 0.34))
    for c in (-0.018, 0.0, 0.018):
        base = A([0, 0.826, -0.930]) + unit(A([0, 0.94, 0.34])) * (0.0215 - c * 0.12) - unit(A([0, -0.34, 0.94])) * c
        part.grid(PLASTIC, [[base + [x, 0, 0] - unit(A([0, -0.34, 0.94])) * w for x in (-0.452, 0.452)] for w in (-0.0018, 0.0018)], (0, 1, -0.2))
    for s in (-1, 1):  # padded mounts
        rows = []
        for x, k in ((0.420, 0.90), (0.430, 1.00), (0.475, 1.06), (0.530, 1.10), (0.575, 1.10)):
            o = rounded([(-0.075, -0.130), (0.078, -0.130), (0.070, 0.036), (-0.060, 0.046)], [0.02, 0.02, 0.036, 0.036], 4) * [k, 1] + [0, (k - 1) * 0.05]
            rows.append([(s * x, 0.836 + b, -0.930 + a) for a, b in o])
        loft(part, SOFT, rows, (True, False), 60)
    # Seat belts: strap from the pillar down the outer side of the seat, with the tongue on it
    for s in (-1, 1):
        strap = catmull(A([(s * 0.592, 1.010, -0.735), (s * 0.588, 0.90, -0.660), (s * 0.588, 0.70, -0.585), (s * 0.590, 0.48, -0.520), (s * 0.592, 0.335, -0.470)]), 9)
        side = A([0, 0.35, 0.94]) * 0.023
        part.grid(PLASTIC, [strap - side, strap + side], (-s, 0, 0.1), crease=60)
        f = Frame(strap[4] + A([-s * 0.004, 0, 0]), (-s, 0, 0.1))
        part.slab(PLASTIC, f, rect(0.056, 0.030, 0.006, 3), 0.006, 0.002)
        part.slab(ALUMINIUM, f, rect(0.026, 0.040, 0.004, 2) + [0, -0.032], 0.0020, 0.0008)
        part.slab(PLASTIC, Frame(strap[0] + A([0, 0.004, 0]), (-s, 0, 0.35)), rect(0.070, 0.040, 0.010, 3), 0.016, 0.005, -0.006)


# ---------------------------------------------------------------- roof lining, visors, map lamps, mirror
ROOF = [(0.078, 1.232), (0.030, 1.200), (-0.060, 1.222), (-0.170, 1.251), (-0.300, 1.272), (-0.450, 1.262), (-0.600, 1.243), (-0.710, 1.160), (-0.800, 1.151), (-0.920, 1.144)]
MIRROR = Frame((0.004, 1.172, 0.112), unit(A([0.22, -0.10, -1])))  # turned a little towards the driver


def roof(part, glass):
    path = catmull(A(ROOF), 19)
    xs = A([-0.425, -0.40, -0.30, -0.15, 0, 0.15, 0.30, 0.40, 0.425])
    crown = lambda x: -0.030 * (x / 0.42) ** 4
    part.grid(SUEDE, [[(x, y + crown(x) * np.clip((-z) / 0.3, 0, 1), z) for x in xs] for z, y in path], (0, -1, 0), crease=60)
    for s in (-1, 1):  # sun visors
        v = Frame((s * 0.300, 1.2105, -0.062), unit(A([0, -1, -0.27])), (0, 0, 1))
        o = rounded([(-0.165, -0.074), (0.165, -0.074), (0.165, 0.074), (-0.165, 0.074)], 0.018, 4)
        part.rings(SOFT, v, [(inset(o, 0.004), -0.006), (o, 0.002), (inset(o, 0.0012), 0.0060), (inset(o, 0.0050), 0.0085)], True, 60)
        part.slab(PLASTIC, v, rect(0.150, 0.062, 0.006, 3) + [0, 0.004], 0.0014, 0.0006, 0.0085)
        part.tube(PLASTIC, [v(a, 0.066, 0.004) for a in (-0.178, 0.178)], circle(0.0055, 8), (0, 0, 1), caps=True)
    c = Frame((0, 1.2080, -0.040), unit(A([0, -1, -0.27])), (0, 0, 1))
    o = rounded([(-0.092, -0.066), (0.092, -0.066), (0.078, 0.066), (-0.078, 0.066)], 0.016, 4)
    part.rings(SOFT, c, [(inset(o, -0.004), -0.012), (o, 0.006), (inset(o, 0.0015), 0.0095), (inset(o, 0.0050), 0.0110)], True, 60)
    for s in (-1, 1):
        lens = rounded([(-0.026, -0.022), (0.026, -0.022), (0.022, 0.022), (-0.022, 0.022)], 0.006, 3) + [s * 0.052, 0.010]
        part.rings(PLASTIC, c, [(inset(lens, -0.0022), 0.0110), (inset(lens, -0.0014), 0.0124), (lens, 0.0124), (inset(lens, 0.0012), 0.0108)], True, 50, SATIN)
        part.slab(PLASTIC, c, rect(0.018, 0.012, 0.003, 2) + [s * 0.014, -0.036], 0.0024, 0.0010, 0.0110)
    part.slab(PLASTIC, c, rect(0.020, 0.030, 0.004, 3) + [0, 0.010], 0.0026, 0.0010, 0.0110)
    # Mirror: a thin-edged shell, dark glass and a ball-jointed stem up to the windscreen
    o = rounded([(-0.118, -0.029), (0.118, -0.029), (0.121, 0.031), (-0.121, 0.031)], 0.014, 5)
    part.rings(PLASTIC, MIRROR, [(o * 0.45, -0.034), (o * 0.86, -0.026), (o, -0.010), (o, -0.0015), (inset(o, 0.0008), 0.0), (inset(o, 0.0024), 0.0002), (inset(o, 0.0030), -0.0010)], False, 50)
    part.chart(PLASTIC, (p := MIRROR(*(o * 0.45).T, -0.034)), o * 0.45, [(0, k + 1, k) for k in range(1, len(o) - 1)], (0, 0, 1))
    glass.rings(GLASS, MIRROR, [(inset(o, 0.0030), -0.0010)], True, 40)
    part.tube(PLASTIC, [(0.002, 1.176, 0.140), (0.0, 1.188, 0.170), (0.0, 1.199, 0.212)], circle(0.0085, 10), (1, 0, 0), caps=True)
    part.slab(PLASTIC, Frame((0, 1.1975, 0.214), (0, -0.86, -0.50), (0, 0, 1)), rect(0.040, 0.052, 0.012, 3), 0.010, 0.004, -0.004)
