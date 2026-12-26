// What the car is doing, worked out from the telemetry packets. Pure maths, no drawing: drive.mjs draws it.
//
// Measured: speed, rpm, gas, boost, gear, cornering G. The RZ34 reports no brake pedal and no steering angle, so
//  - braking is the car slowing down harder than it would coast in that gear (or the brake switch, once it is mapped)
//  - front-wheel angle comes from how hard and how fast it is turning
//  - fore/aft G comes from the car's own speed. The phone's G needs its mount angle: on 2026-12-24 it read 0.0 g while
//    the car went from 86 to 34 km/h, so it may sharpen the speed reading but never replace it
//  - brake heat is an estimate from the speed taken off by braking
// Nothing here moves without a reading behind it. With no speed reading everything settles back to rest.
export const G = 9.81;
const WHEELBASE = 2.55; // m, 100.4 in
const TYRE_R = 0.343;
const RATIOS = [3.794, 2.324, 1.624, 1.271, 1, 0.794],
  FINAL = 3.538; // FS6R31A, as in telemetry-core gearRatio.ts
const WINDOW = 900; // ms of speed readings behind the acceleration
const HOLE = 2000; // ms: nothing is worked out across a longer hole
const finite = Number.isFinite;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const damp = (from, to, rate, dt) => from + (to - from) * (1 - Math.exp(-rate * dt));

/** Slowing (g) expected with the foot off everything: rolling and air drag, plus the engine in that gear. */
export function coastG(kph, gear) {
  const v = kph / 3.6;
  const engine = [0.17, 0.1, 0.065, 0.05, 0.04, 0.03][gear - 1] ?? 0;
  return 0.02 + 0.00003 * v * v + (v > 2 ? engine : 0);
}

/** Front-wheel angle in degrees, + = left (the viewer's convention) for cornering G, + = right. */
export function steerFrom(turnG, mps) {
  if (!finite(turnG) || mps < 3) return 0;
  const angle = Math.atan((WHEELBASE * turnG * G) / (mps * mps)) * (180 / Math.PI) + turnG * 1.5; // tyres slip a little too
  return -clamp(angle, -30, 30) * clamp((mps - 3) / 2, 0, 1);
}

/** Share of the weight on each tyre against standing still (1 = as parked). Height of mass and track are estimates. */
export function tyreLoads(accelG, turnG) {
  const fore = accelG * 0.4,
    side = turnG * 0.62;
  return { FL: 1 - fore + side, FR: 1 - fore - side, RL: 1 + fore + side, RR: 1 + fore - side };
}

export function createMotion() {
  let speeds = [], // [t, m/s]
    trend = 0, // g, from the speed readings
    packet = {},
    seenAt = -Infinity,
    lastT = null;
  const m = {
    live: false, moving: false, mps: 0, accelG: 0, turnG: 0, braking: false, brake: 0, steer: 0, curve: 0,
    rotorHeat: 0, distance: 0, wheel: 0, shaft: 0, drive: 0, air: 0, boost: 0, throttle: 0, rpm: 0, rev: 0, gear: null, shiftFlash: 0, shiftUp: true, shiftRpm: null,
    catC: null, loads: tyreLoads(0, 0),
  };
  function forget() {
    speeds = [];
    trend = 0;
  }
  /** `now` is the wall clock in ms. packet.t is the reading's own time, so a replay at 2x still brakes as hard as it did. */
  function read(p, now) {
    packet = p || {};
    if (!finite(packet.speedMph)) {
      forget();
      lastT = null;
      return;
    }
    seenAt = now;
    const t = finite(packet.t) ? packet.t : now;
    if (t === lastT) return;
    if (lastT !== null && (t < lastT || t - lastT > HOLE)) {
      forget();
      m.rotorHeat = 0;
      m.gear = null;
    }
    lastT = t;
    const mps = packet.speedMph * 0.44704;
    speeds.push([t, mps]);
    while (speeds.length > 2 && t - speeds[0][0] > WINDOW) speeds.shift();
    // slope of a straight line through the window: the car reports whole km/h (often in steps of 2)
    let st = 0, sv = 0;
    for (const [a, b] of speeds) (st += a - t), (sv += b);
    const n = speeds.length;
    let tv = 0, tt = 0;
    for (const [a, b] of speeds) {
      const d = a - t - st / n;
      tv += d * (b - sv / n);
      tt += d * d;
    }
    trend = n > 2 && t - speeds[0][0] >= 300 && tt > 0 ? clamp(((tv / tt) * 1000) / G, -1.3, 1.3) : 0;
  }
  function step(dt, now) {
    const live = now - seenAt < HOLE && finite(packet.speedMph);
    const p = live ? packet : {};
    const target = live ? p.speedMph * 0.44704 : 0;
    const phone = finite(p.longG) ? clamp(p.longG, -1.3, 1.3) : 0;
    // the phone may say "harder" when it agrees on the direction, up to a point; it never overrules the car
    const accel = !live || (target === 0 && m.mps < 0.5) ? 0 : trend * phone > 0 && Math.abs(phone) > Math.abs(trend) ? clamp(phone, trend - 0.15, trend + 0.15) : trend;
    const turn = live && target > 1 ? clamp(finite(p.turnG) ? p.turnG : finite(p.latG) ? p.latG : 0, -1.2, 1.2) : 0;
    m.live = live;
    m.accelG = damp(m.accelG, accel, 9, dt);
    m.turnG = damp(m.turnG, turn, 7, dt);
    // between readings the speed carries on at the current rate, then is pulled onto the next reading
    m.mps = Math.max(0, damp(m.mps + (live ? m.accelG * G * dt : 0), target, live ? 5 : 3, dt));
    if (target === 0 && m.mps < 0.15) m.mps = 0;
    m.moving = m.mps > 0.6;
    m.throttle = damp(m.throttle, finite(p.throttle) ? p.throttle / 100 : 0, 14, dt);
    const gas = finite(p.throttle) ? p.throttle : 0;
    const past = -accel - coastG(m.mps * 3.6, finite(p.gear) ? p.gear : null);
    if (typeof p.brakeOn === "boolean") m.braking = p.brakeOn;
    else if (!live || gas > 8 || !m.moving) m.braking = false;
    else m.braking = past > (m.braking ? 0.02 : 0.06);
    m.brake = damp(m.brake, m.braking ? clamp(0.35 + past * 1.3, 0.35, 1) : 0, m.braking ? 16 : 10, dt);
    m.steer = damp(m.steer, steerFrom(m.turnG, m.mps), 8, dt);
    m.curve = damp(m.curve, m.mps > 4 ? clamp((m.turnG * G) / (m.mps * m.mps), -0.03, 0.03) : 0, 4, dt);
    if (m.braking) m.rotorHeat += Math.max(0, past) * m.mps * dt * 0.02;
    m.rotorHeat = clamp(m.rotorHeat * Math.exp(-dt * (0.05 + m.mps * 0.003)), 0, 1);
    m.distance += m.mps * dt;
    const spin = m.mps / TYRE_R;
    m.wheel = (m.wheel + spin * dt) % (Math.PI * 2);
    m.shaft = (m.shaft + spin * FINAL * dt) % (Math.PI * 2);
    m.rpm = damp(m.rpm, finite(p.rpm) ? p.rpm : 0, 16, dt);
    m.rev = m.rpm / 7000;
    m.boost = damp(m.boost, finite(p.boostPsi) ? p.boostPsi : 0, 10, dt);
    // air through the engine: turns and manifold pressure (1 = 7,000 rpm at 15 psi)
    m.air = clamp(m.rev * ((finite(p.boostPsi) ? m.boost + 14.7 : 0) / 29.7), 0, 1.2);
    // torque through the drivetrain, only with a gear engaged; negative = the engine is holding the car back
    const inGear = finite(p.gear) && m.moving;
    const torque = finite(p.torquePct) ? p.torquePct / 100 : gas / 100;
    m.drive = damp(m.drive, inGear ? (gas > 3 ? clamp(torque, 0, 1) : -0.25) : 0, 12, dt);
    if (live && finite(p.gear) && p.gear !== m.gear) {
      if (m.gear !== null) {
        m.shiftFlash = 1;
        m.shiftUp = p.gear > m.gear;
      }
      m.gear = p.gear;
    }
    if (!live) m.gear = null;
    m.engaged = inGear;
    m.shiftFlash = Math.max(0, m.shiftFlash - dt / 0.7);
    m.shiftRpm = finite(p.shiftRpm) ? p.shiftRpm : null;
    m.catC = finite(p.catC) ? p.catC : null;
    m.loads = tyreLoads(m.accelG, m.turnG);
    return m;
  }
  return { read, step, state: m };
}

/**
 * Demo Pull: a scripted drive where every number follows from the last one (rpm from speed and gear, G from the change
 * of speed), so the car behaves as it would on the road. Simulated, and labelled so by the host.
 */
const SCRIPT = [
  // seconds, gas %, brake g, cornering g (+ = right)
  [2.0, 0, 0, 0], [7.6, 100, 0, 0], [1.3, 0, 0, 0], [2.6, 0, 0.75, 0], [0.5, 0, 0.3, 0.25], [2.6, 32, 0, 0.62], [0.8, 60, 0, 0.1],
  [2.4, 38, 0, -0.55], [0.6, 70, 0, -0.1], [3.4, 100, 0, 0], [1.4, 0, 0, 0], [5.2, 0, 0.5, 0], [1.6, 0, 0, 0],
];
let frames = null;
export function demoDrive(seconds) {
  frames ??= build();
  const i = Math.floor(seconds * 60) % frames.length;
  return frames[i < 0 ? 0 : i];
}
export const demoSeconds = () => (frames ??= build()).length / 60;
function build() {
  const out = [], dt = 1 / 60;
  let v = 0, gear = 1, clutch = 0, turn = 0, gas = 0, stop = 0, rpm = 800, boost = -9, t = 0;
  for (const [length, wantGas, wantStop, wantTurn] of SCRIPT)
    for (let k = 0; k < Math.round(length / dt); k++) {
      t += dt;
      clutch = Math.max(0, clutch - dt);
      gas = damp(gas, clutch > 0 ? 0 : wantGas, 14, dt);
      stop = damp(stop, wantStop, 7, dt);
      turn = damp(turn, wantTurn, 3, dt);
      const lock = ((v / TYRE_R) * 60) / (2 * Math.PI) * RATIOS[gear - 1] * FINAL;
      const pull = (gas / 100) * Math.min(0.52, 230000 / (1650 * Math.max(v, 4) * G));
      const a = v <= 0 && !pull ? 0 : pull - stop - (gas < 5 ? coastG(v * 3.6, clutch ? 0 : gear) : 0.02 + 0.00003 * v * v);
      v = Math.max(0, v + a * G * dt);
      if (!clutch && gear < 6 && lock > (gas > 80 ? 6400 : 3600) && gas > 5) (gear += 1), (clutch = 0.3);
      else if (!clutch && gear > 1 && lock < (stop > 0.1 ? 2300 : 1700)) (gear -= 1), (clutch = 0.25);
      const idle = 800 + (gas / 100) * 2400;
      rpm = damp(rpm, Math.max(lock, idle), clutch > 0 ? 9 : 22, dt);
      const full = clamp((rpm - 1800) / 1600, 0, 1) * 15;
      boost = damp(boost, gas > 25 ? (full * gas) / 100 : -9, gas > 25 ? 3.2 : 9, dt);
      out.push({
        t: Math.round(t * 1000), speedMph: v / 0.44704, rpm, throttle: gas, boostPsi: boost, gear: clutch > 0 ? null : gear,
        longG: v > 0 ? a : 0, latG: v > 1 ? turn : 0, turnG: v > 1 ? turn : 0, torquePct: gas, brake: stop > 0.02 ? clamp(stop * 110, 0, 100) : 0,
        clutch: clutch > 0 ? 100 : 0, catC: 620 + gas * 1.8, loadPct: 15 + gas * 0.8, timingDeg: 34 - gas * 0.18, turboRpm: 12000 + Math.max(0, boost) * 8500, intakeC: 24,
        lambda: gas < 3 && rpm > 1500 ? 2 : 1 - Math.max(0, gas - 60) * 0.0045, shiftRpm: null, oilTemp: 203, coolantTemp: 188, voltage: 14.1, fuelPct: 83, ambientTemp: 72,
      });
    }
  return out;
}
