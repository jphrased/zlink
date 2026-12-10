import { describe, expect, test } from '@jest/globals';
/** v0.8 Data and Trips: Verify Sensors gating, live tiles, trip filters, voltage baselines, readiness timeline, Mode 22 capture + decode. */
import { referenceDrive } from '../src/telemetry/simScript';
import { verdict, verifiedSet, VERIFY_ITEMS } from '../src/telemetry/sensorVerify';
import { liveAlerts, AlertInput } from '../src/telemetry/alerts';
import { settings } from '../src/telemetry/settings';
import { filterTrips, fmtAge } from '../src/telemetry/tripFilter';
import { demoteTile, promoteTile, BUILTIN_TILES } from '../src/telemetry/liveTiles';
import { decodeReadiness, readinessChanges, readinessWorthLogging } from '../src/obd/readiness';
import { crankMinimum } from '../src/db/trips';
import { buildProfile, tripBaseline } from '../src/telemetry/baseline';
import { captureHex } from '../src/obd/hexCapture';
import { correlateHex } from '../src/ai/raceEngineer';
import { addReadiness, addSensorCheck, listReadiness, listSensorChecks } from '../src/db/garage';

const S = referenceDrive().samples;
const item = (k: string) => VERIFY_ITEMS.find((x) => x.key === k)!;

describe('Verify Sensors', () => {
  test('match within tolerance (absolute or percent, whichever is larger)', () => {
    expect(verdict(item('voltage'), 14.1, 14.3)).toBe('match');
    expect(verdict(item('voltage'), 13.6, 14.3)).toBe('off');
    expect(verdict(item('oilPress'), 76, 70)).toBe('match'); // 10 % of 70 = 7
    expect(verdict(item('oilPress'), 90, 70)).toBe('off');
    expect(verdict(item('boost'), null, 10)).toBeNull();
  });
  test('only the latest check per channel counts', () => {
    const set = verifiedSet([
      { at: 1, channel: 'oilPress', verdict: 'off' }, { at: 2, channel: 'oilPress', verdict: 'match' },
      { at: 3, channel: 'boost', verdict: 'match' }, { at: 4, channel: 'boost', verdict: 'off' },
    ]);
    expect([...set]).toEqual(['oilPress']);
  });
  test('Pressure Response Watchdog alert stays off until oil pressure is verified', () => {
    const i: AlertInput = { v: S[0].v, rpm: 4000, speed: 50, warmupSec: null, cooldownSec: 0, knockRetard: 0, soak: null, opc: { t: S[0].t, kind: 'low', kPa: 150, rpm: 4000, ms: 0 } as any, reconnecting: false, now: S[0].t };
    expect(liveAlerts({ ...i, verified: [] }, settings(), 'imperial').some((a) => a.id === 'opc')).toBe(false);
    expect(liveAlerts({ ...i, verified: ['oilPress'] }, settings(), 'imperial').some((a) => a.id === 'opc')).toBe(true);
    expect(liveAlerts(i, settings(), 'imperial').some((a) => a.id === 'opc')).toBe(true); // simulator: not gated
  });
  test('checks persist', async () => {
    await addSensorCheck({ at: 10, channel: 'voltage', zlinkValue: 14.2, gaugeValue: 14.3, unit: 'V', source: 'obd', verdict: 'match', note: null });
    const l = await listSensorChecks();
    expect(l[0]).toMatchObject({ channel: 'voltage', verdict: 'match', gaugeValue: 14.3 });
  });
});

describe('Promote to Live tile', () => {
  test('promoting replaces the least important built-in, demoting brings it back', () => {
    const a = promoteTile([...BUILTIN_TILES], 'oilPress');
    expect(a).toHaveLength(6);
    expect(a).not.toContain('push');
    expect(a[5]).toBe('oilPress');
    const b = promoteTile(a, 'wgdc');
    expect(b).not.toContain('timing');
    expect(promoteTile(b, 'wgdc')).toEqual(b);
    const c = demoteTile(demoteTile(b, 'wgdc'), 'oilPress');
    expect(c).toEqual([...BUILTIN_TILES]);
  });
  test('last-good age text', () => {
    expect(fmtAge(4200)).toBe('4 s ago');
    expect(fmtAge(185000)).toBe('3 min ago');
    expect(fmtAge(null)).toBe('');
  });
});

describe('Trips filter pills', () => {
  const trips = [
    { id: 1, startedAt: 100, source: 'obd', runs: [] },
    { id: 2, startedAt: 200, source: 'phone', runs: [{}] },
    { id: 3, startedAt: 300, source: 'watch', runs: [] },
    { id: 4, startedAt: 400, source: 'obd', runs: [{}] },
  ];
  test('each pill', () => {
    const ids = (f: any, mods: any[] = []) => filterTrips(trips, f, mods).map((t) => t.id);
    expect(ids('all')).toEqual([1, 2, 3, 4]);
    expect(ids('obd')).toEqual([1, 4]);
    expect(ids('drag')).toEqual([2, 4]);
    expect(ids('watch')).toEqual([3]);
    expect(ids('sinceMod', [{ at: 250, kind: 'mod' }, { at: 350, kind: 'fuel' }])).toEqual([3, 4]);
    expect(ids('sinceMod', [])).toEqual([1, 2, 3, 4]);
  });
});

describe('split voltage baselines', () => {
  const crank = (first: number) => S.slice(0, 40).map((x, i) => ({ ...x, rpm: i < 5 ? first : 750, v: { ...x.v, voltage: i === 4 ? 10.4 : i < 4 ? 12.5 : 14.2 } }));
  test('crank minimum is the dip at start; blank when the adapter connected after the engine started', () => {
    expect(crankMinimum(crank(0))).toBe(10.4);
    expect(crankMinimum(crank(800))).toBeNull();
    expect(crankMinimum(S.slice(0, 10).map((x) => ({ ...x, rpm: 0 })))).toBeNull(); // never started
  });
  test('resting, crank and charging land in the trip baseline and the profile', () => {
    const b = tripBaseline(S, { restingV: 12.61, crankMinV: 10.4 });
    expect(b.restingV).toBe(12.61);
    expect(b.crankMinV).toBe(10.4);
    const trips = [1, 2, 3, 4, 5].map((id) => ({ id, startedAt: id, source: 'obd', short: false, baseline: { ...b, crankMinV: id === 3 ? null : b.crankMinV } }));
    const p = buildProfile(trips, []);
    expect(p.metrics.find((m) => m.key === 'restingV')?.n).toBe(5);
    expect(p.metrics.find((m) => m.key === 'crankMinV')?.n).toBe(4);
  });
});

describe('emissions readiness timeline', () => {
  const incomplete = decodeReadiness([0x00, 0x07, 0xe5, 0x21], 1000)!;
  const done = decodeReadiness([0x00, 0x07, 0xe5, 0x00], 2000)!;
  test('changes per monitor, oldest first', () => {
    const ch = readinessChanges([done, incomplete].map((r) => ({ at: r.at, monitors: r.monitors })));
    const later = ch.filter((c) => c.from != null);
    expect(later.map((c) => c.id).sort()).toEqual(['catalyst', 'o2']);
    expect(later.every((c) => c.from === 'incomplete' && c.to === 'complete')).toBe(true);
  });
  test('logs only when something changed', () => {
    expect(readinessWorthLogging(null, incomplete)).toBe(true);
    expect(readinessWorthLogging({ ...incomplete, at: 1000 }, { ...incomplete, at: 5000 })).toBe(false);
    expect(readinessWorthLogging({ ...incomplete, at: 1000 }, done)).toBe(true);
    expect(readinessWorthLogging({ ...incomplete, at: 1000 }, { ...incomplete, mil: true, at: 1500 })).toBe(true);
  });
  test('rows persist with notes', async () => {
    await addReadiness({ at: 1000, tripId: null, mil: false, dtcCount: 0, monitors: incomplete.monitors.map((m) => ({ id: m.id, state: m.state })), note: 'after battery swap' });
    const l = await listReadiness();
    expect(l[0].note).toBe('after battery swap');
    expect(l[0].monitors.find((m) => m.id === 'catalyst')?.state).toBe('incomplete');
  });
});

describe('Mode 22 capture feeds the decoder', () => {
  test('a DID that carries rpm/4 is found with a standard scaling', async () => {
    let t = 0;
    let i = 0;
    const rpmAt = () => 900 + 2500 * Math.abs(Math.sin(t / 900)); // a function of time, like a real engine
    const elm = {
      async query22() { i++; const r = Math.round(rpmAt() * 4); return [0x12, r >> 8, r & 255]; },
      async read(def: any) { return def.key === 'rpm' ? rpmAt() : def.key === 'coolant' ? 88 : 0; },
      async engineHeader() {},
    };
    const cap = await captureHex(elm, '7E0', 0x1234, 6000, undefined, () => (t += 50));
    expect(cap.frames.length).toBeGreaterThan(20);
    const c = correlateHex(cap);
    const hit = c.find((x) => x.matches === 'rpm')!;
    expect(hit.bytes).toBe('B,C');
    expect(hit.formula).toBe('(B*256+C)/4');
  });
});
