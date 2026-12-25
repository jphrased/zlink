/**
 * What moves the 3D car (shared/showroom/motion.mjs), run in plain Node because Jest can't load .mjs files.
 * Signs: turnG + = right, steer + = left, accelG + = speeding up.
 */
import { expect, test } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { viewerPacket } from '../packages/telemetry-core/src/viewer';
import type { Sample } from '../packages/telemetry-core/src/types';

/** Feeds 8 packets a second and returns the state every half second. */
function drive(script: string) {
  const code = `import { createMotion, demoDrive, demoSeconds, coastG, steerFrom, tyreLoads } from './shared/showroom/motion.mjs';
    const m = createMotion(), out = [];
    const run = (seconds, at) => { for (let i = 0; i < seconds * 30; i++) { clock += 1000 / 30; if (i % 4 === 0) { const p = at(i / 30); m.read(p && { t: clock, ...p }, clock); } m.step(1 / 30, clock); if (i % 15 === 14) out.push({ ...m.state }); } return { ...m.state }; };
    let clock = 0; const result = (() => { ${script} })(); console.log(JSON.stringify(result));`;
  return JSON.parse(execFileSync('node', ['--input-type=module', '-e', code]).toString());
}
const whole = '(kph) => Math.round(kph / 2) * 2 / 1.609344'; // the car reports speed in steps of 2 km/h

test('braking shows even when the phone reads 0.0 g (Dec 24: 86 to 34 km/h)', () => {
  const r = drive(`const q = ${whole};
    const cruise = run(3, () => ({ speedMph: q(86), throttle: 12, gear: 5, longG: 0 }));
    const stop = run(3, (s) => ({ speedMph: q(86 - 11 * s), throttle: 0, gear: 5, longG: 0 }));
    return { cruise, stop };`);
  expect(r.cruise).toMatchObject({ braking: false });
  expect(r.cruise.brake).toBeLessThan(0.02);
  expect(r.stop.braking).toBe(true);
  expect(r.stop.accelG).toBeCloseTo(-11 / 3.6 / 9.81, 1);
  expect(r.stop.rotorHeat).toBeGreaterThan(0.05);
});

test('coasting in gear, and slowing with the foot on the gas, are not braking', () => {
  const r = drive(`const q = ${whole};
    const coast = run(4, (s) => ({ speedMph: q(90 - 2 * s), throttle: 0, gear: 5, longG: 0 }));
    const hill = run(3, (s) => ({ speedMph: q(82 - 6 * s), throttle: 30, gear: 5, longG: 0 }));
    return out.map((x) => x.braking);`);
  expect(r).not.toContain(true);
});

test('a phone that contradicts the car is ignored; the brake switch wins once it is mapped', () => {
  const r = drive(`const q = ${whole};
    const wrong = run(3, () => ({ speedMph: q(60), throttle: 15, gear: 3, longG: -0.8 }));
    const pressed = run(1, () => ({ speedMph: q(60), throttle: 0, gear: 3, brakeOn: true }));
    return { wrong, pressed };`);
  expect(Math.abs(r.wrong.accelG)).toBeLessThan(0.05);
  expect(r.wrong.braking).toBe(false);
  expect(r.pressed.braking).toBe(true);
});

test('a right turn steers right, bends the road right and loads the left tyres; faster needs less lock', () => {
  const r = drive(`run(4, () => ({ speedMph: 30, throttle: 20, gear: 2, turnG: 0.4, latG: -0.4 }));
    return { m: m.state, slow: steerFrom(0.3, 8), fast: steerFrom(0.3, 30), stopped: steerFrom(0.5, 0) };`);
  expect(r.m.steer).toBeLessThan(-2);
  expect(r.m.curve).toBeGreaterThan(0);
  expect(r.m.loads.FL).toBeGreaterThan(1.1);
  expect(r.m.loads.FR).toBeLessThan(0.9);
  expect(Math.abs(r.slow)).toBeGreaterThan(Math.abs(r.fast));
  expect(r.stopped).toBeCloseTo(0);
});

test('wheels cover the distance driven; everything comes to rest when the readings stop', () => {
  const r = drive(`run(3, () => ({ speedMph: 40, throttle: 20, gear: 3, rpm: 2500 }));
    const d0 = m.state.distance; run(2, () => ({ speedMph: 40, throttle: 20, gear: 3, rpm: 2500 })); const d = m.state.distance - d0;
    run(1, () => null); const gone = { ...m.state }; run(6, () => null); return { d, live: gone.live, rest: m.state };`);
  expect(r.d).toBeCloseTo(40 * 0.44704 * 2, 0);
  expect(r.live).toBe(false);
  expect(r.rest).toMatchObject({ live: false, braking: false, mps: 0, gear: null });
  for (const k of ['accelG', 'turnG', 'brake', 'steer', 'boost', 'throttle']) expect(Math.abs(r.rest[k])).toBeLessThan(0.01);
});

test('Demo Pull is one consistent drive: rpm fits speed and gear, brakes only when slowing', () => {
  const r = drive(`const rows = []; for (let s = 0; s < demoSeconds(); s += 0.1) rows.push(demoDrive(s)); return rows;`);
  const ratios = [3.794, 2.324, 1.624, 1.271, 1, 0.794];
  for (const p of r) {
    expect(p.rpm).toBeLessThan(6800);
    if (p.brake > 20 && p.speedMph > 2) expect(p.longG).toBeLessThan(-0.1);
    if (p.gear && p.speedMph > 25 && p.throttle > 30 && p.boostPsi > 5) expect(p.rpm / ((p.speedMph * 0.44704 / 0.343) * 9.5493 * ratios[p.gear - 1] * 3.538)).toBeGreaterThan(0.8);
  }
  expect(Math.max(...r.map((p: { speedMph: number }) => p.speedMph))).toBeGreaterThan(60);
});

test('the packet says what is measured and leaves the rest empty', () => {
  const s: Sample = { t: 5, lat: null, lon: null, alt: null, heading: null, speed: 50, rpm: 2000, throttle: 0, boost: 0, gear: 3, gLat: 0.1, gLon: 0, gTot: 0.1, intensity: 0, v: { speed: 50, turnG: 0.2, torqueActual: 40, catTemp1: 600, shiftTgt: 2850 } };
  expect(viewerPacket(s)).toMatchObject({ t: 5, turnG: 0.2, torquePct: 40, catC: 600, shiftRpm: 2850, brakeOn: null, brake: null, steerDeg: null });
  expect(viewerPacket({ ...s, v: { brakeSw: 1 } }).brakeOn).toBe(true);
});
