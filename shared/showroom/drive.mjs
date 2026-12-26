import * as T from "three";
import { createMotion, damp, demoDrive } from "./motion.mjs";

// Draws what motion.mjs worked out: the road under the car, body, wheels, lights, heat, air and torque. Every effect is
// tied to a reading and disappears without one; the table in README.md says which. Positions are in metres, front is +Z.
const ICE = new T.Color(0x38bdf8),
  AMBER = new T.Color(0xf59e0b),
  RED = new T.Color(0xff2d3d),
  HOT = new T.Color(0xff6a1f);
const REDLINE = 6800; // published maximum engine speed

/** The floor shader writes screen colours directly. */
const raw = (c) => c.clone().convertLinearToSRGB();

const FLOOR = /* glsl */ `
  varying vec2 at;
  uniform sampler2D shadow;
  uniform float go, road, curve, rev, revOn, mark, red, flash, brake, back, blur;
  uniform vec2 push;
  uniform vec4 load;
  uniform vec3 ice, amber, crimson, revTint;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
  float line(float x, float half_, float soft) { return 1.0 - smoothstep(half_, half_ + soft, abs(x)); }
  float glow(vec2 c, float size) { vec2 d = (at - c) / size; return exp(-dot(d, d)); }
  void main() {
    float r = length(at);
    // the road bends the way the car is turning (right is -x)
    float x = at.x + 0.5 * curve * at.y * at.y;
    float s = at.y + road;
    float px = max(fwidth(x), 0.002), pz = fwidth(at.y);
    vec3 col = vec3(0.034, 0.047, 0.062);
    float grain = hash(floor(vec2(x * 46.0, s * 23.0)));
    float streak = hash(vec2(floor(x * 38.0), floor(s * 0.35)));
    col *= 0.82 + 0.36 * mix(grain, streak, blur) * (1.0 - smoothstep(0.02, 0.09, px));
    col += vec3(0.02, 0.035, 0.05) * exp(-x * x * 0.35);
    float lane = line(x + 1.9, 0.05, px * 1.5) * 0.85;
    float dash = smoothstep(0.0, pz + 0.05, mod(s, 9.0)) * (1.0 - smoothstep(3.0, 3.0 + pz + 0.05, mod(s, 9.0)));
    lane += line(x - 1.9, 0.05, px * 1.5) * mix(dash, 0.33, smoothstep(1.5, 4.0, pz));
    lane += line(x - 5.7, 0.05, px * 1.5) * 0.4;
    col += lane * vec3(0.62, 0.83, 0.95);
    // reflector studs every 9 m
    vec2 stud = vec2(abs(x) - 2.05, mod(s + 1.5, 9.0) - 4.5);
    col += ice * 1.6 * exp(-dot(stud, stud) / 0.006);
    col *= 1.0 - texture2D(shadow, vec2(0.5 + at.x / 5.0, 0.5 - at.y / 5.0)).a * 0.92;
    float a = go * (1.0 - smoothstep(6.5, 16.0, r));
    vec3 light = vec3(0.0);
    // weight on each tyre: brighter and warmer the more it carries beyond standing still
    vec4 near = vec4(glow(vec2(0.76, 1.25), 0.36), glow(vec2(-0.76, 1.25), 0.36), glow(vec2(0.76, -1.3), 0.36), glow(vec2(-0.76, -1.3), 0.36));
    vec4 extra = clamp((load - 1.0) * 3.4, 0.0, 1.0);
    for (int i = 0; i < 4; i++) light += near[i] * extra[i] * mix(ice, amber, smoothstep(0.5, 0.62, extra[i])) * 1.1;
    // rpm: 280 degrees around the car, starting behind it on the viewer's left
    vec2 seen = at * back;
    float turn = mod(atan(seen.x, -seen.y), 6.2831853);
    float f = (turn - 0.698) / 4.887;
    float ring = smoothstep(2.62, 2.64, r) * (1.0 - smoothstep(2.84, 2.86, r));
    float halo = exp(-pow((r - 2.74) / 0.22, 2.0));
    float inside_ = step(0.0, f) * step(f, 1.0);
    float cell = fract(f * 56.0), gap = smoothstep(0.0, 0.12, cell) * (1.0 - smoothstep(0.8, 0.92, cell));
    float lit = step(floor(f * 56.0) + 0.5, rev * 56.0);
    vec3 tint = f > red ? crimson : revTint;
    light += revOn * inside_ * ring * gap * (lit * tint * (0.55 + 0.6 * f) + (1.0 - lit) * (f > red ? crimson : ice) * 0.09);
    light += revOn * inside_ * halo * lit * tint * (0.1 + 0.16 * f + 0.5 * flash);
    light += revOn * step(0.0, mark) * line(f - mark, 0.0035, 0.002) * smoothstep(2.54, 2.56, r) * (1.0 - smoothstep(2.92, 2.94, r)) * amber;
    // where the weight is thrown
    float g = length(push);
    if (g > 0.03) {
      float facing = max(0.0, dot(at / max(r, 0.01), push / g));
      light += pow(facing, 14.0) * exp(-pow((r - 3.02) / 0.1, 2.0)) * min(1.0, g * 1.7) * mix(ice, amber, smoothstep(0.5, 0.6, g)) * 1.3;
    }
    light += brake * crimson * (exp(-pow(at.x / 1.25, 2.0) - pow((at.y + 2.75) / 0.75, 2.0)) * 0.6);
    gl_FragColor = vec4(col * a + light, a);
  }`;

function softDot() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const x = c.getContext("2d"),
    ramp = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  ramp.addColorStop(0, "rgba(255,255,255,1)");
  ramp.addColorStop(0.25, "rgba(255,255,255,.55)");
  ramp.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = ramp;
  x.fillRect(0, 0, 64, 64);
  return new T.CanvasTexture(c);
}
const additive = { transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false };

export function createDrive(scene, camera, shadow) {
  const motion = createMotion();
  const m = motion.state;
  const fx = new T.Group();
  fx.name = "DriveFx";
  fx.visible = false;
  scene.add(fx);

  const u = Object.fromEntries(
    Object.entries({
      shadow, go: 0, road: 0, curve: 0, rev: 0, revOn: 0, mark: -1, red: REDLINE / 7000, flash: 0, brake: 0, back: 1, blur: 0,
      push: new T.Vector2(), load: new T.Vector4(1, 1, 1, 1), ice: raw(ICE), amber: raw(AMBER), crimson: raw(RED), revTint: raw(ICE),
    }).map(([k, value]) => [k, { value }]),
  );
  const floor = new T.Mesh(
    new T.CircleGeometry(16, 64),
    new T.ShaderMaterial({
      uniforms: u,
      vertexShader: "varying vec2 at; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); at = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: FLOOR,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.004;
  floor.renderOrder = 1;
  fx.add(floor);

  // Air over the body: the lines run past at the car's own speed and brighten with drag (speed squared).
  const profile = [[3.4, 0.5], [2.35, 0.55], [2.0, 0.8], [1.2, 0.99], [0.65, 1.06], [0.05, 1.32], [-0.45, 1.39], [-1.2, 1.24], [-1.9, 1.08], [-2.5, 1.0], [-4.6, 0.8]];
  const windU = { road: { value: 0 }, power: { value: 0 }, tint: { value: new T.Color(0x9fdcff) } };
  const windPaint = new T.ShaderMaterial({
    ...additive,
    uniforms: windU,
    vertexShader: "attribute float along; attribute float seed; varying float s; varying float k; void main(){ s = along; k = seed; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader:
      "uniform float road, power; uniform vec3 tint; varying float s, k; void main(){ float f = fract((s - road) / 3.2 + k); float a = smoothstep(0.0, 0.5, f) * (1.0 - smoothstep(0.5, 0.56, f)); a *= smoothstep(0.0, 1.0, s) * (1.0 - smoothstep(6.6, 8.2, s)); gl_FragColor = vec4(tint * a * power, 1.0); }",
  });
  const wind = new T.Group();
  for (const [i, x] of [-0.86, -0.58, -0.3, 0, 0.3, 0.58, 0.86].entries()) {
    const drop = 0.16 * (x / 0.86) ** 2;
    const curve = new T.CatmullRomCurve3(profile.map(([z, y]) => new T.Vector3(x * (z > 2.2 ? 0.92 : 1), y - drop * (z < 1 && z > -2 ? 1.6 : 1), z)));
    const tube = new T.TubeGeometry(curve, 72, 0.008, 4, false);
    const n = tube.attributes.position.count,
      along = new Float32Array(n);
    for (let j = 0; j < n; j++) along[j] = tube.attributes.uv.getX(j) * 8.2;
    tube.setAttribute("along", new T.BufferAttribute(along, 1));
    tube.setAttribute("seed", new T.BufferAttribute(new Float32Array(n).fill((i * 0.37) % 1), 1));
    wind.add(new T.Mesh(tube, windPaint));
  }
  fx.add(wind);

  const dot = softDot();
  const halo = (color, size) => {
    const s = new T.Sprite(new T.SpriteMaterial({ ...additive, map: dot, color, opacity: 0 }));
    s.scale.set(size[0], size[1], 1);
    fx.add(s);
    return s;
  };
  const lamps = [halo(RED, [1.15, 0.5]), halo(RED, [1.15, 0.5])];
  const cores = [halo(new T.Color(0xff8a80), [0.5, 0.13]), halo(new T.Color(0xff8a80), [0.5, 0.13])];
  const tips = [halo(HOT, [0.3, 0.3]), halo(HOT, [0.3, 0.3])];
  tips.forEach((t, i) => t.position.set(i ? -0.38 : 0.38, 0.3, -2.2));

  // X-Ray: air and torque as moving points. Paths follow the intake, charge and exhaust pipes of the drivetrain model.
  const flows = [];
  function flow(points, count, spacing) {
    const curve = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
    const path = curve.getSpacedPoints(160),
      length = curve.getLength();
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.BufferAttribute(new Float32Array(count * 3), 3));
    const paint = new T.PointsMaterial({ ...additive, map: dot, size: spacing * 1.7, depthTest: false, opacity: 0 });
    const cloud = new T.Points(geometry, paint);
    cloud.frustumCulled = false;
    cloud.renderOrder = 5;
    fx.add(cloud);
    const f = { cloud, paint, phase: 0, move(dt, speed, strength, color) {
      paint.opacity = strength;
      cloud.visible = strength > 0.02;
      if (!cloud.visible) return;
      paint.color.copy(color);
      f.phase = (((f.phase + (speed * dt) / length) % 1) + 1) % 1;
      const at = geometry.attributes.position;
      for (let i = 0; i < count; i++) {
        const k = ((i + f.phase * count) / count) % 1;
        const p = path[Math.floor(k * 160)];
        at.setXYZ(i, p.x, p.y, p.z);
      }
      at.needsUpdate = true;
    } };
    flows.push(f);
    return f;
  }
  const pipes = [];
  for (const s of [1, -1])
    pipes.push({
      intake: flow([[s * 0.517, 0.6, 1.66], [s * 0.472, 0.584, 1.5], [s * 0.4, 0.55, 1.5], [s * 0.375, 0.5, 1.35]], 9, 0.075),
      charge: flow([[s * 0.375, 0.5, 1.31], [s * 0.377, 0.7, 1.42], [s * 0.242, 0.78, 1.36], [s * 0.236, 0.8, 1.13], [s * 0.21, 0.79, 0.9], [s * 0.08, 0.77, 0.95]], 14, 0.085),
      exhaust: flow([[s * 0.38, 0.46, 1.3], [s * 0.36, 0.33, 0.95], [s * 0.2, 0.22, 0.45], [s * 0.17, 0.2, -0.65], [s * 0.33, 0.25, -1.35], [s * 0.38, 0.29, -2.15]], 30, 0.08),
      torque: flow([[0, 0.45, 1.0], [0, 0.345, 0.5], [0, 0.32, -0.17], [0, 0.34, -1.2], [s * 0.12, 0.35, -1.3], [s * 0.7, 0.345, -1.3]], 22, 0.12),
    });

  // The number on the road
  const board = document.createElement("canvas");
  board.width = 768;
  board.height = 320;
  const ink = board.getContext("2d");
  const print = new T.CanvasTexture(board);
  print.colorSpace = T.SRGBColorSpace;
  print.anisotropy = 8;
  const sign = new T.Mesh(new T.PlaneGeometry(2.15, 0.9), new T.MeshBasicMaterial({ ...additive, map: print, opacity: 0 }));
  sign.matrixAutoUpdate = false;
  sign.renderOrder = 2;
  fx.add(sign);
  let written = "";
  const basis = [new T.Vector3(), new T.Vector3(), new T.Vector3(0, 1, 0)];
  function write(text, unit, gear, flash) {
    const key = text + unit + gear + (flash > 0.4);
    if (key === written) return;
    written = key;
    ink.clearRect(0, 0, 768, 320);
    ink.textBaseline = "alphabetic";
    ink.textAlign = "right";
    ink.fillStyle = "#eaf7ff";
    ink.shadowColor = "#38bdf8";
    ink.shadowBlur = 22;
    ink.font = "700 270px system-ui, sans-serif";
    ink.fillText(text, 520, 246);
    ink.shadowBlur = 10;
    ink.textAlign = "left";
    ink.font = "700 58px system-ui, sans-serif";
    ink.fillStyle = "#7fcdf5";
    ink.fillText(unit, 548, 244);
    ink.font = "700 128px system-ui, sans-serif";
    ink.fillStyle = flash > 0.4 ? "#ffc04d" : "#eaf7ff";
    ink.fillText(gear, 548, 168);
    print.needsUpdate = true;
  }

  let nodes = null,
    options = { hud: false, metric: false, fx: true, follow: false },
    pitch = 0, roll = 0, pitchV = 0, rollV = 0, go = 0, on = 0;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** a body on springs: follows the load with a little overshoot, like the real one */
  const spring = (at, speed, to, dt) => {
    const v = speed + ((to - at) * 110 - speed * 11.5) * dt;
    return [at + v * dt, v];
  };
  const tint = new T.Color(), box = new T.Box3(), v3 = new T.Vector3();
  return {
    state: m,
    get options() { return options; },
    /** something is still moving or fading, so the scene has to be drawn */
    get busy() { return m.live || go > 0.01 || on > 0.01 || Math.abs(pitch) + Math.abs(roll) > 0.0004; },
    get moving() { return go; },
    packet(p, now) {
      options = { hud: p?.hud === true, metric: p?.metric === true, fx: p?.fx !== false, follow: p?.follow === true };
      motion.read(p, now);
    },
    demo: (seconds, now) => {
      const p = demoDrive(seconds);
      motion.read(p, now);
      const { t: _t, shiftRpm: _s, catC: _c, torquePct: _q, turnG: _g, loadPct: _l, timingDeg: _i, turboRpm: _r, intakeC: _a, lambda: _m, ...shown } = p;
      return shown;
    },
    bind(root) {
      const get = (n) => root.getObjectByName(n);
      nodes = {
        body: get("Chassis_Body_Pivot"), shaft: get("Driveshaft_Spin"), column: get("Steering_Wheel_Pivot"),
        wheels: ["FL", "FR", "RL", "RR"].map((id) => [get("Wheel_" + id + "_Spin"), get("Wheel_" + id + "_Steer")]),
      };
      const lamp = get("BrakeLight");
      if (!lamp) return;
      root.updateMatrixWorld(true);
      // the two lamp clusters are one mesh: take the middle of each half
      for (const [i, s] of [1, -1].entries()) {
        box.makeEmpty();
        const p = lamp.geometry.attributes.position;
        for (let j = 0; j < p.count; j++) {
          v3.fromBufferAttribute(p, j).applyMatrix4(lamp.matrixWorld);
          if (v3.x * s > 0.25) box.expandByPoint(v3);
        }
        if (!box.isEmpty()) box.getCenter(lamps[i].position);
        lamps[i].position.z -= 0.12;
        cores[i].position.copy(lamps[i].position);
      }
    },
    /** Last word on the moving parts, after the viewer has posed them and just before drawing. */
    pose({ mats, dt, now, xray, filter, chase }) {
      motion.step(dt, now);
      go = damp(go, m.moving && m.live && options.fx ? 1 : 0, 2.2, dt);
      on = damp(on, m.live && m.rpm > 300 && options.fx ? 1 : 0, 4, dt);
      fx.visible = go > 0.004 || on > 0.004;
      if (nodes) {
        [pitch, pitchV] = spring(pitch, pitchV, -0.036 * Math.tanh(m.accelG / 0.45), dt); // nose down under braking
        [roll, rollV] = spring(roll, rollV, -0.056 * Math.tanh(m.turnG / 0.5), dt); // leans out of the turn
        if (nodes.body) {
          nodes.body.rotation.x = pitch;
          nodes.body.rotation.z = roll;
        }
        const steer = (m.steer * Math.PI) / 180;
        for (const [spin, turn] of nodes.wheels) {
          if (spin) spin.rotation.x = m.wheel;
          if (turn) turn.rotation.y = steer;
        }
        if (nodes.column) nodes.column.rotation.y = steer * 13.5;
        if (nodes.shaft) nodes.shaft.rotation.z = m.shaft;
      }
      if (mats.Mat_BrakeLight) mats.Mat_BrakeLight.emissiveIntensity = 0.25 + m.brake * 8;
      if (mats.Mat_BrakeRotor) mats.Mat_BrakeRotor.emissiveIntensity = m.rotorHeat * 4;
      if (!fx.visible) return;

      const behind = camera.position.z < 0 ? 1 : -1;
      u.go.value = go;
      u.road.value = m.distance % 900; // a whole number of dash lengths
      u.curve.value = m.curve;
      u.blur.value = Math.min(1, m.mps / 22);
      u.rev.value = Math.min(1, m.rev);
      u.revOn.value = on;
      u.back.value = behind;
      u.flash.value = m.shiftFlash;
      u.brake.value = m.brake * go;
      u.push.value.set(m.turnG, -m.accelG);
      u.load.value.set(m.loads.FL, m.loads.FR, m.loads.RL, m.loads.RR);
      u.mark.value = m.shiftRpm ? m.shiftRpm / 7000 : -1;
      u.revTint.value.copy(m.rpm > REDLINE ? u.crimson.value : m.shiftRpm && m.rpm > m.shiftRpm - 250 ? u.amber.value : u.ice.value);

      windU.road.value = m.distance % 320;
      windU.power.value = still || xray ? 0 : Math.min(0.85, (Math.max(0, m.mps - 11) / 34) ** 1.4) * go;
      wind.visible = windU.power.value > 0.01;
      for (const l of [...lamps, ...cores]) {
        l.material.opacity = m.brake;
        l.material.depthTest = behind < 0; // seen from the front the body hides them
      }
      const heat = m.catC === null ? 0.5 : Math.min(1, Math.max(0, (m.catC - 350) / 550));
      for (const t of tips) {
        t.material.opacity = Math.min(0.9, m.air * m.throttle * 1.3) * on;
        t.material.color.copy(RED).lerp(HOT, heat);
        t.scale.setScalar(0.16 + 0.3 * m.air * m.throttle);
      }
      const engine = xray && (filter === "all" || filter === "engine") ? on : 0,
        drive = xray && (filter === "all" || filter === "drive") ? on : 0;
      const squeezed = Math.min(1, Math.max(0, m.boost / 14));
      for (const p of pipes) {
        const speed = 0.25 + m.air * 3.2,
          power = Math.min(1, 0.25 + m.air) * engine;
        p.intake.move(dt, speed, power, ICE);
        p.charge.move(dt, speed, power, tint.copy(ICE).lerp(AMBER, squeezed));
        p.exhaust.move(dt, speed * 1.3, power * 0.8, tint.copy(RED).lerp(HOT, heat));
        p.torque.move(dt, Math.sign(m.drive) * (0.3 + m.mps * 0.09), Math.abs(m.drive) * drive, m.drive < 0 ? AMBER : ICE);
      }
      sign.visible = options.hud && chase && on > 0.02;
      if (sign.visible) {
        sign.material.opacity = on * 0.95;
        write(String(Math.round(m.mps * (options.metric ? 3.6 : 1 / 0.44704))), options.metric ? "KM/H" : "MPH", m.gear === null ? "–" : String(m.gear), m.shiftFlash);
        basis[0].set(-behind, 0, 0);
        basis[1].set(0, 0, behind);
        sign.matrix.makeBasis(...basis).setPosition((-3.65 * behind * camera.position.x) / (camera.position.z || 1) + 0.12 * behind, 0.012, -3.65 * behind);
      }
    },
  };
}
