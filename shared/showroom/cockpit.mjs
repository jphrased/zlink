import * as T from "three";
// 2025 Z owner's manual, WAA0399X, WAA0406X and SAA2277.
// The original GLB faces +Z. From the seat, driver's left is positive X.
export function cockpit(root) {
  const group = new T.Group();
  group.name = "ConsoleV5";
  root.add(group);
  const maps = [],
    needles = [];
  const materials = new Map();
  const panel = root.getObjectByName("ControlPanel");
  const rims = root.getObjectByName("ControlBezels");
  const light = root
    .getObjectByName("CabinDetail")
    ?.children.find((o) => o.isLight);
  const oldLight = light?.intensity;
  function face(x, y, z, r, draw, tilt = 0, yaw = 0) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const c = canvas.getContext("2d");
    c.translate(128, 128);
    c.fillStyle = "#101317";
    c.fillRect(-128, -128, 256, 256);
    c.textAlign = "center";
    c.textBaseline = "middle";
    function text(t, x, y, size, color = "#ecf2f5") {
      c.fillStyle = color;
      c.font = "600 " + size + "px Arial";
      c.fillText(t, x, y);
    }
    function line(points, width = 4, color = "#d1d8df") {
      c.beginPath();
      for (const [u, v] of points) c.lineTo(u, v);
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke();
    }
    draw(c, text, line);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    maps.push(map);
    const mesh = new T.Mesh(
      new T.CircleGeometry(r, 64),
      new T.MeshBasicMaterial({ map, toneMapped: false }),
    );
    mesh.position.set(x, y, z);
    mesh.rotation.order = "YXZ";
    mesh.rotation.set(tilt, Math.PI + yaw, 0);
    group.add(mesh);
    return mesh;
  }
  for (const [idx, x] of [0.066, 0.001, -0.064].entries()) {
    face(x, 0.64, 0.152, 0.0256, (c, text, line) => {
      for (let j = 0; j <= 36; j++) {
        const t = ((j / 36) * 1.5 + 0.75) * Math.PI;
        const mark = idx === 1 ? (j < 18 ? "#589fda" : "#e76657") : "#bfc8ce";
        const rad = j % 6 === 0 ? 88 : 97;
        line(
          [
            [Math.cos(t) * rad, Math.sin(t) * rad],
            [Math.cos(t) * 107, Math.sin(t) * 107],
          ],
          j % 6 === 0 ? 6 : 3,
          mark,
        );
      }
      if (idx === 0) {
        text("FAN", 0, -56, 23);
        text("PUSH", 0, -15, 15);
        text("A/C", 0, 15, 31);
        text("AUTO", 0, 57, 17);
        text("−", -67, 40, 26);
        text("+", 67, 40, 26);
      }
      if (idx === 1) {
        text("75", 0, -66, 19);
        text("TEMP", 0, -32, 22);
        text("PUSH", 0, -5, 15);
        text("60", -63, 48, 19);
        text("90", 63, 48, 19);
        text("↻", 0, 37, 42);
      }
      if (idx === 2) {
        text("MODE", 0, -58, 19);
        text("PUSH", 0, -23, 15);
        line(
          [
            [-35, 2],
            [35, 2],
            [35, 40],
            [-35, 40],
            [-35, 2],
          ],
          3,
        );
        for (const u of [-17, 0, 17])
          line(
            [
              [u, 34],
              [u - 2, 22],
              [u + 3, 10],
            ],
            3,
          );
        text("AUTO", 0, 67, 16);
      }
    });
  }
  face(0.003, 0.893, 0.222, 0.014, (_, t, line) => {
    line(
      [
        [0, -72],
        [73, 58],
        [-73, 58],
        [0, -72],
      ],
      14,
      "#fa443b",
    );
  });
  for (const [x, label] of [
    [0.121, "VOL"],
    [-0.119, "TUNE"],
  ])
    face(x, 0.724, 0.18, 0.009, (c, t) => t(label, 0, 0, 43));
  // Keep the middle gauge unpowered without an actual turbo speed channel.
  for (const [i, [x, y, z, title]] of [
    [0.081, 0.935, 0.461, "BOOST"],
    [0.0015, 0.938, 0.421, "TURBO"],
    [-0.077, 0.941, 0.383, "VOLT"],
  ].entries()) {
    const disk = face(
      x + 0.003,
      y + 0.005,
      z - 0.009,
      0.0305,
      (c, t, l) => {
        for (let j = 0; j <= 24; j++) {
          const a = (0.84 + (j * 1.32) / 24) * Math.PI;
          const r = j % 4 === 0 ? 79 : 91;
          l(
            [
              [r * Math.cos(a), r * Math.sin(a)],
              [103 * Math.cos(a), 103 * Math.sin(a)],
            ],
            5,
            j > 20 ? "#ec563e" : "#f6f7ef",
          );
        }
        t(title, 0, -38, 22);
        t(["PSI", "RPM", "V"][i], 0, 54, 19);
      },
      0.1,
      -0.37,
    );
    const pivot = new T.Group();
    disk.add(pivot);
    const needle = new T.Mesh(
      new T.BoxGeometry(0.0013, 0.022, 0.0007),
      new T.MeshBasicMaterial({ color: 0xff6d38 }),
    );
    needle.position.set(0, 0.009, 0.001);
    pivot.add(needle);
    needles.push(pivot);
  }
  const original = ["Dial_Boost", "Dial_TurboSpeed", "Dial_Volt"].map((s) =>
    root.getObjectByName(s),
  );
  let on;
  function enable(value) {
    if (value === on) return;
    on = value;
    group.visible = value;
    for (const o of [panel, rims]) if (o) o.visible = value;
    for (const o of original) if (o) o.visible = !value;
    if (light) light.intensity = value ? 0.082 : oldLight;
    if (!value) {
      for (const [m, old] of materials) Object.assign(m, old);
      materials.clear();
      return;
    }
    root.traverse((o) => {
      const m = o.material;
      if (
        !m?.isMeshStandardMaterial ||
        materials.has(m) ||
        !/^Mat_(Cabin|Wheel_|Interior_|Leather|BlackTrim|Graphite|Shift_Bezel)/.test(
          m.name,
        )
      )
        return;
      materials.set(m, {
        roughness: m.roughness,
        metalness: m.metalness,
        envMapIntensity: m.envMapIntensity,
        emissiveIntensity: m.emissiveIntensity,
      });
      m.roughness = /Suede|Mats/.test(m.name)
        ? 0.94
        : /Satin|Aluminium|Bright|Bezel/.test(m.name)
          ? 0.46
          : 0.8;
      m.metalness = m.roughness > 0.5 ? 0 : 0.46;
      m.envMapIntensity = 0.28;
      if (m.name === "Mat_Cabin") m.emissiveIntensity = 1.7;
    });
  }
  enable(false);
  return {
    enable,
    update(s) {
      if (!on) return;
      for (const [i, v] of [s.boostPsi, null, s.voltage].entries()) {
        needles[i].visible = Number.isFinite(v);
        if (needles[i].visible)
          needles[i].rotation.z =
            (0.5 - T.MathUtils.clamp(i === 0 ? v / 20 : (v - 8) / 8, 0, 1)) *
            Math.PI *
            1.32;
      }
    },
    dispose() {
      maps.forEach((m) => m.dispose());
    },
  };
}
