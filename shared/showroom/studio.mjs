import { detail } from "./details.mjs";
// All positions are in the GLB's Y-up coordinate system. Front is +Z.
export function createStudio(
  T,
  scene,
  camera,
  controls,
  renderer,
  pmrem,
  key,
  fill,
) {
  const room = new T.Scene();
  room.background = new T.Color(0x303b49);
  function softbox(x, y, z, w, h, intensity, tint = 0xffffff) {
    const panel = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({
        color: new T.Color(tint).multiplyScalar(intensity),
      }),
    );
    panel.position.set(x, y, z);
    panel.lookAt(0, 0, 0);
    room.add(panel);
  }
  softbox(0, 5, 0, 9, 5, 3);
  softbox(5, 2, 0, 12, 1.2, 4);
  softbox(-5, 2, 0, 11, 1.5, 5, 0xd7ebff);
  softbox(0, 2, -6, 10, 2, 3);
  softbox(0, 3, 6, 7, 1, 2);
  softbox(5, -1, 0, 10, 0.12, 2, 0x91deff);
  const environment = pmrem.fromScene(room, 0.012);
  scene.environment = environment.texture;
  room.children.forEach((p) => {
    p.geometry.dispose();
    p.material.dispose();
  });
  pmrem.dispose();
  scene.environmentIntensity = 0.85;
  scene.children.find((o) => o.isHemisphereLight).intensity = 0.35;
  key.intensity = 1.15;
  fill.intensity = 0.42;
  renderer.toneMappingExposure = 1.08;
  scene.fog = null;
  function gradient(stops, centerY = 0.5) {
    const surface = document.createElement("canvas");
    surface.width = surface.height = 512;
    const brush = surface.getContext("2d");
    const ramp = brush.createRadialGradient(
      256,
      512 * centerY,
      0,
      256,
      512 * centerY,
      256,
    );
    stops.forEach(([offset, color]) => ramp.addColorStop(offset, color));
    brush.fillStyle = ramp;
    brush.fillRect(0, 0, 512, 512);
    const texture = new T.CanvasTexture(surface);
    texture.colorSpace = T.SRGBColorSpace;
    return texture;
  }
  scene.background = gradient(
    [
      [0, "#304551"],
      [0.55, "#14232e"],
      [1, "#080e15"],
    ],
    0.28,
  );

  const stage = new T.Group();
  scene.add(stage);
  function horizontal(geometry, material, y) {
    const part = new T.Mesh(geometry, material);
    part.rotation.x = -Math.PI / 2;
    part.position.y = y;
    stage.add(part);
    return part;
  }
  const metal = (color, roughness) =>
    new T.MeshStandardMaterial({
      color,
      metalness: 0.56,
      roughness,
      envMap: environment.texture,
      envMapIntensity: 0.12,
    });
  const light = new T.MeshBasicMaterial({ color: new T.Color(0.46, 2.1, 3.6) });
  function disc(radius, y, stops) {
    return horizontal(
      new T.CircleGeometry(radius, 160),
      new T.MeshBasicMaterial({
        map: gradient(stops),
        toneMapped: false,
      }),
      y,
    );
  }
  disc(6, -0.13, [
    [0, "#344454"],
    [0.46, "#1b2a35"],
    [0.51, "#101923"],
    [1, "#080e15"],
  ]);
  const ceiling = horizontal(new T.CircleGeometry(1.12, 128), light, 2.38);
  ceiling.rotation.x = Math.PI / 2;
  light.side = T.DoubleSide;
  horizontal(new T.RingGeometry(1.29, 1.315, 128), light, 2.38);
  horizontal(
    new T.PlaneGeometry(4.8, 4.8),
    new T.MeshBasicMaterial({
      map: gradient([
        [0, "#b2eaff"],
        [0.45, "#5398b5"],
        [0.56, "#204359"],
        [1, "#000000"],
      ]),
      blending: T.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
    }),
    2.39,
  );
  const base = new T.Mesh(
    new T.CylinderGeometry(2.74, 2.87, 0.125, 160),
    metal(0x18232d, 0.34),
  );
  base.position.y = -0.067;
  stage.add(base);
  disc(2.39, -0.002, [
    [0, "#687d8a"],
    [0.72, "#364854"],
    [0.94, "#243440"],
    [1, "#5b7b88"],
  ]);
  horizontal(new T.RingGeometry(2.4, 2.435, 160), light, 0);
  horizontal(new T.RingGeometry(2.49, 2.498, 160), metal(0x8798a4, 0.32), 0);
  for (let i = 0; i < 8; i++)
    horizontal(
      new T.RingGeometry(2.64, 2.674, 32, 1, (i * Math.PI) / 4 + 0.1, 0.22),
      light,
      0,
    );

  // Soft occlusion in car space. Tire positions are sampled from the actual wheel meshes.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d");
  const mask = new T.CanvasTexture(canvas);
  horizontal(
    new T.PlaneGeometry(5, 5),
    new T.MeshBasicMaterial({
      map: mask,
      transparent: true,
      depthWrite: false,
    }),
    0.001,
  );
  function shade(x, z, w, h, alpha) {
    ctx.save();
    ctx.translate(256 + x * 102.4, 256 + z * 102.4);
    ctx.scale(w * 102.4, h * 102.4);
    const ramp = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    ramp.addColorStop(0, "rgba(0,0,0," + alpha + ")");
    ramp.addColorStop(0.55, "rgba(0,0,0," + alpha * 0.74 + ")");
    ramp.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = ramp;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  const finishes = {
    GunMetallic: [0x424d56, 0.68, 0.29],
    GrilleChrome: [0x292f34, 0.6, 0.34],
    Grille: [0x101419, 0.22, 0.47],
    Windows: [0x15202a, 0.06, 0.13, 0.65],
    FrontCover: [0x374859, 0, 0.12, 0.105],
    HeadLens: [0x495965, 0.04, 0.1, 0.13],
    Roof: [0x10151a, 0.44, 0.19],
    Alloy: [0x444b52, 0.82, 0.31],
    BlackTrim: [0x171b20, 0.15, 0.41],
    Tire: [0x959595, 0, 0.87],
    BrakeRotor: [0x747677, 0.76, 0.39],
  };
  let heatCore,
    contacts = [],
    shell = [],
    xrayOn = false,
    exterior = true;
  let activeUntil = 0,
    lastFrame = -Infinity;
  function wake() {
    activeUntil = performance.now() + 800;
  }
  controls.addEventListener("change", wake);
  for (const event of ["click", "input", "visibilitychange"])
    document.addEventListener(event, wake);
  function shouldDraw(now, state, speed) {
    if (document.hidden) return false;
    if (
      exterior &&
      !xrayOn &&
      !state.demo &&
      !state.turnL &&
      !state.turnR &&
      Math.abs(speed) < 0.01 &&
      now > activeUntil &&
      now - lastFrame < 500
    )
      return false;
    lastFrame = now;
    return true;
  }
  let cameraMode = "exterior";
  let kit,
    filter = "all";
  const bar = document.createElement("section");
  bar.style.cssText =
    "position:fixed;bottom:12px;left:50%;transform:translateX(-50%);background:#0b1421ee;color:#c1d8e8;padding:9px;border-radius:12px;text-align:center;font:11px system-ui;border:1px solid #32465c;max-width:96vw;width:max-content;z-index:3";
  document.body.appendChild(bar);
  const caption = document.createElement("div");
  const options = {
    all: ["All", "Illustrative components · colors identify systems"],
    engine: ["Engine", "V6 · twin turbos · intake · dual exhaust"],
    drive: ["Driveline", "Clutch · 6MT · prop shaft · differential · axles"],
    chassis: ["Chassis", "Control arms · springs · dampers · anti-roll bars"],
  };
  const buttons = [];
  function select(id) {
    filter = id;
    for (const button of buttons) {
      const on = button.value === id;
      button.setAttribute("aria-pressed", String(on));
      button.style.background = on ? "#1c5871" : "#152333";
    }
    caption.textContent = options[id][1];
    kit?.set(xrayOn, filter);
    wake();
  }
  for (const [id, [label]] of Object.entries(options)) {
    const b = document.createElement("button");
    b.value = id;
    b.textContent = label;
    b.style.cssText =
      "border:0;padding:9px;color:#e1f7ff;border-radius:6px;font:12px system-ui;margin:0 2px 5px;cursor:pointer";
    b.onclick = () => select(id);
    buttons.push(b);
    bar.appendChild(b);
  }
  bar.appendChild(caption);
  bar.hidden = true;
  select("all");
  function xray(enabled) {
    bar.hidden = !enabled || !kit;
    kit?.set(enabled, filter);
    wake();
    xrayOn = enabled;
    if (heatCore) heatCore.visible = enabled;
    contacts.forEach((o) => (o.visible = enabled));
    for (const [m, transparent, opacity, depthWrite] of shell) {
      m.transparent = enabled || transparent;
      m.opacity = enabled ? 0.07 : opacity;
      m.depthWrite = enabled ? false : depthWrite;
      m.needsUpdate = true;
    }
  }
  function finish(root) {
    contacts = [];
    shell = [];
    heatCore = root.getObjectByName("Heat_Exchanger_Core");
    ctx.clearRect(0, 0, 512, 512);
    for (const z of [-1, 0, 1]) shade(0, z, 1.22, 1.52, 0.94);
    const seen = new Set();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh) return;
      if (o.name.startsWith("Contact_Ring_")) contacts.push(o);
      if (o.name.endsWith("_Tire")) {
        const p = o.getWorldPosition(new T.Vector3());
        shade(p.x, p.z, 0.32, 0.43, 1);
        shade(p.x, p.z, 0.19, 0.2, 1);
      }
      for (const m of [o.material].flat()) {
        if (seen.has(m)) continue;
        seen.add(m);
        const id = m.name.replace(/^Mat_/, "");
        if (!finishes[id]) {
          if (
            /^(RadiatorCore|Cabin|Diffuser|Interior_|WindowTrim|TailTrim|TailHousing|TailLens|LampHousing|Leather|Graphite_Mats)/.test(
              id,
            )
          )
            shell.push([m, m.transparent, m.opacity, m.depthWrite]);
          continue;
        }
        const [color, metalness, roughness, opacity] = finishes[id];
        m.color.setHex(color);
        Object.assign(m, { metalness, roughness });
        if (/^(Alloy|Grille|GrilleChrome|Windows)$/.test(id))
          m.envMap = environment.texture;
        if (id === "Alloy") m.envMapIntensity = 0.34;
        if (id.startsWith("Grille")) m.envMapIntensity = 0.13;
        if (id === "Windows") m.envMapIntensity = 0.55;
        if (opacity)
          Object.assign(m, { opacity, transparent: true, depthWrite: false });
        if (id === "GunMetallic") m.clearcoatRoughness = 0.135;
        if (
          [
            "GunMetallic",
            "Roof",
            "Windows",
            "HeadLens",
            "FrontCover",
            "Grille",
            "GrilleChrome",
            "BlackTrim",
          ].includes(id)
        )
          shell.push([m, m.transparent, m.opacity, m.depthWrite]);
      }
    });
    kit?.dispose();
    kit = detail(root);
    mask.needsUpdate = true;
    xray(xrayOn);
  }
  function resize() {
    wake();
    if (!exterior) {
      if (cameraMode === "drivetrain")
        camera.fov =
          (2 * Math.atan(Math.max(0.275, 0.416 / camera.aspect)) * 180) /
          Math.PI;
      if (cameraMode === "cockpit")
        camera.fov = Math.max(
          47,
          (360 / Math.PI) * Math.atan(0.69 / camera.aspect),
        );
      if (cameraMode === "wheel")
        camera.fov =
          (2 * Math.atan(Math.max(0.39, 0.45 / camera.aspect)) * 180) / Math.PI;
      camera.updateProjectionMatrix();
      return;
    }
    camera.fov =
      (2 * Math.atan(Math.max(0.155, 0.326 / camera.aspect)) * 180) / Math.PI;
    camera.updateProjectionMatrix();
  }
  function frame() {
    camera.position.set(7.15, 1.85, 5.05);
    controls.target.set(0, 0.64, 0);
    resize();
    controls.update();
  }
  const wheel = document.createElement("button");
  wheel.className = "btn";
  wheel.dataset.cam = "wheel";
  wheel.textContent = "Wheel";
  document.getElementById("btn-demo").before(wheel);
  frame();
  return {
    shouldDraw,
    wake,
    finish,
    frame,
    resize,
    xray,
    mode(name) {
      cameraMode = name;
      exterior = name === "exterior";
    },
  };
}
