/**
 * Deterministic demo data (same bytes every run), for ZLink Studio's first launch, the shift-light
 * simulator and tests, while the OBDLink LX hasn't been on the car yet:
 *  - demoTrip(): a ~12 min 2025 Nissan Z drive at 20 Hz on a winding loop: cold start and warm-up,
 *    rev-matched shifts, a neutral coast, three WOT pulls, a 0–100 km/h launch, an adapter dropout,
 *    an unexplained gap, cool-down. Slow PIDs (oil, coolant, battery, ambient) hold their last reading
 *    between polls at ~1 Hz, intake air at ~5 Hz, exactly like a real OBD rotation.
 *  - pullPair(): two comparable 3rd-gear pull sessions, same road and weather: "Baseline" (stock heat
 *    exchanger) vs "Lower IAT" (upgraded heat exchanger: slower charge-air rise, a little more power).
 *  - demoMode22(): a parked Mode 22 capture with a known answer (A − 40 = coolant °C, (C·256 + D)/4 = rpm).
 * Everything here is SIMULATED and labeled so in the bundle (source 'sim', platform 'fixture').
 */
import { buildTripBundle, BundleEvent, TripBundle, uuidV4 } from './bundle';
import { boostRetention, findPulls } from './dyno';
import { pullMetrics } from './abtest';
import { findRuns } from './runs';
import { pushScore } from './summary';
import { ShiftLight } from './shiftLight';
import { pullSession, ScriptedDrive, SimCar } from './simScript';
import type { HexCapture } from './mode22';
import type { Sample } from './types';

export const DEMO_CAR = { model: '2025 Nissan Z Performance (RZ34) 6MT', transmission: 'MT' as const, tireCircM: 2.12, curbKg: 1604, driverKg: 80, cdA: 0.66 };
const BARO = 101.3;

function prng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Slow PIDs: poll every Nth sample (at 20 Hz: 20 → 1 Hz, 4 → 5 Hz, 2 → 10 Hz). */
const POLL_EVERY: Record<string, number> = { oil: 20, coolant: 20, voltage: 20, ambient: 40, baro: 40, iat: 4, timing: 2 };

/** Hold slow PIDs between polls and record which keys were fresh, like the phone's OBD rotation does. */
function realisticRotation(s: Sample[]): Sample[] {
  const last: Record<string, number> = {};
  return s.map((x, i) => {
    const v = { ...x.v };
    const fresh: string[] = [];
    for (const k of Object.keys(v)) {
      const every = POLL_EVERY[k] ?? 1;
      if (i % every === 0 || last[k] == null) { last[k] = v[k]; fresh.push(k); } else v[k] = last[k];
    }
    return { ...x, v, fresh };
  });
}

/** Bend the simulator's straight road into a winding loop (lateral G from curvature), so maps look like a drive. */
function windingRoute(s: Sample[], lat0 = 34.1477, lon0 = -118.1445): Sample[] {
  let d = 0;
  const R = 1800;
  return s.map((x, i) => {
    if (i > 0) { const dt = (x.t - s[i - 1].t) / 1000; d += dt > 0 && dt < 5 ? (((x.speed + s[i - 1].speed) / 2) / 3.6) * dt : 0; }
    const a = d / R; // radians along a wobbly circle
    const r = R * (1 + 0.18 * Math.sin(3 * a) + 0.07 * Math.sin(7 * a));
    const px = r * Math.cos(a), py = r * Math.sin(a) * 0.75;
    const k = 1 / (R * (1 + 0.5 * Math.abs(Math.sin(3 * a)))) * (Math.sin(5 * a) > 0 ? 1 : -1); // signed curvature, 1/m
    const vms = x.speed / 3.6;
    const gLat = Math.max(-1.05, Math.min(1.05, (vms * vms * k * 2.2) / 9.81));
    const gLon = x.gLon;
    const heading = (90 - (Math.atan2(Math.cos(a) * 0.75, -Math.sin(a)) * 180) / Math.PI + 360) % 360;
    return { ...x, lat: lat0 + py / 111320, lon: lon0 + px / (111320 * Math.cos((lat0 * Math.PI) / 180)), alt: 240 + 12 * Math.sin(2 * a), heading, gLat, gTot: Math.hypot(gLat, gLon) };
  });
}

function eventsFor(d: ScriptedDrive, s: Sample[], shiftTarget = 6600): BundleEvent[] {
  const ev: BundleEvent[] = [];
  for (let i = 1; i < s.length; i++) if (s[i].gear != null && s[i - 1].gear != null && s[i].gear !== s[i - 1].gear) ev.push({ t: s[i].t, kind: 'shift', label: `${s[i - 1].gear}→${s[i].gear}`, value: s[i - 1].gear, to: s[i].gear });
  const sl = new ShiftLight();
  for (const x of s) { const o = sl.feed({ t: x.t, rpm: x.rpm, gear: x.gear, throttle: x.throttle, kph: x.speed, target: shiftTarget }); if (o.log) ev.push({ t: o.log.t, kind: 'shiftLight', label: `${o.log.from}→${o.log.to} ${o.log.quality}${o.log.cueToLockMs != null ? ` · ${o.log.cueToLockMs} ms cue→lock` : ''}`, value: o.log.cueToLockMs, to: o.log.to }); }
  for (const e of d.events) ev.push({ t: e.t, kind: e.kind, value: e.ms });
  for (const b of boostRetention(s)) ev.push({ t: b.t, kind: 'boostRecovery', label: `${b.from}→${b.to} boost back in ${b.ms} ms`, value: b.ms, to: b.to });
  return ev.sort((a, b) => a.t - b.t);
}

function summaryFor(s: Sample[], tripId: number) {
  const pulls = findPulls(s, { ...DEMO_CAR }, BARO, 24, null);
  const dist = s.reduce((km, x, i) => (i ? km + (((x.speed + s[i - 1].speed) / 2) * Math.max(0, Math.min(5, (x.t - s[i - 1].t) / 1000))) / 3600 : 0), 0);
  const max = (f: (x: Sample) => number | undefined | null) => s.reduce((m, x) => Math.max(m, f(x) ?? -Infinity), -Infinity);
  return {
    distanceKm: Math.round(dist * 100) / 100, maxSpeed: Math.round(max((x) => x.speed)), maxRpm: Math.round(max((x) => x.rpm)), maxBoost: Math.round(max((x) => x.boost)),
    maxOil: Math.round(max((x) => x.v.oil)), maxCoolant: Math.round(max((x) => x.v.coolant)), maxCat: Math.round(max((x) => x.v.iat)),
    hardScore: pushScore(s), samples: s.length, source: 'sim', runs: findRuns(s), pulls,
    pullAB: pulls.map((p) => pullMetrics(tripId, s, p, 24)), boostRetention: boostRetention(s),
  };
}

const DEMO_DEBRIEF = {
  headline: 'Demo drive: clean warm-up, three strong pulls, charge air heat-soaked by the third',
  bullets: [
    'Oil reached 175 °F before the first full-throttle pull.',
    'Charge-air temp climbed about 9 °C across the back-to-back 3rd-gear pulls; space pulls 2 min apart to compare power fairly.',
    'The 2→3 upshift during the launch got boost back fastest; the late 3→4 over-revved past the shift light.',
  ],
  note: 'SIMULATED demo data. Not from a real car.',
};

/**
 * The demo drive script: the test suite's reference drive, with launches long enough to upshift under
 * boost (2→3, 3→4: boost recovery and shift-light timing) and one late, over-revved shift.
 */
function demoScript() {
  const d = new ScriptedDrive({ dtMs: 50, seed: 7, ambientC: 24 });
  d.idle(40);
  let lap = 0;
  while (d.oil < 82 && lap < 12) {
    d.upshifts(6, 2600, 35).cruise(45);
    d.brakeTo(95, 2).shift(5).brakeTo(75, 2).shift(4).brakeTo(60, 2).shift(3, { revMatch: lap !== 0 }).cruise(4);
    d.coastNeutral(3).shift(3).cruise(3);
    d.brakeTo(0, 2.5).idle(4);
    lap++;
  }
  d.upshifts(3, 2600, 30).cruise(5);
  d.wotPull(3, 2500, 6500, 'wot 3 #1').brakeTo(60, 3).cruise(15);
  d.wotPull(3, 2500, 6500, 'wot 3 #2').brakeTo(70, 3).shift(4).cruise(4);
  d.wotPull(4, 2500, 6500, 'wot 4 #3').brakeTo(80, 3).shift(5).cruise(60);
  d.brakeTo(0, 3).idle(4);
  d.launch(165, 3800, 6600); // clean: shifts on the light
  d.brakeTo(60, 3).cruise(20).brakeTo(0, 3).idle(6);
  d.launch(125, 3800, 6790); // late: over-revs past the light before each upshift
  d.brakeTo(70, 3).shift(3).shift(4).shift(5).cruise(10);
  d.dropout(4200, true).cruise(10);
  d.dropout(2500, false).cruise(8);
  d.brakeTo(0, 2.5).idle(30).shutoff(3);
  return d;
}

export function demoTrip(): TripBundle {
  const rnd = prng(0x2025);
  const d = demoScript();
  const s = windingRoute(realisticRotation(d.samples)).map((x, i) => ({ ...x, v: { ...x.v, hr: Math.round(78 + 40 * x.intensity + 4 * Math.sin(i / 90)) } }));
  const bm = [Math.floor(s.length * 0.62), Math.floor(s.length * 0.81)].map((i) => ({ t: s[i].t, kind: 'bookmark', label: 'Watch bookmark' }));
  return buildTripBundle({
    tripUuid: uuidV4(rnd), revision: 1, exportedAt: s[s.length - 1].t + 60_000,
    app: { version: 'fixture-1', platform: 'fixture' }, car: DEMO_CAR,
    trip: { startedAt: s[0].t, endedAt: s[s.length - 1].t, mode: 'backroad', source: 'sim', title: 'Demo drive (simulated)', setupTags: ['stock'], notes: 'Generated by telemetry-core fixtures.' },
    samples: s, summary: summaryFor(s, 1), events: [...eventsFor(d, s), ...bm].sort((a, b) => a.t - b.t),
    ai: { debrief: DEMO_DEBRIEF, insights: [], model: null }, weather: { tempC: 24, pressureHpa: 1013, humidityPct: 40, dewC: 9.8, source: 'fixture' },
    mode22: [demoMode22(s[0].t - 120_000)], include: { gps: true, heartRate: true, mode22Raw: true },
  });
}

export type PullVariant = { name: string; tags: string[]; car: Partial<SimCar>; seed: number };
export const PULL_VARIANTS: PullVariant[] = [
  { name: 'Baseline', tags: ['stock heat exchanger'], car: { seed: 11, ambientC: 29, catRisePerSec: 1.6, catRecoverK: 0.035, torqueScale: 1.0 }, seed: 0xa1 },
  { name: 'Lower IAT', tags: ['upgraded heat exchanger'], car: { seed: 12, ambientC: 29, catRisePerSec: 0.95, catRecoverK: 0.06, torqueScale: 1.018 }, seed: 0xb2 },
];

/** Two comparable 3rd-gear pull sessions (A = baseline, B = lower IAT), 20 Hz, same road, same weather. */
export function pullPair(): [TripBundle, TripBundle] {
  return PULL_VARIANTS.map((pv, k) => {
    const rnd = prng(pv.seed);
    const d = pullSession({ ...pv.car, dtMs: 50, startT: Date.UTC(2026, 11, 13 + k * 7, 16, 0, 0) }, 3);
    const s = windingRoute(realisticRotation(d.samples), 34.2, -118.3);
    return buildTripBundle({
      tripUuid: uuidV4(rnd), revision: 1, exportedAt: s[s.length - 1].t + 60_000,
      app: { version: 'fixture-1', platform: 'fixture' }, car: DEMO_CAR,
      trip: { startedAt: s[0].t, endedAt: s[s.length - 1].t, mode: 'drag', source: 'sim', title: `${pv.name} pulls (simulated)`, setupTags: pv.tags, notes: null },
      samples: s, summary: summaryFor(s, 2 + k), events: eventsFor(d, s), ai: null,
      weather: { tempC: 29, pressureHpa: 1009, humidityPct: 35, dewC: 12, source: 'fixture' }, include: { gps: true },
    });
  }) as [TripBundle, TripBundle];
}

/** Parked warm-up capture of a made-up DID with a known decoding (for the Mode 22 Lab demo and tests). */
export function demoMode22(t0: number): HexCapture {
  const rnd = prng(0x22);
  const frames: HexCapture['frames'] = [];
  const refs: HexCapture['refs'] = { rpm: [], coolant: [] };
  for (let i = 0; i < 75; i++) {
    const t = t0 + i * 200;
    const coolant = 62 + i * 0.12;
    const rpm = 760 + (i > 30 && i < 50 ? (i - 30) * 110 : i >= 50 ? Math.max(0, 2200 - (i - 50) * 120) : 0) + (rnd() - 0.5) * 16;
    const raw = Math.round(rpm * 4);
    frames.push({ t, bytes: [Math.round(coolant) + 40, 0x5a, raw >> 8, raw & 255] });
    refs.rpm.push({ t: t + 60, v: Math.round(rpm) });
    if (i % 3 === 0) refs.coolant.push({ t: t + 120, v: Math.round(coolant * 10) / 10 });
  }
  return { header: '7E0', did: 0x1101, frames, refs };
}

/**
 * Shift-light test vectors: one line per sample of a scripted session (clean launch on the light, a late
 * over-revved launch, a lift without shifting, a street-mode cruise and a stale-signal stretch). Jest checks
 * the TypeScript ShiftLight against this file and the watch's JUnit suite runs Kotlin ShiftLightCore over the
 * same lines, so the phone strip and the watch ring can't disagree.
 *   input:  t,rpm,gear,throttle,kph,target,ageMs
 *   output: stage,fill‰,rpmToShift,secToShift,nextGear,event,quality
 */
export function shiftLightVectors(): string {
  const d = new ScriptedDrive({ dtMs: 50, seed: 3, oilStartC: 92, coolantStartC: 88 });
  d.idle(2).launch(165, 3800, 6600).brakeTo(40, 4).idle(1);
  d.launch(125, 3800, 6790).brakeTo(60, 4);
  d.shift(3).wotPull(3, 3000, 6400, 'lift').cruise(2).brakeTo(0, 4).idle(1);
  d.upshifts(4, 4600, 70).cruise(2).brakeTo(0, 4).idle(1);
  const sl = new ShiftLight();
  const n = (x: number | string | null) => (x == null ? '' : String(x));
  const lines = ['# generated by telemetry-core shiftLightVectors(); do not edit by hand. Regenerate: UPDATE_VECTORS=1 npx jest test/core.test.ts'];
  const t0 = d.samples[0].t;
  const streetFrom = d.samples.length - Math.round(d.samples.length * 0.22);
  d.samples.forEach((x, i) => {
    const target = i >= streetFrom ? 4500 : 6600;
    const ageMs = i % 97 < 12 ? 450 : 80; // now and then the adapter lags: no seconds-to-shift
    const o = sl.feed({ t: x.t - t0, rpm: x.rpm, gear: x.gear, throttle: x.throttle, kph: x.speed, target, ageMs });
    lines.push(`${x.t - t0},${x.rpm},${n(x.gear)},${x.throttle},${x.speed},${target},${ageMs}|${o.stage},${Math.round(o.fill * 1000)},${n(o.rpmToShift)},${n(o.secToShift)},${n(o.nextGear)},${n(o.event)},${n(o.quality)}`);
  });
  return lines.join('\n') + '\n';
}
