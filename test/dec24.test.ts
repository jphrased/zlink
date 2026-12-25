/** Faults found in the four drives of Dec 24, 2026. Numbers are from those drives; no location data. */
import { describe, expect, test } from '@jest/globals';
import { DiagRecorder } from '../packages/telemetry-core/src/diagnostics';
import { ATTEMPTS_PER_WINDOW, AutoConnector, KEY_OFF_TRIES } from '../src/telemetry/autoConnect';
import { blackBox, finishTripDiagnostics, freezeTripDiagnostics, noteEndedTrip, releaseTripDiagnostics, tripDiagnostics } from '../src/telemetry/blackBox';
import { ShiftTracker } from '../src/telemetry/derived';
import { Standstill, withoutParkedG } from '../src/telemetry/gForce';
import { PhoneImu } from '../src/telemetry/sensors';
import { autoStartText, missedStart } from '../src/telemetry/sessionGuard';
import { settings } from '../src/telemetry/settings';
import { analyzeTrip } from '../src/telemetry/tripAnalyzer';
import type { Sample } from '../src/telemetry/types';
import { appendSamples, createTrip, finishTrip, setTripWeather, type Weather } from '../src/db/trips';
import { PIDS } from '../src/obd/pids';
import { PriorityPlan, tiers } from '../src/obd/priority';

const mk = (t: number, p: Partial<Sample>): Sample => ({ t, rpm: 1500, speed: 40, throttle: 0, boost: 0, gear: 3, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: {}, lat: null, lon: null, alt: null, heading: null, ...p });

describe('a drive keeps its black-box log', () => {
  test('saving it again after a failed finish does not empty it', async () => {
    const id = await createTrip(1000, 'daily');
    await appendSamples(id, [mk(1000, {}), mk(1100, {})]);
    blackBox.since = 0;
    blackBox.event('note', 'something that happened on the drive', 1500);
    freezeTripDiagnostics(id, 1000, 2000);
    await finishTripDiagnostics(id, 1000, 2000);
    noteEndedTrip(id, 'Trip not finished: database is locked', 2500);
    blackBox.event('note', 'the next drive', 3000);
    await finishTripDiagnostics(id, 1000, 2000); // the retry, 14 minutes later on Dec 24
    const events = (await tripDiagnostics(id))!.events.map((e) => e.detail);
    expect(events).toEqual(['something that happened on the drive', 'Trip not finished: database is locked']);
    expect(blackBox.slice(0, null).events.map((e) => e.detail)).toEqual(['the next drive']);
    releaseTripDiagnostics(id);
  });
  test('an adapter trying while the car is off is not a fault', () => {
    const d = new DiagRecorder(() => 0);
    d.engineOff = true;
    d.command('0100', 'UNABLE TO CONNECT', false, 1);
    expect(d.slice(0, null, 0)).toMatchObject({ events: [], hex: [], commands: [] });
    d.engineOff = false;
    d.command('0100', 'UNABLE TO CONNECT', false, 2);
    expect(d.slice(0, null, 0).events).toHaveLength(1);
  });
});

describe('auto-connect after key-off', () => {
  const setup = (powerOnAt = Infinity) => {
    let now = 0, live = false, on = true; const calls: number[] = [];
    let timer: { at: number; fn: () => void } | null = null;
    const ac = new AutoConnector<string>({
      now: () => now, setTimer: (fn, ms) => (timer = { at: now + ms, fn }), clearTimer: () => { timer = null; },
      saved: () => 'MX+', enabled: () => true, foreground: () => on, engineStatus: () => (live ? 'live' : 'idle'), phoneOnly: () => false,
      connect: async () => { calls.push(now); live = now >= powerOnAt; return live; }, onState: () => undefined,
    });
    const advance = async (ms: number) => {
      const end = now + ms;
      while (timer && timer.at <= end) { const x: { at: number; fn: () => void } = timer; timer = null; now = x.at; x.fn(); for (let i = 0; i < 8; i++) await Promise.resolve(); }
      now = end;
    };
    return { ac, calls, advance, off: () => { on = false; ac.background(); } };
  };
  test('finds the car again when it starts 10 minutes later with ZLink still on screen', async () => {
    const h = setup(10 * 60_000);
    h.ac.kick('keyOff');
    await h.advance(12 * 60_000);
    expect(h.calls[0]).toBe(30_000);
    expect(h.calls.at(-1)! - 10 * 60_000).toBeLessThanOrEqual(60_000);
    expect(h.ac.state.phase).toBe('connected');
  });
  test('bounded, stops off screen, and the ordinary window is unchanged', async () => {
    const h = setup();
    h.ac.kick('keyOff');
    await h.advance(5 * 3600_000);
    expect(h.calls).toHaveLength(KEY_OFF_TRIES);
    const k = setup();
    k.ac.kick('keyOff'); k.off();
    await k.advance(3600_000);
    expect(k.calls).toHaveLength(0);
    const g = setup();
    g.ac.kick('keyOff'); g.ac.kick('foreground');
    await g.advance(3600_000);
    expect(g.calls).toHaveLength(ATTEMPTS_PER_WINDOW);
  });
  test('the log says when the start of a drive is missing, and how auto-start is set up', () => {
    expect(missedStart(645, 15)).toContain('11 min'); // 630 s before the first sample
    expect(missedStart(30, 15)).toBeNull();
    expect(missedStart(undefined, 15)).toBeNull();
    expect(autoStartText(true, false, false)).toContain('not allowed to open by itself');
  });
});

describe('G of a parked car', () => {
  test('picking the phone up after key-off is not cornering', () => {
    const drive = Array.from({ length: 60 }, (_, i) => mk(i * 100, { speed: 50, gLat: 0.37, gTot: 0.37 }));
    const parked = Array.from({ length: 40 }, (_, i) => mk(6000 + i * 100, { speed: 0, rpm: i < 20 ? 700 : 0, gear: null, gLat: i > 20 ? 1.01 : 0, gTot: i > 20 ? 1.01 : 0, intensity: i > 20 ? 1 : 0 }));
    expect(analyzeTrip(1, [...drive, ...parked], 'daily', settings(), 0).maxLatG).toBeCloseTo(0.37);
  });
  test('a launch keeps its G, and trips without the car\'s own speed are left alone', () => {
    const st = new Standstill();
    expect(st.feed(0, 0, 0)).toBe(false);
    expect(st.feed(1200, 0, 0)).toBe(true);
    expect(st.feed(1300, 0, 60)).toBe(false);
    const phone = [mk(0, { rpm: 0, speed: 0, gTot: 0.5, gLat: 0.5 }), mk(2000, { rpm: 0, speed: 0, gTot: 0.5, gLat: 0.5 })];
    expect(withoutParkedG(phone)).toBe(phone);
  });
});

describe('shifts that never happened', () => {
  const feed = (rows: [number, number | null, number][]) => {
    const tr = new ShiftTracker();
    return { out: rows.flatMap(([t, gear, throttle]) => tr.feed(mk(t, { gear, throttle, speed: 45 }), settings(), 'daily') ?? []), tr };
  };
  const hold = (from: number, to: number, gear: number | null, thr = 0): [number, number | null, number][] => Array.from({ length: (to - from) / 100 }, (_, i) => [from + i * 100, gear, thr]);
  test('foot off the gas, revs falling through 5th on the way: no shift, still in 4th', () => {
    expect(feed([...hold(0, 1000, 4, 20), ...hold(1000, 1200, null), ...hold(1200, 1500, 5), ...hold(1500, 1700, null), ...hold(1700, 2500, 4)]).out).toEqual([]);
  });
  test('a real coasting downshift counts, at the moment the gear changed, after the false one is dropped', () => {
    const { out } = feed([...hold(0, 1000, 4, 20), ...hold(1000, 1200, null), ...hold(1200, 1400, 5), ...hold(1400, 1600, null), ...hold(1600, 2600, 3)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ from: 4, to: 3, kind: 'down', t: 1600, throttleBefore: 20 });
  });
  test('back on the gas confirms at once', () => {
    const { out } = feed([...hold(0, 1000, 2, 40), ...hold(1000, 1300, null), [1300, 3, 0], [1400, 3, 30]]);
    expect(out[0]).toMatchObject({ from: 2, to: 3, t: 1300 });
  });
  test('the trip files it at the gear change, not at the confirmation', () => {
    const rows = [...hold(0, 1000, 4, 20), ...hold(1000, 1200, null), ...hold(1200, 2600, 3)];
    const s = rows.map(([t, gear, throttle]) => mk(t, { gear, throttle, speed: 45 }));
    expect(analyzeTrip(1, s, 'daily', settings(), 0).shifts!.map((x) => s[x.idx].t)).toEqual([1200]);
  });
});

test('Coach polling reads the throttle plate about 5 times a second, not every 5 s', () => {
  const t = tiers(PIDS.filter((p) => ['rpm', 'pedal', 'throttle', 'speed', 'map', 'load', 'oil', 'coolant'].includes(p.key)));
  expect(t.mid.map((p) => p.key)).toContain('throttle');
  const plan = new PriorityPlan(t, 6);
  let n = 0;
  for (let now = 1000; now < 6000; now += 40) if (plan.next(now)?.some((p) => p.key === 'throttle')) n++;
  expect(n).toBeGreaterThan(15);
  // no pedal PID: the plate is the gas reading, asked once
  expect(tiers(PIDS.filter((p) => ['rpm', 'throttle'].includes(p.key))).mid).toEqual([]);
});

test('the weather service beats the car\'s heat-soaked outside sensor', async () => {
  const id = await createTrip(0, 'daily');
  await appendSamples(id, Array.from({ length: 30 }, (_, i) => mk(i * 100, { v: { ambient: 3, baro: 101 } })));
  await setTripWeather(id, { tempC: 12.5, pressureHpa: 1010, dewC: 5, densityAltFt: 300, surface: 'dry', humidity: 60 } as unknown as Weather);
  expect((await finishTrip(id, 3000, 'daily', 'obd'))!.ambientC).toBe(12.5);
});

describe('G-sensor axes and the native source', () => {
  // phone lying flat, screen up: gravity points up along z, so yaw is rotation about z
  test('turning the phone about its vertical axis reads as yaw, tilting it does not', () => {
    const about = (r: [number, number, number]) => { const i = new PhoneImu(); for (let k = 0; k < 40; k++) i.feed({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -9.81 }, { x: r[0], y: r[1], z: r[2] }, k * 20); return Math.abs(i.yawRate); };
    expect(about([0, 0, 0.5])).toBeGreaterThan(0.3);
    expect(about([0.5, 0, 0])).toBeLessThan(0.05);
    expect(about([0, 0.5, 0])).toBeLessThan(0.05);
  });
});
