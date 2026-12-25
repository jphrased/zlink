import { describe, expect, test } from '@jest/globals';
import fs from 'fs';
import { SpeedAcceleration, safeFallbackG, plausibleCarG } from '../src/telemetry/gForce';
import { AutoMode } from '../packages/telemetry-core/src/autoMode';
import { sampleIndexAt } from '../src/telemetry/lastDrive';
import { watchLink } from '../src/wear/watchLink';

describe('hardware QA regressions', () => {
  test('speed-derived G uses the PID read time, not a cached emit timestamp', () => {
    const a = new SpeedAcceleration();
    expect(a.read(50, 1000, 1000)).toBe(0);
    expect(a.read(50, 1000, 1200)).toBe(0);
    const g = a.read(53.6, 1500, 1500);
    expect(g).toBeCloseTo((1 / 0.5 / 9.81) * 0.3, 5);
    expect(a.read(53.6, 1500, 1600)).toBe(g);
    expect(a.read(100, 1501, 1501)).toBe(0); // impossible speed jump
    expect(a.read(100, 1501, 4000)).toBe(0); // stale
    expect(a.read(100, 4500, 4500)).toBe(0); // new baseline after gap
  });
  test('invalid yaw or combined G does not become a 4.99 g vehicle reading', () => {
    expect(safeFallbackG(4.99, 0.3)).toEqual({ gLat: 0, gLon: 0.3 });
    expect(safeFallbackG(1.8, 1.8)).toEqual({ gLat: 0, gLon: 1.8 });
    expect(safeFallbackG(0.4, 0.3)).toEqual({ gLat: 0.4, gLon: 0.3 });
    expect(plausibleCarG(4.99)).toBe(false);
    expect(plausibleCarG(NaN)).toBe(false);
  });
  test('braking 53 to 21 mph over 5 s reads as 0.29 g for as long as it lasts, never from the acceleration sensor', () => {
    const a = new SpeedAcceleration(), out: number[] = [];
    for (let t = 0; t <= 5000; t += 150) out.push(a.read(85.3 - (51.5 * t) / 5000, t + 1000, t + 1000));
    expect(out[out.length - 1]).toBeCloseTo(-0.29, 2);
    expect(Math.max(...out.slice(12))).toBeLessThan(-0.27);
    // the phone's own acceleration reading fades within a second or two of steady braking
    const engine = fs.readFileSync('src/telemetry/engine.ts', 'utf8');
    expect(engine).not.toMatch(/this\.imu\.g(Lat|Lon)/);
  });
  test('a recording gap cannot complete a sustained auto-mode push', () => {
    const auto = new AutoMode();
    const input = { kph: 60, throttle: 95, boostKpa: 0, coolC: 90, oilC: 90, armed: false };
    for (let t = 0; t <= 12_000; t += 500) auto.feed({ ...input, throttle: 20, t }); // warm
    expect(auto.feed({ ...input, t: 12_500 }).eff).toBe('daily');
    expect(auto.feed({ ...input, t: 32_000 }).eff).toBe('daily');
    expect(auto.feed({ ...input, t: 32_500 }).eff).toBe('daily');
    expect(auto.feed({ ...input, t: 33_000 }).eff).toBe('backroad');
  });
  test('Last Drive never jumps an event across a recording hole', () => {
    const times = [1000, 1100, 10_000, 32_000, 32_100];
    expect(sampleIndexAt(times, 15_000)).toBeNull();
    expect(sampleIndexAt(times, 10_000)).toBe(2);
    expect(sampleIndexAt(times, 32_050)).toBe(4);
  });
  test('quiet watch is standby while parked but lost during active drive', () => {
    const i = { enabled: true, native: true, paired: true, now: 60_000, lastHeard: 1000 };
    expect(watchLink({ ...i, activeSession: false }).label).toBe('WATCH STANDBY');
    expect(watchLink({ ...i, activeSession: true }).kind).toBe('lost');
    expect(watchLink({ ...i, lastHeard: 59_000, activeSession: false }).kind).toBe('connected');
  });
});
