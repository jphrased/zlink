"""Cabin surfaces: material names, tiling textures and the label cells. Colours are tuned by eye against photographs, not measured.

Textures are drawn by cabin_textures.py and stored in textures/. One texture unit is 0.5 m (cabin_kit.UV_SCALE), so a repeat of n is a 0.5 / n m tile.
"""
SOFT, LEATHER, RED = "Mat_Interior_Soft_Touch", "Mat_Interior_Nappa_Black", "Mat_Interior_Nappa_Red"
SUEDE, PERFORATED, CARPET = "Mat_Interior_Micro_Suede", "Mat_Interior_Perforated_Suede", "Mat_Interior_Carpet"
PLASTIC, PIANO, STITCH = "Mat_Interior_Fine_Plastic", "Mat_Interior_Piano_Black", "Mat_Interior_Stitch"
GUNMETAL, SATIN, ALUMINIUM = "Mat_Interior_Brushed_Gunmetal", "Mat_Interior_Brushed_Satin", "Mat_Interior_Brushed_Aluminium"
GLASS, LABELS = "Mat_RearView_Glass", "Mat_Interior_Labels"

# name: base colour (linear), metalness, roughness, base texture, normal texture, normal strength, repeat, stand-in material of Cabin_Far
SURFACES = {
    SOFT: ((0.0125, 0.0130, 0.0140), 0, 0.80, None, "pebble", 0.75, 4, "Mat_Interior_Matte_Black"),
    LEATHER: ((0.0135, 0.0138, 0.0148), 0, 0.56, None, "leather", 0.55, 5, "Mat_Leather"),
    RED: ((0.205, 0.0065, 0.0110), 0, 0.54, None, "leather", 0.55, 5, "Mat_Interior_Red_Leather"),
    SUEDE: ((0.0290, 0.0295, 0.0310), 0, 0.96, "pile", "pile", 0.35, 9, "Mat_Interior_Black_Suede"),
    PERFORATED: ((0.0270, 0.0275, 0.0290), 0, 0.92, "perforated", "perforated", 0.8, 10, "Mat_Interior_Black_Suede"),
    CARPET: ((0.0330, 0.0335, 0.0350), 0, 1.0, "pile", "pile", 1.0, 3.2, "Mat_Graphite_Mats"),
    PLASTIC: ((0.0115, 0.0120, 0.0130), 0, 0.68, None, "pebble", 0.35, 7, "Mat_ControlSoftBlack"),
    PIANO: ((0.0035, 0.0037, 0.0042), 0, 0.12, None, None, 0, 1, "Mat_Wheel_Piano_Black"),
    STITCH: ((0.460, 0.0130, 0.0210), 0, 0.70, None, None, 0, 1, "Mat_Interior_Red_Stitch"),
    GUNMETAL: ((0.100, 0.103, 0.110), 1, 0.42, None, "brushed", 0.35, 4, "Mat_Interior_Satin_Gunmetal"),
    SATIN: ((0.200, 0.206, 0.216), 1, 0.40, None, "brushed", 0.35, 4, "Mat_Interior_Vent_Satin"),
    ALUMINIUM: ((0.440, 0.448, 0.460), 1, 0.38, None, "brushed", 0.45, 4, "Mat_Interior_Sport_Aluminum"),
}
FAR = {name: row[-1] for name, row in SURFACES.items()}

# Printed marks. name: (width, height) in millimetres and pixels per millimetre. studio.mjs paints them into one sheet (labels.mjs).
SHEET = (2048, 1024)
CELLS = {
    **{n: (61, 61, 5.8) for n in ("Boost", "TurboSpeed", "Volt")},
    **{n: (41, 41, 7.2) for n in ("Fan", "Temp", "Mode")},
    "Shift": (35, 35, 8.4),
    "Start": (27, 27, 8.4),
    "Sport": (27, 27, 8.4),
    "Hazard": (17, 17, 7),
    **{"Key%d" % k: (27, 7.5, 9) for k in range(8)},
    "Volume": (36, 8, 9),
    "Tune": (40, 8, 9),
    "HeatL": (27, 38, 6.2),
    "HeatR": (27, 38, 6.2),
    "Traction": (27, 19, 6.2),
    "USB": (56, 7, 9),
    "Esc": (18, 24, 8),
    "Trunk": (15, 13, 8),
    "Window": (15, 13, 8),
    "Lock": (16, 11, 8),
    "Mirror": (13, 13, 8),
    "Lights": (32, 14, 9),
    "Wipers": (32, 14, 9),
    "WheelL": (66, 44, 6.6),
    "WheelR": (66, 44, 6.6),
}


def place(gap=6):
    """Shelf packing; returns pixel boxes (x, y, w, h)."""
    out, x, y, tall = {}, gap, gap, 0
    for name, (w, h, ppm) in sorted(CELLS.items(), key=lambda c: -c[1][1] * c[1][2]):
        w, h = round(w * ppm), round(h * ppm)
        if x + w + gap > SHEET[0]:
            x, y, tall = gap, y + tall + gap, 0
        out[name] = (x, y, w, h)
        x, tall = x + w + gap, max(tall, h)
    assert y + tall + gap <= SHEET[1], "Label sheet is full: %d" % (y + tall)
    return out
