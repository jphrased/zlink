"""Procedural tiling maps: fine cast, grain, fin, dimple, brush and weave detail. Written to build/tex."""

import numpy as np

rng = np.random.default_rng(34)


def noise(n, lo, hi, stretch=1.0):
    """Tileable band-passed noise, unit variance. lo and hi are cycles per tile."""
    f = np.fft.fft2(rng.standard_normal((n, n)))
    k = np.fft.fftfreq(n) * n
    r = np.hypot(k[:, None] / stretch, k[None, :])
    x = np.fft.ifft2(f * np.exp(-((r / hi) ** 2)) * (1 - np.exp(-((r / lo) ** 2)))).real
    return x / x.std()


def normal(h, strength):
    """Tangent-space normal map (+Y up) from a tileable height field."""
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    v = np.dstack([-dx, dy, np.ones_like(h)])
    return v / np.linalg.norm(v, axis=2, keepdims=True) * 0.5 + 0.5


def rough(value):
    """glTF packs roughness in green; the factor on the material carries the maximum."""
    g = np.clip(value, 0, 1)
    return np.dstack([np.ones_like(g), g, np.ones_like(g)])


def maps():
    out = {}
    n = 512
    # Sand casting: rounded grains over a soft, slightly uneven skin.
    grain = noise(n, 26, 60)
    cast = np.tanh(grain * 0.9) + 0.6 * noise(n, 5, 12)
    out["cast_n"] = normal(cast, 0.17)
    out["cast_r"] = rough(0.91 + 0.045 * noise(n, 3, 14) - 0.03 * grain)
    # Pebble grain for moulded plastic and rubber: raised cells with narrow valleys.
    p = noise(n, 14, 26)
    out["grain_n"] = normal(np.tanh(np.abs(p) * 1.8), 0.3)
    n = 256
    x = np.arange(n) / n
    X, Y = np.meshgrid(x, x)
    # Louvred fins: 12 folds per tile between the tubes, each fold cut by louvres.
    fold = np.abs(((X * 12) % 1) - 0.5) * 2
    louvre = np.abs(((Y * 6 + fold * 0.5) % 1) - 0.5) * 2
    out["fin_n"] = normal(fold * 2.4 + louvre * 0.5, 0.6)
    out["fin_c"] = np.repeat((0.42 + 0.58 * fold ** 0.6)[:, :, None], 3, 2)
    # Embossed foil shield: offset dimples plus slight stamping waves.
    d = np.zeros((n, n))
    for ox, oy in ((0.0, 0.0), (0.125, 0.125)):
        u, v = ((X - ox) * 4 + 0.5) % 1 - 0.5, ((Y - oy) * 4 + 0.5) % 1 - 0.5
        d += np.exp(-(u * u + v * v) / 0.03)
    out["dimple_n"] = normal(d * 3 + 0.25 * noise(n, 1, 5), 0.13)
    # Drawn and brushed metal: long scratches along V.
    b = noise(n, 6, 60, 0.05)
    out["brush_n"] = normal(b, 0.05)
    out["brush_r"] = rough(0.92 + 0.02 * noise(n, 1, 5) + 0.03 * b)
    # 2x2 twill: each tow passes over two and under two, stepping one tow per row.
    t = 8
    i, j = np.floor(X * t).astype(int), np.floor(Y * t).astype(int)
    warp = ((i + j) % 4) < 2
    across = np.where(warp, X * t % 1, Y * t % 1)
    fibre = 0.5 + 0.5 * np.sin(np.where(warp, X, Y) * n * 0.9)
    crown = np.sin(np.clip(across, 0, 1) * np.pi) ** 0.5
    tone = np.where(warp, 0.95, 0.5) * (0.6 + 0.4 * crown) * (0.9 + 0.1 * fibre)
    out["weave_c"] = np.repeat(tone[:, :, None], 3, 2)
    out["weave_n"] = normal(crown * 1.2, 0.35)
    return out
