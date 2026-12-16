/**
 * Landscape cockpit + landscape replay (v1.1 redesign): the pure pieces that keep every view consistent.
 * Gear tile, chart gear lane and shift card all read gearView(); the RPM strip is linear to 7,000 rpm;
 * boost recovery, rev-match and the event score come only from recorded samples.
 */
import { describe, expect, test } from '@jest/globals';
import { tachSegments,
  activeShift, boostRecovery, canShowBoth, focusRange, gearView, idxAtTime, keyAge, recordingGaps, revMatch, rpmStrip, RPM_SCALE_MAX, shiftScore, shiftWindows, valueState, replayTileState,
} from '../src/cockpit/replayModel';
import { PlaybackClock } from '../src/replay/playback';
import { rz34Paths, STAGE_ORDER, stageStyle } from '../src/cockpit/rz34Mesh';
import { ACCENTS, accentColor, SEM } from '../src/cockpit/accent';
import { rpmAt } from '../packages/telemetry-core/src/gearRatio';
import type { Sample } from '../src/telemetry/types';

const T0 = 1_765_000_000_000;
function smp(i: number, o: Partial<Sample> = {}): Sample {
  return { t: T0 + i * 190, lat: null, lon: null, alt: null, heading: null, speed: 70, rpm: 3000, throttle: 30, boost: 0, gear: 4, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: {}, ...o };
}

describe('RPM strip', () => {
  test('is linear to 7,000 rpm: 3,471 rpm fills about half', () => {
    const { segs, fillFrac, targetFrac } = rpmStrip(3471, 40, 6200);
    expect(RPM_SCALE_MAX).toBe(7000);
    expect(fillFrac).toBeCloseTo(0.496, 2);
    const lit = segs.filter((s) => s.lit).length;
    expect(lit).toBeGreaterThanOrEqual(19);
    expect(lit).toBeLessThanOrEqual(21);
    expect(targetFrac).toBeCloseTo(6200 / 7000, 5);
  });
  test('zones: near = last 600 rpm before the target, over = past it; unknown rpm lights nothing', () => {
    const { segs } = rpmStrip(7000, 70, 6200);
    expect(segs.slice(0, 55).every((s) => s.zone === 'normal')).toBe(true);
    expect(segs[58].zone).toBe('near');
    expect(segs[63].zone).toBe('over');
    expect(rpmStrip(null, 36, 6200).segs.some((s) => s.lit)).toBe(false);
  });
});

describe('gear at the cursor', () => {
  // 4 → 3 downshift: clutch in at i=20, new gear locks at i=23 (ms = 3 × 190)
  const samples = Array.from({ length: 60 }, (_, i) => smp(i, { gear: i < 20 ? 4 : i < 23 ? null : 3 }));
  const windows = shiftWindows(samples, [{ idx: 23, from: 4, to: 3, ms: 570, mismatchPct: 1.2, slip: false }]);
  test('shows "4 → 3 · SHIFTING" during the detected transition, then the confirmed gear', () => {
    expect(gearView(samples[21].t, samples[21], windows)).toEqual({ text: '4 → 3', sub: 'SHIFTING', kind: 'shifting' });
    expect(gearView(samples[23].t, samples[23], windows).text).toBe('3');
    expect(gearView(samples[10].t, samples[10], windows).text).toBe('4');
  });
  test('the tile never says "—" while a shift window is active, even though the gear sample is blank', () => {
    expect(samples[21].gear).toBeNull();
    expect(gearView(samples[21].t, samples[21], windows).kind).toBe('shifting');
  });
  test('"—" when the gear is unavailable (phone/watch trip, or no ratio match outside a shift); never N or R', () => {
    expect(gearView(samples[10].t, samples[10], windows, false).text).toBe('—');
    const s = smp(40, { gear: null });
    expect(gearView(s.t, s, windows).text).toBe('—');
    expect(['N', 'R']).not.toContain(gearView(s.t, s, windows).text);
  });
  test('activeShift covers the window and a short tail (drivetrain highlight)', () => {
    expect(activeShift(samples[22].t, windows)?.to).toBe(3);
    expect(activeShift(samples[23].t + 500, windows)).not.toBeNull();
    expect(activeShift(samples[23].t + 2000, windows)).toBeNull();
  });
  test('idxAtTime is the last sample at or before t', () => {
    expect(idxAtTime(samples, samples[5].t + 100)).toBe(5);
    expect(idxAtTime(samples, T0 - 1)).toBe(0);
  });
});

describe('shift analysis from recorded samples only', () => {
  const tire = 2.12;
  test('rev-match target uses the FS6R31A ratio at road speed; actual is the recorded rpm', () => {
    const lockRpm = rpmAt(3, 72, tire) + 40;
    const samples = Array.from({ length: 40 }, (_, i) => smp(i, { speed: 72, rpm: i === 23 ? lockRpm : 3000 }));
    const [w] = shiftWindows(samples, [{ idx: 23, from: 4, to: 3, ms: 570 }]);
    const r = revMatch(samples, w, tire)!;
    expect(r.target).toBe(Math.round(rpmAt(3, 72, tire)));
    expect(r.diff).toBe(40);
  });
  test('boost recovery: ok / target not reached / no boost before / recording gap', () => {
    const base = (f: (i: number) => number) => Array.from({ length: 60 }, (_, i) => smp(i, { boost: f(i) }));
    const rec = base((i) => (i < 20 ? 80 : i < 23 ? -20 : i < 28 ? 30 : 75));
    const [w] = shiftWindows(rec, [{ idx: 23, from: 3, to: 4, ms: 570 }]);
    const ok = boostRecovery(rec, w);
    expect(ok.state).toBe('ok');
    if (ok.state === 'ok') { expect(ok.ms).toBe(5 * 190); expect(ok.threshold).toBeCloseTo(72); }
    expect(boostRecovery(base((i) => (i < 20 ? 80 : 30)), w).state).toBe('notReached');
    expect(boostRecovery(base(() => 5), w).state).toBe('noBoost');
    const gap = base((i) => (i < 20 ? 80 : 30)).map((s, i) => (i > 25 ? { ...s, t: s.t + 3000 } : s));
    const [wg] = shiftWindows(gap, [{ idx: 23, from: 3, to: 4, ms: 570 }]);
    expect(boostRecovery(gap, wg).state).toBe('gap');
  });
  test('event score is derived and bounded', () => {
    expect(shiftScore({ mismatchPct: 0, slip: false, ms: 400 })).toBe(100);
    expect(shiftScore({ mismatchPct: 5, slip: true, ms: 1000 })).toBe(100 - 15 - 15 - 10);
    expect(shiftScore({ mismatchPct: 80, slip: true, ms: 5000 })).toBe(0);
  });
  test('Focus Shift window is clamped to the trip', () => {
    const samples = Array.from({ length: 30 }, (_, i) => smp(i));
    const [w] = shiftWindows(samples, [{ idx: 2, from: 1, to: 2, ms: 300 }]);
    const [a, b] = focusRange(samples, w);
    expect(a).toBe(samples[0].t);
    expect(b).toBeLessThanOrEqual(samples[29].t);
  });
});

describe('data honesty', () => {
  test('gaps over 2 s are reported, not bridged', () => {
    const s = [smp(0), smp(1), { ...smp(2), t: smp(1).t + 2600 }, { ...smp(3), t: smp(1).t + 2790 }];
    expect(recordingGaps(s)).toEqual([[s[1].t, s[2].t]]);
  });
  test('key age follows fresh readings; value states', () => {
    const s = [smp(0, { v: { oil: 90 }, fresh: ['oil'] }), smp(1, { v: { oil: 90 }, fresh: [] }), smp(2, { v: { oil: 90 }, fresh: [] })];
    expect(keyAge(s, 2, 'oil')).toBe(380);
    expect(keyAge(s, 2, 'coolant')).toBeNull();
    expect(valueState({ present: false })).toBe('unavailable');
    expect(valueState({ present: true, ageMs: 5000, staleMs: 3000 })).toBe('stale');
    expect(valueState({ present: true, derived: true })).toBe('derived');
    expect(valueState({ present: true, demo: true })).toBe('demo');
  });
  test('Both views only when the stage is wide enough', () => {
    expect(canShowBoth(560, 160)).toBe(true);
    expect(canShowBoth(400, 160)).toBe(false);
  });
});

describe('tapered tach', () => {
  test('linear fill, ramp into the target, red past it', () => {
    const t = tachSegments(3500, 42, 6200);
    expect(t.filter((x) => x.lit).length).toBe(21); // 3,500 of 7,000 = half
    expect(t[0].zone).toBe('normal');
    const near = t.filter((x) => x.zone === 'near');
    expect(near[0].ramp).toBeLessThan(near[near.length - 1].ramp);
    expect(t[41].zone).toBe('over');
    expect(tachSegments(null, 42, 6200).some((x) => x.lit)).toBe(false);
  });
});

describe('RZ34 wireframe + accents', () => {
  test('the sculpted stage projects inside the box and has every layer', () => {
    const W = 367, H = 300, p = rz34Paths(W, H);
    for (const k of STAGE_ORDER) expect(p[k].length).toBeGreaterThan(10);
    const nums = (p.shell + p.sil + p.tire).match(/-?\d+(\.\d+)?/g)!.map(Number);
    const xs = nums.filter((_, i) => i % 2 === 0), ys = nums.filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0); expect(Math.max(...xs)).toBeLessThanOrEqual(W);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0); expect(Math.max(...ys)).toBeLessThanOrEqual(H);
    expect(rz34Paths(W, H)).toEqual(p); // deterministic, safe to memoise
  });
  test('back faces are culled: the shell is one visible side, not a see-through cage', () => {
    const p = rz34Paths(600, 400);
    // every shell quad is also in exactly one shade layer (same count of closed polygons)
    const n = (d: string) => (d.match(/Z/g) ?? []).length;
    expect(n(p.shell)).toBe(n(p.shade0) + n(p.shade1) + n(p.shade2) + n(p.shade3) + n(p.shade4));
    expect(n(p.shell)).toBeGreaterThan(100);
  });
  test('accents light only on their own evidence', () => {
    const rest = stageStyle({ drive: false, intake: 0, wheels: false, engine: false }, '#F5C400');
    const live = stageStyle({ drive: true, intake: 1, wheels: true, engine: true }, '#F5C400');
    expect(rest.drive!.strokeOpacity!).toBeLessThan(0.1);
    expect(live.drive!.strokeOpacity).toBe(1);
    expect(rest.intake!.strokeOpacity!).toBeLessThan(0.1);
    expect(live.intake!.strokeOpacity!).toBeGreaterThan(0.9);
    expect(rest.rim!.stroke).not.toBe('#F5C400');
    expect(rest.lampfill!.fill).toBe(live.lampfill!.fill); // tail lamps are always the semantic red
  });
  test('six accents, Ice Cyan default; semantic colours are not accents', () => {
    expect(ACCENTS.map((a) => a.label)).toEqual(['Ice Cyan', 'Z-Yellow', 'NISMO Red', 'Electric Cyan', 'Amber', 'White']);
    expect(accentColor(undefined)).toBe('#38BDF8');
    expect(ACCENTS.map((a) => a.color)).not.toContain(SEM.crit);
  });
});

describe('landscape replay readouts during a recording gap', () => {
  // 5.2 Hz samples with a 2.6 s hole (like the 09:37 gap in trip 351ba681): boost/pedal/temps held from the last sample
  const pre = Array.from({ length: 20 }, (_, i) => smp(i, { boost: 12, throttle: 80, v: { pedal: 80, oil: 110, coolant: 92, iat: 40 }, fresh: ['pedal', 'oil', 'coolant', 'iat'] }));
  const lastT = pre[pre.length - 1].t;
  const post = Array.from({ length: 10 }, (_, i) => smp(0, { t: lastT + 2600 + i * 190, boost: 3, throttle: 20, v: { pedal: 20, oil: 111, coolant: 92, iat: 41 }, fresh: ['pedal', 'oil', 'coolant', 'iat'] }));
  const s = [...pre, ...post];
  const at = (msIntoGap: number) => {
    const c = new PlaybackClock(s);
    c.seekMs(lastT - s[0].t + msIntoGap);
    const snap = c.snap();
    const t = s[0].t + snap.ms;
    return { snap, tile: (k: string, derived = false) => replayTileState(s, snap.idx, k, { t, inGap: snap.inGap, derived, demo: false }) };
  };
  test('every tile says GAP even when the held value is only 0.5 s old (it used to read as live)', () => {
    const { snap, tile } = at(500);
    expect(snap.inGap).toBe(true);
    for (const k of ['boost', 'pedal']) expect(tile(k, true)).toBe('gap');
    for (const k of ['oil', 'coolant', 'iat']) expect(tile(k)).toBe('gap');
  });
  test('a demo trip in a gap is still GAP, not SIM; a missing PID stays unavailable', () => {
    const { snap } = at(1200);
    const t = s[0].t + snap.ms;
    expect(replayTileState(s, snap.idx, 'boost', { t, inGap: true, derived: true, demo: true })).toBe('gap');
    expect(replayTileState(s, snap.idx, 'fuel', { t, inGap: true })).toBe('unavailable');
  });
  test('outside the gap the tiles are live again', () => {
    const c = new PlaybackClock(s);
    c.seekMs(post[2].t - s[0].t);
    const snap = c.snap();
    expect(snap.inGap).toBe(false);
    const t = s[0].t + snap.ms;
    expect(replayTileState(s, snap.idx, 'boost', { t, inGap: snap.inGap, derived: true })).toBe('derived');
    expect(replayTileState(s, snap.idx, 'oil', { t, inGap: snap.inGap })).toBe('measured');
  });
});

