import { describe, expect, test } from '@jest/globals';
/** v0.8 Live and Drag: alert kinds, S-Mode override and low-speed cutoff, automatic cool-down, pre-flight, labeled pulls, readiness. */
import { pullSession, referenceDrive } from '../src/telemetry/simScript';
import { liveAlerts, AlertInput } from '../src/telemetry/alerts';
import { settings } from '../src/telemetry/settings';
import { ShiftTracker } from '../src/telemetry/derived';
import { CooldownTracker, COOLDOWN_OIL_C } from '../src/telemetry/cooldown';
import { dragPreflight, factoryLaunchControl } from '../src/telemetry/dragPreflight';
import { labeledToPull, pullMetrics } from '../src/telemetry/abtest';
import { decodeReadiness, readyForInspection } from '../src/obd/readiness';
import { summarize } from '../src/db/trips';
import { WatchAlerts, toCoachFrame } from '../src/wear/watchCoach';

const drive = referenceDrive();
const S = drive.samples;
const input = (i: number, extra: Partial<AlertInput> = {}): AlertInput => ({ v: S[i].v, rpm: S[i].rpm, speed: S[i].speed, warmupSec: null, cooldownSec: 0, knockRetard: 0, soak: null, opc: null, reconnecting: false, now: S[i].t, ...extra });

describe('honest alert labels', () => {
  test('warm-up is a ZLink advisory (4,000 rpm is the break-in rule, not a cold-start rule)', () => {
    const a = liveAlerts(input(0), settings(), 'imperial').find((x) => x.id === 'oilCold')!;
    expect(a.kind).toBe('advisory');
    expect(a.text).toMatch(/^Warm-up advisory/);
  });
  test('measured limits, factory check-engine light, and the renamed Pressure Response Watchdog', () => {
    const hot = { ...S[0].v, oil: 140, coolant: 115 };
    const out = liveAlerts(input(0, { v: hot, mil: true, dtcCount: 2, opc: { t: S[0].t, kind: 'low', kPa: 150, rpm: 4000, ms: 0 } as any }), settings(), 'imperial');
    const by = Object.fromEntries(out.map((x) => [x.id, x]));
    expect(by.mil.kind).toBe('factory');
    expect(by.mil.text).toContain('2 codes');
    expect(by.oilHot.kind).toBe('measured');
    expect(by.coolHot.kind).toBe('measured');
    expect(by.opc.text).toMatch(/^Pressure Response Watchdog/);
    expect(out.map((x) => x.text).join(' ')).not.toMatch(/OPC/);
    expect(out[0].level).toBe('crit');
  });
});

describe('S-Mode override and low-speed blip cutoff', () => {
  const braking = (speed: number) => ({ ...S[0], t: 1, speed, rpm: 2500, gear: 4, gLon: -0.4, throttle: 0, v: {} as Record<string, number> });
  test('no blip target at or below 15 mph; one above it', () => {
    const tr = new ShiftTracker();
    tr.feed(braking(20), settings(), 'daily');
    expect(tr.hud.revMatch).toBeNull();
    expect(tr.hud.belowBlipSpeed).toBe(true);
    tr.feed({ ...braking(60), t: 2 }, settings(), 'daily');
    expect(tr.hud.revMatch?.gear).toBe(3);
  });
  test('forced ON hides blip targets, forced OFF shows them even if the car code says on', () => {
    const tr = new ShiftTracker();
    tr.feed(braking(60), { ...settings(), smodeOverride: 'on' }, 'daily');
    expect(tr.hud).toMatchObject({ revMatch: null, smode: true, smodeSrc: 'override' });
    tr.feed({ ...braking(60), t: 2, v: { smode: 1 } }, { ...settings(), smodeOverride: 'off' }, 'daily');
    expect(tr.hud.revMatch).not.toBeNull();
  });
  test('replay labels downshifts from the car code only (never the override)', () => {
    const t = summarize(1, S, 'daily');
    expect(t.shifts!.length).toBeGreaterThan(5);
    expect(t.shifts!.every((x) => x.assist === 'unknown')).toBe(true); // no S-Mode code in the sim
  });
});

describe('automatic turbo cool-down', () => {
  test('starts at a stop after sustained boost, counts down idling, cancels when you drive off', () => {
    const c = new CooldownTracker();
    let t = 0;
    const f = (kph: number, rpm: number, boost: number, oil = 95) => c.feed({ t: (t += 200), kph, rpm, boostKpa: boost, oilC: oil });
    for (let i = 0; i < 100; i++) f(80, 5000, 80); // 20 s on boost
    for (let i = 0; i < 20; i++) f(30, 2000, 0);
    let st = f(0, 750, 0);
    for (let i = 0; i < 15 && !st.active; i++) st = f(0, 750, 0);
    expect(st.active).toBe(true);
    expect(st.totalSec).toBeGreaterThanOrEqual(45);
    const left = st.leftSec;
    for (let i = 0; i < 25; i++) st = f(0, 750, 0);
    expect(st.leftSec).toBeLessThan(left);
    st = f(10, 1500, 0);
    expect(st.active).toBe(false);
  });
  test('hot oil alone (above 225 °F) starts a 90 s countdown; a gentle drive does not', () => {
    const run = (oil: number, boost: number) => {
      const c = new CooldownTracker(); let t = 0, started = 0;
      for (let i = 0; i < 100; i++) c.feed({ t: (t += 200), kph: 60, rpm: 2500, boostKpa: boost, oilC: oil });
      for (let i = 0; i < 30; i++) { const s = c.feed({ t: (t += 200), kph: 0, rpm: 700, boostKpa: 0, oilC: oil }); if (s.started) started = s.totalSec; }
      return started;
    };
    expect(run(COOLDOWN_OIL_C + 2, 0)).toBe(90);
    expect(run(95, 10)).toBe(0);
  });
  test('the watch gets the same prompt from the same rule', () => {
    const w = new WatchAlerts(); let t = 0, sec: number | null = null;
    for (let i = 0; i < 100; i++) w.feed(toCoachFrame({ t: (t += 200), rpm: 5000, speed: 90, throttle: 90, boost: 90, gear: 3, v: { oil: 100 } }, 0, 0));
    for (let i = 0; i < 30; i++) { const o = w.feed(toCoachFrame({ t: (t += 200), rpm: 750, speed: 0, throttle: 0, boost: 0, gear: null, v: { oil: 100 } }, 0, 0)); sec ??= o.cooldownSec; }
    expect(sec).toBeGreaterThanOrEqual(45);
  });
});

describe('Drag pre-flight and launch control', () => {
  const T = (c: number) => `${Math.round(c * 1.8 + 32)}°F`;
  test('oil ≥ 175 °F, wheel straight, slope within ±1 %', () => {
    expect(dragPreflight({ oilC: 85, steerDeg: 2, slopePct: 0.4 }, T).ready).toBe(true);
    const cold = dragPreflight({ oilC: 60, steerDeg: null, slopePct: 2.5 }, T);
    expect(cold.ready).toBe(false);
    expect(cold.checks.map((c) => c.state)).toEqual(['fail', 'unknown', 'fail']);
  });
  test('factory 6MT launch control is never inferred', () => {
    expect(factoryLaunchControl('MT', null)).toBe('unknown');
    expect(factoryLaunchControl('MT', 1)).toBe('active');
    expect(factoryLaunchControl('AT', 1)).toBe('n/a');
  });
});

describe('labeled pulls feed Setup A/B', () => {
  test('a saved time window becomes a measurable pull', () => {
    const s = pullSession().samples;
    const a = s.findIndex((x) => x.throttle > 95 && x.rpm > 3000);
    let b = a; while (b < s.length - 1 && s[b + 1].throttle > 95) b++;
    const p = labeledToPull(s, s[a].t, s[b].t)!;
    expect(p.gear).toBe(3);
    const m = pullMetrics(1, s, p, 20);
    expect(m.w3065 ?? m.w4065).not.toBeNull();
  });
});

describe('emissions readiness (Mode 01 PID 01)', () => {
  test('decodes MIL, code count and each monitor', () => {
    // MIL on + 2 codes; misfire/fuel/components supported, components incomplete; catalyst+evap+O2+heater supported, evap incomplete
    const r = decodeReadiness([0x82, 0x47, 0x65, 0x04])!;
    expect(r.mil).toBe(true);
    expect(r.dtcCount).toBe(2);
    const st = Object.fromEntries(r.monitors.map((m) => [m.id, m.state]));
    expect(st).toMatchObject({ misfire: 'complete', fuel: 'complete', components: 'incomplete', catalyst: 'complete', evap: 'incomplete', o2: 'complete', o2Heater: 'complete', egr: 'unsupported', heatedCat: 'unsupported' });
    expect(readyForInspection(r)).toBe(false); // MIL on
    expect(readyForInspection(decodeReadiness([0x00, 0x07, 0x65, 0x04])!)).toBe(true);
  });
});
