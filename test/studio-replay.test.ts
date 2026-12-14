import { describe, expect, it } from '@jest/globals';
/**
 * Studio Replay (desktop/src/shifts.ts) reads shifts with the same telemetry-core helpers as the phone's
 * landscape replay. Runs on the fixture derived from Jay's real trip 351ba681 (no GPS), which has no
 * summary.shifts, so it exercises the shift-event fallback.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTripBundle } from '@core/bundle';
import { gearView } from '@core/cockpit/replayModel';
import { analyze } from '../desktop/src/analysis';
import { boostText, gearKnown, studioShifts } from '../desktop/src/shifts';

const text = readFileSync(join(__dirname, 'fixtures', 'studio-351ba681-derived.zlink-trip'), 'utf8');
const load = () => { const r = parseTripBundle(text); if (!r.ok) throw new Error(r.error); return r.bundle; };

describe('Studio shifts', () => {
  it('falls back to shift events when the bundle has no shift log', () => {
    const tr = analyze(load());
    const sh = studioShifts(tr);
    expect(sh.length).toBe(1);
    expect(sh[0]).toMatchObject({ from: 5, to: 4, from_: 'event' });
    expect(sh[0].tLock).toBe(tr.s[sh[0].idx].t);
    expect(sh[0].tStart).toBeLessThan(sh[0].tLock);
    expect(sh[0].ms).toBeUndefined(); // duration not measured for event-only shifts
  });

  it('one gear answer: SHIFTING inside the window, the recorded gear after lock', () => {
    const tr = analyze(load());
    const [w] = studioShifts(tr);
    expect(gearKnown(tr)).toBe(true);
    expect(gearView((w.tStart + w.tLock) / 2, tr.s[w.idx], [w], true)).toMatchObject({ text: '5 → 4', kind: 'shifting' });
    const after = gearView(w.tLock, tr.s[w.idx], [w], true);
    expect(after.kind).toBe('gear');
    expect(after.text).toBe(String(tr.s[w.idx].gear));
  });

  it('prefers the phone shift log when present and keeps its measured fields', () => {
    const b = load();
    const tr = analyze({ ...b, summary: { ...b.summary, shifts: [{ idx: 50, from: 3, to: 4, quality: 'smooth', mismatchPct: 2, slip: false, ms: 500 }, { idx: 99999, from: 1, to: 2 }] } });
    const sh = studioShifts(tr);
    expect(sh.length).toBe(1); // out-of-range idx dropped
    expect(sh[0]).toMatchObject({ from_: 'log', quality: 'smooth', ms: 500 });
    expect(sh[0].tLock - sh[0].tStart).toBe(500);
    expect(sh[0].score).toBe(94); // 100 − 2 % × 3
  });

  it('labels boost recovery honestly', () => {
    expect(boostText({ state: 'notReached', threshold: 90 })).toMatch(/Target not reached/);
    expect(boostText({ state: 'noBoost' })).toMatch(/Not in boost/);
    expect(boostText({ state: 'ok', ms: 850, threshold: 90, tEnd: 0 })).toBe('0.85 s to 90 %');
  });
});
