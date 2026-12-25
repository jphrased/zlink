/**
 * telemetry-core: the shared maths (phone + ZLink Studio + watch thresholds).
 * Bundles round-trip with identical numbers, checksums catch damage, privacy opt-ins are honoured,
 * the A/B fixture pair is comparable, the Mode 22 decoder finds the known answer, and the shift light
 * matches the shared vectors the watch's Kotlin port also runs.
 */
import { describe, expect, test } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import {
  buildTripBundle, bundleSamples, compareRevisions, correlateHex, demoMode22, demoTrip, evalFormula, findPulls, parseTripBundle, pullPair,
  ScriptedDrive, sha256, ShiftLight, shiftLightVectors, SHIFT_LIGHT, validateFormula, bitsetDecode, bitsetEncode, canonicalJson, shiftPrompt, litSegments,
  channelExport, channelKey, parseChannelExport,
} from '../packages/telemetry-core/src';

const ROOT = path.join(__dirname, '..');
const demo = demoTrip();
const [A, B] = pullPair();

describe('sha256 + canonical JSON', () => {
  test('FIPS vectors and UTF-8', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256('a'.repeat(1000))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
    expect(sha256('°C ↑ 4TH')).toBe(require('crypto').createHash('sha256').update('°C ↑ 4TH', 'utf8').digest('hex'));
  });
  test('key order does not change the canonical form', () => {
    expect(canonicalJson({ b: 1, a: [1, { d: null, c: 2 }] })).toBe(canonicalJson({ a: [1, { c: 2, d: null }], b: 1 }));
  });
  test('bitsets round-trip', () => {
    const bits = Array.from({ length: 77 }, (_, i) => i % 3 === 0 || i === 76);
    expect(bitsetDecode(bitsetEncode(bits), 77)).toEqual(bits);
  });
});

describe('.zlink-trip bundles', () => {
  test('demo trip is deterministic (same checksum every run)', () => {
    expect(demoTrip().checksum.value).toBe(demo.checksum.value);
  });
  test('round-trip validates and gives the phone\'s numbers back exactly', () => {
    const r = parseTripBundle(JSON.stringify(demo));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const again = findPulls(bundleSamples(r.bundle), demo.car, 101.3, 24, null);
    expect(again).toEqual(demo.summary.pulls);
    expect((demo.summary.pulls as unknown[]).length).toBeGreaterThanOrEqual(3);
  });
  test('damage and partial sync are caught', () => {
    const j = JSON.parse(JSON.stringify(demo));
    j.columns.rpm[500] += 1;
    expect(parseTripBundle(JSON.stringify(j))).toMatchObject({ ok: false, error: expect.stringContaining('Checksum') });
    expect(parseTripBundle(JSON.stringify(demo).slice(0, 5000)).ok).toBe(false);
    j.columns.rpm.pop();
    expect(parseTripBundle(JSON.stringify(j))).toMatchObject({ ok: false, error: expect.stringContaining('Column rpm') });
    expect(parseTripBundle(JSON.stringify({ ...demo, schema: 99 }))).toMatchObject({ ok: false, error: expect.stringContaining('newer') });
  });
  test('true capture rates: fast PIDs 20 Hz, oil/coolant ~1 Hz, intake air ~5 Hz', () => {
    const hz = Object.fromEntries(demo.channels.map((c) => [c.key, c.hz]));
    expect(hz.rpm).toBe(20);
    expect(hz['v.oil']).toBeCloseTo(1, 0);
    expect(hz['v.iat']).toBeCloseTo(5, 0);
    expect(demo.channels.find((c) => c.key === 'v.oil')!.readings).toBe('recorded');
  });
  test('privacy: GPS, heart rate and Mode 22 stay out unless opted in', () => {
    const s = bundleSamples(demo);
    const b = buildTripBundle({ tripUuid: demo.tripUuid, revision: 2, exportedAt: 1, car: demo.car, trip: demo.trip, samples: s, summary: { ...demo.summary, shape: [[1, 2]], hrMax: 150 }, mode22: demo.mode22 });
    expect(b.privacy).toEqual({ gps: false, heartRate: false, mode22Raw: false });
    for (const k of ['lat', 'lon', 'alt', 'heading', 'v.hr']) expect(b.columns[k]).toBeUndefined();
    expect(b.summary.shape).toBeUndefined();
    expect(b.summary.hrMax).toBeUndefined();
    expect(b.mode22).toEqual([]);
    expect(demo.columns.lat).toBeDefined(); // the fixture opted in
  });
  test('revisions: newer wins, same revision with different content is a conflict', () => {
    const a = { revision: 2, checksum: { alg: 'sha256' as const, value: 'x' } };
    expect(compareRevisions(a, { ...a, revision: 3 })).toBe('newer');
    expect(compareRevisions(a, { ...a, revision: 1 })).toBe('older');
    expect(compareRevisions(a, a)).toBe('same');
    expect(compareRevisions(a, { ...a, checksum: { alg: 'sha256', value: 'y' } })).toBe('conflict');
  });
});

describe('A/B fixture pair (baseline vs lower IAT)', () => {
  const ab = (b: typeof A) => b.summary.pullAB as { gear: number; w3065: number | null; catRise: number | null; ambientC: number | null }[];
  test('same gear, same weather, enough pulls', () => {
    for (const b of [A, B]) { expect(ab(b).length).toBeGreaterThanOrEqual(3); expect(new Set(ab(b).map((p) => p.gear))).toEqual(new Set([3])); }
    expect(A.weather).toEqual(B.weather);
  });
  test('lower-IAT run: smaller charge-air rise and a quicker 3,000–6,500 window', () => {
    const avg = (v: number[]) => v.reduce((x, y) => x + y, 0) / v.length;
    expect(avg(ab(B).map((p) => p.catRise!))).toBeLessThan(avg(ab(A).map((p) => p.catRise!)) - 3);
    expect(avg(ab(B).map((p) => p.w3065!))).toBeLessThan(avg(ab(A).map((p) => p.w3065!)));
  });
});

describe('Mode 22 decoding', () => {
  const cap = demoMode22(0);
  test('correlator finds the known answer', () => {
    const c = correlateHex(cap);
    expect(c.find((x) => x.matches === 'coolant')?.formula).toBe('A-40');
    expect(c.find((x) => x.matches === 'rpm')?.formula).toBe('(C*256+D)/4');
  });
  test('residuals: right formula ≈ 0, wrong formula large', () => {
    expect(validateFormula(cap, 'A-40', 'coolant').rmse!).toBeLessThan(0.6);
    expect(validateFormula(cap, '(C*256+D)/4', 'rpm').rmse!).toBeLessThan(40); // the reference rpm is read 60 ms after the DID: a little timing skew
    expect(validateFormula(cap, '(C*256+D)/4', 'coolant').rmse!).toBeGreaterThan(100);
  });
  test('safe formula parser (no eval): precedence, hex, bit ops, rejects code', () => {
    const b = [0x7b, 0x10, 3, 4];
    expect(evalFormula('A-40', b)).toBe(83);
    expect(evalFormula('(A*256+B)/10', b)).toBeCloseTo(3150.4);
    expect(evalFormula('A&0x0F', b)).toBe(11);
    expect(evalFormula('(A<<8|B)/4', b)).toBe(7876);
    expect(evalFormula('-A+1', b)).toBe(-122);
    for (const bad of ['2A', 'A+', 'eval(1)', 'A;B', 'constructor', '']) expect(evalFormula(bad, b)).toBeNull();
  });
  test('Studio → phone channel hand-off round-trips and rejects bad input', () => {
    const chk = validateFormula(cap, 'A-40', 'coolant');
    const txt = channelExport({ key: channelKey('Coolant (DID)'), name: 'Coolant (DID)', header: '7E0', did: 0x1101, formula: 'A-40', unit: '°C' }, chk);
    const r = parseChannelExport(txt);
    expect(r.ok && r.channels[0]).toEqual({ key: 'c_coolant_did', name: 'Coolant (DID)', header: '7E0', did: 0x1101, formula: 'A-40', unit: '°C' });
    expect(r.ok && r.validated?.reference).toBe('coolant');
    expect(parseChannelExport('hello').ok).toBe(false);
    expect(parseChannelExport(txt.replace('A-40', 'eval(1)')).ok).toBe(false);
    expect(parseChannelExport(txt.replace('"7E0"', '"7E0;rm"')).ok).toBe(false);
    expect(parseChannelExport(txt.replace('"schema":1', '"schema":2')).ok).toBe(false);
  });
});

describe('shift light (phone strip + watch ring)', () => {
  const run = (d: ScriptedDrive, target: number) => {
    const sl = new ShiftLight();
    return d.samples.map((x) => sl.feed({ t: x.t, rpm: x.rpm, gear: x.gear, throttle: x.throttle, kph: x.speed, target, ageMs: 80 }));
  };
  test('clean launch on the light: approach → ready → shift → post, quality good, ↑ next gear', () => {
    const d = new ScriptedDrive({ dtMs: 50, oilStartC: 90 }); d.idle(2).launch(165, 3800, 6600);
    const o = run(d, 6600);
    const ev = o.map((x) => x.event).filter(Boolean);
    expect(ev.slice(0, 4)).toEqual(['ready', 'shift', 'post', 'ready']);
    expect(o.filter((x) => x.stage === 'approach').length).toBeGreaterThan(10);
    const logs = o.map((x) => x.log).filter(Boolean);
    expect(logs.map((l) => `${l!.from}${l!.to}`)).toEqual(['12', '23', '34']);
    expect(logs.every((l) => l!.quality === 'good' && !l!.overRev)).toBe(true);
    expect(shiftPrompt(o.find((x) => x.stage === 'shift')!.nextGear)).toBe('↑ 2ND');
    expect(o.some((x) => x.stage === 'ready' && x.secToShift != null)).toBe(true);
  });
  test('late shift past the light: over-rev, logged as late', () => {
    const d = new ScriptedDrive({ dtMs: 50, oilStartC: 90 }); d.idle(2).launch(125, 3800, 6860);
    const o = run(d, 6600);
    expect(o.some((x) => x.event === 'overRev')).toBe(true);
    const logs = o.map((x) => x.log).filter(Boolean);
    expect(logs.length).toBeGreaterThanOrEqual(2); // 1→2 and 2→3 are both graded (an over-rev keeps the light armed through the lift)
    expect(logs.every((l) => l!.quality === 'late' && l!.overRev)).toBe(true);
    expect(logs.every((l) => (l!.cueToLockMs ?? 0) > 300)).toBe(true); // timed from the first cue, not from the end of the over-rev
  });
  test('OVER-REV is 6,800 rpm for every target; past the shift point but under it stays SHIFT', () => {
    for (const target of [2850, 5650, 6600, 6700]) {
      const at = (rpm: number) => { const sl = new ShiftLight(); sl.feed({ t: 0, rpm: target - 50, gear: 3, throttle: 95, kph: 90, target, ageMs: 50 }); return sl.feed({ t: 50, rpm, gear: 3, throttle: 95, kph: 90, target, ageMs: 50 }).stage; };
      expect([target, at(6799), at(6800)]).toEqual([target, 'shift', 'overRev']);
    }
  });
  test('street targets never flash over-rev; stale signal hides seconds-to-shift', () => {
    const d = new ScriptedDrive({ dtMs: 50, oilStartC: 90 }); d.idle(2).upshifts(4, 4600, 70);
    expect(run(d, 4300).some((x) => x.stage === 'overRev')).toBe(false);
    const sl = new ShiftLight();
    const out = d.samples.map((x) => sl.feed({ t: x.t, rpm: x.rpm, gear: x.gear, throttle: x.throttle, kph: x.speed, target: 4300, ageMs: 900 }));
    expect(out.every((x) => x.secToShift == null)).toBe(true);
  });
  test('segments: 12 on the phone strip, 24 on the watch ring', () => {
    expect(litSegments(0.5, SHIFT_LIGHT.segmentsPhone)).toBe(6);
    expect(litSegments(1, SHIFT_LIGHT.segmentsWatch)).toBe(24);
  });
  test('shared vectors file is up to date (the watch JUnit suite runs the same lines)', () => {
    const file = path.join(ROOT, 'packages/telemetry-core/fixtures/shift-light-vectors.txt');
    const now = shiftLightVectors();
    if (process.env.UPDATE_VECTORS === '1' || !fs.existsSync(file)) fs.writeFileSync(file, now);
    expect(fs.readFileSync(file, 'utf8')).toBe(now);
    for (const st of ['approach', 'ready', 'shift', 'overRev', 'post']) expect(now).toContain(`|${st},`);
  });
});
