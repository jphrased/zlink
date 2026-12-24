"""Front seat, built once on the driver's side. cabin.py adds the passenger seat as a mirrored node of the same mesh."""
from cabin_kit import *


SEAT_X = 0.350  # centre of the seat; kept near the old seat, 6 mm outboard to line up with the wheel
BACK_BASE, BACK_LEAN = (0.418, -0.405), 20.5  # hinge line (y, z) and degrees of recline
# Backrest sections: height along the back, half widths (insert, bolster crest, outer), bolster height, thickness, front offset
BACK = [
    (-0.030, 0.122, 0.178, 0.205, 0.036, 0.095, -0.004), (0.060, 0.124, 0.188, 0.224, 0.058, 0.112, 0.010), (0.150, 0.124, 0.194, 0.238, 0.074, 0.122, 0.016),
    (0.250, 0.121, 0.190, 0.242, 0.072, 0.124, 0.013), (0.340, 0.124, 0.184, 0.238, 0.056, 0.120, 0.004), (0.420, 0.133, 0.182, 0.228, 0.038, 0.112, -0.004),
    (0.490, 0.134, 0.172, 0.210, 0.023, 0.100, -0.010), (0.540, 0.124, 0.152, 0.184, 0.012, 0.086, -0.015), (0.575, 0.104, 0.124, 0.148, 0.004, 0.066, -0.021),
    (0.594, 0.080, 0.094, 0.108, 0.000, 0.044, -0.030)]
# Cushion: centre line (y, z) from the hinge forward and down over the front edge, half widths, bolster height, side depth
CUSHION = [
    (0.436, -0.500, 0.122, 0.172, 0.202, 0.030, 0.060), (0.428, -0.400, 0.126, 0.180, 0.214, 0.046, 0.075), (0.430, -0.290, 0.130, 0.187, 0.224, 0.055, 0.085),
    (0.438, -0.180, 0.134, 0.192, 0.231, 0.056, 0.090), (0.450, -0.070, 0.139, 0.196, 0.236, 0.048, 0.090), (0.460, 0.010, 0.143, 0.196, 0.236, 0.036, 0.085),
    (0.462, 0.060, 0.143, 0.192, 0.230, 0.024, 0.075), (0.452, 0.096, 0.140, 0.186, 0.220, 0.013, 0.060), (0.428, 0.114, 0.136, 0.180, 0.210, 0.007, 0.045), (0.385, 0.112, 0.132, 0.174, 0.202, 0.004, 0.034)]
HEAD = [(0.000, 0.090, 0.024), (0.010, 0.114, 0.040), (0.045, 0.132, 0.054), (0.090, 0.135, 0.058), (0.140, 0.121, 0.055), (0.190, 0.099, 0.047), (0.222, 0.083, 0.036), (0.236, 0.060, 0.018)]
HEAD_AT, HEAD_LEAN = 0.609, 13  # distance above the hinge along the back, degrees

SHOULDER, ARCH, ARCH_AT = 0.034, 0.050, 0.455  # height of the shoulder peaks, drop and height of the arched insert seam

centre = lambda p: A([SEAT_X, 0, 0]) + p


def zones(wi, wb, wo, h, t, c):
    """Half section as separate runs that meet in shallow seams: insert, bolster, side and back. (across, outwards)"""
    groove = -0.0035 * min(1, h / 0.01 + 0.3)
    insert = [(0, c), (wi * 0.55, c + 0.0015), (wi - 0.010, c + 0.004), (wi - 0.0025, c + 0.001), (wi, c + groove)]
    b = c + h
    bolster = [insert[-1], (wi + 0.004, c + 0.004 + h * 0.10), (wi + (wb - wi) * 0.45, c + h * 0.62), (wb - (wb - wi) * 0.14, b * 0.98 + c * 0.02), (wb + (wo - wb) * 0.35, b - h * 0.05 - 0.001),
               (wo - (wo - wb) * 0.22, c + h * 0.62 - 0.004), (wo, c + h * 0.12 - 0.012), (wo - 0.0005, -t * 0.22 - 0.004)]
    return insert, bolster


def seat(part, fine):
    lean = BACK_LEAN * pi / 180
    up, out = A([0, cos(lean), -sin(lean)]), A([0, sin(lean), cos(lean)])
    base = centre(A([0, *BACK_BASE]))
    bump = lambda x: np.exp(-(x**2))

    def place(v, a, c):
        """Along the back, across, outwards. The shoulders rise beside the headrest and the insert ends in an arch."""
        peak = SHOULDER * np.clip((v - 0.42) / 0.14, 0, 1) * bump((abs(a) - 0.118) / 0.046)
        arch = ARCH * bump((v - ARCH_AT) / 0.085) * min(1, abs(a) / 0.133) ** 2
        return base + up * (v + peak - arch) + out * c + A([a, 0, 0])

    ROWS = 18
    st = catmull(A(BACK), ROWS)
    cut = int(np.argmin(np.abs(st[:, 0] - ARCH_AT)))
    sheets = {}
    for s in (-1, 1):
        ins, bol, side = [], [], []
        for v, wi, wb, wo, h, t, c in st:
            i, b = zones(wi, wb, wo, max(h, 0), t, c)
            ins.append([place(v, s * a, q) for a, q in i])
            bol.append([place(v, s * a, q) for a, q in b])
            e = b[-1]
            q0 = c - t
            side.append([place(v, s * a, q) for a, q in (e, (wo - 0.0005, e[1] - 0.004), (wo - 0.003, (e[1] + q0) / 2), (wo - 0.012, q0 * 0.86 + e[1] * 0.14), (wo - 0.034, q0 + 0.002), (wo * 0.72, q0 - 0.003), (wo * 0.36, q0 - 0.006), (0, q0 - 0.007))])
        for name, mat, rows, n in (("insert", PERFORATED, ins, 6), ("bolster", RED, bol, 11), ("side", LEATHER, side, 9)):
            P = A([catmull(r, n) for r in rows])
            if name == "insert":
                part.grid(LEATHER, P[cut:], out, crease=60)
                part.grid(mat, P[: cut + 1], out, crease=60)
            else:
                part.grid(mat, P, out if name == "bolster" else -out, crease=60)
            sheets[name, s] = Sheet(P, out if name != "side" else (s, 0, -0.4))
        # Rounded top edge between the headrest posts: front and back meet on a line.
        v, wi, wb, wo, h, t, c = st[-1]
        ridge = lambda a: place(v + 0.010, a * 0.94, c - t * 0.5)
        front = np.concatenate([sheets["insert", s].P[-1], sheets["bolster", s].P[-1][1:]])
        rear = sheets["side", s].P[-1]
        for mat, row in ((LEATHER, front), (LEATHER, rear)):
            x = row[:, 0] - SEAT_X
            part.grid(mat, [row, row * 0.35 + A([ridge(a) for a in x]) * 0.65 + up * 0.0035, [ridge(a) for a in x]], up, crease=70)
    # Lower edge of the back, closed towards the cushion
    v, wi, wb, wo, h, t, c = st[0]
    part.grid(PLASTIC, [[place(v, a * wo, c + 0.002) for a in (-0.98, 0, 0.98)], [place(v - 0.015, a * wo, c - t * 0.5) for a in (-0.9, 0, 0.9)], [place(v, a * wo, c - t) for a in (-0.98, 0, 0.98)]], -up)

    # Seams: arch and cross seam of the insert, stitching along the bolsters, piping on the side edge
    for s in (-1, 1):
        for row in (cut / (ROWS - 1), 0.42):
            q, n = sheets["insert", s].at(row, np.linspace(0, 0.95, 6), 0.0002)
            fine.seamline(PLASTIC, q, n, 0.0030, 0.0004)
        q, n = sheets["bolster", s].at(np.linspace(0.02, 0.93, 36), 0.80, 0.0003)
        fine.dashes(STITCH, q, n, 0.0062, 0.0105, 0.0012, 0.0006)
        q, n = sheets["bolster", s].at(np.linspace(0, 1, 21), 1.0)
        fine.seamline(LEATHER, q, n + A([s * 0.6, 0, 0]), 0.0050, 0.0022)
        # Panel seams on the back and the side
        t = np.linspace(0, 1, 16)
        q, n = sheets["side", s].at(0.04 + 0.85 * t, 0.66 - 0.09 * np.sin(t * pi), 0.0002)
        fine.seamline(PLASTIC, q, n, 0.0026, 0.0005)
        q, n = sheets["side", s].at(0.35 + 0.11 * np.linspace(0, 1, 8), np.linspace(0.03, 0.64, 8), 0.0002)
        fine.seamline(PLASTIC, q, n, 0.0026, 0.0005)

    # ------------------------------------------------ cushion
    RUN = 18
    path = catmull(A([[z, y] for y, z, *_ in CUSHION]), RUN)  # (z, y)
    tang = unit(np.gradient(path, axis=0))
    norm = np.stack([-tang[:, 1], tang[:, 0]], 1)
    dims = catmull(A([row[2:] for row in CUSHION]), RUN)
    put = lambda k, a, c: centre(A([a, path[k, 1] + norm[k, 1] * c, path[k, 0] + norm[k, 0] * c]))
    floor_y = 0.338
    for s in (-1, 1):
        ins, bol, side = [], [], []
        for k, (wi, wb, wo, h, d) in enumerate(dims):
            i, b = zones(wi, wb, wo, h, d * 2.2, 0.0)
            ins.append([put(k, s * a, q) for a, q in i])
            row = [put(k, s * a, q) for a, q in b]
            bol.append(row)
            e = row[-1]
            low = max(floor_y, min(e[1] - 0.012, floor_y + 0.0))
            side.append([e, e * [1, 0, 1] + [-s * 0.004, max(e[1] - 0.010, low), 0], e * [1, 0, 1] + [-s * 0.012, (e[1] + low) / 2, 0], e * [1, 0, 1] + [-s * 0.016, low, 0]])
        for name, mat, rows, n, hint in (("cushion", PERFORATED, ins, 7, (0, 1, 0.3)), ("thigh", RED, bol, 11, (s * 0.3, 1, 0.3)), ("skirt", PLASTIC, side, 4, (s, 0, 0))):
            P = A([catmull(r, n) for r in rows])
            if name != "cushion":
                part.grid(mat, P, hint, crease=60)
            sheets[name, s] = Sheet(P, hint)
        q, n = sheets["thigh", s].at(np.linspace(0.08, 0.84, 36), 0.80, 0.0003)
        fine.dashes(STITCH, q, n, 0.0062, 0.0105, 0.0012, 0.0006)
        q, n = sheets["thigh", s].at(np.linspace(0, 1, 21), 1.0)
        fine.seamline(LEATHER, q, n + A([s * 0.6, 0, 0]), 0.0050, 0.0022)
    # Front valance below the leather edge
    k = RUN - 1
    lip = [put(k, a * dims[k, 1], 0.001) for a in np.linspace(-1.12, 1.12, 9)]
    part.grid(PLASTIC, [lip, [p * [1, 0, 1] + [0, floor_y, -0.012] for p in lip]], (0, 0, 1))
    # The insert is two padded panels that meet in an S-curved seam, with a leather tongue at the front (photos jal_08, yank_27)
    whole = Sheet(np.concatenate([sheets["cushion", 1].P[:, ::-1], sheets["cushion", -1].P[:, 1:]], 1), (0, 1, 0.2))
    j = np.linspace(0, 12, 17)
    off = np.abs(j - 6) / 6
    bend = np.clip((off - 0.18) / 0.78, 0, 1)
    top = int(np.argmax(path[:, 0]))
    along = lambda z: np.interp(z, path[: top + 1, 0], np.arange(top + 1))  # row of the sheet at a distance from the hinge line
    meet = along(-0.085 - 0.165 * bend * bend * (3 - 2 * bend))
    flat = 1 - off**6
    swell = lambda end, steps: [whole(meet + (end - meet) * q, j, (h * flat)[:, None])[0] for q, h in steps]
    part.grid(PERFORATED, swell(0, ((0, -0.0012), (0.035, 0.0036), (0.09, 0.0066), (0.20, 0.0085), (0.40, 0.0080), (0.60, 0.0060), (0.80, 0.0030), (1, 0))), (0, 1, 0.3), crease=60)
    part.grid(PERFORATED, swell(RUN - 1, ((0, -0.0012), (0.05, 0.0024), (0.13, 0.0042), (0.28, 0.0045), (0.42, 0.0036), (0.55, 0.0025), (0.68, 0.0015), (0.80, 0.0008), (0.90, 0.0003), (1, 0))), (0, 1, 0.3), crease=60)
    t = np.linspace(0, pi, 15)
    front, point = along(0.098), along(-0.030)
    edge = np.stack([front - (front - point) * np.sin(t) ** 0.80, 6 + 3.1 * np.cos(t)], 1)
    tip = A([front, 6])
    fill = [(edge, 0.0)] + [((edge - tip) * f + tip, lift) for f, lift in ((0.93, 0.0058), (0.66, 0.0076), (0.33, 0.0080), (0.02, 0.0070))]
    part.grid(LEATHER, [whole(np.clip(e[:, 0], 0, RUN - 1), e[:, 1], up_)[0] for e, up_ in fill], (0, 1, 0.3), crease=60)
    q, n = whole(meet, j, -0.0008)
    fine.seamline(PLASTIC, q, n, 0.0022, 0.0006)

    # ------------------------------------------------ headrest
    hl = HEAD_LEAN * pi / 180
    foot = place(HEAD_AT, 0, 0.012)
    hu, ho = A([0, cos(hl), -sin(hl)]), A([0, sin(hl), cos(hl)])
    N = 24
    th = np.arange(N + 1) / N * tau
    rows = []
    for v, w, d in catmull(A(HEAD), 12):
        a, b = np.cos(th), np.sin(th)
        x, y = np.sign(a) * np.abs(a) ** 0.72 * w, np.sign(b) * np.abs(b) ** 0.80 * d
        bow = -0.020 * (v / 0.236 - 0.42) ** 2 * 1.6  # the front face is slightly hollow towards the top
        rows.append(foot + hu * v + x[:, None] * A([1, 0, 0]) + (y + bow)[:, None] * ho)
    P = A(rows)
    # Columns by angle: 0 = outboard side, 6 = front, 12 = inboard side, 18 = back
    for mat, a, b, hint in ((RED, 1, 4, ho), (LEATHER, 4, 8, ho), (RED, 8, 11, ho), (LEATHER, 11, 25, -ho)):
        cols = [c % N for c in range(a, b + 1)]
        part.grid(mat, P[:, cols], hint, crease=60)
    for row, d in ((P[0], -hu), (P[-1], hu)):
        m = row[:-1].mean(0)
        part.chart(LEATHER, np.concatenate([row[:-1], [m + d * 0.004]]), np.concatenate([np.stack([(row[:-1] - m) @ A([1, 0, 0]), (row[:-1] - m) @ ho], 1), [[0, 0]]]), [(i, (i + 1) % N, N) for i in range(N)], d, 70)
    head = Sheet(P, (0, 0, 1))
    mid = P[:, :-1].mean(1)
    for c in (4, 8, 1, 11):
        q = P[:, c]
        fine.seamline(PLASTIC, q, unit(q - mid), 0.0024, 0.0007)
    # Seam outline on the back of the headrest
    r = np.concatenate([np.linspace(1.2, 8.6, 8), np.full(6, 8.9), np.linspace(8.6, 1.2, 8)])
    c = np.concatenate([np.full(8, 15.0), np.linspace(15.4, 20.6, 6), np.full(8, 21.0)])
    q, _ = head(r, c)
    m = np.stack([np.interp(r, range(12), mid[:, k]) for k in range(3)], 1)
    fine.seamline(PLASTIC, q, unit(q - m), 0.0026, 0.0007)
    for s in (-1, 1):
        a = place(0.575, s * 0.058, -0.045)
        b = foot + hu * 0.03 + A([s * 0.058, 0, 0])
        fine.tube(GUNMETAL, [a, (a + b) / 2, b], circle(0.0062, 10), (0, 0, 1))
        fine.rings(PLASTIC, Frame(place(0.602, s * 0.058, -0.044), up, (0, 0, 1)), [(circle(0.0150, 14), -0.010), (circle(0.0145, 14), 0.0045), (circle(0.0115, 14), 0.0065)], True, 45)

    # ------------------------------------------------ base, side shields, controls
    x0, x1 = -0.208, 0.208
    part.grid(PLASTIC, [[centre(A([x, 0.300, z])) for x, z in ((x0, -0.47), (x1, -0.47), (x1, 0.085), (x0, 0.085), (x0, -0.47))], [centre(A([x, floor_y + 0.004, z])) for x, z in ((x0, -0.47), (x1, -0.47), (x1, 0.095), (x0, 0.095), (x0, -0.47))]], None, crease=30)
    chart = part.charts[-1]
    f = np.cross(chart[1][chart[3][:, 1]] - chart[1][chart[3][:, 0]], chart[1][chart[3][:, 2]] - chart[1][chart[3][:, 0]])
    if (f * (chart[1][chart[3]].mean(1) - centre(A([0, 0.31, -0.2])))).sum() < 0:
        chart[3] = chart[3][:, ::-1]
    for s in (-1, 1):
        rail = Frame(centre(A([s * 0.175, 0.268, -0.185])), (0, 1, 0), (0, 0, 1))
        part.slab(PLASTIC, rail, rect(0.052, 0.62, 0.006, 2), 0.014, 0.002)
        fine.slab(GUNMETAL, rail, rect(0.026, 0.60, 0.004, 2), 0.030, 0.002)
    # Shield: outer side is deep and carries the height wheels, inner side is a plain strip
    for s, top in ((1, 1.0), (-1, 0.55)):
        rows = []
        for z, yt, yb, w in ((-0.535, 0.398, 0.330, 0.204), (-0.500, 0.432, 0.305, 0.222), (-0.420, 0.430, 0.292, 0.236), (-0.300, 0.402, 0.288, 0.244), (-0.160, 0.388, 0.290, 0.250), (-0.030, 0.396, 0.298, 0.250), (0.060, 0.404, 0.312, 0.243), (0.105, 0.398, 0.330, 0.226), (0.118, 0.384, 0.346, 0.208)):
            yt = yb + (yt - yb) * (0.6 + 0.4 * top)
            m = (yt + yb) / 2
            w = w - (0 if s > 0 else 0.010)
            rows.append([centre(A([s * a, y, z])) for a, y in ((w - 0.030, yt - 0.004), (w - 0.012, yt), (w - 0.003, yt - 0.008), (w, m + 0.006), (w - 0.002, yb + 0.018), (w - 0.012, yb + 0.003), (w - 0.034, yb))])
        P = catmull(A([catmull(r, 8) for r in rows]), 17)
        part.grid(PLASTIC, P, (s, 0.2, 0), crease=60)
        if s > 0:
            shield = Sheet(P, (1, 0, 0))
    for z_row in (13.2, 10.0):  # height wheels for the front and rear of the cushion
        q, n = shield(z_row, 3.6)
        f = Frame(q, n)
        lobes = lambda r: circle(1, 24) * (r * (1 + 0.075 * np.cos(np.arange(24) / 24 * tau * 8)))[:, None]
        fine.rings(PLASTIC, f, [(circle(0.0310, 24), -0.004), (circle(0.0300, 24), 0.003), (circle(0.0215, 24), 0.004)], False, 45)
        fine.rings(PLASTIC, f, [(lobes(0.0255), 0.002), (lobes(0.0255), 0.0165), (lobes(0.0232), 0.0200), (circle(0.0170, 24), 0.0195), (circle(0.0150, 24), 0.0175)], True, 40)
    # Recline lever at the back of the shield
    q, n = shield(3.5, 2.9)
    f = Frame(q, n)
    fine.slab(PLASTIC, f, rounded([(-0.055, -0.010), (0.050, -0.014), (0.056, 0.010), (-0.052, 0.012)], 0.008, 3), 0.016, 0.003)
    # Belt buckle on the console side
    stalk = Frame(centre(A([-0.212, 0.452, -0.300])), unit(A([-0.10, 1, 0.22])), (0, 0, 1))
    fine.rings(PLASTIC, stalk, [(rect(0.022, 0.036, 0.006, 3), -0.120), (rect(0.024, 0.040, 0.007, 3), 0.0), (rect(0.024, 0.040, 0.007, 3), 0.036), (rect(0.020, 0.036, 0.006, 3), 0.040)], True, 45)
    fine.slab(RED, stalk, rect(0.0150, 0.0300, 0.004, 3), 0.0030, 0.0010, 0.0396)
