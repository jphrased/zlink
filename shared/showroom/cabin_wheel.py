"""Steering wheel, column shroud and stalks. Wheel coordinates: a = driver's right, b = up the rim, c = towards the driver."""
from cabin_kit import *

NAPPA, PIANO, GUNMETAL = "Mat_Wheel_Nappa", "Mat_Wheel_Piano_Black", "Mat_Interior_Satin_Gunmetal"
BLACK, PLASTIC, STITCH, BRIGHT = "Mat_Interior_Matte_Black", "Mat_ControlSoftBlack", "Mat_Interior_Red_Stitch", "Mat_Wheel_Bright_Aluminium"

RIM_R, RIM_C = 0.1650, 0.0650  # centre of the rim section and its height; outer diameter 364 mm, fitted in four photos
HUB_R = 0.0660


def wheel(part):
    f = Frame((0, 0, 0), (0, 1, 0), (0, 0, -1))
    N, M = 48, 10
    t = np.arange(N) / N * tau
    # Section: a little fatter at the thumb rests, flat towards the driver at the bottom
    grip = 1 + 0.10 * np.exp(-((np.abs(np.angle(np.exp(1j * (t - pi / 2)))) - 1.18) / 0.26) ** 2)
    P = []
    for k in range(M):
        s = k / M * tau
        r, c = 0.0142 * np.cos(s) * grip, 0.0172 * np.sin(s) * grip
        P.append(f((RIM_R + r) * np.cos(t), (RIM_R + r) * np.sin(t), RIM_C + c))
    P = A(P + P[:1]).transpose(1, 0, 2)
    P = np.concatenate([P, P[:1]])
    part.grid(NAPPA, P, None, crease=60)
    ch = part.charts[-1]
    mid = f(RIM_R * np.cos(t), RIM_R * np.sin(t), RIM_C)
    fn = np.cross(ch[1][ch[3][:, 1]] - ch[1][ch[3][:, 0]], ch[1][ch[3][:, 2]] - ch[1][ch[3][:, 0]])
    if (fn * (ch[1][ch[3]].mean(1) - mid[(ch[3][:, 0] // (M + 1)) % N])).sum() < 0:
        ch[3] = ch[3][:, ::-1]
    # Seam and stitches along the inner edge, seams where the leather sections meet
    ts = np.linspace(0, tau, 73)
    q = f((RIM_R - 0.0131) * np.cos(ts), (RIM_R - 0.0131) * np.sin(ts), RIM_C + 0.0068)
    n = f(-0.90 * np.cos(ts), -0.90 * np.sin(ts), 0.42)
    part.dashes(STITCH, q, n, 0.0058, 0.0092, 0.0012, 0.0006)
    for a0 in (0.62, pi - 0.62, -0.90, pi + 0.90):
        s = np.linspace(-0.5, 3.6, 9)
        g = 1.10
        part.seamline(PLASTIC, f((RIM_R + 0.0142 * np.cos(s) * g) * cos(a0), (RIM_R + 0.0142 * np.cos(s) * g) * sin(a0), RIM_C + 0.0172 * np.sin(s) * g), f(np.cos(s) * cos(a0), np.cos(s) * sin(a0), np.sin(s)), 0.0016, 0.0003)
    # Airbag drum with the stepped ring, black disc and Z
    m = circle(1, 36)
    part.rings(BLACK, f, [(m * 0.050, 0.004), (m * 0.0640, 0.018), (m * HUB_R, 0.034), (m * HUB_R, 0.0640), (m * 0.0635, 0.0715), (m * 0.0585, 0.0752), (m * 0.0425, 0.0762), (m * 0.0405, 0.0750), (m * 0.0390, 0.0738), (m * 0.0216, 0.0742)], False, 60)
    part.rings(PIANO, f, [(m * 0.0216, 0.0742), (m * 0.0212, 0.0752), (m * 0.0200, 0.0756)], True, 50)
    for bar in ([(-0.46, 0.18), (0.52, 0.18), (0.52, 0.34), (-0.30, 0.34)], [(-0.54, -0.34), (-0.24, -0.34), (0.52, 0.18), (0.22, 0.18)], [(-0.54, -0.34), (0.30, -0.34), (0.46, -0.18), (-0.54, -0.18)]):
        part.rings(BRIGHT, f, [(A(bar) * 0.0310, 0.0754), (A(bar) * 0.0310, 0.0768)], True, 40)
    # Side spokes: gloss panels that carry the switches, thin satin line around, leather-black carrier behind
    for s in (-1, 1):
        panel = [(0.050, -0.030), (0.142, -0.0405), (0.1475, -0.034), (0.1405, 0.0145), (0.1290, 0.0265), (0.050, 0.0400)]
        o = rounded(panel if s > 0 else [(-a, b) for a, b in panel[::-1]], [0.004, 0.006, 0.006, 0.010, 0.010, 0.004][:: s], 3)
        part.rings(BLACK, f, [(o * [0.98, 0.72], 0.030), (inset(o, -0.0030), 0.0500), (inset(o, -0.0030), 0.0610)], False, 50)
        part.rings(GUNMETAL, f, [(inset(o, -0.0030), 0.0610), (inset(o, -0.0024), 0.0650), (inset(o, -0.0008), 0.0658), (inset(o, 0.0002), 0.0650)], False, 40)
        part.rings(PIANO, f, [(inset(o, 0.0002), 0.0650), (inset(o, 0.0010), 0.0666)], True, 40)
    # Lower spoke: two arms that meet at the rim with an open centre
    outer = rounded([(-0.0400, -0.050), (-0.0270, -0.1530), (0.0270, -0.1530), (0.0400, -0.050)], [0.002, 0.008, 0.008, 0.002], 4)
    hole = rounded([(-0.0235, -0.050), (-0.0150, -0.1340), (0.0150, -0.1340), (0.0235, -0.050)], [0.002, 0.006, 0.006, 0.002], 4)
    P = [(outer * [0.92, 1], 0.036), (outer, 0.0550), (inset(outer, 0.0006), 0.0600), (inset(outer, 0.0020), 0.0612)]
    part.rings(GUNMETAL, f, P, False, 50)
    part.rings(GUNMETAL, f, [(inset(outer, 0.0020), 0.0612), (hole, 0.0560), (hole * [1.04, 1], 0.036)], False, 40)


def column(part, ZERO, up):
    """Shroud from behind the hub into the dash, with both stalks. ZERO = where the wheel axis meets the hub's back."""
    X = ZERO[0]
    st = []
    for z, y, w, h in ((ZERO[2] + 0.018, ZERO[1] - 0.006, 0.050, 0.050), (0.150, 0.800, 0.062, 0.066), (0.200, 0.788, 0.070, 0.076), (0.260, 0.772, 0.076, 0.080), (0.330, 0.752, 0.080, 0.084)):
        o = rounded([(-w, -h), (w, -h), (w * 0.92, h * 0.72), (-w * 0.92, h * 0.72)], [w * 0.42, w * 0.42, w * 0.30, w * 0.30], 4)
        st.append([(X - a, y + b, z) for a, b in o])
    loft(part, PLASTIC, catmull(A(st), 9), (True, False), 60)
    for s in (-1, 1):  # +1: lights (driver's left), -1: wipers
        root = A([X + s * 0.058, 0.812, 0.172])
        end = A([X + s * 0.180, 0.826 if s > 0 else 0.852, 0.128])
        d = unit(end - root)
        f = Frame(root, d, (0, 1, 0))
        L = np.linalg.norm(end - root)
        c = lambda r, k=1.0: circle(r, 16, r * k)
        part.rings(PLASTIC, f, [(c(0.0135), 0.0), (c(0.0125), L * 0.35), (c(0.0110), L * 0.60), (c(0.0138), L * 0.64), (c(0.0142), L * 0.96), (c(0.0125), L), (c(0.0090), L + 0.0012)], True, 40)
        part.rings(GUNMETAL, f, [(c(0.0146), L * 0.70), (c(0.0148), L * 0.72), (c(0.0148), L * 0.75), (c(0.0144), L * 0.77)], False, 40)
