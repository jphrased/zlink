import { describe, expect, test } from '@jest/globals';
import { cueKind, CueLead, cueLabel, HEAT, HeatGuard, type HeatIn, landingRpm, parseCueKind, ShiftTargetHold, TARGET_HOLD_MS } from '../packages/telemetry-core/src/shiftCues';
import { ShiftLight } from '../packages/telemetry-core/src/shiftLight';
import { SHIFT_POINTS, SHIFT_POINTS_ID, shiftPointFor } from '../packages/telemetry-core/src/shiftPoints';
import { coachView } from '../packages/telemetry-core/src/coach';
import { coachLevel } from '../src/ui/chargeBar';
import { eventMarkers } from '../desktop/src/workspace';

describe('steady target', () => {
  const drive = (steady: boolean) => {
    // 2nd gear, half gas, lift to shift at 3,300: the raw Daily point falls from 3,650 to 2,800 under the engine
    const h = new ShiftTargetHold(), sl = new ShiftLight();
    const events: string[] = [];
    let armed = false;
    for (let t = 0; t <= 2000; t += 50) {
      const gas = t < 1500 ? 50 : Math.max(0, 50 - (t - 1500) / 5), rpm = t < 1500 ? 2500 + t * 0.5 : 3250;
      const raw = shiftPointFor('daily', 2, gas);
      const target = steady ? h.feed({ t, target: raw, gear: 2, mode: 'daily', armed }) : raw;
      const o = sl.feed({ t, rpm, gear: 2, throttle: gas, kph: 40, target, leadRpm: 0 });
      armed = ['ready', 'shift', 'overRev'].includes(o.stage);
      if (o.event) events.push(o.event);
    }
    return events;
  };
  test('lifting to shift no longer calls a shift', () => {
    expect(drive(false)).toContain('shift');
    expect(drive(true)).toEqual([]);
  });
  test('stays up for the hold, then follows the gas down', () => {
    const h = new ShiftTargetHold(), f = (t: number, target: number) => h.feed({ t, target, gear: 3, mode: 'daily', armed: false });
    expect(f(0, 4000)).toBe(4000);
    expect(f(TARGET_HOLD_MS, 2850)).toBe(4000);
    expect(f(TARGET_HOLD_MS + 1, 2850)).toBe(2850);
  });
  test('the clutch (no gear for a moment) keeps it, the next gear drops it', () => {
    const h = new ShiftTargetHold();
    h.feed({ t: 0, target: 4000, gear: 2, mode: 'daily', armed: true });
    expect(h.feed({ t: 100, target: 4000, gear: null, mode: 'daily', armed: true })).toBe(4000);
    expect(h.feed({ t: 200, target: 2850, gear: 3, mode: 'daily', armed: true })).toBe(2850);
  });
});

describe('no lugging', () => {
  test('flooring it while a light-gas cue is armed raises the target at once', () => {
    const h = new ShiftTargetHold();
    expect(h.feed({ t: 0, target: shiftPointFor('daily', 2, 20), gear: 2, mode: 'daily', armed: true })).toBe(2800);
    expect(h.feed({ t: 50, target: shiftPointFor('daily', 2, 100), gear: 2, mode: 'daily', armed: true })).toBe(4500);
  });
  test('from 40 % gas up the locked table lands every next gear at 2,175 rpm or more', () => {
    const lands = [1, 2, 3, 4, 5].flatMap((gear) => Array.from({ length: 61 }, (_, i) => landingRpm(gear, shiftPointFor('daily', gear, 40 + i)!)!));
    expect(Math.min(...lands)).toBe(2175); // 1→2 at 40 % gas
    expect(landingRpm(2, SHIFT_POINTS.dailyFull[1])).toBe(3145);
    expect(landingRpm(6, 5000)).toBeNull();
  });
});

describe('cue lead', () => {
  const climb = (rate: number, dt: number, handMs = 250, ageMs = 0) => { const c = new CueLead(); let o = c.feed({ t: 0, rpm: 3000, gear: 2, ageMs, handMs }); for (let t = dt; t <= 1000; t += dt) o = c.feed({ t, rpm: 3000 + (rate * t) / 1000, gear: 2, ageMs, handMs }); return o; };
  test('climb rate times reading delay plus reaction', () => {
    const o = climb(1000, 100, 250, 20);
    expect(o.rate).toBeCloseTo(1000); expect(o.leadMs).toBeCloseTo(320); expect(o.rpm).toBeCloseTo(320);
  });
  test('faster climbs lead more, falling rpm not at all', () => {
    expect(climb(2000, 100).rpm).toBeGreaterThan(climb(500, 100).rpm * 3.9);
    expect(climb(-800, 100).rpm).toBe(0);
  });
  test('nothing from too few readings, after a gap, in a new gear, without a gear, or from a blip', () => {
    const c = new CueLead(), f = (t: number, rpm: number, gear: number | null = 2) => c.feed({ t, rpm, gear, ageMs: 0, handMs: 250 }).rpm;
    f(0, 3000); expect(f(100, 3100)).toBe(0); expect(f(200, 3200)).toBeGreaterThan(0);
    expect(f(300, 3300, null)).toBe(0); expect(f(400, 3400)).toBeGreaterThan(0);
    expect(f(2000, 3500)).toBe(0); f(2100, 3600); expect(f(2200, 3700)).toBeGreaterThan(0);
    expect(f(2300, 2700, 3)).toBe(0);
    expect(climb(6000, 100).rpm).toBe(0);
  });
  test('capped even with a stale reading', () => { expect(climb(1000, 100, 600, 900).leadMs).toBe(700); });
  test('Get Ready comes half a second before Shift Now at full gas, and never moves Shift Now', () => {
    const cues = (rate: number, climb: boolean, ease = Infinity) => {
      const sl = new ShiftLight(), c = new CueLead(), out: { e: string; t: number }[] = [];
      for (let t = 0, rpm = 3000; t < 6000 && !out.some((x) => x.e === 'shift'); t += 50) {
        rpm += ((t > ease ? rate / 8 : rate) * 50) / 1000;
        const l = c.feed({ t, rpm, gear: 2, ageMs: 30, handMs: 250 });
        const o = sl.feed({ t, rpm, gear: 2, throttle: 100, kph: 60, target: 5150, leadRpm: l.rpm, ...(climb ? { climb: l.rate } : {}) });
        if (o.event) out.push({ e: o.event, t });
      }
      return out;
    };
    const was = cues(1700, false), now = cues(1700, true);
    expect(was.map((x) => x.e)).toEqual(['ready', 'shift']); expect(now.map((x) => x.e)).toEqual(['ready', 'shift']);
    expect(was[1].t - was[0].t).toBeLessThanOrEqual(200);
    expect(now[1].t - now[0].t).toBeGreaterThanOrEqual(450);
    expect(now[1].t).toBe(was[1].t);
    expect(cues(400, true)).toEqual(cues(400, false)); // a gentle climb keeps its 300 rpm
    expect(cues(1700, true, 800).filter((x) => x.e === 'ready')).toHaveLength(1); // easing off: no second tap
  });
  test('cruising under the shift point: one Get Ready, not one every few seconds (Jan 1: six in a row)', () => {
    const drive = (climb: boolean) => {
      const sl = new ShiftLight(), c = new CueLead(), out: { e: string; t: number }[] = [];
      const go = (ms: number, rpm: (x: number) => number, throttle = 25) => { for (let i = 0; i < ms; i += 100, t += 100) { const r = rpm(i / ms), l = c.feed({ t, rpm: r, gear: 4, ageMs: 30, handMs: 250 }); const o = sl.feed({ t, rpm: r, gear: 4, throttle, kph: 80, target: 2900, leadRpm: l.rpm, ...(climb ? { climb: l.rpm > 0 ? l.rate : 0 } : {}) }); if (o.event) out.push({ e: o.event, t }); } };
      let t = 0;
      go(2000, () => 2300);
      for (let k = 0; k < 4; k++) go(4000, (x) => 2450 + 200 * Math.sin(2 * Math.PI * x)); // over the line and back, four times
      const cruise = out.length;
      go(600, (x) => 2450 + 1200 * x, 90); // now a real pull
      return { cruise, pull: out.slice(cruise).map((x) => x.e) };
    };
    expect(drive(false).cruise).toBe(4);
    expect(drive(true).cruise).toBe(1);
    expect(drive(true).pull).toEqual(['ready', 'shift']);
  });
  test('a hard pull in 3rd reaches the target when the hand moves, not after it', () => {
    const at = (lead: boolean) => { const sl = new ShiftLight(), c = new CueLead(); for (let t = 0; ; t += 40) { const rpm = 5000 + 1.2 * t; const l = c.feed({ t, rpm, gear: 3, ageMs: 3, handMs: 250 }).rpm; const o = sl.feed({ t, rpm, gear: 3, throttle: 100, kph: 120, target: 6700, ...(lead ? { leadRpm: l } : {}) }); if (o.event === 'shift') return rpm + 1.2 * 250; } };
    expect(at(false)).toBeGreaterThan(6800);
    expect(at(true)).toBeGreaterThan(6600); expect(at(true)).toBeLessThanOrEqual(6700 + 50);
  });
});

describe('heat first', () => {
  const lim = { coolC: 108, oilC: 130 };
  const run = (g: HeatGuard, from: number, ms: number, x: Partial<HeatIn>) => { let o = null as ReturnType<HeatGuard['feed']>; for (let t = from; t <= from + ms; t += 100) o = g.feed({ t, coolC: 90, oilC: 95, coolAge: 0, oilAge: 0, limits: lim, ...x }); return o; };
  test('on after 5 s over the limit, off after 5 s well under it', () => {
    const g = new HeatGuard();
    expect(run(g, 0, HEAT.holdMs - 100, { coolC: 109 })).toBeNull();
    expect(run(g, HEAT.holdMs, 100, { coolC: 109 })).toMatchObject({ kind: 'coolant', tempC: 109, limitC: 108 });
    expect(run(g, 6000, 20000, { coolC: 106 })).toMatchObject({ kind: 'coolant' }); // under, but not by 3 °C
    expect(run(g, 26100, 4000, { coolC: 104 })).not.toBeNull();
    expect(run(g, 30200, 1500, { coolC: 104 })).toBeNull();
  });
  test('oil counts too, a spike or an old reading does not, and a lost reading does not clear it', () => {
    const g = new HeatGuard();
    run(g, 0, 3000, { oilC: 131 }); expect(run(g, 3100, 4000, { oilC: 129 })).toBeNull();
    expect(run(g, 7200, 8000, { oilC: 131, oilAge: 20_000 })).toBeNull();
    expect(run(g, 15300, 6000, { oilC: 131 })).toMatchObject({ kind: 'oil' });
    expect(run(g, 21400, 8000, { oilC: null, oilAge: null })).toMatchObject({ kind: 'oil', tempC: 131 });
  });
  test('Coach shows it instead of an armed shift', () => {
    const v = coachView({ live: true, noRpm: false, rpmAgeMs: 10, rpm: 6500, gear: 3, heat: { kind: 'coolant', text: '228°F' }, sl: { stage: 'shift', rpmToShift: 0, secToShift: null, nextGear: 4, quality: null, target: 6700 } });
    expect(v).toMatchObject({ state: 'hot', action: 'ENGINE HOT', detail: 'COOLANT 228°F · BACK OFF' });
    expect(coachLevel('hot', 3000, null)).toBe(1);
  });
});

describe('cue record', () => {
  const c = { stage: 'shift' as const, from: 3, to: 4, mode: 'cold', points: SHIFT_POINTS_ID, target: 2850, rpm: 2791, lead: 60 };
  test('round trip and plain text', () => {
    expect(parseCueKind(cueKind(c))).toEqual(c);
    expect(cueLabel(cueKind(c))).toBe(`Shift now 3→4 at 2,791 rpm · target 2,850 · Daily, warming up · points ${SHIFT_POINTS_ID}`);
    expect(cueLabel('cue:heat:coolant:109:108')).toBe('Engine hot: coolant 228 °F (limit 226), shift cues off');
    expect(parseCueKind('sl:good:34')).toBeNull(); expect(cueLabel('obdDrop')).toBeNull();
  });
  test('Studio marks the cues that asked for something, not every Get Ready', () => {
    const tr = { t0: 0, s: [], gaps: [], pullsRaw: [], b: { events: [{ t: 1000, kind: cueKind(c), label: 'x' }, { t: 900, kind: cueKind({ ...c, stage: 'ready' }), label: 'y' }] } };
    expect(eventMarkers(tr as never, [], 5000).map((m) => m.label)).toEqual(['x']);
  });
});
