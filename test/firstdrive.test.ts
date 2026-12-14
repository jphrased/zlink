import { describe, expect, test } from '@jest/globals';
/**
 * Fixes from the first real RZ34 drive (2026-12-13, OBDLink MX+): pedal scaling, intake temp on PID 68,
 * timing-based knock guess vs transients, GPS slip at low speed, engine-off NO DATA, throttle "spikes",
 * the reported loop rate and the medium polling tier.
 */
import { analyzeChannels, buildDiagnostics, DiagRecorder, diagnosticsMarkdown } from '../packages/telemetry-core/src/diagnostics';
import type { Sample } from '../packages/telemetry-core/src/types';
import { KnockGuard, PedalScale, wheelSlip } from '../src/telemetry/derived';
import { PIDS } from '../src/obd/pids';

const T0 = 1_797_206_116_000;
function smp(i: number, o: Partial<Sample> = {}, v: Record<string, number> = {}, fresh?: string[]): Sample {
  return { t: T0 + i * 190, lat: null, lon: null, alt: null, heading: null, speed: 50, rpm: 2500, throttle: 20, boost: -40, gear: 4, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: { rpm: 2500, speed: 50, ...v }, fresh: fresh ?? ['rpm', 'speed', 'throttle'], ...o } as Sample;
}

describe('pedal scaling (PID 49 is 12.9% at rest, 91% floored on the RZ34)', () => {
  test('rest reads 0, floored reads 100', () => {
    const p = new PedalScale();
    expect(p.feed(12.9)).toBe(0);
    expect(p.feed(91)).toBe(100);
    expect(p.feed(12.9)).toBe(0);
    expect(p.feed(51.95)).toBeCloseTo(50, 0);
  });
  test('before the first full press it assumes an 85% floor, so part throttle is not WOT', () => {
    const p = new PedalScale();
    p.feed(12.9);
    expect(p.feed(40)).toBeLessThan(40);
    expect(p.feed(40)).toBeGreaterThan(30);
  });
});

describe('intake temp sensors on PID 68', () => {
  test('sensor 1 and sensor 2 both decode from one reply', () => {
    const d = PIDS.find((x) => x.pid === 0x68)!;
    const b = [0x03, 0x45, 0x4b, 0, 0, 0, 0, 0, 0];
    expect(d.decode(b)).toBe(29);
    expect(d.extra!(b)).toEqual({ iatSensor2: 35 });
    expect(d.extra!([0x01, 0x45, 0x4b, 0, 0, 0, 0])).toEqual({});
  });
  test('actual torque is polled on the medium tier, so the fast batch fits one request', () => {
    expect(PIDS.find((x) => x.key === 'torqueActual')!.rate).toBe('medium');
    // what the RZ34 answers on the fast tier (it has no MAF PID 10) fits one 6-PID batch
    expect(PIDS.filter((x) => x.rate === 'fast' && x.pid !== 0x10).length).toBeLessThanOrEqual(6);
  });
});

describe('knock guess ignores the ECU pulling timing on purpose', () => {
  const feedSteady = (g: KnockGuard, n: number, timing: number, throttle = 50) => { let r = 0; for (let i = 0; i < n; i++) r = g.feed(smp(i, { rpm: 3500, boost: 60, throttle, gear: 4 }, { timing, load: 80 })); return r; };
  test('tip-in: timing drop while the pedal moves is not knock', () => {
    const g = new KnockGuard();
    feedSteady(g, 10, 20, 30);
    let r = 0;
    for (let i = 0; i < 5; i++) r = g.feed(smp(10 + i, { rpm: 3500, boost: 60, throttle: 45 + i * 15, gear: 4 }, { timing: 6, load: 80 }));
    expect(r).toBeLessThan(2);
  });
  test('negative timing (torque cut) is not knock', () => {
    const g = new KnockGuard();
    feedSteady(g, 10, 20);
    expect(feedSteady(g, 3, -13)).toBeLessThan(2);
  });
  test('a drop at steady throttle in a steady gear still shows', () => {
    const g = new KnockGuard();
    feedSteady(g, 20, 20);
    expect(feedSteady(g, 3, 14)).toBeGreaterThanOrEqual(2);
  });
});

describe('GPS slip only above 30 km/h', () => {
  test('launch speeds give no GPS slip', () => {
    expect(wheelSlip({}, 20, 12, 'rear')).toBeNull();
    expect(wheelSlip({}, 60, 58, 'rear')).toBeCloseTo(3.4, 1);
  });
  test('real wheel speeds still work at launch', () => {
    expect(wheelSlip({ ws_rl: 24, ws_rr: 24, ws_fl: 20, ws_fr: 20 }, 22, null)).toBeCloseTo(20, 5);
  });
});

describe('black box after the first drive', () => {
  test('NO DATA with the engine off is not counted as a failure', () => {
    const r = new DiagRecorder(() => T0);
    r.command('010C', '410C0A5A', false, T0);
    r.engineOff = true;
    for (let i = 0; i < 20; i++) r.command('010C', 'NO DATA', false, T0 + i);
    r.engineOff = false;
    r.command('010C', 'NO DATA', false, T0 + 100);
    const s = r.slice(T0, null, T0);
    expect(s.commands.find((c) => c.cmd === '010C')!.noData).toBe(1);
  });
  test('throttle / pedal blips (rev-match) are not reported as spikes; rpm glitches still are', () => {
    const s: Sample[] = [];
    for (let i = 0; i < 30; i++) {
      const blip = i === 15;
      s.push(smp(i, { rpm: i === 20 ? 6000 : 2000 }, { rpm: i === 20 ? 6000 : 2000, throttle: blip ? 81.6 : 13, pedal: 13 }, ['rpm', 'speed', 'throttle', 'pedal']));
    }
    const ch = analyzeChannels(s);
    expect(ch.find((c) => c.key === 'throttle')!.spikes).toHaveLength(0);
    expect(ch.find((c) => c.key === 'rpm')!.spikes).toHaveLength(1);
  });
  test('derived channels (slip, knock guess) are not listed as "never read"', () => {
    const s = Array.from({ length: 30 }, (_, i) => smp(i, {}, { slip: 1, knockEst: 1 }));
    expect(analyzeChannels(s).map((c) => c.key)).not.toContain('slip');
    expect(analyzeChannels(s).map((c) => c.key)).not.toContain('knockEst');
  });
  test('report shows the trip average loop rate, not the last (post key-off) reading', () => {
    const s = Array.from({ length: 300 }, (_, i) => smp(i));
    const r = new DiagRecorder(() => T0);
    r.pollHz = 2.4;
    const md = diagnosticsMarkdown(buildDiagnostics(r.slice(T0, T0 + 57_000, T0), s));
    expect(md).toMatch(/Fast loop rate:\*\* 5\.\d Hz average over the trip \(last measured 2\.4 Hz\)/);
  });
});
