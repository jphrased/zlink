import { beforeAll, describe, expect, test } from '@jest/globals';
import { analyzeTripHealth, type TripHealth } from '@core/domain/health/analyze';
import { CriticalMonitor } from '@core/domain/health/critical';
import { ambientStamp, dryAirCorrectedLoad, dryAirKpa, GradeMeter, precipFlag, vapourKpa } from '@core/domain/health/environment';
import { applyTrip, compareTags, emptyHealthState, LEARN_TRIPS, learningText, replayHealth, resolveModTag, type HealthState } from '@core/domain/health/evaluate';
import { classifyRegime, RegimeClassifier } from '@core/domain/health/regime';
import { CHANNEL_IDS, CHANNELS, healthRecord, healthText } from '@core/domain/health/schema';
import { expectAt, matched, push, pushMatched, sd, welford } from '@core/domain/health/welford';
import { drive, input, rng, season, type Day, type Fault } from './fixtures/healthTrips';

const mild: Day = { tempC: 20, baroHpa: 1010, dewC: 10, surface: 'dry' };
const trip = (i: number, day: Day = season(i), f: Fault = {}, o = {}): TripHealth => analyzeTripHealth(drive(i, day, f), input(i, day, o));
/** 18 normal drives, so every pair under test is past learning */
let learned: HealthState;
beforeAll(() => { learned = replayHealth(Array.from({ length: 18 }, (_, i) => trip(i))).state; });
const run = (from: HealthState, trips: TripHealth[]) => { let s = from; return trips.map((t) => { const r = applyTrip(s, t); s = r.state; return r.verdict; }); };

describe('schema', () => {
  test('every channel is present and null when the car does not answer it', () => {
    const r = healthRecord(drive(0, mild)[400]);
    const all = { ...r.air, ...r.fuel, ...r.ignition, ...r.fluids, ...r.chassis } as Record<string, unknown>;
    for (const id of CHANNEL_IDS) expect(all).toHaveProperty(id);
    expect(r.air.wg_position_b1_mm).toBeNull(); expect(r.fluids.oil_press_psi).toBeNull(); expect(r.fuel.egt_b1_c).toBeNull(); expect(r.air.charge_air_temp_f).toBeNull();
    expect(r.fluids.dtc_active).toBeNull(); // never scanned is not "no codes"
    expect(r.fluids.battery_v).toBeCloseTo(14.1, 0); expect(r.air.map_bar).toBeCloseTo(0.61, 1);
  });
  test('an empty sample does not throw', () => {
    const r = healthRecord({ ...drive(0, mild)[0], v: {} });
    expect(Object.values(r.fuel).every((x) => x === null)).toBe(true);
  });
  test('all requested channels are in the schema', () => {
    for (const id of ['charge_coolant_temp_f', 'boost_sensor_2_bar', 'turbo_speed_b2_rpm', 'wg_target_mm', 'wg_sensor_b2_v', 'maf_freq_b2_hz', 'af_b2_v', 'egt_b2_v', 'vvt_exhaust_b2_ca', 'vtc_exhaust_duty_b2_pct', 'knock_cyl6_deg', 'trans_press_psi', 'diff_temp_f', 'accel_2_v', 'throttle_airflow_qh0_pct', 'brake_press_psi', 'steering_deg', 'drive_mode', 'tc_state']) expect(CHANNELS).toHaveProperty(id);
  });
  test('text follows the unit setting', () => {
    expect(healthText(212, '°F', false)).toBe('100°C'); expect(healthText(18, '°F', false, true, true)).toBe('+10.0°C'); expect(healthText(null, 'psi', true)).toBe('--');
  });
});

describe('regimes', () => {
  const x = { coolantF: 195, speedMph: 55, rpm: 2000, boostBar: -0.4, throttlePct: 15, steady: true };
  test('the four regimes and their edges', () => {
    expect(classifyRegime({ ...x, coolantF: 169.9 })).toBe('COLD_START'); expect(classifyRegime({ ...x, coolantF: 170, speedMph: 0 })).toBe('IDLE');
    expect(classifyRegime(x)).toBe('CRUISE'); expect(classifyRegime({ ...x, boostBar: 0.3 })).toBe('WOT_BOOST'); expect(classifyRegime({ ...x, throttlePct: 76 })).toBe('WOT_BOOST');
  });
  test('engine off, no coolant reading and changing speed are none of them', () => {
    expect(classifyRegime({ ...x, rpm: 0 })).toBeNull(); expect(classifyRegime({ ...x, coolantF: null })).toBeNull(); expect(classifyRegime({ ...x, steady: false })).toBeNull();
    const c = new RegimeClassifier(); const { steady: _, ...y } = x;
    expect(c.feed(0, y)).toBeNull();
    for (let t = 500; t < 4000; t += 500) expect(c.feed(t, y)).toBeNull();
    expect(c.feed(4000, y)).toBe('CRUISE');
    expect(c.feed(9000, y)).toBeNull(); // after a gap nothing is known to be steady
  });
});

describe('statistics', () => {
  test('Welford equals the batch mean and sample deviation', () => {
    const R = rng(3), xs = Array.from({ length: 500 }, () => 200 + R.n() * 7), w = welford(); xs.forEach((v) => push(w, v));
    const m = xs.reduce((a, b) => a + b) / 500;
    expect(w.mean).toBeCloseTo(m, 9); expect(sd(w)).toBeCloseTo(Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / 499), 9);
  });
  test('matched baseline recovers a weather slope and never mutates the old state', () => {
    const R = rng(5); let s = matched(1);
    for (let i = 0; i < 15; i++) { const amb = 60 + R.u() * 30, old = JSON.stringify(s), n = pushMatched(s, 100 + 0.8 * amb + R.n(), [amb]); expect(JSON.stringify(s)).toBe(old); s = n; }
    const e = expectAt(s, [95], [10], 0.5)!;
    expect(e.expected).toBeGreaterThan(173); expect(e.expected).toBeLessThan(179); expect(e.slopes[0]).toBeCloseTo(0.8, 0);
    expect(expectAt(s, [160], [10], 0.5)!.sd).toBeGreaterThan(e.sd * 1.5); // far outside anything driven: less sure
    expect(expectAt(JSON.parse(JSON.stringify(s)), [95], [10], 0.5)).toEqual(e); // survives storage
  });
});

describe('environment', () => {
  test('Magnus vapour pressure and dry air', () => {
    expect(vapourKpa(20)).toBeCloseTo(2.34, 1); expect(dryAirKpa(1013.25, 20)).toBeCloseTo(98.99, 1);
    expect(dryAirCorrectedLoad(100, 99, 77)).toBeCloseTo(100, 6); expect(dryAirCorrectedLoad(90, 89.1, 77)).toBeCloseTo(100, 6);
  });
  test('flags', () => {
    expect(precipFlag({ surface: 'damp', humidityPct: 60, dewC: 5 })).toBe('WET'); expect(precipFlag({ surface: 'dry', humidityPct: 85, dewC: 5 })).toBe('HUMID'); expect(precipFlag({ surface: 'dry', humidityPct: 50, dewC: 5 })).toBe('DRY');
  });
  test('offline: car ambient and phone barometer, everything else null', () => {
    const a = ambientStamp({ weather: null, phoneBaroHpa: 990, carAmbientF: 80, carBaroKpa: 98, gpsAltM: null });
    expect(a).toMatchObject({ ambient_f: 80, ambient_from: 'car', baro_mbar: 990, baro_from: 'phone', humidity_pct: null, precip: null, dry_air_kpa: null, elevation_ft: null });
    expect(a.density_alt_ft).toBeGreaterThan(1000);
  });
  test('grade from GPS height', () => {
    const g = new GradeMeter(); let v: number | null = null;
    for (let i = 0; i < 120; i++) v = g.feed(i * 1000, 45, 100 + i * 45 * 0.44704 * 0.04);
    expect(v).toBeCloseTo(4, 1);
  });
  test('standstill before a pull is stamped and its hot air left out', () => {
    const s = drive(0, mild); // sit still for the last 40 s before the first pull at 360 s
    for (const x of s) { const sec = (x.t - s[0].t) / 1000; if (sec >= 320 && sec < 360) { x.speed = 0; x.rpm = 700; x.boost = -65; x.throttle = 3; } if (sec >= 340 && sec < 420) x.v.iatSensor = 65; }
    const h = analyzeTripHealth(s, input(0, mild));
    expect(h.conditions.pre_pull_idle_sec).toBeGreaterThanOrEqual(39);
    expect(h.stats.intake_air_delta.WOT_BOOST!.max).toBeLessThan(40); expect(h.stats.intake_air_temp_f.WOT_BOOST!.max).toBeGreaterThan(140);
  });
});

describe('trip analysis', () => {
  test('separate averages per regime, unanswered channels absent, unmeasured guardrail says so', () => {
    const h = trip(0, mild);
    expect(h.valid).toBe(true); expect(Object.values(h.regime_sec).every((x) => x > 20)).toBe(true);
    expect(h.stats.turbo_speed_b1_rpm.WOT_BOOST!.mean).toBeGreaterThan(h.stats.turbo_speed_b1_rpm.CRUISE!.mean * 3);
    expect(h.measured).not.toContain('oil_press_psi'); expect(h.stats.oil_press_psi).toBeUndefined();
    expect(h.guardrails).toMatchObject([{ id: 'oil_pressure_hot_idle', state: 'not_measured' }, { id: 'coolant_cruise', state: 'ok' }]);
  });
  test('demo, short and cold trips never teach the baseline', () => {
    expect(trip(0, mild, {}, { source: 'sim' }).valid).toBe(false); expect(trip(0, mild, {}, { short: true }).valid).toBe(false);
    const cold = analyzeTripHealth(drive(0, mild).slice(0, 170), input(0, mild)); expect(cold.valid).toBe(false);
    expect(applyTrip(emptyHealthState(), cold).state.tags).toEqual({});
  });
  test('repeated slow readings count once', () => {
    const s = drive(0, mild); s.forEach((x, i) => { x.fresh = i % 10 ? ['rpm'] : ['rpm', 'coolant']; });
    const h = analyzeTripHealth(s, input(0, mild));
    expect(h.stats.coolant_f.CRUISE!.n).toBeLessThan(h.stats.rpm?.CRUISE?.n ?? 700); expect(h.stats.coolant_f.CRUISE!.n).toBeLessThan(80);
  });
});

describe('learning', () => {
  test('progress counts to 15 and nothing statistical alerts before that', () => {
    const v = run(emptyHealthState(), Array.from({ length: LEARN_TRIPS }, (_, i) => trip(i, season(i), i === 9 ? { ltft1: 12 } : {})));
    expect(learningText(v[5].learning)).toBe('Learning baseline: 6 / 15 trips'); expect(v.every((x) => x.level === 'ok')).toBe(true); expect(learningText(v[14].learning)).toBe('Baseline learned');
  });
  test('normal driving through a season stays quiet', () => {
    let red = 0, amber = 0, trips = 0;
    for (const seed of [1, 2, 3, 4]) {
      const { verdicts } = replayHealth(Array.from({ length: 45 }, (_, i) => trip(i + seed * 100, season(i, seed))));
      for (const v of verdicts.slice(LEARN_TRIPS)) { trips++; if (v.level === 'inspect') red++; if (v.level === 'watch') amber++; }
    }
    expect({ trips, red, amber }).toEqual({ trips: 120, red: expect.any(Number), amber: expect.any(Number) });
    expect((red + amber) / trips).toBeLessThan(0.06);
  });
  test('a hot day, a storm low, rain and altitude are not faults', () => {
    for (const day of [{ ...mild, tempC: 38, dewC: 22 }, { ...mild, baroHpa: 978, dewC: 18 }, { ...mild, surface: 'wet' as const }, { ...mild, baroHpa: 850 }, { ...mild, tempC: -8, dewC: -12 }]) {
      const v = applyTrip(learned, trip(400, day)).verdict; expect({ day, alerts: v.alerts.map((a) => a.id) }).toEqual({ day, alerts: [] });
    }
  });
});

describe('alerts', () => {
  test('3σ on one trip is Inspect with value, baseline, trend and cause', () => {
    const v = applyTrip(learned, trip(300, mild, { ltft1: 9 })).verdict;
    expect(v.level).toBe('inspect');
    const found = v.alerts.filter((x) => x.metric === 'ltft_b1_pct'); expect(found).toHaveLength(1); // idle and cruise are one problem
    const a = found[0]; expect([a.regime, ...a.also].sort()).toEqual(['CRUISE', 'IDLE']);
    expect(a).toMatchObject({ level: 'inspect', kind: 'drift', trend: 'up' }); expect(a.z).toBeGreaterThan(3); expect(a.value! - a.mean!).toBeGreaterThan(6); expect(a.sd).toBeGreaterThan(0); expect(a.cause).toMatch(/leak/);
    expect(v.alerts.some((x) => x.metric === 'ltft_b1_vs_b2' && x.kind === 'imbalance')).toBe(true);
    expect(v.alerts.some((x) => x.metric === 'ltft_b2_pct')).toBe(false);
  });
  test('2σ needs three trips in a row, and one normal trip resets it', () => {
    // offsets in σ around what the baseline expects, on one metric only
    const at = (i: number, k: number) => { const t = trip(i, mild); for (const id of Object.keys(t.stats)) if (id !== 'battery_v') delete t.stats[id]; const e = applyTrip(st, t).verdict.evals.find((x) => x.metric === 'battery_v' && x.regime === 'CRUISE')!; const s = (e.value - e.expected!) / e.z!; delete t.stats.battery_v.IDLE; delete t.stats.battery_v.WOT_BOOST; delete t.stats.battery_v.COLD_START; t.stats.battery_v.CRUISE!.mean = e.expected! + k * s; return t; };
    let st = learned; const step = (i: number, k: number) => { const r = applyTrip(st, at(i, k)); st = r.state; return r.verdict; };
    expect(step(100, -2.4).level).toBe('ok'); expect(step(101, -2.4).level).toBe('ok'); expect(step(102, 0).level).toBe('ok');
    expect(step(103, -2.5).level).toBe('ok'); expect(step(104, -2.5).level).toBe('ok');
    const w = step(105, -2.6); expect(w.level).toBe('watch'); expect(w.alerts[0].why).toMatch(/3 trips in a row/);
  });
  test('a fault that stays does not become the new normal', () => {
    const v = run(learned, Array.from({ length: 12 }, (_, k) => trip(300 + k, season(k), { ltft1: 9 })));
    expect(v.every((x) => x.alerts.some((a) => a.metric === 'ltft_b1_pct'))).toBe(true);
  });
  test('low oil pressure: red on trip 1 when verified, never when the code is only a guess', () => {
    const low = (o: object) => applyTrip(emptyHealthState(), trip(0, mild, { oilKpa: 80 }, o)).verdict;
    expect(low({ oilPressureVerified: true })).toMatchObject({ level: 'inspect', alerts: [{ id: 'guard:oil_pressure_hot_idle', unit: 'psi' }] }); expect(low({ oilPressureVerified: true }).alerts).toHaveLength(1);
    expect(low({}).level).toBe('ok'); expect(trip(0, mild, { oilKpa: 80 }).guardrails[0].state).toBe('unverified');
  });
  test('coolant above 220°F while cruising is red on trip 1; 213°F idle is not', () => {
    expect(applyTrip(emptyHealthState(), trip(0, mild, { coolantC: 21 })).verdict.alerts[0]).toMatchObject({ id: 'guard:coolant_cruise', level: 'inspect' });
    const s = drive(0, mild, {}, (x, p) => { if (p === 'idle') x.v.coolant = 106; }); // 223°F but standing still
    expect(applyTrip(emptyHealthState(), analyzeTripHealth(s, input(0, mild))).verdict.level).toBe('ok');
  });
  test('codes: new and still-present ones are red, a missed scan is not "cleared"', () => {
    const dtc = { active: ['P0300'], pending: ['P0171'] };
    const [a, b, c, d] = run(emptyHealthState(), [trip(0, mild, {}, { stamp: { dtc } }), trip(1, mild, {}, { stamp: { dtc: null } }), trip(2, mild, {}, { stamp: { dtc } }), trip(3, mild, {}, { stamp: { dtc: { active: [], pending: [] } } })]);
    expect(a.alerts.map((x) => x.title)).toEqual(['Active code P0300', 'Pending code P0171']); expect(a.alerts[0].why).toMatch(/New/);
    expect(b.alerts).toEqual([]); expect(c.alerts[0].why).toMatch(/Still present/); expect(d.level).toBe('ok');
  });
  test('trims that jump after a fill-up blame the tank first', () => {
    const t = trip(306, mild, { ltft1: 9 }); // fuel pattern: trip 306 % 6 = 0 is freshly filled
    const e = applyTrip(applyTrip(learned, trip(305, mild)).state, t).verdict.alerts.find((x) => x.metric === 'ltft_b1_pct')!;
    expect(e.note).toMatch(/fill-up/);
  });
});

describe('mod tags', () => {
  test('a new tag starts its own baseline and leaves the old one alone', () => {
    const mod = Array.from({ length: 6 }, (_, k) => trip(300 + k, season(k), { heatSoakC: -6 }, { mod_tag: 'Post-CZP Heat Exchanger' }));
    let s = learned; for (const t of mod) s = applyTrip(s, t).state;
    expect(s.tags.Stock).toEqual(learned.tags.Stock); expect(s.latest!.learning.trips).toBe(6); expect(s.latest!.level).toBe('ok');
    const d = compareTags(s.tags.Stock, s.tags['Post-CZP Heat Exchanger']).find((x) => x.metric === 'intake_air_delta' && x.regime === 'CRUISE')!;
    expect(d.delta).toBeLessThan(-7); expect(d.delta).toBeGreaterThan(-14);
  });
  test('newest of typed tag and logged mod wins, only from its date on', () => {
    const mods = [{ at: 100, title: 'Catch can', kind: 'mod' }, { at: 300, title: 'Oil change', kind: 'service' }], typed = [{ at: 200, tag: 'Stock + Intake' }];
    expect([50, 150, 250, 350].map((t) => resolveModTag(t, typed, mods))).toEqual(['Stock', 'Post-Catch can', 'Stock + Intake', 'Stock + Intake']);
  });
});

describe('mid-drive alerts', () => {
  const ok = { rpm: 2500, coolantF: 200, oilTempF: 200, voltage: 14, oilPsi: 45 as number | null, coolantLimitF: 235 };
  const feed = (o: object, sec: number) => { const m = new CriticalMonitor(); const out = []; for (let t = 1000; t <= 1000 + sec * 1000; t += 250) out.push(...m.feed({ ...ok, ...o, t })); return out; };
  test('only the three critical limits, held, once', () => {
    expect(feed({}, 60)).toEqual([]); expect(feed({ coolantF: 240 }, 3)).toEqual([]); expect(feed({ coolantF: 240 }, 60)).toHaveLength(1);
    expect(feed({ oilPsi: 8 }, 30)[0].kind).toBe('oilPressure'); expect(feed({ oilPsi: null }, 30)).toEqual([]); expect(feed({ voltage: 11.2 }, 30)[0].kind).toBe('voltage'); expect(feed({ voltage: 11.2, rpm: 0 }, 30)).toEqual([]);
  });
});

describe('faults seen on the real car', () => {
  // 17 and 20 December 2026: PID 46 fell to -8 °C on a 7 °C night, which read as 25 °F of extra engine heat
  test('an outside sensor that drifts low does not fake a cooling fault', () => {
    const day = season(30), bad = drive(30, day, {}, (s) => { s.v.ambient = day.tempC - 15; });
    const t = analyzeTripHealth(bad, input(30, day)), good = trip(30, day);
    expect(t.stats.coolant_vs_ambient).toEqual(good.stats.coolant_vs_ambient);
    expect(applyTrip(learned, t).verdict.alerts).toEqual([]);
  });
  test('offline, readings against the car\'s outside sensor are shown but neither judged nor learned', () => {
    const day = season(31), t = analyzeTripHealth(drive(31, day, {}, (s) => { s.v.ambient = day.tempC - 15; }), input(31, null));
    expect(t.conditions.ambient_from).toBe('car');
    const { verdict, state } = applyTrip(learned, t);
    const e = verdict.evals.find((x) => x.metric === 'coolant_vs_ambient' && x.regime === 'IDLE')!;
    expect(e.value).toBeGreaterThan(0); expect(e.z).toBeNull(); expect(verdict.alerts).toEqual([]);
    expect(state.tags.Stock.pairs['coolant_vs_ambient|IDLE']).toEqual(learned.tags.Stock.pairs['coolant_vs_ambient|IDLE']);
    expect(state.tags.Stock.pairs['ltft_b1_pct|CRUISE'].s.n).toBe(learned.tags.Stock.pairs['ltft_b1_pct|CRUISE'].s.n + 1);
  });
  test('the last drive\'s coolant reading in the first sample is not the starting temperature', () => {
    const s = drive(32, mild); s[0].v.coolant = 87;
    expect(analyzeTripHealth(s, input(32, mild)).start_temp_f!).toBeLessThan(90);
  });
});
