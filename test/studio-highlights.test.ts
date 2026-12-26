/** Studio highlight replay: moments only from what was recorded, wrong G never used, clips play in order and stop. */
import { describe, expect, test } from '@jest/globals';
import { analyze } from '../desktop/src/analysis';
import { studioShifts } from '../desktop/src/shifts';
import { cornersTrusted, findHighlights, noHighlights, reelStep, MAX_CLIPS } from '../desktop/src/highlights';
import { buildTripBundle, type BundleEvent } from '@core/bundle';
import type { Sample } from '@core/types';

const T0 = Date.UTC(2026, 11, 26, 12);
type P = Partial<Sample>;
/** 10 samples a second; f gives what differs from cruising at 50 km/h */
function trip(seconds: number, f: (sec: number) => P | null, opts: { version?: string; source?: string; events?: BundleEvent[]; shifts?: object[] } = {}) {
  const samples: Sample[] = [];
  for (let i = 0; i <= seconds * 10; i++) {
    const p = f(i / 10);
    if (!p) continue; // not recorded
    samples.push({ t: T0 + i * 100, lat: null, lon: null, alt: null, heading: null, speed: 50, rpm: 2000, throttle: 15, boost: -40, gear: 4, gLat: 0, gLon: 0, gTot: 0, intensity: 0, ...p, v: { pedal: p.throttle ?? 15, ...p.v } } as Sample);
  }
  const tr = analyze(buildTripBundle({
    tripUuid: '00000000-0000-4000-8000-000000000001', revision: 1, exportedAt: T0, app: { version: opts.version ?? '0.11.0 (build 330)' },
    car: { model: 'Nissan Z', transmission: 'MT', tireCircM: 2.07, curbKg: 1600, driverKg: 80, cdA: 0.7 },
    trip: { startedAt: T0, endedAt: T0 + seconds * 1000, mode: 'backroad', source: opts.source ?? 'obd', title: null, setupTags: [], notes: null },
    samples, summary: { shifts: opts.shifts ?? [] }, events: opts.events ?? [],
  }));
  return { tr, get: (u: 'us' | 'metric' = 'us') => findHighlights(tr, studioShifts(tr), u) };
}
const ramp = (sec: number, a: number, b: number, v0: number, v1: number) => (sec <= a ? v0 : sec >= b ? v1 : v0 + ((v1 - v0) * (sec - a)) / (b - a));
const pull = (sec: number, a = 20): P => ({ speed: ramp(sec, a, a + 6, 50, 110), ...(sec >= a && sec <= a + 6 ? { throttle: 90, boost: 90, rpm: ramp(sec, a, a + 6, 3000, 5800) } : {}) });
const corner = (sec: number): P => (sec >= 20 && sec <= 23 ? { gLat: -0.6, gTot: 0.6 } : {});

describe('moments', () => {
  test('a calm drive has none, and says so', () => {
    const { tr, get } = trip(60, () => ({}));
    expect(get()).toEqual([]);
    expect(noHighlights(tr)).toMatch(/^No highlights in this drive/);
  });

  test('a hard pull, with its numbers in the chosen units and a lead-in', () => {
    const { get } = trip(60, (s) => pull(s));
    const [h, ...rest] = get();
    expect(rest).toEqual([]);
    expect(h).toMatchObject({ kind: 'pull', title: 'Hard pull', from: 17_000 });
    expect(h.facts).toEqual(expect.arrayContaining(['31 to 68 mph in 6.0 s', '13.1 psi boost', '5,800 rpm']));
    expect(get('metric')[0].facts[0]).toBe('50 to 110 km/h in 6.0 s');
  });

  test('gears are named only when the log covers the pull from its first gear', () => {
    const shifts = [{ idx: 230, from: 3, to: 4, ms: 200 }];
    const inGear = (g: number | null) => trip(60, (s) => ({ ...pull(s), gear: s < 22.8 ? g : 4 }), { shifts }).get()[0].facts.join();
    expect(inGear(3)).toContain('gears 3→4');
    expect(inGear(2)).not.toContain('gears'); // 2→3 is missing from the log
    expect(inGear(null)).not.toContain('gears');
  });

  test('hard braking comes from road speed, not the recorded G', () => {
    const { get } = trip(60, (s) => ({ speed: ramp(s, 20, 23, 100, 40), gLon: 0 }));
    expect(get()).toHaveLength(1);
    expect(get()[0]).toMatchObject({ kind: 'brake' });
    expect(trip(60, () => ({ gLon: -0.9, gTot: 0.9 })).get()).toEqual([]);
  });

  test('a switch between car speed and GPS speed is not braking or a pull', () => {
    expect(trip(60, (s) => ({ speed: s < 20 ? 100 : 40, v: { spdGps: s < 20 ? 0 : 1 } } as P)).get()).toEqual([]);
  });

  test('corners only from builds that recorded the right G', () => {
    expect(trip(60, corner).get()).toMatchObject([{ kind: 'corner', title: 'Hard left corner', facts: ['0.60 g at 31 mph'] }]);
    for (const version of ['0.9.0', '0.11.0 (build 254)', '0.11.0 (build 299)']) {
      const { tr, get } = trip(60, corner, { version });
      expect(get()).toEqual([]);
      expect(noHighlights(tr)).toContain('build 300');
    }
    expect(cornersTrusted({ app: { version: '0.11.0 (build 330)' }, trip: { source: 'watch' } })).toBe(false);
  });

  test('nothing is taken from inside a recording gap, and a lead-in never crosses one', () => {
    expect(trip(60, (s) => (s > 21 && s < 25 ? null : pull(s))).get().filter((h) => h.kind === 'pull')).toEqual([]);
    expect(trip(60, (s) => (s > 15 && s < 18.5 ? null : pull(s))).get()[0].from).toBe(18_500);
  });

  test('a bookmark always counts; one from before the recording does not', () => {
    const events = [{ t: T0 + 30_000, kind: 'bookmark', label: 'Bookmark' }, { t: T0 - 5000, kind: 'bookmark' }, { t: T0 + 40_000, kind: 'diagMark' }];
    expect(trip(60, () => ({}), { events }).get()).toMatchObject([{ kind: 'bookmark', from: 22_000, to: 35_000 }]);
  });

  test('overlapping moments play once, and the reel stays short and in order', () => {
    const events = [{ t: T0 + 24_000, kind: 'bookmark' }];
    const one = trip(60, (s) => pull(s), { events }).get();
    expect(one).toHaveLength(1);
    expect(one[0].facts).toContain('5,800 rpm');
    const marks = Array.from({ length: 12 }, (_, i) => ({ t: T0 + (i + 1) * 20_000, kind: 'bookmark' }));
    const many = trip(300, () => ({}), { events: marks }).get();
    expect(many).toHaveLength(MAX_CLIPS);
    many.slice(1).forEach((c, i) => expect(c.from).toBeGreaterThanOrEqual(many[i].to));
  });
});

test('reel: stays in a clip, moves on at its end, stops after the last, also when the clock ended or looped', () => {
  const c = (from: number, to: number) => ({ from, to, kind: 'pull' as const, title: '', facts: [] });
  const clips = [c(1000, 5000), c(9000, 12_000)];
  expect(reelStep(clips, 0, 1000)).toBe(0);
  expect(reelStep(clips, 0, 4999)).toBe(0);
  expect(reelStep(clips, 0, 5000)).toBe(1);
  expect(reelStep(clips, 1, 11_999)).toBe(1);
  expect(reelStep(clips, 1, 12_000)).toBe('done');
  expect(reelStep(clips, 1, 50)).toBe('done');
  expect(reelStep([], 0, 0)).toBe('done');
});
