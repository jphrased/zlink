import { describe, expect, it, test } from '@jest/globals';
/**
 * Studio replay workspace rules (desktop/src/workspace.ts): event markers on the scrubber, frame stepping,
 * [ / ] marker jumps, the keyboard map with its input focus guard, the widescreen layout breakpoints and the
 * zoom window. Also checks the Coach "moment" context never carries GPS. Runs on the fixture derived from
 * Jay's real trip 351ba681 (no GPS) and on the simulated demo drive.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTripBundle } from '@core/bundle';
import { demoTrip } from '@core/fixtures';
import { analyze } from '../desktop/src/analysis';
import { lanesIn, PRESETS } from '../desktop/src/channels';
import { convRise, withUnits } from '../desktop/src/units';
import { studioShifts } from '../desktop/src/shifts';
import { momentContext } from '../desktop/src/aiContext';
import {
  eventMarkers, fullscreenToggle, isTyping, layoutFor, ordinal, sampleAt, shortcutFor, stepFrame, stepMarker, tickStep, zoomWindow, type KeyLike,
} from '../desktop/src/workspace';

const real = () => { const r = parseTripBundle(readFileSync(join(__dirname, 'fixtures', 'studio-351ba681-derived.zlink-trip'), 'utf8')); if (!r.ok) throw new Error(r.error); return analyze(r.bundle); };
const dur = (tr: ReturnType<typeof real>) => tr.s[tr.s.length - 1].t - tr.t0;
const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key: k, code: k === ' ' ? 'Space' : undefined, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

describe('event markers', () => {
  it('real trip: the shift, the recording gap, sorted and inside the trip', () => {
    const tr = real();
    const m = eventMarkers(tr, studioShifts(tr), dur(tr));
    expect(m.some((x) => x.kind === 'shift' && x.label === 'Shift 5→4')).toBe(true);
    expect(m.filter((x) => x.kind === 'gap').length).toBe(tr.gaps.length);
    for (let i = 1; i < m.length; i++) expect(m[i].ms).toBeGreaterThanOrEqual(m[i - 1].ms);
    for (const x of m) { expect(x.ms).toBeGreaterThanOrEqual(0); expect(x.ms).toBeLessThanOrEqual(dur(tr)); }
  });

  it('shift markers sit exactly on the shift lock time, so a click lands the playhead there', () => {
    const tr = analyze(demoTrip());
    const sh = studioShifts(tr);
    const m = eventMarkers(tr, sh, dur(tr)).filter((x) => x.kind === 'shift');
    expect(m.length).toBe(sh.length);
    m.forEach((x, i) => { expect(x.ms).toBe(sh[i].tLock - tr.t0); expect(x.k).toBe(sh[i].k); });
    // the sample under that playhead is the lock sample itself
    m.forEach((x, i) => expect(sampleAt(tr.b.columns.t as number[], tr.t0, x.ms)).toBe(sh[i].idx));
  });

  it('demo drive: bookmarks and pulls are markers; no shift is listed twice', () => {
    const tr = analyze(demoTrip());
    const m = eventMarkers(tr, studioShifts(tr), dur(tr));
    expect(m.some((x) => x.kind === 'bookmark')).toBe(true);
    expect(m.filter((x) => x.kind === 'pull').length).toBe(tr.pullsRaw.length);
    const keys = m.map((x) => `${x.kind}:${Math.round(x.ms / 100)}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('[ and ] step marker to marker, never onto the one the playhead is parked on', () => {
    const ms = [{ ms: 1000 }, { ms: 5000 }, { ms: 9000 }].map((x) => ({ ...x, kind: 'event' as const, label: '' }));
    expect(stepMarker(ms, 0, 1)?.ms).toBe(1000);
    expect(stepMarker(ms, 5000, 1)?.ms).toBe(9000);
    expect(stepMarker(ms, 5000, -1)?.ms).toBe(1000);
    expect(stepMarker(ms, 9500, 1)).toBeNull();
    expect(stepMarker(ms, 500, -1)).toBeNull();
  });
});

describe('frame stepping', () => {
  const t = [1000, 1200, 1400, 1600, 3000, 3200]; // 200 ms samples with a gap
  it('one frame is one recorded sample, across gaps, clamped to the trip', () => {
    expect(stepFrame(t, 1000, 0, 1)).toBe(200);
    expect(stepFrame(t, 1000, 600, 1)).toBe(2000); // over the recording gap to the next real sample
    expect(stepFrame(t, 1000, 2000, -1)).toBe(600);
    expect(stepFrame(t, 1000, 0, -1)).toBe(0);
    expect(stepFrame(t, 1000, 2200, 10)).toBe(2200);
    expect(stepFrame(t, 1000, 0, 10)).toBe(2200);
  });
  it('between samples (after a seek), back lands on the sample at or before the playhead first', () => {
    expect(stepFrame(t, 1000, 300, -1)).toBe(200);
    expect(stepFrame(t, 1000, 300, 1)).toBe(400);
  });
  it('real trip: 10 forward then 10 back returns to the same sample', () => {
    const tr = real(); const tt = tr.b.columns.t as number[];
    const start = tt[50] - tr.t0;
    expect(stepFrame(tt, tr.t0, stepFrame(tt, tr.t0, start, 10), -10)).toBe(start);
  });
});

describe('keyboard map and input guard', () => {
  const body = { tagName: 'BODY' }, input = { tagName: 'INPUT', type: 'text' }, area = { tagName: 'TEXTAREA' }, ce = { tagName: 'DIV', isContentEditable: true };
  it('maps the documented keys', () => {
    expect(shortcutFor(key(' '), body)).toBe('playPause');
    expect(shortcutFor(key('f'), body)).toBe('fullscreen');
    expect(shortcutFor(key('ArrowLeft'), body)).toBe('frameBack');
    expect(shortcutFor(key('ArrowRight', { shiftKey: true }), body)).toBe('frameFwd10');
    expect(shortcutFor(key('['), body)).toBe('prevMarker');
    expect(shortcutFor(key(']'), body)).toBe('nextMarker');
    expect(shortcutFor(key('H', { ctrlKey: true, shiftKey: true }), body)).toBe('toggleTop');
    expect(shortcutFor(key('T', { metaKey: true, shiftKey: true }), body)).toBe('toggleTimeline');
    expect(shortcutFor(key('F', { ctrlKey: true, shiftKey: true }), body)).toBe('fullscreen');
  });
  it('single keys never fire while typing in Coach or any text field', () => {
    for (const el of [input, area, ce, { tagName: 'SELECT' }]) {
      for (const k of [key(' '), key('f'), key('ArrowLeft'), key('ArrowRight', { shiftKey: true }), key('['), key(']'), key('?')]) expect(shortcutFor(k, el)).toBeNull();
    }
    expect(isTyping({ tagName: 'INPUT', type: 'password' })).toBe(true);
    expect(isTyping({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
  });
  it('the Ctrl/Cmd+Shift chords still work from a text field; plain Ctrl+key is left to the browser', () => {
    expect(shortcutFor(key('H', { ctrlKey: true, shiftKey: true }), input)).toBe('toggleTop');
    expect(shortcutFor(key('f', { ctrlKey: true }), body)).toBeNull();
    expect(shortcutFor(key('ArrowLeft', { altKey: true }), body)).toBeNull();
  });
  it('full view hides both bars, and brings both back from full view', () => {
    expect(fullscreenToggle(false, true)).toEqual({ topCollapsed: true, timelineOpen: false });
    expect(fullscreenToggle(true, true)).toEqual({ topCollapsed: true, timelineOpen: false });
    expect(fullscreenToggle(true, false)).toEqual({ topCollapsed: false, timelineOpen: true });
  });
});

describe('layout breakpoints', () => {
  it('widescreen: Trips sidebar and Coach both docked', () => {
    expect(layoutFor(1920, true, true)).toEqual({ sidebar: 'open', coach: 'docked' });
    expect(layoutFor(2560, true, true)).toEqual({ sidebar: 'open', coach: 'docked' });
  });
  it('narrowing: Trips folds to the rail first, then Coach becomes a drawer', () => {
    const w = [1920, 1600, 1500, 1400, 1300, 1240, 1200, 1100, 900];
    const L = w.map((x) => layoutFor(x, true, true));
    const firstRail = L.findIndex((l) => l.sidebar === 'rail');
    const firstDrawer = L.findIndex((l) => l.coach === 'drawer');
    expect(firstRail).toBeGreaterThan(0);
    expect(firstDrawer).toBeGreaterThan(firstRail);
    expect(L[L.length - 1]).toEqual({ sidebar: 'rail', coach: 'drawer' });
  });
  it("the user's choices win when there is room", () => {
    expect(layoutFor(1920, false, true).sidebar).toBe('rail');
    expect(layoutFor(1920, true, false)).toEqual({ sidebar: 'open', coach: 'closed' });
  });
});

describe('zoom window', () => {
  it('centers on the playhead, clamped to the trip', () => {
    expect(zoomWindow(60_000, 600_000, 30_000)).toEqual({ from: 45_000, to: 75_000 });
    expect(zoomWindow(2_000, 600_000, 30_000)).toEqual({ from: 0, to: 30_000 });
    expect(zoomWindow(599_000, 600_000, 30_000)).toEqual({ from: 570_000, to: 600_000 });
    expect(zoomWindow(5_000, 8_000, 30_000)).toEqual({ from: 0, to: 8_000 });
  });
  it('ticks stay readable', () => {
    for (const s of [10_000, 30_000, 120_000]) expect(s / tickStep(s)).toBeLessThanOrEqual(12);
  });
});

describe('Coach moment context', () => {
  it('captures the playhead or the selected range, with samples and no GPS', () => {
    const tr = analyze(demoTrip());
    expect(tr.b.columns.lat?.some((v) => v != null)).toBe(true); // the demo has GPS, so this checks stripping
    const at = momentContext(tr, { cursorMs: 65_000, range: null });
    expect(at.label).toBe('[1:05]');
    expect(at.text).toContain('rpm');
    const rg = momentContext(tr, { cursorMs: 0, range: [60_000, 90_000] });
    expect(rg.label).toBe('[1:00]–[1:30]');
    expect(rg.text.split('\n').length).toBeGreaterThan(20);
    for (const text of [at.text, rg.text]) expect(text).not.toMatch(/lat|lon|heading|alt\b/i);
  });
});

describe('Workbench and Setup A/B in the chosen units (2026-12-26)', () => {
  test('US lanes read converted columns: mph, psi, °F; metric keeps the recording', () => {
    const tr = withUnits(real(), 'us');
    const us = lanesIn(PRESETS.engine.lanes, 'us'), boost = us.find((l) => l.id === 'boost')!, temps = us.find((l) => l.id === 'temps')!;
    expect([boost.unit, boost.keys[0].col, temps.unit]).toEqual(['psi', 'u.boost', '°F']);
    const i = tr.b.columns.boost.findIndex((v) => v != null && v !== 0);
    expect(tr.b.columns['u.boost'][i]).toBeCloseTo((tr.b.columns.boost[i] as number) * 0.145038, 3);
    expect(us.find((l) => l.id === 'rpm')).toEqual(PRESETS.engine.lanes[0]);
    expect(lanesIn(PRESETS.driving.lanes, 'metric')[0]).toMatchObject({ unit: 'km/h', keys: [{ col: 'speed' }] });
  });
  test('a temperature difference is scaled, not shifted by 32', () => {
    expect(convRise('us', 10)).toBe(18);
    expect(convRise('metric', 10)).toBe(10);
  });
  test('gears read 1st, 2nd, 3rd, 4th', () => {
    expect([1, 2, 3, 4, 5, 6].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '5th', '6th']);
  });
  test("a real drive's outside temperature is the weather's, never the car's own sensor", () => {
    const b = demoTrip(), columns = { ...b.columns, 'v.ambient': b.columns.t.map(() => -5) };
    const drive = (weather: object | null) => analyze({ ...b, columns, weather: weather as any, trip: { ...b.trip, source: 'obd' } });
    const w = drive({ tempC: 10 });
    expect(w.atmos.ambientC).toBe(10);
    expect(new Set(w.b.columns['v.ambient'])).toEqual(new Set([10]));
    const none = drive(null);
    expect(none.atmos.ambientC).toBeNull();
    expect(none.b.columns['v.ambient']).toBeUndefined();
    expect(none.b.channels.some((c) => c.key === 'v.ambient')).toBe(false);
  });
});
