import { cabinCamera, pace } from "./cabin-view.mjs";
import { detail } from "./details.mjs";
import { createDrive } from "./drive.mjs";
import { createGhost } from "./ghost.mjs";
import { createHud } from "./hud.mjs";
import { demoDrive } from "./motion.mjs";
import { partReadings } from "./parts.mjs";
import { anchors as v2Anchors, xrayModel } from "./xray.mjs";

// false brings the first X-Ray back in the phone app and ZLink Studio. Nothing else has to change.
const XRAY_V2 = true;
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
  const drive = createDrive(scene, camera, mask),
    hud = createHud(),
    ghost = createGhost(scene);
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
  function shouldDraw(now, state) {
    if (document.hidden) return false;
    if (
      // The first X-Ray has always drawn every frame; V2 rests with the car to save the battery.
      (xrayOn ? v2?.ready : exterior) &&
      !drive.busy &&
      !ghost.busy &&
      !sweep &&
      !state.demo &&
      !state.turnL &&
      !state.turnR &&
      now > activeUntil &&
      now - lastFrame < 500
    )
      return false;
    if (cabin) resolution.frame(now);
    kit?.cull(camera.position);
    projectParts();
    v2?.move();
    lastFrame = now;
    return true;
  }
  let cameraMode = "exterior",
    cabin = false;
  const limits = cabinCamera(camera, controls);
  const resolution = pace(renderer);
  const v2 = XRAY_V2 ? xrayModel(scene, wake) : null;
  let kit,
    filter = "all";
  const bar = document.createElement("section");
  bar.style.cssText =
    "position:fixed;bottom:12px;left:50%;transform:translateX(-50%);background:#0b1421ee;color:#c1d8e8;padding:9px;border-radius:12px;text-align:center;font:11px system-ui;border:1px solid #32465c;max-width:96vw;width:max-content;z-index:3";
  document.body.appendChild(bar);
  const caption = document.createElement("div");
  const options = {
    all: ["All", XRAY_V2 ? "Drivetrain and chassis · fitted model, not factory CAD" : "Illustrative components · colors identify systems", "Tap a part for its readings · fitted model, not factory CAD"],
    engine: ["Engine", XRAY_V2 ? "VR30DDTT · vehicle left / right" : "VR30DDTT · schematic · vehicle left / right"],
    drive: ["Driveline", "Clutch · 6MT · prop shaft · differential · axles"],
    chassis: ["Chassis", "Control arms · springs · dampers · anti-roll bars"],
  };
  // Project the centers of the actual model parts. Pins have no telemetry semantics.
  let anchors = null,
    chosen = "Turbos",
    part = null, // the tapped X-Ray part
    pinned = true, // L and R mark the chosen pair, not another tapped part
    packet = null;
  const picker = document.createElement("div");
  const pins = ["L", "R"].map((side) => {
    const pin = document.createElement("span");
    pin.textContent = side;
    pin.hidden = true;
    pin.style.cssText =
      "position:fixed;pointer-events:none;z-index:2;transform:translate(-50%,-50%);width:22px;height:22px;border-radius:50%;background:#092235da;border:1px solid #a3ecff;color:white;text-align:center;font:600 12px/20px system-ui;box-shadow:0 0 0 5px #7ee4ff45";
    document.body.append(pin);
    return pin;
  });
  for (const name of ["Air boxes", "Turbos", "Charge coolers"]) {
    const button = document.createElement("button");
    button.textContent = name;
    button.style.cssText =
      "font:12px system-ui;color:#bdd9ed;background:none;border:0;padding:6px;cursor:pointer";
    button.onclick = () => {
      chosen = name;
      pick(v2?.ready ? v2.partOf(name) : null);
    };
    picker.append(button);
  }
  function syncPicker() {
    pinned = !part || v2?.pairOf(part) === chosen;
    picker.hidden = !(xrayOn && filter === "engine" && anchors);
    for (const p of pins) p.hidden = true;
    for (const b of picker.children) {
      const on = pinned && b.textContent === chosen;
      b.setAttribute("aria-pressed", String(on));
      b.style.color = on ? "#6fe0ff" : "#adc1cf";
      b.style.fontWeight = on ? "700" : "400";
    }
  }
  // Tap a part: its readings take the place of the caption, so nothing new covers the car. Tap it again, or beside it, to close.
  const card = document.createElement("div");
  card.hidden = true;
  let cardText = "",
    cardAt = 0;
  function pick(name) {
    part = name;
    if (part) chosen = v2.pairOf(part) ?? chosen;
    syncPicker();
    v2?.show(xrayOn, filter, chosen, part);
    writeCard(true);
    wake();
  }
  function element(tag, text, css) {
    const e = document.createElement(tag);
    e.textContent = text;
    e.style.cssText = css;
    return e;
  }
  function writeCard(now) {
    card.hidden = !part;
    caption.hidden = Boolean(part);
    if (!part || (!now && performance.now() - cardAt < 200)) return;
    cardAt = performance.now();
    const { title, rows } = partReadings(part, packet, drive.options.metric);
    const named = !picker.hidden && pinned; // the highlighted button above already names the part
    const text = JSON.stringify([title, rows, named]);
    if (text === cardText) return;
    cardText = text;
    const grid = element("div", "", "display:flex;justify-content:center;gap:9px");
    for (const [label, value, unit] of rows) {
      const cell = element("div", "", `min-width:${rows.length > 3 ? 42 : 76}px`);
      const number = element("div", value, "white-space:nowrap;font:600 14px/18px system-ui;color:#eaf4fb;font-variant-numeric:tabular-nums");
      if (unit) number.append(element("span", /^[°%]/.test(unit) ? unit : " " + unit, "font-size:10px;line-height:1;font-weight:400;color:#8fa9bb"));
      cell.append(number, element("div", label, "font-size:10px;white-space:nowrap;color:#8fa9bb"));
      grid.append(cell);
    }
    if (!rows.length) grid.append(element("div", "No reading right now", ""));
    card.setAttribute("aria-label", title);
    card.replaceChildren(...(named ? [] : [element("div", title, "font-weight:700;color:#6fe0ff;margin-bottom:3px")]), grid);
  }
  const ray = new T.Raycaster(),
    pointer = new T.Vector2();
  /**
   * A finger is wider than a turbo: look at the point itself and at small rings around it. The turbos are the smallest part and sit
   * against the engine and exhaust, so close to them they win; otherwise the hit nearest the point does.
   */
  function partAt(x, y) {
    const rect = renderer.domElement.getBoundingClientRect();
    camera.updateMatrixWorld();
    let found = null;
    for (const reach of [0, 9, 18]) {
      for (let k = 0; k < (reach ? 6 : 1); k++) {
        const a = (k * Math.PI) / 3;
        pointer.set(((x + Math.cos(a) * reach - rect.left) / rect.width) * 2 - 1, 1 - ((y + Math.sin(a) * reach - rect.top) / rect.height) * 2);
        ray.setFromCamera(pointer, camera);
        const name = v2.hit(ray);
        if (name === "Turbos") return name;
        found ??= name;
      }
      if (found && reach) return found;
    }
    return null;
  }
  let press0 = null;
  renderer.domElement.addEventListener("pointerdown", (e) => {
    press0 = e.isPrimary && xrayOn && v2?.ready ? [e.clientX, e.clientY, performance.now()] : null;
  });
  renderer.domElement.addEventListener("pointerup", (e) => {
    const from = press0;
    press0 = null;
    // a drag turns the car, only a short still touch is a tap
    if (!from || !e.isPrimary || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 9 || performance.now() - from[2] > 500) return;
    const name = partAt(e.clientX, e.clientY);
    if (name || part) pick(name === part ? null : name);
  });
  const projected = new T.Vector3();
  function projectParts() {
    if (picker.hidden || !pinned) return;
    camera.updateMatrixWorld();
    const rect = renderer.domElement.getBoundingClientRect();
    anchors[chosen].forEach((point, i) => {
      const pos = projected.copy(point).project(camera);
      const pin = pins[i];
      pin.hidden =
        Math.abs(pos.x) > 1 || Math.abs(pos.y) > 1 || Math.abs(pos.z) > 1;
      pin.style.left = rect.left + (rect.width * (1 + pos.x)) / 2 + "px";
      pin.style.top = rect.top + (rect.height * (1 - pos.y)) / 2 + "px";
    });
  }
  const buttons = [];
  function select(id) {
    filter = id;
    if (part && !v2.has(filter, part)) part = null;
    syncPicker();
    writeCard(true);
    for (const button of buttons) {
      const on = button.value === id;
      button.setAttribute("aria-pressed", String(on));
      button.style.background = on ? "#1c5871" : "#152333";
    }
    showParts();
    wake();
  }
  /** Shows V2 once it is loaded, the first cutaway until then. */
  function showParts() {
    const ready = Boolean(v2?.ready);
    kit?.set(xrayOn, filter, cameraMode, ready);
    v2?.show(xrayOn, filter, chosen, part);
    caption.textContent = (ready && options[filter][2]) || options[filter][1];
    if (heatCore)
      heatCore.visible = xrayOn && !ready && ["all", "engine"].includes(filter);
    contacts.forEach(
      (o) => (o.visible = xrayOn && ["all", "chassis"].includes(filter)),
    );
  }
  for (const [id, [label]] of Object.entries(options)) {
    const b = document.createElement("button");
    b.value = id;
    b.textContent = label;
    b.style.cssText =
      "border:0;padding:9px;color:#e1f7ff;border-radius:6px;font:12px system-ui;margin:0 2px 5px;cursor:pointer";
    b.onclick = () => {
      select(id);
      if (cameraMode !== "drivetrain") return;
      if (id === "engine") {
        camera.position.set(1.63, 2.32, 3.05);
        controls.target.set(0, 0.48, 1.32);
      } else {
        camera.position.set(5.4, 3.35, 3.1);
        controls.target.set(0, 0.29, 0);
      }
      resize();
      controls.update();
    };
    buttons.push(b);
    bar.appendChild(b);
  }
  bar.appendChild(picker);
  bar.appendChild(caption);
  bar.appendChild(card);
  bar.hidden = true;
  select("all");
  function xray(enabled) {
    bar.hidden = !enabled || !kit;
    xrayOn = enabled;
    if (!enabled) part = null;
    writeCard(true);
    wake();
    syncPicker();
    if (enabled && kit)
      v2?.load(() => {
        if (anchors) anchors = v2Anchors;
        xray(xrayOn);
      });
    showParts();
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
    kit = detail(root, renderer);
    drive.bind(root);
    ghost.bind(root);
    anchors =
      kit && root.getObjectByName("VR_AirCleaner_L")
        ? {
            "Air boxes": ["L", "R"].map((side) =>
              new T.Box3()
                .setFromObject(root.getObjectByName("VR_AirCleaner_" + side))
                .getCenter(new T.Vector3()),
            ),
            Turbos: ["L", "R"].map((side) =>
              root
                .getObjectByName("Turbo_" + side)
                .getWorldPosition(new T.Vector3()),
            ),
            "Charge coolers": [1, -1].map(
              (s) => new T.Vector3(s * 0.242, 0.826, 1.158),
            ),
          }
        : null;
    if (anchors && v2?.ready) anchors = v2Anchors;
    v2?.follow(root);
    mask.needsUpdate = true;
    xray(xrayOn);
  }
  const ROOM = 0.6; // how much wider the outside views get for the ghost
  let widened = 0;
  function resize() {
    wake();
    if (!exterior) {
      if (cameraMode === "drivetrain")
        camera.fov =
          (2 *
            Math.atan(
              filter === "engine"
                ? Math.max(0.365, 0.37 / camera.aspect)
                : Math.max(0.275, 0.416 / camera.aspect),
            ) *
            180) /
          Math.PI;
      if (cameraMode === "cockpit")
        camera.fov = Math.max(
          47,
          (360 / Math.PI) * Math.atan(0.69 / camera.aspect),
        );
      if (cameraMode === "console")
        camera.fov =
          (360 / Math.PI) * Math.atan(Math.max(0.42, 0.36 / camera.aspect));
      if (cameraMode === "wheel")
        camera.fov =
          (2 * Math.atan(Math.max(0.39, 0.45 / camera.aspect)) * 180) / Math.PI;
      camera.updateProjectionMatrix();
      return;
    }
    camera.fov =
      (2 * Math.atan(Math.max(0.155, 0.326 / camera.aspect) * (1 + ROOM * ghost.power)) * 180) / Math.PI;
    camera.updateProjectionMatrix();
  }
  function frame() {
    camera.position.set(7.15, 1.85, 5.05);
    controls.target.set(0, 0.64, 0);
    resize();
    controls.update();
  }
  // Behind the car: the view that shows the brake lights, the lean and the road coming.
  const CHASE = new T.Vector3(-2.3, 2.95, -8.4);
  let sweep = null, // the camera on its way to CHASE
    swinging = false, // the studio itself pressed the button
    picked = false, // the person chose a view or turned the car: leave it alone until the car is offline again
    followed = false,
    movingFor = 0;
  function chase() {
    resize();
    controls.target.set(0, 0.64, 0);
    const from = camera.position;
    sweep = { k: 0, r: Math.hypot(from.x, from.z), a: Math.atan2(from.x, from.z), y: from.y };
  }
  controls.addEventListener("start", () => {
    sweep = null;
    picked = true;
  });
  function swing(dt) {
    if (!sweep) return;
    sweep.k = Math.min(1, sweep.k + dt / 1.3);
    const e = sweep.k * sweep.k * (3 - 2 * sweep.k);
    const end = Math.atan2(CHASE.x, CHASE.z);
    const turn = ((((end - sweep.a) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
    const a = sweep.a + turn * e,
      radius = sweep.r + (Math.hypot(CHASE.x, CHASE.z) - sweep.r) * e;
    camera.position.set(Math.sin(a) * radius, sweep.y + (CHASE.y - sweep.y) * e, Math.cos(a) * radius);
    if (sweep.k === 1) sweep = null;
    wake();
  }
  function press(name) {
    swinging = true;
    document.querySelector(`[data-cam="${name}"]`)?.click();
    swinging = false;
  }
  /** Once the car really moves, go behind it (hosts that ask for it); back to the front when the drive is over. */
  function follow(dt) {
    if (!drive.state.live) {
      if (followed && cameraMode === "chase") press("exterior");
      followed = picked = false;
      movingFor = 0;
      return;
    }
    movingFor = drive.state.mps > 2 ? movingFor + dt : 0;
    if (!drive.options.follow || picked || followed || xrayOn || cameraMode !== "exterior" || movingFor < 1.5) return;
    followed = true;
    press("chase");
  }
  const behind = document.createElement("button");
  behind.className = "btn";
  behind.dataset.cam = "chase";
  behind.textContent = "Live";
  document.querySelector('[data-cam="exterior"]').before(behind);
  const wheel = document.createElement("button");
  wheel.className = "btn";
  wheel.dataset.cam = "wheel";
  wheel.textContent = "Wheel";
  document.getElementById("btn-demo").before(wheel);
  const consoleView = wheel.cloneNode(false);
  consoleView.dataset.cam = "console";
  consoleView.textContent = "Console";
  document.querySelector('[data-cam="cockpit"]').after(consoleView);
  frame();
  return {
    update(s) {
      kit?.update(s);
      v2?.update(s, drive.state);
      writeCard(false);
    },
    packet(p) {
      packet = p;
      drive.packet(p, performance.now());
      // from the front the ghost is out of view, so go behind the car, unless the person has chosen how to look at it
      if (ghost.packet(p) && !picked && !xrayOn && cameraMode === "exterior") press("chase");
    },
    demo(seconds) {
      packet = demoDrive(seconds);
      return drive.demo(seconds, performance.now());
    },
    chase,
    /** Runs after the viewer has posed the car, right before drawing. */
    pose(mats, state, dt, now) {
      swing(dt);
      drive.pose({ mats, dt, now, xray: xrayOn, filter, chase: cameraMode === "chase" && !xrayOn });
      ghost.pose(dt, drive.state.curve, !xrayOn && !state.demo);
      if (exterior && Math.abs(widened - ghost.power) > 0.002) {
        widened = ghost.power;
        resize();
      }
      follow(dt);
      const shown = cameraMode === "chase" || (xrayOn && filter === "all");
      hud.draw(drive.options.hud && drive.state.live && shown, drive.state, state, drive.options.metric, now, xrayOn);
    },
    shouldDraw,
    wake,
    finish,
    frame,
    resize,
    xray,
    mode(name) {
      if (name === "drivetrain") select("all");
      cameraMode = name;
      exterior = name === "exterior" || name === "chase";
      sweep = null;
      if (!swinging) picked = true;
      cabin = name === "cockpit" || name === "console";
      limits(cabin);
      resolution.enter(cabin);
    },
  };
}
