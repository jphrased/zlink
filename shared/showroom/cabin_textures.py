"""Draws the tiling cabin textures from random cells and noise, and saves them to textures/. Run it with Blender (NumPy and the JPEG writer).

blender -b --factory-startup -P cabin_textures.py        No photograph is used.
"""
from pathlib import Path

import bpy
import numpy as np

OUT = Path(__file__).resolve().parent / "textures"
rng = np.random.default_rng(34)


def cells(size, n, jitter=0.9):
    """Distance to the nearest and second nearest of n x n jittered points, on a torus, in cell widths."""
    p = (np.stack(np.meshgrid(np.arange(n), np.arange(n), indexing="ij"), -1) + 0.5 + (rng.random((n, n, 2)) - 0.5) * jitter) / n
    g = (np.arange(size) + 0.5) / size
    y, x = np.meshgrid(g, g, indexing="ij")
    ci, cj = (y * n).astype(int), (x * n).astype(int)
    d = []
    for a in range(-2, 3):
        for b in range(-2, 3):
            q = p[(ci + a) % n, (cj + b) % n]
            dy, dx = [np.abs(u - v) for u, v in ((y, q[..., 0]), (x, q[..., 1]))]
            d.append(np.hypot(np.minimum(dy, 1 - dy), np.minimum(dx, 1 - dx)) * n)
    d = np.sort(np.stack(d), 0)
    return d[0], d[1]


def noise(size, low, high, power=0.0):
    """Tileable band-passed noise, unit deviation. low and high are waves per tile."""
    f = np.fft.fftfreq(size, 1 / size)
    r = np.hypot(*np.meshgrid(f, f, indexing="ij"))
    s = np.fft.fft2(rng.standard_normal((size, size))) * ((r >= low) & (r <= high)) * np.maximum(r, 1) ** power
    v = np.fft.ifft2(s).real
    return v / v.std()


def normals(h, strength):
    """h in pixels of height."""
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2 * strength
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / 2 * strength
    n = np.stack([-gx, gy, np.ones_like(h)], -1)  # rows run down the image, glTF normals point up it
    return n / np.linalg.norm(n, axis=-1, keepdims=True) * 0.5 + 0.5


def save(name, rgb, quality=88):
    size = rgb.shape[0]
    image = bpy.data.images.new(name, size, size)
    image.colorspace_settings.name = "Non-Color"
    px = np.ones((size, size, 4), np.float32)
    px[..., :3] = np.clip(rgb, 0, 1)[::-1]
    image.pixels.foreach_set(px.ravel())
    bpy.context.scene.render.image_settings.quality = quality
    image.filepath_raw = str(OUT / (name + ".jpg"))
    image.file_format = "JPEG"
    image.save(quality=quality)
    print(name, (OUT / (name + ".jpg")).stat().st_size)


ramp = lambda v, a, b: np.clip((v - a) / (b - a), 0, 1)
smooth = lambda t: t * t * (3 - 2 * t)

# Soft-touch dash skin: 125 mm tile, pebbles of about 1.7 mm with soft valleys
a, b = cells(512, 74)
save("pebble_normal", normals(smooth(ramp(b - a, 0.02, 0.62)) + noise(512, 3, 20) * 0.10, 1.25))
# Seat and trim leather: 100 mm tile, flat pores of about 1 mm and faint creases
a, b = cells(512, 96)
save("leather_normal", normals(smooth(ramp(b - a, 0.0, 0.34)) * 0.8 + noise(512, 6, 40, -0.8) * 0.25, 0.9))
# Micro-suede with round holes: 50 mm tile, 12 x 12 staggered holes, 4.2 mm apart in rows
g = (np.arange(512) + 0.5) / 512 * 12
y, x = np.meshgrid(g, g, indexing="ij")
near = np.full((512, 512), 9.0)
for oy, ox in ((0.25, 0.25), (0.75, 0.75)):
    dy, dx = [np.abs((v - o + 0.5) % 1 - 0.5) for v, o in ((y, oy), (x, ox))]
    near = np.minimum(near, np.hypot(dy, dx))
hole = 1 - smooth(ramp(near, 0.105, 0.175))
fibre = noise(512, 40, 200, -0.5)
cloud = noise(512, 2, 9)
save("perforated_color", np.repeat((np.clip(0.80 + fibre * 0.085 + cloud * 0.035, 0, 1) * (1 - 0.93 * hole))[..., None], 3, -1))
save("perforated_normal", normals(-smooth(1 - ramp(near, 0.10, 0.26)) * 3.0 + fibre * 0.16, 0.9))
# Short pile, for the carpet (156 mm tile) and, finer, the suede: tufts leaning at random
a, b = cells(512, 88, 1.0)
tuft = 1 - ramp(a, 0.0, 0.85)
pile = tuft * 0.8 + noise(512, 60, 230) * 0.16
shade = np.clip(0.42 + tuft * 0.42 + noise(512, 50, 230) * 0.13 + noise(512, 2, 12) * 0.045, 0, 1)
save("pile_color", np.repeat(shade.reshape(256, 2, 256, 2).mean((1, 3))[..., None], 3, -1))  # half size is enough for the colour
save("pile_normal", normals(pile, 1.6))
# Brushed metal: 125 mm tile, streaks along u
v = np.fft.ifft2(np.fft.fft2(rng.standard_normal((512, 512))) * np.exp(-((np.fft.fftfreq(512, 1 / 512)[None] / 5.0) ** 2))).real
save("brushed_normal", normals(v / v.std() * 0.5, 0.55))
