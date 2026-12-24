"""Rebuild the dash and centre console of the committed car. geometry.mjs runs this with Blender 5.3 (its Python and NumPy only).

Input is the car as committed in cabin_kit.BASE (read from git, digest pinned), so this script and that commit reproduce model.glb.
Everything outside the parts named in REMOVE and REPLACED is copied byte for byte; geometry.mjs proves it.
Axes are glTF: metres, +X driver's (left) side, +Y up, +Z towards the nose. The dimensions below were measured from photographs
unless a comment says otherwise. They carry an error of a few millimetres and are not factory specifications.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
from cabin_kit import *
from cabin_body import PEDAL_PIVOT, PEDALS, door, door_switches, footwell, pedal, rear, roof, rows_at
from cabin_seat import seat
from cabin_wheel import column, wheel

OUT = Path(sys.argv[sys.argv.index("--") + 1]) if "--" in sys.argv else HERE / "dist/zlink_nissan_z.glb"

# ---- Published anchors
DISPLAY = (0.1992, 0.1121)  # 9.0 in, 16:9
CLUSTER = (0.2926, 0.1097)  # 12.3 in, 1920 x 720
# ---- Measured from photographs
STACK_TILT = 31  # degrees the screen leans back
DISPLAY_AT = (0.0, 0.7753, 0.2294)
GLASS_TOP, GLASS_LOW = 0.310, 0.320  # width of the glossy face
KNOB_X, KNOB_Y, KNOB_R = 0.1305, -0.030, 0.0160  # VOL / TUNE, from the display centre
KNOB_DEPTH = 0.011  # estimate
KEYS, KEYS_W = 8, 0.233
CLUSTER_AT = (0.368, 0.880, 0.335)
WHEEL_AT = (0.376, 0.838, 0.045)  # centre of the rim; the column keeps its 12 degree rake
VENT_TOP, VENT_LOW, VENT_IN = 0.909, 0.866, 0.0168
VENT_OUT_TOP, VENT_OUT_LOW = 0.1425, 0.1680
VENT_Z = 0.266
HAZARD = (0.0195, 0.0265)
DIAL_X, DIAL_Y, DIAL_Z, DIAL_TILT = 0.0672, 0.6306, 0.196, 14
DIAL_R, DIAL_FACE = 0.0262, 0.0207
DIAL_DEPTH = 0.013  # a quarter of the dial width, as in photo jal_10
CLIMATE = (0.227, 0.086)
PODS = dict(Boost=(0.087, 0.938, 0.495), TurboSpeed=(-0.007, 0.940, 0.455), Volt=(-0.100, 0.942, 0.415))
POD_YAW, POD_TILT = 23, 5
POD_RING, POD_FACE = 0.0390, 0.0305
POD_DIP = 0.045  # depth of the hollow in front of the gauges (fitted so the dials clear the dash as in the photos)
POD_RECESS, POD_HOOD = 0.012, 0.040  # recess is an estimate; hood overhang is measured
CONSOLE_Y, CONSOLE_SLOPE = 0.559, -0.076  # console top height at z = 0 and slope along z
START_X, START_Z, START_R = 0.0785, 0.0965, 0.0157
CUP_AT, CUP_R = (-0.056, -0.235), (0.050, 0.046)
CUP_DEPTH = 0.075  # estimate
PAD = [(-0.003, -0.131), (-0.097, -0.144), (-0.093, -0.183), (-0.003, -0.172)]
SHIFT_RING = [(0.007, 0.097), (0.045, 0.088), (0.075, 0.055), (0.087, 0.006), (0.078, -0.038), (0.052, -0.075), (0.022, -0.086),
              (-0.022, -0.086), (-0.052, -0.075), (-0.078, -0.038), (-0.087, 0.006), (-0.075, 0.055), (-0.045, 0.088), (-0.007, 0.097)]
SHIFT_KNOB_R = 0.0264

# ---------------------------------------------------------------- what the new parts replace
CABIN = doc["nodes"][names["Cabin"]]["mesh"]
# Loose pieces of the Cabin mesh, named by material and triangle count, with a box (x, y, z ranges) where several share a count.
REMOVE = [
    ("Mat_Cabin", 96, None, "gauge tubes"),
    ("Mat_Cabin", 58, None, "gauge hoods"),
    ("Mat_Cabin", 12, ((-0.12, 0.04), (0.90, 0.95), (0.31, 0.53)), "gauge plinths"),
    ("Mat_Cabin", 234, None, "climate and console front"),
    ("Mat_Cabin", 18, None, "console wall, left"),
    ("Mat_Cabin", 16, ((-0.21, -0.11), (0.45, 0.71), (0.26, 0.51)), "console wall, right"),
    ("Mat_Cabin", 49, None, "armrest"),
    ("Mat_Cabin", 16, ((0.06, 0.09), (0.51, 0.59), (-0.34, -0.07)), "handbrake"),
    ("Mat_Cabin", 10, None, "handbrake slot and button"),
    ("Mat_Cabin", 4, None, "console switches"),
    ("Mat_Cabin", 6, ((-0.05, 0.03), (0.58, 0.59), (-0.12, -0.05)), "console badge"),
    ("Mat_Cabin", 12, ((-0.08, -0.01), (0.49, 0.50), (-0.25, -0.17)), "cup holder floor"),
    ("Mat_Cabin", 2, ((-0.14, 0.14), (0.71, 0.73), (0.18, 0.21)), "screen key strip"),
    ("Mat_Cabin", 16, ((-0.59, 0.59), (0.88, 0.93), (0.27, 0.35)), "dash corner vents"),
    ("Mat_Cabin", 6, ((0.50, 0.56), (0.76, 0.82), (0.24, 0.28)), "driver switch panel"),
    ("Mat_Interior_Red_Leather", 42, None, "console side, right"),
    ("Mat_Interior_Red_Leather", 45, None, "console side, left"),
    ("Mat_Interior_Matte_Black", 181, None, "console top"),
    ("Mat_Interior_Black_Suede", 53, None, "cluster hood"),
    ("Mat_Interior_Black_Suede", 12, None, "cluster surround"),
    ("Mat_RZ34_Cluster", 8, None, "cluster face"),
    ("Mat_RZ34_Display", 4, None, "screen face"),
    ("Mat_RZ34_Boost", 10, None, "printed gauge face"),
    ("Mat_RZ34_TurboSpeed", 10, None, "printed gauge face"),
    ("Mat_RZ34_Volt", 10, None, "printed gauge face"),
    ("Mat_RZ34_Start", 4, None, "start button print"),
    ("Mat_Shift_Bezel", 94, None, "shift boot"),
    ("Mat_Cabin", 146, None, "headrests"),
    ("Mat_Cabin", 136, None, "seat backs"),
    ("Mat_Cabin", 40, None, "seat hinges and floor mats"),
    ("Mat_Cabin", 33, None, "seat side shields"),
    ("Mat_Cabin", 12, ((-0.53, 0.53), (0.32, 0.35), (-0.48, -0.37)), "seat frames"),
    ("Mat_Interior_Black_Suede", 100, None, "seat cushions"),
    ("Mat_Interior_Black_Suede", 78, None, "seat back inserts"),
    ("Mat_Interior_Red_Leather", 298, None, "seat back bolsters"),
    ("Mat_Interior_Red_Leather", 60, None, "seat cushion bolsters"),
    ("Mat_Cabin", 98, None, "overhead console"),
    ("Mat_Cabin", 81, None, "mirror housing"),
    ("Mat_Cabin", 16, ((-0.02, 0.02), (1.16, 1.21), (0.11, 0.23)), "mirror stem"),
    ("Mat_Cabin", 79, None, "column shroud"),
    ("Mat_Cabin", 30, None, "stalks"),
    ("Mat_Cabin", 70, None, "door handles"),
    ("Mat_Cabin", 12, ((0.57, 0.64), (0.80, 0.88), (0.16, 0.21)), "door vent, left"),
    ("Mat_Cabin", 12, ((-0.64, -0.57), (0.80, 0.88), (0.16, 0.21)), "door vent, right"),
    ("Mat_Interior_Vent_Satin", 24, None, "door vent rings"),
    ("Mat_Cabin", 64, None, "sun visors"),
    ("Mat_Cabin", 50, None, "second rear bar"),
    ("Mat_Cabin", 48, None, "rear bar plate"),
    ("Mat_Cabin", 22, None, "rear bar brackets"),
    ("Mat_Cabin", 20, None, "rear bar"),
    ("Mat_Cabin", 6, ((0.20, 0.58), (0.31, 0.55), (0.49, 0.62)), "pedal back plates"),
    ("Mat_Cabin", 2, ((0.32, 0.45), (0.47, 0.59), (0.53, 0.59)), "pedal back plates"),
    ("Mat_Graphite_Mats", 18, None, "floor mat discs"),
    ("Mat_Interior_Red_Stitch", 52, None, "large Z outlines"),
    ("Mat_Interior_Red_Stitch", 6, None, "floor stripes"),
]
# Pieces that also hold door, floor or pillar surfaces: only triangles whose centre passes the test go.
EVERY = lambda x, y, z: z < 9
behind = lambda y: np.interp(y, [0.28, 0.42, 0.60, 0.80, 0.94], [-0.30, -0.36, -0.505, -0.58, -0.615])  # rear edge of the door by height
REMOVE_PART = [
    ("Mat_Interior_Red_Leather", 134, EVERY, "dash band and door trim"),
    ("Mat_Interior_Red_Leather", 95, EVERY, "dash band and door trim"),
    ("Mat_Interior_Matte_Black", 428, EVERY, "dash top and door tops"),
    ("Mat_Cabin", 3267, lambda x, y, z: ((abs(x) < 0.565) & (z > 0.2) & (z < 0.6) & (y > 0.555)) | ((abs(x) < 0.62) & (z > 0.30) & (y > 0.905) & (y < 0.95) & ((abs(x) < 0.565) | (y < 0.934))) | ((abs(x) < 0.2) & (z > 0.15) & (z < 0.25) & (y > 0.6)), "dash centre, glovebox and column trims"),
    ("Mat_Cabin", 3267, lambda x, y, z: (abs(x) > 0.54) & (y < 0.934) & (z > behind(y)) & (z < 0.42), "door cards"),
    ("Mat_Cabin", 3267, lambda x, y, z: (y < 0.60) & (z > -0.565), "footwells"),
    ("Mat_Cabin", 3267, lambda x, y, z: (abs(x) < 0.13) & (y < 0.67) & (z > -0.875) & (z < -0.55), "tunnel behind the console"),
]
# Whole nodes: hidden runtime duplicates go, the rest get new meshes below under the same name.
WHEEL_KEEP = ["Shift_Light_Bar"]  # the live shift light
under = lambda n: [doc["nodes"][c]["name"] for c in doc["nodes"][names[n]].get("children", [])]
DROP = [n for n in under("Steering_Wheel_Pivot") if n not in WHEEL_KEEP] + ["Firewall_Rail"]
DROP += [n for p in PEDALS for n in under("Pedal_%s_Pivot" % p)]
DROP += ["Dial_Boost", "Dial_TurboSpeed", "Dial_Volt", "Center_Vent_Bezel", "Boot_Red_Seam", "ControlPanel", "ControlBezels"]


def strip():
    left = {i: 0 for i in range(len(REMOVE) + len(REMOVE_PART))}
    for prim in doc["meshes"][CABIN]["primitives"]:
        mat = doc["materials"][prim["material"]]["name"]
        pos = read(prim["attributes"]["POSITION"]) + [0, PIVOT_Y, 0]
        tris = read(prim["indices"]).reshape(-1, 3)
        gone = np.zeros(len(tris), bool)
        for ids in islands(pos, tris):
            pts, mid = pos[tris[ids]], pos[tris[ids]].mean(1)
            lo, hi = pts.min((0, 1)), pts.max((0, 1))
            for k, (m, n, box, _) in enumerate(REMOVE):
                if m == mat and n == len(ids) and (box is None or all(a <= l and h <= b for (a, b), l, h in zip(box, lo, hi))):
                    gone[ids] = True
                    left[k] += len(ids)
            for k, (m, n, test, _) in enumerate(REMOVE_PART):
                if m == mat and n == len(ids):
                    hit = test(*mid.T)
                    left[len(REMOVE) + k] += int((hit & ~gone[ids]).sum())
                    gone[ids[hit]] = True
        if not gone.any():
            continue
        rest = tris[~gone]
        used, index = np.unique(rest, return_inverse=True)
        for k, a in prim["attributes"].items():
            prim["attributes"][k] = append(read(a)[used]) if len(used) else None
        prim["indices"] = append(index.reshape(-1), True) if len(used) else None
    doc["meshes"][CABIN]["primitives"] = [p for p in doc["meshes"][CABIN]["primitives"] if p["indices"] is not None]
    assert all(left.values()), "Nothing matched: %s" % [i for i, n in left.items() if not n]
    print("Removed %d triangles of the old dash and console" % sum(left.values()))


strip()
drop_nodes(DROP)

# The door mirrors share a mesh with the old cabin mirror; only the cabin mirror goes.
prim = doc["meshes"][doc["nodes"][names["MirrorGlass"]]["mesh"]]["primitives"][0]
tris = read(prim["indices"]).reshape(-1, 3)
rest = tris[np.abs(read(prim["attributes"]["POSITION"])[tris, 0]).max(1) > 0.2]
used, index = np.unique(rest, return_inverse=True)
prim["attributes"] = {k: append(read(a)[used]) for k, a in prim["attributes"].items()}
prim["indices"] = append(index.reshape(-1), True)
# ---------------------------------------------------------------- dash
dash, trim, console, fine, panel, marks = (Part(n) for n in ("Dash", "CabinDetail_Trim", "Console", "", "ControlPanel", "CabinLabels"))
BACK = (0, 0, -1)


def lerp(table, x):
    """Interpolate rows (x, a, b, ...) sorted by x."""
    t = A(sorted(table), float)
    return A([np.interp(x, t[:, 0], t[:, k]) for k in range(1, t.shape[1])])


# Red band: upper edge U and lower edge L as paired points. It runs along the passenger dash, down the side of the screen and under it.
BAND = [((0.614, 0.806, 0.250), (0.614, 0.754, 0.244)), ((0.545, 0.794, 0.256), (0.545, 0.739, 0.246)), ((0.420, 0.784, 0.268), (0.430, 0.731, 0.250)),
        ((0.300, 0.787, 0.269), (0.345, 0.731, 0.249)), ((0.215, 0.797, 0.262), (0.290, 0.726, 0.245)), ((0.178, 0.792, 0.250), (0.245, 0.717, 0.236)),
        ((0.1650, 0.765, 0.2235), (0.212, 0.705, 0.222)), ((0.1635, 0.7300, 0.2020), (0.184, 0.693, 0.203)), ((0.1365, 0.7060, 0.1875), (0.148, 0.680, 0.180)),
        ((0.070, 0.7045, 0.1865), (0.072, 0.677, 0.173)), ((0.0, 0.7045, 0.1865), (0.0, 0.677, 0.173))]
band = [(A(u), A(l)) for u, l in BAND]
band = [(u * [-1, 1, 1], l * [-1, 1, 1]) for u, l in band] + band[-2::-1]
PADDING = 0.0095  # how far the band bulges (estimate)
TRACK = 61
track = catmull(A(band), TRACK)
seam = {0.80: [], 0.87: []}
rows, faces = [], []
for i, (u, l) in enumerate(track):
    along = unit(track[min(i + 1, TRACK - 1), 0] - track[max(i - 1, 0), 0] + track[min(i + 1, TRACK - 1), 1] - track[max(i - 1, 0), 1])
    d = l - u
    out = unit(np.cross(d, along))
    out = out if out @ A([0, -0.3, -1]) > 0 else -out
    prof = [(0.0, -0.012), (0.0, -0.001), (0.05, 0.45), (0.16, 0.8), (0.38, 1), (0.64, 1), (0.84, 0.8), (0.95, 0.45), (1.0, -0.001), (0.96, -0.016)]
    plain = u[0] > 0.285  # behind the wheel the dash is plain black, as in the photos
    rows.append([u + d * t + out * (h if h < 0 else h * PADDING * (0.35 if plain else 1)) for t, h in prof])
    for t in seam if not plain else ():
        seam[t].append(u + d * t + out * (np.interp(t, [p[0] for p in prof[1:9]], [max(p[1], 0) for p in prof[1:9]]) * PADDING + 0.0002))
    faces.append(out)
red = sum(u[0] <= 0.285 for u, _ in track)
dash.grid(RED, rows[:red], BACK, crease=60)
dash.grid(SOFT, rows[red - 1 :], BACK, crease=60)
for t in seam:
    trim.dashes(STITCH, seam[t], faces[:red], pitch=0.0095, length=0.006)

# Dash skin: control points from the band (or vent trim) up over the leading edge to the windscreen base.
GLASS_LINE = [(0, 0.647), (0.156, 0.638), (0.252, 0.624), (0.347, 0.610), (0.450, 0.577), (0.502, 0.561), (0.554, 0.536), (0.593, 0.508), (0.61, 0.495)]


def station(x, low):
    """low = five points from the band to the top of the leading edge."""
    end = lerp(GLASS_LINE, abs(x))[0]
    z0 = low[4][2]
    rest = [(x, y, z0 + (end - z0) * t) for y, t in ((0.934, 0.16), (0.9385, 0.40), (0.937, 0.75))]
    return [*low, *rest, (x, 0.953, end + 0.003)]


def face(x, u, lean=0.0):
    y, z = u
    pts = [(y - 0.014, z + 0.009), (0.835, 0.281 - lean), (0.868, 0.296 - lean), (0.898, 0.322 - lean), (0.921, 0.362 - lean)]
    return station(x, [(x, *p) for p in pts])


outer = [face(-0.668, (0.808, 0.252), 0.014), face(-0.600, (0.803, 0.252), 0.018), face(-0.54, (0.793, 0.257), 0.006), face(-0.46, (0.779, 0.265)), face(-0.38, (0.783, 0.268)), face(-0.30, (0.787, 0.268)), face(-0.245, (0.793, 0.264), 0.004)]
edge = station(-0.150, [(-0.190, 0.782, 0.262), (-0.1885, 0.832, 0.2660), (-0.1865, 0.860, 0.2665), (-0.168, 0.888, 0.2675), (-0.1505, 0.9180, 0.2670)])
middle = [station(x, [(x, 0.9285 - k * 0.002, 0.2658 + (k > 0) * 0.002) for k in (4, 3, 2, 1, 0)]) for x in (-0.137, -0.09, -0.045, 0.0, 0.045, 0.09, 0.137)]
middle += [station(x, [(x, y - k * 0.002, z + (k > 0) * 0.002) for k in (4, 3, 2, 1, 0)]) for x, y, z in ((0.1505, 0.9180, 0.2670), (0.170, 0.9248, 0.2668), (0.190, 0.9315, 0.2665))]
hidden = [station(x, [(x, 0.915, 0.33 + k * 0.006) for k in range(4)] + [(x, 0.920, 0.36)]) for x in (0.215, 0.28, 0.35, 0.42, 0.495)]
left = [face(x, (y, 0.256), d) for x, y, d in ((0.535, 0.791, 0.0), (0.560, 0.796, 0.006), (0.600, 0.803, 0.018), (0.668, 0.808, 0.014))]
K, M = 3, 2  # samples per control interval, along and across
net = A([catmull(s, 8 * K + 1) for s in outer + [edge] + middle + hidden + left])
net = catmull(net, (len(net) - 1) * M + 1)
skin = catmull(A([catmull(s, 8 * K + 1) for s in outer + [edge]]), len(outer) * M + 1)[:, : 4 * K + 1]
skin[:, -1] = net[: len(skin), 4 * K]

# The dash top dips in front of the gauge row so the dials stay visible.
row0, row1 = A(PODS["Volt"])[[0, 2]], A(PODS["Boost"])[[0, 2]]
span = np.linalg.norm(row1 - row0)
ex = (row1 - row0) / span
ez = A([ex[1], -ex[0]])  # towards the seats


def dip(p):
    q = p[..., [0, 2]] - row0
    u, f = q @ ex, q @ ez
    side = np.clip((0.085 - np.maximum(-u, u - span)) / 0.055, 0, 1)
    front = np.where(f > 0, np.clip(1 - (f - 0.03) / 0.125, 0, 1), np.clip(1 + f / 0.06, 0, 1))
    s = lambda t: t * t * (3 - 2 * t)
    p = p.copy()
    p[..., 1] -= POD_DIP * s(side) * s(front)
    return p


top = dip(net[:, 4 * K :])
dash.grid(SOFT, skin.transpose(1, 0, 2), BACK, crease=70)
dash.grid(SOFT, top.transpose(1, 0, 2), (0, 1, 0), crease=70)
dash.grid(SOFT, catmull([[(-x, y, z), (0.1900, y + (y > 0.9) * 0.0135, 0.2665)] for x, y, z in edge[:5]], 13), BACK, crease=70)  # beside the cluster
# Skirts turn the dash edge in behind the vent trim, so there is no line of sight through the joint.
lip = net[len(skin) - 1 : len(skin) + (len(middle) - 2) * M, 4 * K]
dash.grid(SOFT, [lip, lip * [0.985, 1, 1] + [0, -0.007, 0.004]], BACK, crease=70)
side = skin[-1]
for s in (-1, 1):
    dash.grid(SOFT, [side * [-s, 1, 1], side * [-s, 1, 1] + [-s * 0.012, -0.003, 0.010]], BACK, crease=70)
n = (len(left) - 1) * M + 1
dash.grid(SOFT, net[-n:, : 4 * K + 1].transpose(1, 0, 2), BACK, crease=70)

# Lower dash: glovebox side and driver's knee panel, tucked behind the band and closed to the firewall.
for s, inner in ((-1, 0.10), (1, 0.10)):
    xs = [inner, 0.18, 0.26, 0.36, 0.48, 0.60]
    st = []
    for x in xs:
        y, z = lerp([(0.0, 0.677, 0.173), (0.146, 0.680, 0.180), (0.212, 0.705, 0.222), (0.290, 0.726, 0.245), (0.6, 0.728, 0.246)], x)
        z = max(z, 0.225)
        g = 0.300 if s < 0 else 0.315
        st.append([(s * x, y + 0.030, z + 0.022), (s * x, y + 0.012, z + 0.010), (s * x, y - 0.004, z + 0.020), (s * x, 0.700, g - 0.012), (s * x, 0.672, g), (s * x, 0.600, g + 0.026), (s * x, 0.577, g + 0.044), (s * x, 0.571, 0.42), (s * x, 0.580, 0.60), (s * x, 0.592, 0.757)])
    dash.patch(SOFT, st, 6, 19, BACK, 50)
groove = [(-0.225, 0.676), (-0.225, 0.602), (-0.585, 0.602), (-0.585, 0.676)]
gz = lambda y: 0.300 + (0.672 - y) * 0.361
trim.tube(PLASTIC, [(x, y, gz(y) - 0.0004) for x, y in groove], circle(0.0011, 4), (0, 0, 1), closed=False)
esc = Frame((0.545, 0.690, 0.3105), (0, 0.30, -0.95))  # stability control button, driver's side
oval = circle(0.0150, 24, 0.0185)
trim.rings(PLASTIC, esc, [(inset(oval, -0.0050), -0.004), (inset(oval, -0.0044), 0.0014), (inset(oval, -0.0015), 0.0022), (oval, 0.0006)], False, 45)
trim.rings(SOFT, esc, [(inset(oval, 0.0006), 0.0), (inset(oval, 0.0008), 0.0030), (inset(oval, 0.0028), 0.0042)], True, 50)
label(marks, "Esc", esc, 0.0045)
# Below it: the round blank cover and the square switch beside it (positions read off photo jal_08)
knee = lambda x, y: Frame((x, y, 0.315 + (0.672 - y) * 0.361), (0, 0.34, -0.94))
cover = circle(0.0200, 24, 0.0235)
trim.rings(SOFT, knee(0.560, 0.6245), [(cover, -0.006), (cover, 0.0012), (inset(cover, 0.0014), 0.0022), (inset(cover, 0.0032), 0.0004), (inset(cover, 0.0060), 0.0010)], True, 45)
trim.slab(PLASTIC, knee(0.507, 0.6215), rect(0.0195, 0.0175, 0.0022, 2), 0.0020, 0.0008)
trim.slab(SOFT, knee(0.507, 0.6215), rect(0.0165, 0.0145, 0.0016, 2), 0.0034, 0.0010)
label(marks, "Trunk", knee(0.507, 0.6215), 0.0037)
latch = Frame((-0.45, 0.648, gz(0.648)), (0, 0.34, -0.94))
trim.slab(PLASTIC, latch, rect(0.088, 0.028, 0.006, 3), 0.004, 0.0012)
trim.slab(GUNMETAL, latch, rect(0.070, 0.008, 0.003, 3), 0.0055, 0.001)

# Corner vents on the dash ends.
for s in (-1, 1):
    f = Frame((s * 0.588, 0.8965, 0.2960), (s * -0.12, 0.62, -0.78))
    ring = circle(0.026, 24, 0.0195)
    # The rim is moulded in the dash colour and stands up more at its far side, like a small hood
    hoodie = 0.0060 + 0.0045 * np.clip(ring[:, 1] / 0.0195, -0.6, 1)
    trim.rings(SOFT, f, [(inset(ring, -0.0060), -0.0060), (inset(ring, -0.0022), hoodie - 0.0016), (ring, hoodie), (inset(ring, 0.0016), hoodie - 0.0010), (inset(ring, 0.0030), 0.0006)], True, 60, PIANO)
    for k in (-1, 0, 1):
        slat = [f(*(A([cos(1.05), sin(1.05)]) * t + A([sin(1.05), -cos(1.05)]) * k * 0.0098 * s), 0.0030) for t in A([-1, 1]) * 0.0195 * (0.95 if k == 0 else 0.80)]
        trim.tube(PLASTIC, slat, rect(0.0020, 0.0048, 0.0006, 1), f.c, caps=False)

# ---------------------------------------------------------------- centre vents
vent = Frame((0, 0.8865, VENT_Z), (0, 0.05, -1))
hous = rounded([(-0.172, -0.0415), (0.172, -0.0415), (0.1835, -0.0245), (0.140, 0.0385), (-0.140, 0.0385), (-0.1835, -0.0245)], [0.008, 0.008, 0.010, 0.012, 0.012, 0.010], 4)
dash.rings(GUNMETAL, vent, [(inset(hous, 0.005), -0.034), (hous, -0.004), (hous, -0.0005), (inset(hous, 0.0002), 0.0012), (inset(hous, 0.0026), 0.0012), (inset(hous, 0.0034), -0.0004)], False, 40)
inside = inset(hous, 0.0034)
bt, bb = VENT_TOP - 0.8865, VENT_LOW - 0.8865
for s in (-1, 1):
    hole = [(VENT_IN, bb), (VENT_OUT_LOW, bb), (VENT_OUT_TOP, bt), (VENT_IN, bt)]
    hole = rounded(hole if s > 0 else [(-a, b) for a, b in hole[::-1]], 0.004, 3)
    c = hole.mean(0) + [s * 0.004, 0]
    half = [p for p in inside if p[0] * s > 0]
    half = A(half)
    cut = [(0.0, -0.0381), (0.0, 0.0351)]
    half = np.concatenate([half, cut])
    ang = np.arctan2(*(half - c).T[::-1])
    half = half[np.argsort(ang)]
    angles = np.sort(np.concatenate([np.arctan2(*(half - c).T[::-1]), np.arctan2(*(hole - c).T[::-1])]))
    angles = angles[np.concatenate([[True], np.diff(angles) > 1e-4])]
    a, b = polar(half, angles, c), polar(hole, angles, c)
    deep = c + (b - c) * [0.985, 0.86]
    dash.rings(PLASTIC, vent, [(a, -0.0004), (b, -0.0004), (c + (b - c) * [0.997, 0.975], -0.0022), (deep, -0.034)], True, 40)
    out_at = lambda y: VENT_OUT_LOW + (VENT_OUT_TOP - VENT_OUT_LOW) * (y - bb) / (bt - bb)
    for y in (-0.0135, -0.0065, 0.0085, 0.0155):  # blades, tilted down towards the seats
        blade = A([(-0.0009, -0.004), (0.0009, -0.004), (0.0042, -0.026), (0.0030, -0.026)])
        ends = [[vent(s * a, y + b, c) for b, c in blade] for a in (VENT_IN + 0.0005, out_at(y) - 0.0015)]
        loft(trim, PLASTIC, ends, (False, False), 30)
    for k in range(7):
        a = VENT_IN + 0.012 + k * 0.0195
        loft(trim, SOFT, [[vent(s * (a + d), b, c) for d, c in ((-0.0006, -0.0275), (0.0006, -0.0275), (0.0006, -0.0335), (-0.0006, -0.0335))] for b in (-0.018, 0.0195)], (False, False), 30)
    o = [(0.0195, -0.0060), (out_at(-0.006) - 0.004, -0.0060), (out_at(0.0065) - 0.004, 0.0065), (0.0195, 0.0065)]
    o = rounded(o if s > 0 else [(-a, b) for a, b in o[::-1]], 0.0025, 3)
    i = inset(o, 0.0021)
    trim.rings(SATIN, vent, [(o, -0.012), (o, -0.0030), (inset(o, 0.0006), -0.0022), (inset(o, 0.0015), -0.0022), (i, -0.0030), (i, -0.012)], False, 40)
    trim.slab(PLASTIC, vent, inset(i, -0.0004), 0.0015, 0.0005, -0.010)
    trim.slab(SATIN, vent, rect(0.027, 0.0100, 0.0022, 3) + [s * 0.082, 0.0002], 0.0120, 0.0012, -0.010)
dash.slab(PLASTIC, vent, rect(0.0335, 0.0520, 0.0035, 3) + [0, 0.0002], 0.0062, 0.0014, -0.002)
trim.slab(GUNMETAL, vent, rect(HAZARD[0] + 0.0022, HAZARD[1] + 0.0022, 0.0028, 3), 0.0012, 0.0005, 0.0040)
trim.slab(PLASTIC, vent, rect(*HAZARD, 0.0022, 3), 0.0028, 0.0010, 0.0040)

# Closed back behind the vents and the screen, so no gap shows daylight.
dash.grid(PLASTIC, [[(x * w, y, z) for x in (-1, -0.6, 0.6, 1)] for w, y, z in ((0.182, 0.905, 0.302), (0.210, 0.850, 0.294), (0.214, 0.790, 0.284), (0.205, 0.725, 0.262), (0.150, 0.690, 0.232))], BACK)

dash.grid(PLASTIC, [[(x, y, 0.312) for x in (0.500, 0.640)] for y in (0.850, 0.755)], BACK)  # the same at the driver's end

# ---------------------------------------------------------------- screen
tilt = STACK_TILT * pi / 180
scr = Frame(DISPLAY_AT, (0, sin(tilt), -cos(tilt)))
W, H = DISPLAY
glass = rounded([(-0.129, -0.0790), (0.129, -0.0790), (GLASS_LOW / 2, -0.0560), (GLASS_LOW / 2, -0.010), (GLASS_TOP / 2, 0.0645), (-GLASS_TOP / 2, 0.0645), (-GLASS_LOW / 2, -0.010), (-GLASS_LOW / 2, -0.0560)], [0.009, 0.009, 0.012, 0.03, 0.007, 0.007, 0.03, 0.012], 4)
hole = A([(-W / 2, -H / 2), (W / 2, -H / 2), (W / 2, H / 2), (-W / 2, H / 2)])
face0 = inset(glass, 0.0016)
angles = np.sort(np.concatenate([np.arctan2(*face0.T[::-1]), np.arctan2(*hole.T[::-1])]))
angles = angles[np.concatenate([[True], np.diff(angles) > 1e-4])]
dash.rings(PIANO, scr, [(glass, -0.018), (glass, -0.0012), (inset(glass, 0.0005), -0.0003), (face0, 0.0)], False, 50)
dash.rings(PIANO, scr, [(polar(face0, angles), 0.0), (polar(hole, angles), 0.0), (polar(hole, angles) * 0.9995, -0.0006)], False, 30)
screen_uv = lambda w, h, inset_u=(0, 1), inset_v=(0, 1): lambda p: np.stack([inset_u[0] + (p[:, 0] / w + 0.5) * inset_u[1], inset_v[0] + (0.5 - p[:, 1] / h) * inset_v[1]], 1)
dash.rings("Mat_RZ34_Display", scr, [(hole, -0.0006)], capuv=screen_uv(W, H))
for k in range(KEYS):
    w = KEYS_W / KEYS
    key = rect(w - 0.0014, 0.0085, 0.0015, 1) + [(k - (KEYS - 1) / 2) * w, -0.0685]
    trim.slab(PIANO, scr, key, 0.0018, 0.0006, -0.0002)
    label(marks, "Key%d" % k, Frame(scr((k - (KEYS - 1) / 2) * w, -0.0685), scr.c), 0.0018)


def knob(part, frame, r, depth, ridges, mats, lip=0.0012, mirror=None):
    """Turned knob: grip with shallow ridges, chamfer, flat face."""
    n = ridges * 2 if ridges else 32
    c = circle(r, n)
    if ridges:
        c = c * np.where(np.arange(n) % 2, 1, 1 - 0.0007 / r)[:, None]
    smooth = circle(r - lip, n)
    part.rings(mats[0], frame, [(c, 0.0), (c, depth - lip)], False, 25)
    part.rings(mats[1], frame, [(c, depth - lip), (smooth, depth)], True, 50, mats[2])


for s in (-1, 1):
    f = Frame(scr(s * KNOB_X, KNOB_Y, 0), scr.c)
    trim.rings(GUNMETAL, f, [(circle(KNOB_R + 0.0014, 28), 0.0), (circle(KNOB_R + 0.0014, 28), 0.0010), (circle(KNOB_R - 0.001, 28), 0.0014)], False, 40)
    knob(trim, f, KNOB_R, KNOB_DEPTH, 20, (GUNMETAL, GUNMETAL, PLASTIC), 0.0014)
    label(marks, "Volume" if s < 0 else "Tune", Frame(scr(s * (KNOB_X - 0.001), KNOB_Y + 0.0235), scr.c), 0.0003)

# ---------------------------------------------------------------- instrument cluster
clu = Frame((CLUSTER_AT[0] + 0.006, CLUSTER_AT[1], CLUSTER_AT[2] + 0.012), (0, 0.10, -1))
W, H = CLUSTER
dash.rings("Mat_RZ34_Cluster", clu, [(rect(W, H, 0.004, 2), 0.0)], capuv=screen_uv(W, H, (0.0495, 0.9009), (0.0431, 0.7692)))
dash.rings(PIANO, clu, [(rect(W + 0.022, H + 0.022, 0.006, 2), -0.0015)])
RIM = [(0.505, 0.855, 0.292), (0.508, 0.905, 0.300), (0.480, 0.944, 0.302), (0.420, 0.977, 0.302), (0.345, 0.993, 0.302), (0.285, 0.985, 0.297), (0.235, 0.962, 0.282), (0.191, 0.932, 0.2665),
       (0.1885, 0.860, 0.2660), (0.1905, 0.815, 0.2660), (0.230, 0.806, 0.272), (0.333, 0.804, 0.280), (0.440, 0.806, 0.282), (0.492, 0.818, 0.284)]
loop = A(RIM + RIM[:3])
# The opening and hood follow the cluster outwards; their inner end stays at the centre vents.
outwards = lambda p: (p[0] + 0.035 * float(np.clip((p[0] - 0.19) / 0.14, 0, 1)), *p[1:])
loop = A([outwards(p) for p in loop])
rim = catmull(loop, (len(loop) - 1) * 3 + 1)[3:-6]  # smooth closed outline, viewed from the seat it runs clockwise from the left
rim = rim[: len(RIM) * 3]
aim = [((A([p[0], p[1]]) - [clu.o[0], clu.o[1]]) * [-1, 1]) for p in rim]
theta = A([np.arctan2(q[1], q[0]) for q in aim])
order = np.argsort(theta)
rim, theta = rim[order], theta[order]
screen_edge = polar(rect(W + 0.001, H + 0.001, 0.004, 3), theta)
bez = [polar(rect(W + 0.012, H + 0.012, 0.010, 3), theta), polar(rect(W + 0.016, H + 0.016, 0.012, 3), theta)]
well = [clu(q[:, 0], q[:, 1], c) for q, c in ((bez[1], 0.010), (bez[0], 0.010), (screen_edge, 0.0005))]
P = A([rim, rim * 0.72 + well[0] * 0.28, rim * 0.3 + well[0] * 0.7, well[0]])
dash.grid(SUEDE, P, BACK, closed=True, crease=50)
dash.grid(PIANO, A(well), BACK, closed=True, crease=30)
# Hood over the cluster: a visor that tapers to a rounded tail behind the centre vents.
HOOD = [[(0.128, 0.9180, 0.2690), (0.126, 0.9195, 0.2700), (0.124, 0.9185, 0.2850), (0.126, 0.9140, 0.3000), (0.135, 0.9060, 0.3200)],
        [(0.160, 0.9225, 0.2668), (0.156, 0.9265, 0.2668), (0.152, 0.9295, 0.2860), (0.154, 0.9280, 0.3200), (0.172, 0.9200, 0.3700)],
        [(0.191, 0.932, 0.2665), (0.185, 0.937, 0.2660), (0.180, 0.943, 0.285), (0.179, 0.945, 0.330), (0.196, 0.932, 0.400)],
        [(0.235, 0.962, 0.282), (0.232, 0.970, 0.280), (0.229, 0.977, 0.302), (0.230, 0.971, 0.370), (0.245, 0.930, 0.490)],
        [(0.285, 0.985, 0.297), (0.283, 0.994, 0.295), (0.282, 1.001, 0.320), (0.284, 0.991, 0.395), (0.290, 0.934, 0.560)],
        [(0.345, 0.993, 0.302), (0.345, 1.002, 0.300), (0.345, 1.008, 0.326), (0.345, 0.997, 0.405), (0.345, 0.935, 0.575)],
        [(0.420, 0.977, 0.302), (0.422, 0.985, 0.300), (0.423, 0.990, 0.326), (0.421, 0.981, 0.395), (0.412, 0.934, 0.550)],
        [(0.480, 0.944, 0.302), (0.486, 0.951, 0.300), (0.489, 0.956, 0.325), (0.486, 0.952, 0.380), (0.470, 0.930, 0.490)],
        [(0.508, 0.905, 0.300), (0.516, 0.908, 0.298), (0.521, 0.912, 0.320), (0.522, 0.916, 0.355), (0.515, 0.915, 0.400)],
        [(0.505, 0.855, 0.292), (0.513, 0.855, 0.290), (0.519, 0.858, 0.300), (0.522, 0.862, 0.312), (0.522, 0.862, 0.330)],
        [(0.492, 0.818, 0.284), (0.501, 0.812, 0.279), (0.510, 0.810, 0.284), (0.517, 0.810, 0.292), (0.520, 0.810, 0.300)]]
HOOD = [[outwards(p) for p in row] for row in HOOD]
hood = A([catmull([A(s[0]) * 0.98 + A([0.0068, 0.0177, 0.0105]), *s[1:]], 9) for s in HOOD])  # lip starts just inside the opening
hood = catmull(hood, 10 * 2 + 1)
dash.grid(SOFT, hood.transpose(1, 0, 2), (0, 1, -0.3), crease=60)
# Panel between the cluster opening and the band, behind the column.
low = [(0.1905, 0.815, 0.2660), (0.230, 0.806, 0.272), (0.333, 0.804, 0.280), (0.440, 0.806, 0.282), (0.492, 0.818, 0.284), (0.540, 0.822, 0.292)]
low = [outwards(p) for p in low]
dash.patch(SOFT, [[(p[0], p[1] + 0.006, p[2] + 0.008), (p[0], p[1] - 0.001, p[2] - 0.0005), (p[0], 0.796, p[2] - 0.004), (p[0], 0.770, p[2] + 0.002)] for p in low], 11, 5, BACK, 60)

# ---------------------------------------------------------------- triple gauges
yaw, up_ = POD_YAW * pi / 180, POD_TILT * pi / 180
for title, at in PODS.items():
    f = Frame(at, (sin(yaw) * cos(up_), sin(up_), -cos(yaw) * cos(up_)))
    n = 30
    t = np.arange(n) / n * tau
    brow = np.clip(np.sin(t - 0.25), 0, 1) ** 0.7 * POD_HOOD  # leans to the driver's side
    c0 = np.stack([np.cos(t), np.sin(t)], 1)
    R = POD_RING
    tail = [((0.006, -0.046), 0.004, -0.150), ((0.003, -0.034), 0.014, -0.128), ((0.0005, -0.014), 0.029, -0.082), ((0, -0.002), 0.0390, -0.030)]
    prof = [(c0 * r + o, c) for o, r, c in tail]
    prof += [(c0 * (R + 0.0015), brow * 0.5), (c0 * (R + 0.0010), brow - 0.0010), (c0 * R, brow), (c0 * (R - 0.0014), brow - 0.0010), (c0 * (R - 0.0030), -POD_RECESS + 0.004)]
    dash.rings(SOFT, f, prof, False, 50)
    trim.rings(SATIN, f, [(c0 * (R - 0.0030), -POD_RECESS + 0.004), (c0 * (R - 0.0045), -POD_RECESS + 0.0048), (c0 * (R - 0.0062), -POD_RECESS + 0.003), (c0 * (POD_FACE + 0.0006), -POD_RECESS)], True, 40, PLASTIC)
    label(marks, title, f, -POD_RECESS + 0.0006)
    anchor("Face_" + title, f, -POD_RECESS + 0.0010)  # the runtime hangs the needle here

# ---------------------------------------------------------------- climate panel
lean = DIAL_TILT * pi / 180
cli = Frame((0, DIAL_Y, DIAL_Z), (0, sin(lean), -cos(lean)))
back = [cli(a, b, -DIAL_DEPTH - 0.006) for a, b in ((-0.125, 0.085), (0.125, 0.085), (0.125, -0.090), (-0.125, -0.090))]
dash.chart(PLASTIC, back, [(0, 0), (0.25, 0), (0.25, 0.175), (0, 0.175)], [(0, 1, 2), (0, 2, 3)], BACK)
for s in (-1, 1):  # dark wings behind the side pads
    dash.grid(PLASTIC, [[(s * 0.116, y, z), (s * 0.138, y, z + 0.050), (s * 0.150, y, z + 0.080)] for y, z in ((0.700, 0.232), (0.640, 0.220))], BACK)
o = rect(*CLIMATE, 0.014, 5)
panel.rings(SOFT, cli, [(o, -DIAL_DEPTH - 0.008), (o, -DIAL_DEPTH + 0.0025), (inset(o, 0.0008), -DIAL_DEPTH + 0.0037), (inset(o, 0.0022), -DIAL_DEPTH + 0.004), (inset(o, 0.0052), -DIAL_DEPTH + 0.004), (inset(o, 0.0070), -DIAL_DEPTH)], True, 45)
for title, x in (("Fan", DIAL_X), ("Temp", 0.0), ("Mode", -DIAL_X)):
    f = Frame(cli(-x, 0, -DIAL_DEPTH), cli.c)
    r = DIAL_R
    panel.rings(GUNMETAL, f, [(circle(r + 0.0035, 32), 0.0), (circle(r + 0.0030, 32), 0.0022), (circle(r + 0.0004, 32), 0.0024)], False, 40)
    n = 48
    grip = circle(r, n) * np.where(np.arange(n) % 2, 1, 1 - 0.0008 / r)[:, None]
    panel.rings(GUNMETAL, f, [(grip, 0.0), (grip * 0.985, DIAL_DEPTH - 0.002)], False, 25)
    panel.rings(GUNMETAL, f, [(grip * 0.985, DIAL_DEPTH - 0.002), (circle(r * 0.95, n), DIAL_DEPTH)], False, 50)
    m = circle(1, 36)
    panel.rings(GUNMETAL, f, [(m * r * 0.95, DIAL_DEPTH), (m * (DIAL_FACE + 0.0012), DIAL_DEPTH), (m * DIAL_FACE, DIAL_DEPTH - 0.0012)], True, 40, PLASTIC)
    label(marks, title, f, DIAL_DEPTH - 0.0009)
label(marks, "Hazard", vent, 0.0071)

# ---------------------------------------------------------------- console
top_ = Frame((0, CONSOLE_Y, 0), (0, 1, -CONSOLE_SLOPE), (0, 0, 1))  # a = passenger side, b = forward
at_y = lambda z: CONSOLE_Y + CONSOLE_SLOPE * z
local = lambda pts: A([(-x, z) for x, z in pts], float)


def plate(part, mat, frame, outer_, inner_, c=0.0, wall=None):
    """Flat sheet with one hole; wall adds depth inside the hole."""
    m = inner_.mean(0)
    ang = np.concatenate([np.arctan2(*(outer_ - m).T[::-1]), np.arctan2(*(inner_ - m).T[::-1])])
    ang = np.sort(ang)
    ang = ang[np.concatenate([[True], np.diff(ang) > 1e-3])]
    p = [(polar(outer_, ang, m), c), (polar(inner_, ang, m), c)]
    part.rings(mat, frame, p + ([(p[1][0], wall)] if wall is not None else []), False, 40)


ring = local(SHIFT_RING)
loop = np.concatenate([ring, ring[:3]])
ring = catmull(loop, (len(loop) - 1) * 3 + 1)[3:-6]
front = local([(0.116, 0.143), (0.108, 0.048), (0.101, -0.044), (0.099, -0.120), (-0.099, -0.120), (-0.101, -0.060), (-0.108, 0.035), (-0.117, 0.143)])
plate(console, SOFT, top_, front, inset(ring, 0.004), 0.0, -0.02)
# Padded ring around the boot
console.rings(SOFT, top_, [(inset(ring, d), c) for d, c in ((0.0, -0.001), (0.0004, 0.0028), (0.0035, 0.0058), (0.0085, 0.0066), (0.0140, 0.0045), (0.0185, -0.0015), (0.0205, -0.012), (0.0205, -0.030))], False, 60)
fine.dashes(STITCH, np.concatenate([p := top_(*inset(ring, 0.0115).T, 0.0060), p[:1]]), top_.c, 0.005, 0.0085)
# Boot: pleated leather from the ring up to the collar at the lever's pivot.
collar = A([0, -0.027])
base_ = inset(ring, 0.0195)
n = len(base_)
phase = np.arctan2(*(base_ - collar * [1, -1]).T[::-1])
rows_ = []
centre = A([0.0, 0.027])
for k, (t, h) in enumerate(((0.0, -0.030), (0.16, -0.020), (0.36, -0.010), (0.54, 0.002), (0.68, 0.013), (0.80, 0.0235), (0.91, 0.033), (1.0, 0.040))):
    circ = centre + 0.0150 * np.stack([np.cos(phase), np.sin(phase)], 1)
    # Four large creases, as in the photographs, that twist a little towards the lever
    fold = 0.0290 * sin(pi * min(1, t * 1.02)) ** 0.8 * (0.60 - np.abs(np.sin(phase * 2 + 0.5 + k * 0.10)))
    ring_ = base_ * (1 - t) + circ * t
    away = unit(ring_ - centre)
    rows_.append((ring_ + away * fold[:, None], h + fold * 0.45))
console.rings(LEATHER, top_, rows_, False, 32)
for da in (-0.0032, 0.0032):
    for s in (-1, 1):
        pick = [np.argmin(np.abs(np.angle(np.exp(1j * (phase - s * pi / 2)))))] * len(rows_)
        path = [top_(q[i, 0] + da * (1 - 0.3 * k / 7), q[i, 1], h[i] + 0.0022) for k, ((q, h), i) in enumerate(zip(rows_, pick))]
        fine.dashes(STITCH, catmull(path[1:], 24), (0, 0.75, 0.66 * s), 0.0042, 0.0072, 0.0010, 0.0006)

# Buttons beside the lever: start on the driver's side, S-mode on the passenger's.
for title, s in (("Start", 1), ("Sport", -1)):
    f = Frame(top_(-s * START_X, START_Z, 0), top_.c, (0, 0, 1))
    r = START_R
    m = circle(1, 28)
    fine.rings(GUNMETAL, f, [(m * (r + 0.0020), -0.001), (m * (r + 0.0019), 0.0022), (m * (r + 0.0010), 0.0030), (m * r, 0.0030), (m * (r - 0.0006), 0.0012)], False, 45)
    fine.rings(PIANO, f, [(m * (r - 0.0006), 0.0005), (m * (r - 0.0008), 0.0036), (m * (r - 0.0020), 0.0042)], True, 50)
    label(marks, title, f, 0.0045)
fine.slab(PLASTIC, top_, rect(0.015, 0.012, 0.002, 2) + [0, 0.1145], 0.0016, 0.0006)
# Ribbed tray under the climate panel, with the USB block standing at its back on the passenger's side.
TRAY = 0.020  # depth, estimate
bay = local([(0.116, 0.143), (0.118, 0.215), (-0.118, 0.215), (-0.117, 0.143)])
bay = rounded(bay if np.cross(np.append(bay[1] - bay[0], 0), np.append(bay[2] - bay[1], 0))[2] > 0 else bay[::-1], 0.002, 2)
console.rings(SOFT, top_, [(bay, 0.0), (inset(bay, 0.0060), 0.0), (inset(bay, 0.0075), -0.0015), (inset(bay, 0.0090), -TRAY)], True, 45, PLASTIC)
for k in range(8):
    fine.slab(PLASTIC, top_, rect(0.205, 0.0026, 0.0008, 1) + [0, 0.156 + k * 0.0066], 0.0016, 0.0006, -TRAY)
usb = Frame((-0.0655, 0.549, 0.200), (0, 0.50, -0.87))
fine.slab(PLASTIC, usb, rect(0.100, 0.040, 0.006, 3), 0.012, 0.0016, -0.012)
fine.slab(SOFT, usb, rect(0.081, 0.027, 0.004, 3), 0.0010, 0.0004)
label(marks, "USB", Frame(usb(-0.0030, 0.0078), usb.c), 0.0013)
for a, w, h in ((-0.0185, 0.0105, 0.0042), (0.0130, 0.0150, 0.0068)):
    p = rect(w, h, h * 0.3, 2) + [a, -0.002]
    fine.rings(SATIN, usb, [(inset(p, -0.0010), 0.0008), (inset(p, -0.0008), 0.0016), (p, 0.0016), (p, 0.0002)], True, 40, PLASTIC)

# Rear tray: switch pad, cup holder, handbrake slot.
cup = circle(1, 32) * [CUP_R[0], CUP_R[1]] + local([CUP_AT])[0]
pax = local([(0.046, -0.120), (0.046, -0.300), (-0.112, -0.300), (-0.111, -0.235), (-0.104, -0.156), (-0.099, -0.120)])[::-1]
pax = pax if np.cross(np.append(pax[1] - pax[0], 0), np.append(pax[2] - pax[1], 0))[2] > 0 else pax[::-1]
plate(console, SOFT, top_, pax, cup, 0.0)
fine.rings(PLASTIC, top_, [(inset(cup, -0.0030), 0.0), (inset(cup, -0.0026), 0.0016), (inset(cup, -0.0010), 0.0022), (inset(cup, 0.0010), 0.0006), (inset(cup, 0.0030), -CUP_DEPTH + 0.004), (inset(cup, 0.0070), -CUP_DEPTH)], True, 45)
pad = local(PAD)
pad = pad if np.cross(np.append(pad[1] - pad[0], 0), np.append(pad[2] - pad[1], 0))[2] > 0 else pad[::-1]
fine.slab(PLASTIC, top_, rounded(pad, 0.005, 3), 0.0022, 0.0008)
mid_ = pad.mean(0)
tilt_ = (PAD[0][1] - PAD[1][1]) / (PAD[0][0] - PAD[1][0])  # the pad runs slightly askew
# Seat heaters for both seats and a half-length key behind an open slot, side by side (photo yank_30).
skew = lambda o: o + np.stack([o[:, 0] * 0, -o[:, 0] * tilt_], 1)
for k, mark in enumerate(("HeatL", "HeatR", "Traction")):
    a = (k - 1) * 0.0296
    at = mid_ + [a, -a * tilt_]
    well = skew(rect(0.0286, 0.0398, 0.0024, 2)) + at
    fine.rings(PIANO, top_, [(well, 0.0018), (well, 0.0032), (inset(well, 0.0006), 0.0034), (inset(well, 0.0012), 0.0024)], True, 45)
    long = k < 2
    key = skew(rect(0.0258, 0.0370 if long else 0.0180, 0.0020, 2)) + at - [0, 0 if long else 0.0094]
    ridge = 0.0052 + 0.0009 * np.abs(key[:, 1] - key[:, 1].mean()) / np.ptp(key[:, 1]) * 2  # rocker: the ends stand up
    fine.rings(SOFT, top_, [(key, 0.0022), (key, ridge - 0.0008), (inset(key, 0.0010), ridge)], True, 45)
    label(marks, mark, Frame(top_(*(at - [0, 0 if long else 0.0094])), top_.c, (0, 0, 1)), 0.0060)
# Handbrake trough and lever, driver's side
slot = [(0.046, -0.120), (0.099, -0.120), (0.102, -0.300), (0.102, -0.440), (0.060, -0.440), (0.046, -0.300)]
trough = local(slot)
trough = trough if np.cross(np.append(trough[1] - trough[0], 0), np.append(trough[2] - trough[1], 0))[2] > 0 else trough[::-1]
console.rings(SOFT, top_, [(trough, 0.0), (inset(trough, 0.004), 0.0), (inset(trough, 0.006), -0.003), (inset(trough, 0.007), -0.040)], True, 45)
# Lever shown released: one straight leather grip of nearly constant section, a dark collar and a metal button (photos yank_30, P3).
BRAKE = [  # z, centre height, half width, half height
    (-0.440, 0.550, 0.0150, 0.0225), (-0.330, 0.573, 0.0152, 0.0195), (-0.220, 0.5925, 0.0150, 0.0178), (-0.135, 0.6065, 0.0143, 0.0168), (-0.112, 0.6100, 0.0132, 0.0156)]
grip = A([(0.0785, y, z) for z, y, *_ in BRAKE])
sections = []
for (z, y, w, h), p in zip(BRAKE, grip):
    sections.append([p + [a, b, -b * 0.16] for a, b in rounded([(-w, -h), (w, -h), (w * 0.90, h), (-w * 0.90, h)], min(w, h) * 0.55, 3)])
loft(console, LEATHER, catmull(A(sections), 11), (True, True), 60)
fine.dashes(STITCH, [p + [-0.0151, 0.004, 0] for p in grip[1:4]], (-1, 0, 0), 0.005, 0.0085)
tip = Frame(grip[-1], unit(grip[-1] - grip[-2]))
fine.rings(PLASTIC, tip, [(circle(0.0116, 16, 0.0132), -0.001), (circle(0.0112, 16, 0.0128), 0.0030), (circle(0.0088, 16, 0.0100), 0.0052)], True, 45)
fine.rings(SATIN, tip, [(circle(0.0070, 14), 0.0050), (circle(0.0070, 14), 0.0135), (circle(0.0058, 14), 0.0150)], True, 45)

# Armrest lid and rear console
lid = Frame((-0.0185, 0.590, -0.505), (0, 1, 0), (0, 0, 1))
shape = rounded([(-0.0745, -0.205), (0.0800, -0.205), (0.0800, 0.202), (-0.0745, 0.202)], [0.030, 0.030, 0.034, 0.034], 6)
console.rings(LEATHER, lid, [(inset(shape, 0.004), -0.022), (shape, -0.018), (inset(shape, -0.0008), -0.002), (inset(shape, 0.002), 0.012), (inset(shape, 0.008), 0.021), (inset(shape, 0.018), 0.0262), (shape.mean(0) + (inset(shape, 0.018) - shape.mean(0)) * 0.55, 0.0282)], True, 60)
fine.dashes(STITCH, np.concatenate([q := lid(*inset(shape, 0.0125).T, 0.0243), q[:1]]), (0, 1, 0), 0.006, 0.0095)
fine.slab(PLASTIC, Frame((-0.0215, 0.586, -0.3025), (0, 0.15, 1), (0, 1, 0)), rect(0.034, 0.013, 0.003, 3), 0.0055, 0.0015)

# Console body: from the console edge down to the floor tunnel. The rear shelf closes it behind the armrest.
SIDE = [  # z, half width at the top, top height, half width low
    (0.760, 0.150, 0.600, 0.150),     (0.400, 0.150, 0.560, 0.150), (0.215, 0.150, 0.540, 0.150), (0.140, 0.126, 0.538, 0.130), (0.050, 0.114, 0.5535, 0.116), (-0.040, 0.109, 0.5605, 0.110), (-0.120, 0.107, 0.5665, 0.108), (-0.240, 0.110, 0.5765, 0.108),
    (-0.330, 0.108, 0.5765, 0.104), (-0.450, 0.104, 0.572, 0.100), (-0.600, 0.100, 0.572, 0.096), (-0.735, 0.092, 0.572, 0.090)]
for s in (-1, 1):
    st = [[(s * (w - 0.010), y, z), (s * (w - 0.002), y - 0.002, z), (s * w, y - 0.010, z), (s * (w + b) / 2, 0.46, z), (s * b, 0.33, z)] for z, w, y, b in SIDE]
    console.grid(SOFT, catmull(st, 21), (s, 0, 0), crease=50)
console.grid(SOFT, catmull([[(-w, y, z), (w, y, z)] for z, w, y in ((0.760, 0.142, 0.600), (0.400, 0.142, 0.560), (0.222, 0.142, 0.538))], 7), (0, 1, 0))
deck = [(z, w - 0.010, y) for z, w, y, _ in SIDE if z <= -0.24]
deck = [(-0.285, 0.099, 0.5790)] + deck[1:]
at_z = lambda z: rows_at(deck, z)
rear_ = [z for z, *_ in deck if z < -0.437]
for zs, right in (([z for z, *_ in deck if z > -0.437] + [-0.437], 0.0465), ([-0.437] + rear_, None)):  # the handbrake slot stays open
    console.grid(SOFT, [[(-at_z(z)[0], at_z(z)[1], z), (right or at_z(z)[0], at_z(z)[1], z)] for z in zs], (0, 1, 0))
z, w, y, b = SIDE[-1]
console.grid(SOFT, [[(-w, y, z), (w, y, z)], [(-b, 0.33, z), (b, 0.33, z)]], (0, 0, -1))

# Padded red knee bolsters beside the console
KNEE = [  # z, top height, bottom height, inner x, outer x; the front end narrows to a rounded point beside the shifter
    (0.390, 0.704, 0.436, 0.114, 0.150), (0.330, 0.702, 0.443, 0.112, 0.153), (0.268, 0.690, 0.453, 0.112, 0.154), (0.213, 0.664, 0.463, 0.112, 0.153), (0.155, 0.635, 0.474, 0.111, 0.149),
    (0.100, 0.609, 0.485, 0.108, 0.143), (0.050, 0.586, 0.496, 0.106, 0.136), (0.005, 0.568, 0.507, 0.104, 0.129), (-0.028, 0.556, 0.516, 0.103, 0.122), (-0.047, 0.546, 0.523, 0.103, 0.116), (-0.054, 0.539, 0.529, 0.104, 0.111)]
for s in (-1, 1):
    st = []
    for z, yt, yb, xi, xo in KNEE:
        r = min(0.016, (yt - yb) * 0.42, (xo - xi) * 0.42)
        m = (yt + yb) / 2
        st.append([(s * x, y, z) for x, y in ((xi, yb), (xi, m), (xi + r * 0.05, yt - r), (xi + r * 0.35, yt - r * 0.3), (xi + r, yt), (xo - r * 1.3, yt - r * 0.12), (xo - r * 0.4, yt - r * 0.6), (xo - r * 0.05, yt - r * 1.5), (xo, m * 0.5 + yb * 0.5), (xo - 0.002, yb + 0.006), (xo - 0.010, yb))])
    P = catmull(st, 17)
    loft(console, RED, P, (True, True), 60)
    for up1 in (0.016, 0.022):
        line = [p[9] * (1 - up1 / 0.05) + p[8] * up1 / 0.05 + [s * 0.0006, 0, 0] for p in P[4:-3]]
        fine.dashes(STITCH, line, (s, 0, 0), pitch=0.0095, length=0.006)

# ---------------------------------------------------------------- lever: same node and pivot, new shape
lever = Part("SixSpeed_Lever_New")
piv = A([0, 0.591, 0.027])
capc, capn = A([0, 0.680, 0.018]), A([0, 0.858, -0.514])
ball = capc - capn * 0.0215
axis = Frame(piv, ball - piv, (0, 0, 1))
L = np.linalg.norm(ball - piv)
sec = lambda r, c: (circle(r, 20), c)
# Satin collar in two steps between the boot and the knob (photo jal_07)
lever.rings(SATIN, axis, [sec(0.0200, L - 0.062), sec(0.0200, L - 0.047), sec(0.0172, L - 0.044), sec(0.0158, L - 0.034), sec(0.0150, L - 0.018)], False, 40)
globe = Frame(ball, capn, (0, 0, 1))
R = SHIFT_KNOB_R
prof = [sec(R * sin(t), -R * cos(t)) for t in np.linspace(0.42, pi / 2, 7)] + [sec(R * sin(t), R * cos(t) * 0.92) for t in np.linspace(pi / 2 - 0.2, 0.74, 5)]
lever.rings(LEATHER, globe, prof, False, 60)
rim_r, rim_h = R * sin(0.74), R * cos(0.74) * 0.92
lever.rings(GUNMETAL, globe, [sec(rim_r, rim_h), sec(rim_r - 0.0002, rim_h + 0.0010), sec(rim_r - 0.0012, rim_h + 0.0012)], False, 40)
lever.rings(PIANO, globe, [sec(rim_r - 0.0012, rim_h + 0.0012), sec(rim_r - 0.0040, rim_h + 0.0018)], True, 60)
shift_mark = Part("ShiftLabel")
label(shift_mark, "Shift", globe, rim_h + 0.0021)

# ---------------------------------------------------------------- seats: one mesh, mirrored for the passenger
chair = Part("CabinSeat_Driver")
seat(chair, chair)

# ---------------------------------------------------------------- doors, footwells, rear, roof
card = Part("CabinDoor_Driver")
door(card)
for s in (1, -1):
    door_switches(trim, marks, s)
shell = Part("CabinShell")
footwell(shell)
rear(shell)
roof(shell, shell)

# ---------------------------------------------------------------- steering wheel and column
axis_ = unit(A([0, 0.207, -0.978]))
seat_of = A(WHEEL_AT) - axis_ * 0.065  # origin of the column node, 65 mm behind the rim
column(dash, marks, seat_of, axis_)
doc["nodes"][names["Steering_Column"]]["translation"] = (seat_of - [0, PIVOT_Y, 0]).tolist()
doc["nodes"][names["Shift_Light_Bar"]].update(translation=[0, 0.0015, 0], scale=[1.018, 1, 1.018])
rim_ = Part("Steering_Wheel")
wheel_mark = Part("WheelLabels")
wheel(rim_, wheel_mark)


# The live screens stay in every view. Dash and Console are for the cabin views; Cabin_Far stands in for them from outside.
screens = Part("Screens")
screens.charts = [c for c in dash.charts if c[5]]
dash.charts = [c for c in dash.charts if not c[5]]
FAR_CELL = 0.068
far = coarse("Cabin_Far", (dash, console, chair, chair.mirrored(""), card, card.mirrored(""), shell), FAR_CELL, 0.12)
trim.charts += fine.charts
feet = {title: pedal(title) for title in PEDALS}
light_sheet([(p, 1.0) for p in (dash, trim, panel, console, chair, rim_, lever, *feet.values())] + [(card, 0.9), (shell, 0.5)])
for part in (screens, dash, trim, panel, console, far, chair, card, shell, marks):
    part.build()
doc["nodes"][names["CabinLabels"]]["extras"] = dict(sheet=SHEET, cells={n: [*b, CELLS[n][2]] for n, b in BOX.items()})


def mirror_node(name, source):
    """The same mesh again on the other side of the car."""
    add_node(dict(name=name, mesh=doc["nodes"][names[source]]["mesh"], scale=[-1, 1, 1]), "Chassis_Body_Pivot")


mirror_node("CabinSeat_Passenger", "CabinSeat_Driver")
mirror_node("CabinDoor_Passenger", "CabinDoor_Driver")
rim_.build("Steering_Wheel_Pivot", (0, 0, 0))
wheel_mark.build("Steering_Wheel_Pivot", (0, 0, 0))
# Pedals hang from their pivots; the bracket node is turned half round, so x and z change sign.
hub = A([PEDALS["Brake"], *PEDAL_PIVOT["Brake"]])
turned = lambda p: (p * [-1, 1, -1])
doc["nodes"][names["Pedal_Bracket"]]["translation"] = (hub - [0, PIVOT_Y, 0]).tolist()
for title in PEDALS:
    at = A([PEDALS[title], *PEDAL_PIVOT[title]])
    if title != "Brake":
        doc["nodes"][names["Pedal_%s_Pivot" % title]]["translation"] = turned(at - hub).tolist()
    p = feet[title]
    for c in p.charts:
        c[1] = turned(c[1] - at)
    p.build("Pedal_%s_Pivot" % title, (0, 0, 0))
shift_mark.build("Shifter_Pivot", piv)
lever.build("Shifter_Pivot", piv)
old, new = doc["nodes"][names["SixSpeed_Lever"]], doc["nodes"].pop()
doc["nodes"][names["Shifter_Pivot"]]["children"].pop()
doc["meshes"][new["mesh"]]["name"] = "SixSpeed_Lever"
old["mesh"] = new["mesh"]
OUT.parent.mkdir(exist_ok=True)
write(OUT)
print("Wrote %s, %.2f MB" % (OUT, OUT.stat().st_size / 1e6))
