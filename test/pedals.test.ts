/** Pedal telemetry: gas source, clutch switch honesty (never inferred), shift timing, coaching colours, ghost, replay = live. */
import { expect, test } from '@jest/globals';
import { buildPedalTrack, clutchInPerShift, clutchOf, clutchReadout, gasOf, PedalFrame, PedalIn, PedalTracker } from '../packages/telemetry-core/src/pedals';
import { rpmAt } from '../packages/telemetry-core/src/gearRatio';
import { SimModel } from '../src/telemetry/simModel';
import { ShiftTracker } from '../src/telemetry/derived';
import { matchGear } from '../packages/telemetry-core/src/gearRatio';
import { analyzeTrip } from '../src/telemetry/tripAnalyzer';
import { csvText } from '../src/db/export';
import { settings } from '../src/telemetry/settings';
import type { Sample } from '../src/telemetry/types';

const CIRC = 2.07;
type Step = Partial<PedalIn> & { ms: number };
/** plays steps at `dt` ms; each step holds its values (rpm may be a function of 0..1 progress) */
function play(steps: Step[], dt = 50) {
  const tr = new PedalTracker(), out: PedalFrame[] = [];
  let t = 1_000_000;
  let cur: PedalIn = { t, gas: 0, clutch: false, rpm: 3000, gear: 3, kph: 80, gLon: 0, target: 6000, tireCircM: CIRC };
  for (const { ms, shift, ...p } of steps) {
    cur = { ...cur, ...p };
    for (let k = 0; k < ms / dt; k++) { out.push(tr.feed({ ...cur, t, shift: k === 0 ? shift : null })); t += dt; }
  }
  return out;
}
const pull = (over: Partial<PedalIn> = {}): Step[] => [{ ms: 1500, gas: 90, rpm: 4500, ...over }, { ms: 200, rpm: 5950 }];
const locked = { from: 3, to: 4, quality: 'smooth' as const };
const tones = (f: PedalFrame[]) => new Set(f.flatMap((x) => [x.gasTone, x.clutchTone]));

test('gas comes from the pedal, else the throttle plate, else nothing', () => {
  expect(gasOf({ throttle: 42, v: { pedal: 50 } })).toBe(42);
  expect(gasOf({ throttle: 42, v: { throttle: 42 } })).toBe(42);
  expect(gasOf({ throttle: 0, v: {} })).toBeNull();
  expect(clutchOf({})).toBeNull();
  expect(clutchOf({ clutchSw: 1 })).toBe(true);
  expect(clutchOf({ clutchSw: 0 })).toBe(false);
});

test('clean upshift: timed to the reading, green pulse, no amber or red', () => {
  const f = play([...pull(), { ms: 400, gas: 0, clutch: true, gear: null, rpm: 5200 }, { ms: 100, clutch: false, gear: 4, rpm: 4600, gas: 10, shift: locked }, { ms: 200, gas: 45 }, { ms: 1500, gas: 90 }]);
  const out = f.find((x) => x.edge?.kind === 'clutchOut')!;
  expect(out.edge!.ms).toBe(400);
  expect(out.edge!.resMs).toBe(50);
  const t = tones(f);
  expect(t.has('clean')).toBe(true); expect(t.has('warn')).toBe(false); expect(t.has('clash')).toBe(false);
  expect(f.some((x) => x.clutchTone === 'clean')).toBe(true);
  expect(f.some((x) => x.note === 'ON TIME')).toBe(true);
  expect(f[f.length - 1].gasTone).toBe('base'); // brief pulse, not a state
  expect(clutchReadout(out, 's')).toBe('0.40s');
  expect(clutchReadout(out, 'ms')).toBe('400 ms');
  const slow = play([{ ms: 600, gas: 0 }, { ms: 400, clutch: true, gear: null }, { ms: 200, clutch: false }], 200);
  expect(clutchReadout(slow[slow.length - 1], 'ms')).toBe('≈400 ms');
});

test('ghost follows the shift: hold, lift, ramp', () => {
  const f = play([...pull(), { ms: 400, gas: 0, clutch: true, gear: null }, { ms: 1000, clutch: false, gear: 4, rpm: 4600, gas: 60 }]);
  const seq = f.map((x) => x.ghost?.phase).filter((x, i, a) => x && x !== a[i - 1]);
  expect(seq).toEqual(['hold', 'lift', 'ramp', 'hold']);
  expect(f.some((x) => x.ring === 'open')).toBe(true);
  const ramps = f.filter((x) => x.ghost?.phase === 'ramp').map((x) => x.ghost!.hi);
  expect(ramps[0]).toBeLessThan(ramps[ramps.length - 1]);
});

test('gas over 15 % with the clutch in is amber; held hard on it is red', () => {
  const soft = play([...pull(), { ms: 400, gas: 30, clutch: true, gear: null, rpm: 5900 }, { ms: 800, gas: 30, clutch: false, gear: 4, rpm: 4600, shift: locked }]);
  expect(soft.some((x) => x.gasTone === 'warn' && x.note === 'OVERLAP')).toBe(true);
  expect(tones(soft).has('clash')).toBe(false);
  expect(tones(soft).has('clean')).toBe(false);
  const hard = play([...pull(), { ms: 500, gas: 90, clutch: true, gear: null, rpm: 6000 }]);
  expect(hard.some((x) => x.gasTone === 'clash' && x.note === 'CLASH')).toBe(true);
  // blipping up for a power downshift, far from the shift point, is never a red clash
  const power = play([{ ms: 1000, gas: 40, rpm: 3000 }, { ms: 500, gas: 60, clutch: true, gear: null, rpm: 4000 }, { ms: 500, clutch: false, gear: 2, rpm: 4000, shift: { from: 3, to: 2, quality: 'smooth' } }]);
  expect(tones(power).has('clash')).toBe(false);
  // the foot coming off just as the pedal goes down is not overlap
  const quick = play([...pull(), { ms: 100, gas: 60, clutch: true, gear: null }, { ms: 300, gas: 0 }]);
  expect(tones(quick)).toEqual(new Set(['base']));
});

test('a rev-match blip and pulling away from rest are not overlap', () => {
  const blip = play([{ ms: 1200, gas: 0, gLon: -0.4, rpm: 3000, gear: 4, kph: 80 }, { ms: 400, gas: 40, clutch: true, gear: null, rpm: 3200 }]);
  expect(tones(blip)).toEqual(new Set(['base']));
  expect(blip.some((x) => x.ghost?.phase === 'blip')).toBe(true);
  const launch = play([{ ms: 1000, kph: 0, gear: null, clutch: true, rpm: 900, gas: 0 }, { ms: 900, gas: 35, rpm: 2500 }]);
  expect(tones(launch)).toEqual(new Set(['base']));
});

test('late clutching nudges amber; over-rev is red', () => {
  const late = play([...pull(), { ms: 900, rpm: 6100 }]);
  expect(late.some((x) => x.clutchTone === 'warn' && x.note === 'LATE')).toBe(true);
  expect(play([{ ms: 200, rpm: 6780, gas: 90 }]).some((x) => x.gasTone === 'clash')).toBe(false);
  expect(play([{ ms: 200, rpm: 6800, gas: 90 }]).some((x) => x.note === 'OVER-REV')).toBe(true);
});

test('no clutch switch: clutch stays null, nothing clutch-related is claimed, gas still coached', () => {
  const f = play([...pull({ clutch: null }), { ms: 400, gas: 80, gear: null, rpm: 5900 }, { ms: 100, gas: 0, gear: 4, rpm: 4600 }]);
  expect(f.every((x) => x.clutch === null && x.clutchTone === 'base' && x.edge === null && x.heldMs === null && x.last === null)).toBe(true);
  expect(tones(f)).toEqual(new Set(['base']));
  expect(f.some((x) => x.ghost?.phase === 'lift')).toBe(true);
  expect(clutchReadout(f[0], 's')).toBe('');
});

test('a recording gap mid-press is not timed', () => {
  const tr = new PedalTracker();
  const b = { gas: 0, rpm: 3000, gear: null, kph: 60, gLon: 0, target: null, tireCircM: CIRC };
  tr.feed({ ...b, t: 0, clutch: false }); tr.feed({ ...b, t: 200, clutch: true });
  const f = tr.feed({ ...b, t: 9000, clutch: false });
  expect(f.edge).toBeNull(); expect(f.last).toBeNull();
});

test('peak hold sticks, then falls', () => {
  const f = play([{ ms: 300, gas: 80 }, { ms: 1000, gas: 20 }, { ms: 3000, gas: 20 }]);
  expect(f[20].peak).toBe(80);
  expect(f[f.length - 1].peak).toBeCloseTo(20, 0);
});

const mk = (t: number, o: Partial<Sample>): Sample => ({ t, lat: null, lon: null, alt: null, heading: null, speed: 0, rpm: 0, throttle: 0, boost: 0, gear: null, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: {}, ...o });

test('older and phone-only trips: N/A, one frame per sample, no throw', () => {
  const phone = Array.from({ length: 50 }, (_, i) => mk(i * 1000, { speed: 60 }));
  const a = buildPedalTrack(phone, undefined, CIRC);
  expect(a).toHaveLength(50);
  expect(a.every((x) => x.gas === null && x.clutch === null && x.ghost === null && x.gasTone === 'base')).toBe(true);
  const old = phone.map((s) => ({ ...s, rpm: 3000, throttle: 30, v: { pedal: 40 } }));
  expect(buildPedalTrack(old, [{ idx: 999, from: 2, to: 3, quality: 'smooth' }], CIRC).every((x) => x.gas === 30 && x.clutch === null)).toBe(true);
  expect(buildPedalTrack([], undefined, CIRC)).toEqual([]);
});

test('trip analysis stores the clutch-in time per shift, only with the switch', () => {
  const run = (sw: boolean) => {
    const s: Sample[] = [];
    const add = (n: number, gear: number | null, rpm: number, thr: number, inn: number) => { for (let k = 0; k < n; k++) s.push(mk(s.length * 100, { speed: 80, gear, rpm, throttle: thr, v: { pedal: thr, ...(sw ? { clutchSw: inn } : {}) } })); };
    add(30, 3, rpmAt(3, 80, settings().tireCircM), 60, 0); add(5, null, rpmAt(4, 80, settings().tireCircM), 0, 1); add(30, 4, rpmAt(4, 80, settings().tireCircM), 60, 0);
    return { s, sum: analyzeTrip(1, s, 'daily', settings(), 0) };
  };
  const a = run(true);
  expect(a.sum.shifts).toHaveLength(1);
  expect(a.sum.shifts![0].clutchMs).toBe(500);
  expect(csvText(a.s).split('\n')[0]).toContain('clutchSw');
  const b = run(false);
  expect(b.sum.shifts![0].clutchMs).toBeUndefined();
  expect(clutchInPerShift([], [{ idx: 3 }])).toEqual([null]);
});

test('Demo Drive presses the clutch, can be held by hand, and its strip shows clean shifts and nudges', () => {
  const m = new SimModel(), s: Sample[] = [];
  for (let i = 0; i < 180 * 50; i++) {
    m.step(0.02);
    if (i % 3) continue;
    const st = m.st, thr = Math.round(st.throttle);
    s.push(mk(i * 20, { speed: st.speed, rpm: st.rpm, throttle: thr, gLon: st.gLon, gear: matchGear(st.rpm, st.speed, 2.09), v: { pedal: thr, ...m.extras(), shiftTgt: 6600 } }));
  }
  const tr = new ShiftTracker(), set = { ...settings(), tireCircM: 2.09 };
  const shifts = s.flatMap((x, idx) => { const e = tr.feed(x, set, 'backroad'); return e ? [{ idx, from: e.from, to: e.to, quality: e.quality }] : []; });
  const f = buildPedalTrack(s, shifts, 2.09);
  const presses = f.filter((x) => x.edge?.kind === 'clutchOut');
  expect(presses.length).toBeGreaterThan(5);
  expect(presses.every((x) => x.edge!.ms! > 200 && x.edge!.ms! < 420)).toBe(true);
  expect(f.some((x) => x.gasTone === 'clean')).toBe(true);
  m.clutchHeld = true;
  expect(m.extras().clutchSw).toBe(1);
});
