import { describe, expect, test } from '@jest/globals';
/**
 * Coach tab + cue delivery: what the phone shows for each shift-light stage, stale rpm handling,
 * play-once cue gate (shared with the watch's Kotlin CueGate) and the wrist-vs-ratio gear cross-check.
 */
import * as fs from 'fs';
import * as path from 'path';
import { coachView, CoachIn, CueGate, rpmFresh } from '../packages/telemetry-core/src/coach';
import { WristGearCheck } from '../packages/telemetry-core/src/wristGear';
import { AGREE_POST_MS, AGREE_PRE_MS, WristAgreement } from '../packages/telemetry-core/src/wristAgreement';
import { parseShifterProfile } from '../packages/telemetry-core/src/shifterProfile';
import T from '../packages/telemetry-core/shared/shift-light.json';

const base = (p: Partial<CoachIn> = {}, sl: Partial<CoachIn['sl']> = {}): CoachIn => ({
  live: true, noRpm: false, rpmAgeMs: 100, rpm: 5000, gear: 3,
  sl: { stage: 'off', rpmToShift: null, secToShift: null, nextGear: 4, quality: null, target: 6400, ...sl }, ...p,
});

describe('coachView', () => {
  test('not connected / phone-only', () => {
    expect(coachView(base({ live: false })).state).toBe('idle');
    expect(coachView(base({ noRpm: true }))).toMatchObject({ state: 'lost', action: 'NO RPM' });
  });
  test('stale rpm → dark "RPM SIGNAL LOST" whatever the shift light says', () => {
    const v = coachView(base({ rpmAgeMs: T.staleMs + 1 }, { stage: 'shift' }));
    expect(v).toMatchObject({ state: 'lost', action: 'RPM SIGNAL LOST', gear: '3' });
    expect(coachView(base({ rpmAgeMs: null })).state).toBe('lost');
  });
  test('get ready shows rpm to go', () => {
    expect(coachView(base({}, { stage: 'ready', rpmToShift: 300 }))).toMatchObject({ state: 'ready', action: '300 RPM TO SHIFT' });
  });
  test('seconds to shift only when the core gave one (steady fresh climb)', () => {
    expect(coachView(base({}, { stage: 'ready', rpmToShift: 300 })).detail).toBe('NEXT 4TH');
    expect(coachView(base({}, { stage: 'ready', rpmToShift: 300, secToShift: 0.4 })).detail).toBe('≈ 0.4 s');
  });
  test('shift now names the next gear; over-rev is its own state', () => {
    expect(coachView(base({}, { stage: 'shift' }))).toMatchObject({ state: 'shift', action: '↑ 4TH' });
    expect(coachView(base({}, { stage: 'overRev' })).state).toBe('overRev');
  });
  test('neutral shows N; cruise shows the target', () => {
    expect(coachView(base({ gear: null })).gear).toBe('N');
    expect(coachView(base()).action).toBe('SHIFT AT 6,400');
  });
  test('rpmFresh uses the shared staleMs', () => {
    expect(rpmFresh(T.staleMs)).toBe(true);
    expect(rpmFresh(T.staleMs + 1)).toBe(false);
  });
});

describe('CueGate (play each shift cue once)', () => {
  test('duplicates and out-of-order cues are dropped', () => {
    const g = new CueGate();
    expect(g.admit({ sid: 'a', seq: 1, t: 1000 }, 1000)).toBe(true);
    expect(g.admit({ sid: 'a', seq: 1, t: 1000 }, 1010)).toBe(false);
    expect(g.lastDrop).toBe('dup');
    expect(g.admit({ sid: 'a', seq: 0, t: 990 }, 1020)).toBe(false);
    expect(g.admit({ sid: 'a', seq: 2, t: 1100 }, 1100)).toBe(true);
  });
  test('cues queued across a reconnect (older than cueMaxAgeMs) are dropped', () => {
    const g = new CueGate();
    expect(g.admit({ sid: 'a', seq: 5, t: 0 }, T.cueMaxAgeMs + 1)).toBe(false);
    expect(g.lastDrop).toBe('stale');
    expect(g.admit({ sid: 'a', seq: 6, t: 10_000 }, 10_100)).toBe(true);
  });
  test('a new phone session starts counting again', () => {
    const g = new CueGate();
    g.admit({ sid: 'a', seq: 40, t: 0 }, 0);
    expect(g.admit({ sid: 'b', seq: 0, t: 10 }, 10)).toBe(true);
  });
  test('watch Kotlin CueGate mirrors the rules and reads the same max age', () => {
    const kt = fs.readFileSync(path.join(__dirname, '../wear/app/src/main/java/com/jay/zlink/wear/CueGate.kt'), 'utf8');
    expect(kt).toMatch(/seq <= last\) \{ lastDrop = "dup"; return false \}/);
    expect(kt).toMatch(/now - t > maxAgeMs\) \{ lastDrop = "stale"; return false \}/);
    expect(kt).toContain('ShiftLightConfig.CUE_MAX_AGE_MS');
    const core = fs.readFileSync(path.join(__dirname, '../wear/app/src/main/java/com/jay/zlink/wear/ShiftLightCore.kt'), 'utf8');
    expect(core).toContain(`CUE_MAX_AGE_MS = ${T.cueMaxAgeMs}L`);
    expect(core).toContain(`STALE_MS = ${T.staleMs}L`);
  });
});

describe('WristGearCheck (wrist is a candidate only: gear shown comes from the car)', () => {
  const run = (w: WristGearCheck, seq: [number, number | null][]) => seq.map(([t, g]) => w.filter(g, t));
  test('uncalibrated: ratio gear passes straight through, nothing recorded', () => {
    const w = new WristGearCheck();
    expect(run(w, [[0, 2], [200, 3]])).toEqual([2, 3]);
    w.wristThrow(300, '3');
    expect(w.agreement.records.map((r) => r.kind)).toEqual(['unverified']);
  });
  test('calibrated: the ratio gear is never held or changed by the wrist', () => {
    const w = new WristGearCheck(); w.calibrated = true;
    w.filter(3, 0); w.wristThrow(50, '5');
    expect(run(w, [[100, 4], [200, 4], [5000, 4]])).toEqual([4, 4, 4]);
    expect(w.stats.disagree).toBe(1);
    expect(w.last).toBe('disagree');
    expect(w.filter(null, 6000)).toBe(null);
  });
  test('agreement, missed and false positives are recorded for the post-drive review', () => {
    const w = new WristGearCheck(); w.calibrated = true;
    w.filter(2, 0); w.wristThrow(150, '3'); w.filter(3, 200);
    w.filter(4, 6000); // no throw
    w.wristThrow(12000, null); // steering
    w.agreement.finish(20000);
    expect(w.agreement.records.map((r) => r.kind)).toEqual(['agree', 'missed', 'falsePositive']);
    expect(w.agreement.summary()).toContain('1 agree');
  });
});

describe('WristAgreement shared vectors (TS == watch Kotlin)', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, '../packages/telemetry-core/shared/wrist-agreement-vectors.json'), 'utf8'));
  test('windows match the module', () => {
    expect(doc.config).toEqual({ preMs: AGREE_PRE_MS, postMs: AGREE_POST_MS });
  });
  test.each(doc.cases.map((c: any) => [c.name, c]))('%s', (_n, c: any) => {
    const a = new WristAgreement();
    for (const e of c.events) {
      if (e[0] === 'gear') a.gear(e[1], e[2]);
      else if (e[0] === 'throw') a.wristThrow(e[1], e[2], e[3]);
      else if (e[0] === 'invalidate') a.invalidate(e[1]);
      else a.finish(e[1]);
    }
    expect(a.records).toEqual(c.expect);
    expect(a.stats).toEqual(c.stats);
  });
  test('Kotlin mirror uses the same windows', () => {
    const kt = fs.readFileSync(path.join(__dirname, '../wear/app/src/main/java/com/jay/zlink/wear/WristAgreement.kt'), 'utf8');
    expect(kt).toContain(`const val PRE_MS = ${AGREE_PRE_MS}L`);
    expect(kt).toContain(`const val POST_MS = ${AGREE_POST_MS}L`);
  });
});

describe('Shifter profile schema 2 (watch Calibrate Shifter)', () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '../packages/telemetry-core/fixtures/shifter-profile-v2.json'), 'utf8'));
  test('the watch-written sample parses', () => {
    const p = parseShifterProfile(fixture)!;
    expect(p).not.toBeNull();
    expect(p.schema).toBe(2);
    expect(Object.keys(p.gears).sort()).toEqual(['1', '2', '3', '4', '5', '6', 'R']);
    expect(p.car).toBe('2025 Nissan Z Performance 6MT');
    for (const g of Object.values(p.gears)) expect(g.passes).toHaveLength(2);
  });
  test('older saves and incomplete profiles are rejected', () => {
    expect(parseShifterProfile({ '1': [1, 0, 0, 0] })).toBeNull();
    const { gears, ...rest } = fixture;
    const { 6: _six, ...five } = gears;
    expect(parseShifterProfile({ ...rest, gears: five })).toBeNull();
    expect(parseShifterProfile({ ...fixture, schema: 1 })).toBeNull();
  });
});
