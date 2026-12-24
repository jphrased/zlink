import { cockpit } from "./cockpit.mjs";
import * as T from "three";
import { mergeGeometries } from "./BufferGeometryUtils.js";

// The GLB is in metres, +Z forward. These are explanatory shapes, not sensor data.
const pi = Math.PI;
const vec = (p) => new T.Vector3(...p);
function batch(parent) {
  const batches = new Map();
  function put(g, mat, position, rotation = [0, 0, 0]) {
    g.applyMatrix4(
      new T.Matrix4().makeRotationFromEuler(new T.Euler(...rotation)),
    );
    g.translate(...position);
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat).push(g);
  }
  return {
    box: (p, s, m, r) => put(new T.BoxGeometry(...s), m, p, r),
    hoop: (p, r, t, m, rot) => put(new T.TorusGeometry(r, t, 6, 48), m, p, rot),
    tube: (points, r, m) =>
      put(
        new T.TubeGeometry(
          new T.CatmullRomCurve3(points.map(vec)),
          points.length > 40
            ? points.length - 1
            : Math.max(4, points.length * 3),
          r,
          10,
          false,
        ),
        m,
        [0, 0, 0],
      ),
    drum(a, b, r, m, top = r, sides = 20) {
      const axis = vec(b).sub(vec(a));
      const g = new T.CylinderGeometry(top, r, axis.length(), sides);
      g.applyQuaternion(
        new T.Quaternion().setFromUnitVectors(
          new T.Vector3(0, 1, 0),
          axis.normalize(),
        ),
      );
      put(g, m, vec(a).lerp(vec(b), 0.5).toArray());
    },
    flush() {
      for (const [material, geos] of batches) {
        const mesh = new T.Mesh(mergeGeometries(geos), material);
        mesh.name = parent.name + "_" + material.name;
        parent.add(mesh);
        geos.forEach((g) => g.dispose());
      }
      batches.clear();
    },
  };
}
function finish(name, color, metalness = 0.55, roughness = 0.33) {
  return new T.MeshStandardMaterial({
    name: "Mat_V4_" + name,
    color,
    metalness,
    roughness,
  });
}
function group(parent, name) {
  const g = new T.Group();
  g.name = name;
  parent.add(g);
  return g;
}
function systems(root) {
  const all = group(root, "Cutaway");
  const engine = group(all, "Engine"),
    drive = group(all, "Driveline"),
    chassis = group(all, "Chassis");
  const alloy = finish("Cast", 0x95afc1),
    graphite = finish("Carbon", 0x263342),
    pipe = finish("Exhaust", 0xc38c58, 0.74),
    blue = finish("Intake", 0x1697c4),
    gold = finish("Coupling", 0xf79f36),
    mint = finish("Suspension", 0x35b5a0);
  const e = batch(engine),
    d = batch(drive),
    c = batch(chassis);
  e.box([0, 0.48, 1.15], [0.45, 0.36, 0.61], graphite);
  e.box([0, 0.268, 1.15], [0.36, 0.095, 0.46], alloy);
  e.box([0, 0.777, 1.15], [0.24, 0.1, 0.47], graphite);
  for (let i = 0; i < 6; i++)
    e.box([0, 0.831, 0.98 + i * 0.063], [0.215, 0.009, 0.013], alloy);
  for (const s of [-1, 1]) {
    e.box([s * 0.18, 0.605, 1.15], [0.225, 0.24, 0.58], alloy, [
      0,
      0,
      -s * 0.48,
    ]);
    for (let i = 0; i < 3; i++) {
      const z = 0.984 + i * 0.16;
      e.tube(
        [
          [s * 0.076, 0.8, z],
          [s * 0.15, 0.787, z],
          [s * 0.19, 0.7, z],
        ],
        0.031,
        alloy,
      );
    }
    // Stock MAF outlet to compressor. Coordinates match the Blender mounts.
    e.tube(
      [
        [s * 0.517, 0.585, 1.5],
        [s * 0.472, 0.584, 1.45],
        [s * 0.415, 0.55, 1.545],
        [s * 0.381, 0.537, 1.542],
        [s * 0.381, 0.537, 1.481],
      ],
      0.044,
      blue,
    );
    e.tube(
      [
        [s * 0.381, 0.675, 1.35],
        [s * 0.377, 0.743, 1.426],
        [s * 0.242, 0.765, 1.4],
        [s * 0.242, 0.765, 1.34],
      ],
      0.036,
      blue,
    );
    e.tube(
      [
        [s * 0.242, 0.77, 0.972],
        [s * 0.22, 0.782, 0.893],
        [s * 0.1, 0.772, 0.94],
      ],
      0.035,
      blue,
    );
    e.box([s * 0.287, 0.549, 1.187], [0.093, 0.14, 0.386], graphite);
    e.tube(
      [
        [s * 0.38, 0.497, 1.34],
        [s * 0.385, 0.366, 0.945],
        [s * 0.221, 0.217, 0.486],
        [s * 0.173, 0.203, -0.65],
        [s * 0.33, 0.246, -1.33],
        [s * 0.38, 0.289, -1.94],
      ],
      0.034,
      pipe,
    );
    e.drum([s * 0.38, 0.29, -1.52], [s * 0.38, 0.29, -1.89], 0.098, alloy);
    e.drum([s * 0.38, 0.29, -1.89], [s * 0.38, 0.296, -2.11], 0.045, pipe);
    d.drum(
      [s * 0.109, 0.348, -1.299],
      [s * 0.707, 0.356, -1.299],
      0.025,
      alloy,
    );
    for (const x of [0.18, 0.594])
      for (let i = 0; i < 5; i++)
        d.drum(
          [s * (x + i * 0.016), 0.35, -1.299],
          [s * (x + 0.015 + i * 0.016), 0.35, -1.299],
          0.061 - i * 0.004,
          graphite,
        );
    for (const z of [1.25, -1.299]) {
      const x = s * 0.525;
      c.drum([x, 0.26, z], [x, 0.738, z], 0.029, alloy);
      const coil = Array.from({ length: 85 }, (_, j) => [
        x + 0.063 * Math.cos((j * pi) / 7),
        0.35 + j * 0.0042,
        z + 0.063 * Math.sin((j * pi) / 7),
      ]);
      c.tube(coil, 0.008, mint);
      for (const y of [0.335, 0.714])
        c.drum([x, y, z], [x, y + 0.02, z], 0.083, graphite);
      for (const h of [0.236, 0.526])
        for (const a of [-1, 1])
          c.drum(
            [s * 0.315, h, z + a * 0.193],
            [s * 0.666, h + 0.035, z],
            0.018,
            mint,
          );
    }
  }
  e.drum([0, 0.45, 1.46], [0, 0.45, 1.51], 0.115, alloy);
  for (const radius of [0.055, 0.091])
    e.hoop([0, 0.45, 1.51], radius, 0.008, graphite);
  d.drum([0, 0.392, 0.862], [0, 0.342, 0.635], 0.205, alloy, 0.153);
  d.drum([0, 0.4, 0.847], [0, 0.4, 0.806], 0.21, gold);
  d.drum([0, 0.342, 0.64], [0, 0.303, 0.185], 0.153, alloy, 0.081, 12);
  for (let j = 0; j < 6; j++)
    d.hoop(
      [0, 0.34 - j * 0.006, 0.61 - 0.06 * j],
      0.157 - j * 0.01,
      0.011,
      graphite,
    );
  d.drum([0, 0.303, 0.22], [0, 0.303, 0.14], 0.093, gold);
  d.drum([0, 0.31, -1.048], [0, 0.344, -1.285], 0.074, graphite, 0.148);
  d.drum([-0.15, 0.35, -1.299], [0.15, 0.35, -1.299], 0.148, alloy);
  for (let i = -2; i <= 2; i++)
    d.box([i * 0.044, 0.348, -1.442], [0.014, 0.179, 0.042], graphite);
  c.drum([-0.55, 0.298, 1.09], [0.55, 0.298, 1.09], 0.033, alloy);
  for (const z of [1.25, -1.299])
    c.tube(
      [
        [-0.62, 0.29, z],
        [-0.46, 0.25, z + 0.24],
        [0.46, 0.25, z + 0.24],
        [0.62, 0.29, z],
      ],
      0.015,
      mint,
    );
  for (const b of [e, d, c]) b.flush();
  return { all, engine, drive, chassis };
}

function sidewall(front) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  ctx.translate(512, 512);
  ctx.fillStyle = "#696c70";
  ctx.font = "bold 23px sans-serif";
  ctx.textAlign = "center";
  function arc(text, base) {
    [...text].forEach((ch, i) => {
      ctx.save();
      ctx.rotate(base + (i - (text.length - 1) / 2) * 0.041);
      ctx.fillText(ch, 0, -445);
      ctx.restore();
    });
  }
  arc(front ? "255/40 R19" : "275/35 R19", 0);
  arc("RADIAL   •   TUBELESS", pi);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    opacity: 0.76,
  });
}

function textureNoise() {
  let seed = 532;
  const data = new Uint8Array(256 * 256);
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const t = new T.DataTexture(data, 256, 256, T.RedFormat);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.repeat.set(14, 14);
  t.generateMipmaps = true;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.magFilter = T.LinearFilter;
  t.needsUpdate = true;
  return t;
}
export function detail(root) {
  const find = (n) => root.getObjectByName(n);
  if (!find("ProjectorBezels")) return null;
  const stock = [];
  const grain = textureNoise(),
    upper = finish("Brushed", 0x969fa9, 0.84, 0.28),
    black = finish("Inset", 0x111820, 0.21, 0.44);
  const seen = new Set();
  root.traverse((o) => {
    if (!o.isMesh) return;
    stock.push([o, o.visible]);
    const m = o.material;
    if (m?.name === "Mat_Cabin") m.emissiveIntensity = 3.6;
    if (!m || seen.has(m) || !o.geometry.attributes.uv) return;
    seen.add(m);
    if (m.name === "Mat_GunMetallic") {
      m.bumpMap = grain;
      m.bumpScale = 0.000035;
      m.clearcoat = 0.96;
      m.clearcoatRoughness = 0.115;
    }
    if (/Leather|Nappa|Suede|Interior_Matte/.test(m.name)) {
      m.bumpMap = grain;
      m.bumpScale = 0.00032;
      m.roughness = 0.65;
      m.metalness = 0;
    }
    if (m.name === "Mat_Interior_Red_Leather")
      m.color.multiply(new T.Color(0.68, 0.5, 0.53));
  });
  const labels = [sidewall(true), sidewall(false)];
  for (const id of ["FL", "FR", "RL", "RR"]) {
    const pivot = find("Wheel_" + id + "_Spin"),
      s = id.endsWith("L") ? 1 : -1;
    const g = group(pivot, "Hub_" + id),
      w = batch(g);
    // Follow the original cast geometry, including its existing fasteners.
    const alloy = find(id + "_Alloy");
    const position = alloy.geometry.attributes.position;
    const colors = new Float32Array(position.count * 3);
    for (let j = 0; j < position.count; j++) {
      const r = Math.hypot(position.getY(j), position.getZ(j));
      const x = position.getX(j) * s;
      const tint =
        r < 0.077 && r > 0.04 && x > 0.095 ? 2.5 : x > 0.112 ? 1.28 : 0.92;
      colors.fill(tint, j * 3, j * 3 + 3);
    }
    alloy.geometry.setAttribute("color", new T.BufferAttribute(colors, 3));
    alloy.material.vertexColors = true;
    alloy.material.needsUpdate = true;
    w.hoop([s * 0.093, 0, 0], 0.038, 0.002, upper, [0, pi / 2, 0]);
    w.hoop([s * 0.124, 0, 0], 0.273, 0.0016, upper, [0, pi / 2, 0]);
    w.flush();
    const label = new T.Mesh(
      new T.PlaneGeometry(0.72, 0.72),
      labels[id.startsWith("F") ? 0 : 1],
    );
    label.rotation.y = (s * pi) / 2;
    label.position.x = s * 0.132;
    g.add(label);
  }
  // The cap follows the existing gear pivot, including reverse.
  const pivot = find("Shifter_Pivot");
  const knob = group(pivot, "ShiftCap");
  knob.position.copy(pivot.worldToLocal(new T.Vector3(0, 0.68, 0.018)));
  knob.rotation.x = -2.11;
  knob.rotateZ(pi);
  const face = document.createElement("canvas");
  face.width = face.height = 256;
  const brush = face.getContext("2d");
  brush.fillStyle = "#12161c";
  brush.fillRect(0, 0, 256, 256);
  brush.fillStyle = "#edf4ff";
  brush.font = "bold 43px sans-serif";
  brush.textAlign = "center";
  for (let col = 0; col < 4; col++) {
    const x = 46 + col * 54;
    if (col < 3) brush.fillText(String(2 * col + 1), x, 75);
    brush.fillStyle = col === 3 ? "#ff594e" : "#edf4ff";
    brush.fillText(col === 3 ? "R" : String(col * 2 + 2), x, 201);
    brush.fillRect(x - 3, col === 3 ? 125 : 88, 6, col === 3 ? 31 : 68);
  }
  brush.fillStyle = "#edf4ff";
  brush.fillRect(44, 122, 165, 6);
  const cap = new T.CanvasTexture(face);
  cap.colorSpace = T.SRGBColorSpace;
  knob.add(
    new T.Mesh(
      new T.CircleGeometry(0.0175, 36),
      new T.MeshBasicMaterial({ map: cap, side: T.DoubleSide }),
    ),
  );
  knob.add(new T.Mesh(new T.TorusGeometry(0.0177, 0.001, 6, 36), upper));
  // Vents, stitching and trim are modelled in the GLB (cabin.py). This group only holds the cabin light.
  const cabin = group(root, "CabinDetail");
  const light = new T.PointLight(0xe6f3ff, 0.19, 1.4);
  light.position.set(0.19, 1.12, -0.18);
  cabin.add(light);
  const lamps = group(root, "ProjectorOptics"),
    lens = batch(lamps);
  for (const s of [-1, 1]) {
    lens.hoop([s * 0.693, 0.68, 1.733], 0.024, 0.002, black);
    lens.hoop([s * 0.693, 0.68, 1.735], 0.017, 0.001, upper);
  }
  lens.flush();
  const parts = systems(root);
  const controls = cockpit(root);
  // Exterior parts that cover no pixel from any point of INSIDE (checked by rendering all six directions from 60 seats
  // inside it). Layers are used so X-Ray's own visibility flags are never touched.
  const outside = [];
  root.traverse((o) => {
    if (
      o.isMesh &&
      /^(DRL|Grille|GrilleChrome|LampHousing|Projectors|ProjectorBezels|ProjectorOptics_.*|RearBadge|ReverseLight|TailTrim|RadiatorFins|[FR][LR]_Alloy|(Rotor|RotorEdge|TireRib|Caliper)_[FR][LR]|Hub_[FR][LR]_.*)$/.test(
        o.name,
      )
    )
      outside.push(o);
  });
  const INSIDE = new T.Box3(vec([-0.52, 0.66, -0.85]), vec([0.52, 1.15, 0.05]));
  let interior = false,
    culled = false;
  function cull(eye) {
    const value = interior && INSIDE.containsPoint(eye);
    if (value === culled) return;
    culled = value;
    for (const o of outside) o.layers[value ? "disable" : "enable"](0);
  }
  /** v2: the X-Ray V2 model replaces every drawn drivetrain and wheel part, so only the ghosted body stays. */
  function set(enabled, filter, mode, v2 = false) {
    parts.all.visible = enabled && !v2;
    for (const key of ["engine", "drive", "chassis"])
      parts[key].visible = filter === "all" || filter === key;
    const isolate = enabled && filter === "engine";
    for (const id of ["FL", "FR", "RL", "RR"])
      find("Hub_" + id).visible = !isolate && !(enabled && v2);
    cabin.visible = !enabled;
    knob.visible = !enabled;
    lamps.visible = !enabled;
    for (const [o, was] of stock) {
      const n = o.name;
      if (n.startsWith("VR_")) {
        o.visible = enabled && !v2 && parts.engine.visible;
        continue;
      }
      if (n === "ControlPanel") continue;
      if (!enabled) {
        o.visible = was && n !== "Heat_Exchanger_Core";
        continue;
      }
      if (v2) {
        o.visible = n.startsWith("Contact_Ring")
          ? parts.chassis.visible
          : !isolate && /GunMetallic|Roof|Windows/.test(n);
        continue;
      }
      if (/Turbo_[LR]$|Heat_Exchanger|Exhaust_Flow/.test(n))
        o.visible = parts.engine.visible;
      else if (isolate) o.visible = false;
      else if (n === "Propeller_Shaft") o.visible = parts.drive.visible;
      else if (n.startsWith("Contact_Ring")) o.visible = parts.chassis.visible;
      else
        o.visible =
          /GunMetallic|Roof|Windows|_Tire$|_Alloy$|_CenterCap$|^Rotor|^Caliper|TireRib|MirrorShell/.test(
            n,
          );
    }
    interior = (mode === "cockpit" || mode === "console") && !enabled;
    controls.enable(interior);
  }
  return {
    update: controls.update,
    set,
    cull,
    dispose() {
      controls.dispose();
      grain.dispose();
      cap.dispose();
      labels.forEach((m) => m.map.dispose());
    },
  };
}
