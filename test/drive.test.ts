import { describe, expect, test } from '@jest/globals';
/**
 * Full simulated drive through the real telemetry code: cold start → warm-up → 1–6 upshifts →
 * rev-matched downshifts → WOT pulls → 0–60 launch → OBD dropout / gap → shutoff.
 */
import { pullSession, referenceDrive, ScriptedDrive } from '../src/telemetry/simScript';
import { gearLabel, selectGear } from '../src/telemetry/gearSelect';
import { GearTracker } from '../src/telemetry/gearRatio';
import { channelMeta } from '../src/telemetry/sources';
import { liveAlerts, AlertInput } from '../src/telemetry/alerts';
import { settings } from '../src/telemetry/settings';
import { linkMarkers } from '../src/telemetry/linkMarkers';
import { METRICS, MetricKey, timeInRange } from '../src/telemetry/histogram';
import { F_TO_C, OIL_WARM_C, toCoachFrame, WatchAlerts } from '../src/wear/watchCoach';
import { summarize, TripSummary } from '../src/db/trips';
import { assertAllFinite } from './helpers';

const drive = referenceDrive();
const S = drive.samples;
const mark = (name: string) => drive.marks.find((m) => m.name === name)!;
const alertInput = (i: number): AlertInput => ({ v: S[i].v, rpm: S[i].rpm, speed: S[i].speed, warmupSec: null, cooldownSec: 0, knockRetard: 0, soak: null, opc: null, reconnecting: false, now: S[i].t });

describe('reference drive (scripted simulator)', () => {
  test('covers every phase Jay asked for', () => {
    const names = drive.marks.map((m) => m.name);
    expect(S[0].v.oil!).toBeLessThan(F_TO_C(140)); // cold start, oil under 140 °F
    expect(Math.max(...S.map((x) => x.v.oil ?? 0))).toBeGreaterThan(F_TO_C(175)); // warmed past 175 °F
    for (const sh of ['shift 1-2', 'shift 2-3', 'shift 3-4', 'shift 4-5', 'shift 5-6', 'shift 6-5', 'shift 5-4', 'shift 4-3']) expect(names).toContain(sh);
    expect(names).toContain('wot 3 #1 start');
    expect(names).toContain('launch');
    expect(names).toContain('dropout');
    expect(names[names.length - 1]).toBe('shutoff');
    expect(S[S.length - 1].rpm).toBe(0);
    expect(S.length).toBeGreaterThan(3000);
  });
});

describe('FS6R31A gear calculation', () => {
  test('matches the true gear on every checkable sample, finds 1–6 and NEUTRAL', () => {
    const wrong: string[] = [];
    const seen = new Set<string>();
    S.forEach((x, i) => {
      const truth = drive.truth[i], pick = drive.picks[i];
      if (truth < 0) return;
      const label = gearLabel(pick);
      if (truth > 0) { if (pick.gear !== truth) wrong.push(`#${i} t=${x.t} truth ${truth} got ${pick.gear} @ ${x.rpm.toFixed(0)} rpm ${x.speed.toFixed(1)} km/h`); else seen.add(label); }
      else if (x.speed >= 45) { if (pick.gear != null || !pick.neutral || label !== 'N') wrong.push(`#${i} expected NEUTRAL got ${label}`); else seen.add('NEUTRAL'); }
      else if (pick.gear != null) wrong.push(`#${i} stopped but gear ${pick.gear}`);
    });
    expect(wrong).toEqual([]);
    expect([...seen].sort()).toEqual(['1', '2', '3', '4', '5', '6', 'NEUTRAL']);
  });

  test('exact ratio points: each gear at 3,000 rpm, and a ratio between gears is neutral after 150 ms', () => {
    const d = new ScriptedDrive();
    for (let g = 1; g <= 6; g++) {
      const tr = new GearTracker();
      const kmh = d.speedFor(g, 3000) * 3.6;
      selectGear(tr, 'obd', 3000, kmh, -100, { transmission: 'MT', tireCircM: 2.12 }); // a new gear needs 2 samples in a row
      expect(selectGear(tr, 'obd', 3000, kmh, 0, { transmission: 'MT', tireCircM: 2.12 }).gear).toBe(g);
    }
    const tr = new GearTracker();
    selectGear(tr, 'obd', 3000, d.speedFor(3, 3000) * 3.6, -100, { transmission: 'MT', tireCircM: 2.12 });
    selectGear(tr, 'obd', 3000, d.speedFor(3, 3000) * 3.6, 0, { transmission: 'MT', tireCircM: 2.12 });
    const between = d.speedFor(3, 3000) * 3.6 * 1.13; // 13 % off 3rd, 14 % off 4th
    expect(selectGear(tr, 'obd', 3000, between, 100, { transmission: 'MT', tireCircM: 2.12 })).toMatchObject({ gear: 3, neutral: false }); // held (debounce)
    expect(selectGear(tr, 'obd', 3000, between, 260, { transmission: 'MT', tireCircM: 2.12 })).toMatchObject({ gear: null, neutral: true });
  });

  test('a one-sample ratio match during a blip is not a gear (no phantom shifts)', () => {
    const tr = new GearTracker(), set = { transmission: 'MT' as const, tireCircM: 2.12 }, d = new ScriptedDrive();
    const v3 = d.speedFor(3, 2600) * 3.6;
    selectGear(tr, 'obd', 2600, v3, 0, set); selectGear(tr, 'obd', 2600, v3, 100, set);
    expect(selectGear(tr, 'obd', d.rpmIn(5, v3 / 3.6), v3, 200, set).gear).toBe(3); // sweeps through 5th for one sample: still 3rd
    expect(selectGear(tr, 'obd', 2600, v3, 300, set).gear).toBe(3);
  });

  test('coasting to a stop with the clutch in at idle never reads as a gear', () => {
    const tr = new GearTracker(), set = { transmission: 'MT' as const, tireCircM: 2.12 };
    for (let k = 0, kmh = 45; kmh > 0; k++, kmh -= 0.3) expect(selectGear(tr, 'obd', 800, kmh, k * 100, set).gear).toBeNull();
  });

  test('phone-only mode never guesses: every sample is "--"', () => {
    const phone = referenceDrive({}, 'phone');
    expect(phone.samples.length).toBeGreaterThan(3000);
    for (const p of phone.picks) { expect(p.gear).toBeNull(); expect(gearLabel(p)).toBe('--'); }
    expect(phone.samples.every((x) => x.gear === null)).toBe(true);
    // even with a perfect rpm/speed pair, phone setup refuses
    expect(gearLabel(selectGear(new GearTracker(), 'phone', 3000, 60, 0, { transmission: 'MT', tireCircM: 2.12 }))).toBe('--');
    expect(channelMeta('gear', { setup: 'phone', hasValue: false, ageMs: null, hz: null, watchLinked: false }).confidence).toBe('UNAVAILABLE');
  });
});

describe('alerts and cues', () => {
  test('thresholds are 175 °F oil and 135 °F charge air', () => {
    expect(OIL_WARM_C).toBeCloseTo(79.44, 1);
    expect(settings().oilWarmC).toBeCloseTo(F_TO_C(175), 0);
    expect(settings().catHotC).toBeCloseTo(F_TO_C(135), 1);
  });

  test('oil warm-up cue fires exactly once, on the first frame at or above 175 °F', () => {
    const wa = new WatchAlerts();
    const fired: number[] = [];
    S.forEach((x, i) => { if (wa.feed(toCoachFrame(x, null, null)).cues.includes('warmup')) fired.push(i); });
    expect(fired).toHaveLength(1);
    const first = S.findIndex((x) => (x.v.oil ?? 0) >= OIL_WARM_C);
    expect(fired[0]).toBe(first);
    expect(S[fired[0] - 1].v.oil!).toBeLessThan(OIL_WARM_C);
  });

  test('"oil warming up" banner shows exactly while oil is under the threshold', () => {
    const set = settings();
    S.forEach((x, i) => {
      const has = liveAlerts(alertInput(i), set, 'imperial').some((a) => a.id === 'oilCold');
      expect(has).toBe((x.v.oil ?? 999) < set.oilWarmC);
    });
  });

  test('heat-soak warning appears exactly when charge air is above 135 °F, and the wrist alert fires once', () => {
    const set = settings();
    let on = 0;
    S.forEach((x, i) => {
      const has = liveAlerts(alertInput(i), set, 'imperial').some((a) => a.id === 'heatSoak');
      expect(has).toBe((x.v.iat ?? 0) > set.catHotC);
      if (has) on++;
    });
    expect(on).toBeGreaterThan(5); // the three back-to-back pulls do heat-soak it
    const wa = new WatchAlerts();
    const heat = S.map((x) => wa.feed(toCoachFrame(x, null, null))).filter((o) => o.cues.includes('heat'));
    expect(heat).toHaveLength(1);
    expect(heat[0].heatReason).toBe('charge air') // shared rule: PID 0F after the intercooler (Garage default) is charge air;
    // boundary
    const at = (iat: number) => liveAlerts({ ...alertInput(0), v: { iat } }, set, 'imperial').some((a) => a.id === 'heatSoak');
    expect(at(F_TO_C(134.5))).toBe(false);
    expect(at(F_TO_C(135.5))).toBe(true);
  });

  test('alerts are ordered most serious first', () => {
    const out = liveAlerts({ ...alertInput(0), v: { oil: 140, iat: 70, coolant: 115 }, knockRetard: 3, reconnecting: true }, settings(), 'metric');
    const lv = out.map((a) => a.level);
    expect(lv[0]).toBe('crit');
    expect([...lv].sort((a, b) => ['crit', 'knock', 'warn', 'info'].indexOf(a) - ['crit', 'knock', 'warn', 'info'].indexOf(b))).toEqual(lv);
  });
});

describe('OBD gap markers', () => {
  const marks = linkMarkers(S, drive.events);
  test('dropout markers carry the exact disconnect and reconnect timestamps', () => {
    const [drop, back] = drive.events;
    const md = marks.find((m) => m.kind === 'obdDrop')!, mb = marks.find((m) => m.kind === 'obdBack')!;
    expect(md.t).toBe(drop.t);
    expect(mb.t).toBe(back.t);
    expect(mb.gapMs).toBe(back.t - drop.t);
    expect(mb.label).toBe(`OBD back (${((back.t - drop.t) / 1000).toFixed(1)} s gap)`);
    // idx = first sample at/after the event; the sample before it is before the event
    expect(S[md.idx].t).toBeGreaterThanOrEqual(drop.t);
    expect(S[md.idx - 1].t).toBeLessThan(drop.t);
    expect(S[mb.idx].t).toBeGreaterThanOrEqual(back.t);
  });
  test('an unexplained recording gap gets its own marker with exact edges; the explained one is not doubled', () => {
    const gaps = marks.filter((m) => m.kind === 'gap');
    expect(gaps).toHaveLength(1);
    const g = gaps[0];
    expect(g.t).toBe(S[g.idx].t);
    expect(g.gapMs).toBe(S[g.toIdx!].t - S[g.idx].t);
    expect(g.gapMs).toBe(2600);
    expect(g.t).toBe(mark('gap').t);
  });
});

describe('trip numbers stay bounded (no NaN / Infinity)', () => {
  const sum: TripSummary = summarize(1, S, 'daily');
  test('every number in the trip summary is finite', () => {
    expect(assertAllFinite(sum)).toEqual([]);
  });
  test('push score 0–100, intensity 0–1', () => {
    expect(sum.hardScore).toBeGreaterThanOrEqual(0);
    expect(sum.hardScore).toBeLessThanOrEqual(100);
    for (const x of S) { expect(x.intensity).toBeGreaterThanOrEqual(0); expect(x.intensity).toBeLessThanOrEqual(1); }
  });
  test('shift quality: graded, bounded, and the un-blipped downshift is the rough one', () => {
    const sh = sum.shifts!;
    expect(sh.length).toBeGreaterThanOrEqual(20);
    for (const x of sh) {
      expect(['smooth', 'ok', 'rough']).toContain(x.quality);
      expect(x.mismatchPct).toBeGreaterThanOrEqual(0);
      expect(x.mismatchPct).toBeLessThan(100);
    }
    const lazy = mark('shift 4-3 (no blip)');
    const graded = sh.find((x) => x.from === 4 && x.to === 3 && Math.abs(x.idx - lazy.idx) <= 3)!;
    expect(graded.quality).toBe('rough');
    const blipped = sh.filter((x) => x.to < x.from && Math.abs(x.idx - lazy.idx) > 3);
    expect(blipped.length).toBeGreaterThan(4);
    expect(blipped.every((x) => x.quality === 'smooth')).toBe(true);
    expect(sh.filter((x) => x.to > x.from).every((x) => x.quality !== 'rough')).toBe(true);
  });
  test('virtual dyno: three clean pulls, plausible WHP / torque', () => {
    const pulls = sum.pulls!;
    expect(pulls.map((p) => p.gear)).toEqual([3, 3, 4]);
    for (const p of pulls) {
      expect(p.peakWhp).toBeGreaterThan(250); // model: ~298 kW crank × 0.86 ≈ 344 whp
      expect(p.peakWhp).toBeLessThan(420);
      expect(p.peakTq).toBeGreaterThan(200);
      expect(p.peakTq).toBeLessThan(500);
      expect(p.curve.every((c) => Number.isFinite(c.whp) && Number.isFinite(c.tq) && c.whp > 0)).toBe(true);
      expect(p.quality).toBeGreaterThanOrEqual(0);
      expect(p.quality).toBeLessThanOrEqual(1);
    }
  });
  test('0–60 mph launch is timed', () => {
    const r = sum.runs.find((x) => x.kind === '0-60 mph')!;
    expect(r).toBeDefined();
    expect(r.seconds).toBeGreaterThan(3.5);
    expect(r.seconds).toBeLessThan(6.5);
  });
  test('an ordinary pull-away that later speeds up is not timed as a 0–60', () => {
    const gentle = summarize(2, pullSession().samples, 'daily'); // gentle pull-away, WOT roll-ons much later
    expect(gentle.runs.find((x) => x.kind === '0-60 mph')).toBeUndefined();
  });
  test('time-in-range histograms add up to 100 % and skip the gaps', () => {
    for (const k of Object.keys(METRICS) as MetricKey[]) {
      const h = timeInRange(S, k);
      expect(assertAllFinite({ ...h, buckets: h.buckets.map(({ min, max, ...b }) => b) })).toEqual([]); // open-ended bucket edges are ±Infinity by design
      expect(h.totalMs).toBeGreaterThan(0);
      const pct = h.buckets.reduce((a, b) => a + b.pct, 0);
      expect(pct).toBeGreaterThan(99.5);
      expect(pct).toBeLessThan(100.5);
      expect(h.excludedMs).toBeGreaterThanOrEqual(4200 + 2500);
      for (const b of h.buckets) expect(b.ms).toBeGreaterThanOrEqual(0);
    }
  });
});
