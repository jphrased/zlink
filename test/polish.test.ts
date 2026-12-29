import { shiftPointFor } from '../packages/telemetry-core/src/shiftPoints';
import { describe, expect, test } from '@jest/globals';
/**
 * Jay's 2026-12-20 polish batch: Coach lag + fill motion, phone-guided watch calibration, auto-connect to the saved
 * OBDLink MX+, the AUTO driving mode, the Portrait Live bloom, and the Pilot Sport All Season 4 Garage preset.
 * Everything here is simulation (no phone, watch, adapter or car): the last block replays a scripted drive through
 * the same classes the engine wires together for the shift light and the watch cue.
 */
import { axleCircM, migrateTires, PSAS4, samePreset, TIRE_PRESETS, tirePatch } from '../src/telemetry/tires';
import { migrateSaved, concreteMode } from '../src/telemetry/settings';
import { AUTO_MODE, AutoMode, autoLabel } from '../packages/telemetry-core/src/autoMode';
import { ShiftTargetHold } from '../packages/telemetry-core/src/shiftCues';
import { ATTEMPTS_PER_WINDOW, AutoConnector, autoConnectText, backoffMs } from '../src/telemetry/autoConnect';
import { LagProbe, lagText } from '../src/telemetry/lagProbe';
import { coachLevel, fillDuration, FILL_MOTION } from '../src/ui/chargeBar';
import { canPick, instruction, nextGear, onProfile, onWatchState, pressed, startWizard, stepRows, tickWizard, LINK_LOST_MS, OPEN_WAIT_MS } from '../src/wear/calibWizard';
import { ShiftLight } from '../packages/telemetry-core/src/shiftLight';
import { toCoachFrame, WatchShiftCues } from '../src/wear/watchCoach';
import { asShiftMode } from '../src/telemetry/derived';
import fs from 'fs';
import path from 'path';

const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

// ---------------------------------------------------------------- Garage preset
describe('Pilot Sport All Season 4 preset (265/40ZR19 front, 285/35ZR19 rear)', () => {
  test('maker rolling circumference: 760 / 774 revolutions per mile', () => {
    expect(PSAS4.front).toEqual({ w: 265, a: 40, r: 19 });
    expect(PSAS4.rear).toEqual({ w: 285, a: 35, r: 19 });
    expect(PSAS4.rollingCircM).toEqual({ front: 2.118, rear: 2.079 });
    expect(axleCircM(PSAS4, 'rear')).toBe(2.079);
    expect(tirePatch(PSAS4).tireCircM).toBe(2.079); // gear math: the rear (driven) axle
    expect(TIRE_PRESETS.some((p) => p.id === 'psas4')).toBe(true);
    // geometric sizes without a maker figure keep the old circumference
    expect(tirePatch(TIRE_PRESETS.find((x) => x.id === 'wide')!.setup).tireCircM).toBe(2.143);
  });
  test('one-time update: becomes the active setup, keeps pressures, uses the rear rolling circumference', () => {
    const saved = { tires: { front: { w: 265, a: 40, r: 19 }, rear: { w: 285, a: 35, r: 19 }, frontPsi: 33, rearPsi: 30 }, tireCircM: 2.143, tireCircSource: 'tires' as const, units: 'imperial', driveMode: 'drag', gateProfile: { at: 1, confidence: 50, gates: { N: [1, 0, 0, 0] } } };
    const m = migrateTires(saved);
    expect(m.tires.model).toBe('Michelin Pilot Sport All Season 4');
    expect([m.tires.frontPsi, m.tires.rearPsi]).toEqual([33, 30]);
    expect(m.tireCircM).toBe(2.079);
    // nothing unrelated touched
    expect({ units: m.units, driveMode: m.driveMode, gateProfile: m.gateProfile }).toEqual({ units: saved.units, driveMode: saved.driveMode, gateProfile: saved.gateProfile });
    expect(migrateTires(m)).toBe(m); // once only
  });
  test('a measured (learned) circumference override is kept', () => {
    const m = migrateTires({ tires: TIRE_PRESETS[0].setup, tireCircM: 2.071, tireCircSource: 'learned' as const });
    expect(m.tireCircM).toBe(2.071);
    expect(m.tireCircSource).toBe('learned');
    expect(samePreset(m.tires, PSAS4)).toBe(true);
  });
  test('fresh installs get the preset and AUTO', () => {
    const fresh = migrateSaved(null);
    expect(fresh.driveMode).toBe('auto');
    expect(fresh.tires.model).toBe('Michelin Pilot Sport All Season 4');
    expect(fresh.tireCircM).toBe(2.079);
  });
});

// ---------------------------------------------------------------- AUTO mode
type In = Parameters<AutoMode['feed']>[0];
const base: Omit<In, 't'> = { kph: 60, throttle: 25, boostKpa: -50, coolC: 90, oilC: 95, armed: false };
function run(a: AutoMode, from: number, to: number, f: (t: number) => Partial<In> = () => ({}), dt = 100) {
  let out = a.feed({ ...base, t: from, ...f(from) });
  for (let t = from + dt; t <= to; t += dt) out = a.feed({ ...base, t, ...f(t) });
  return out;
}
const gas = (from: number, ms: number) => (t: number) => (t >= from && t < from + ms ? { throttle: 71 } : {});
const upshift = (at: number, rpm: number | 'down') => (t: number) => (t === at ? { shift: rpm } : {});
const warmed = () => { const a = new AutoMode(); run(a, 0, 12_000); return a; };

describe("AUTO drive mode: Jay's rules, 2026-12-24", () => {
  test('the numbers', () => {
    expect(AUTO_MODE).toMatchObject({ gas: 70, gasMs: 1000, upshiftRpm: 4800, upshifts: 2, calmGas: 40, calmMs: 45_000 });
    expect(AUTO_MODE.coolantWarmC * 1.8 + 32).toBeCloseTo(170);
    expect(AUTO_MODE.oilWarmC * 1.8 + 32).toBeCloseTo(175);
    expect(AUTO_MODE).toMatchObject({ spiritedGas: 45, spiritedGasMs: 1000, spiritedUpshiftRpm: 3500 });
    expect(AUTO_MODE.spiritedOilC * 1.8 + 32).toBeCloseTo(140);
    expect(AUTO_MODE.boostSpikeKpa / 6.895).toBeCloseTo(3, 1);
  });
  test('explicit modes are kept; AUTO behaves as Daily outside the shift point', () => {
    expect(concreteMode('auto')).toBe('daily');
    expect(concreteMode('drag')).toBe('drag');
    expect(migrateSaved({ driveMode: 'drag' } as any).driveMode).toBe('drag');
    expect(asShiftMode('auto')).toBe('daily'); // AUTO trips are summarised as Daily
    expect(autoLabel('backroad')).toBe('AUTO · BACKROAD');
  });
  test('Backroad after 1.0 s above 70 % gas, not before, and 70 % itself is not above', () => {
    expect(run(warmed(), 12_100, 14_000, gas(12_500, 1000)).eff).toBe('daily'); // 0.9 s
    expect(run(warmed(), 12_100, 14_000, gas(12_500, 1100))).toMatchObject({ eff: 'backroad', reason: 'gas over 70 % for 1.0 s' });
    expect(run(warmed(), 12_100, 20_000, () => ({ throttle: 70 })).eff).toBe('spirited');
  });
  test('or after two upshifts in a row above 4,800 rpm', () => {
    const two = (a: number | 'down', b: number | 'down', c?: number) => run(warmed(), 12_100, 30_000, (t) => ({ ...upshift(13_000, a)(t), ...upshift(16_000, b)(t), ...(c ? upshift(19_000, c)(t) : {}) })).eff;
    expect(two(4900, 4850)).toBe('backroad');
    expect(two(4900, 4800)).toBe('spirited');
    expect(two(4900, 3000, 4900)).toBe('spirited');
    expect(two(4900, 'down', 4900)).toBe('spirited');
  });
  test('coolant under 170 °F (or no reading) locks light gas; oil under 175 °F only holds back Backroad', () => {
    const push = (o: Partial<In>) => run(new AutoMode(), 0, 30_000, (t) => ({ ...o, ...gas(20_000, 5000)(t), ...upshift(26_000, 5000)(t), ...upshift(28_000, 5000)(t) }));
    expect(push({ coolC: 76 })).toMatchObject({ eff: 'daily', cold: true });
    expect(push({ oilC: 79 })).toMatchObject({ eff: 'spirited', cold: false });
    expect(push({ oilC: 59 })).toMatchObject({ eff: 'daily', cold: false });
    expect(push({ coolC: null })).toMatchObject({ eff: 'daily', cold: true });
    expect(push({ coolC: 77, oilC: 80 })).toMatchObject({ eff: 'backroad', cold: false });
    expect(push({ oilC: null })).toMatchObject({ eff: 'daily', cold: false }); // no reading yet
    expect(run(new AutoMode(), 0, 70_000, (t) => ({ oilC: null, ...gas(62_000, 5000)(t) }))).toMatchObject({ eff: 'backroad', cold: false }); // the car doesn't report oil
  });
  test("the previous drive's oil reading at the start doesn't count, and an oil dip later doesn't lock again", () => {
    const a = new AutoMode();
    expect(run(a, 0, 8000, (t) => ({ oilC: t < 5000 ? 85 : 40, throttle: 90 })).eff).toBe('daily');
    const b = warmed();
    expect(run(b, 12_100, 30_000, (t) => ({ oilC: 78, ...gas(20_000, 2000)(t) })).eff).toBe('backroad');
    expect(run(b, 30_100, 31_000, () => ({ coolC: 70 }))).toMatchObject({ eff: 'daily', cold: true });
  });
  test('back to Daily only after 45 s in a row under 40 % gas without a boost spike', () => {
    const go = () => { const a = warmed(); expect(run(a, 12_100, 14_000, () => ({ throttle: 90 })).eff).toBe('backroad'); return a; };
    let a = go(); // calm from 14.1 s
    expect(run(a, 14_100, 59_000).eff).toBe('backroad');
    expect(run(a, 59_100, 59_100)).toMatchObject({ eff: 'daily', reason: '45 s of calm driving' });
    for (const o of [{ throttle: 40 }, { boostKpa: 25 }]) {
      a = go();
      expect(run(a, 14_100, 80_000, (t) => (t === 40_000 ? o : {})).eff).toBe('backroad'); // starts over at 40.1 s
      expect(run(a, 80_100, 85_200).eff).toBe('daily');
    }
  });
  test('Spirited: gas over 45 % for a second or one upshift above 3,500 rpm, then up to Backroad or back to Daily', () => {
    const push = (f: (t: number) => Partial<In>) => run(warmed(), 12_100, 20_000, f);
    const at = (throttle: number, ms: number) => (t: number) => (t >= 13_000 && t < 13_000 + ms ? { throttle } : {});
    expect(push(at(46, 1100))).toMatchObject({ eff: 'spirited', reason: 'gas over 45 % for 1.0 s' });
    expect(push(at(46, 900)).eff).toBe('daily');
    expect(push(at(45, 5000)).eff).toBe('daily');
    expect(push(upshift(13_000, 3501))).toMatchObject({ eff: 'spirited', reason: 'upshift above 3,500 rpm' });
    expect(push(upshift(13_000, 3500)).eff).toBe('daily');
    expect(push(upshift(13_000, 'down')).eff).toBe('daily');
    const a = warmed();
    expect(run(a, 12_100, 14_000, () => ({ throttle: 60 })).eff).toBe('spirited');
    expect(run(a, 14_100, 16_000, () => ({ throttle: 80 }))).toMatchObject({ eff: 'backroad', reason: 'gas over 70 % for 1.0 s' });
    expect(run(a, 16_100, 62_000).eff).toBe('daily');
    const b = warmed();
    expect(run(b, 12_100, 13_000, upshift(12_500, 5000)).eff).toBe('spirited');
    expect(run(b, 13_100, 14_000, upshift(13_500, 5000)).eff).toBe('backroad'); // the first one still counts
    const d = warmed(); // calm for over 45 s already, then one upshift on light gas
    expect(run(d, 12_100, 80_000, upshift(70_000, 3600)).eff).toBe('spirited');
    expect(run(d, 80_100, 115_100).eff).toBe('daily');
    const c = warmed();
    run(c, 12_100, 14_000, () => ({ throttle: 60 }));
    expect(run(c, 14_100, 59_000).eff).toBe('spirited');
    expect(run(c, 59_100, 59_100)).toMatchObject({ eff: 'daily', reason: '45 s of calm driving' });
  });
  test('never switches while a cue is armed: it waits for the pull to end', () => {
    const a = warmed();
    expect(run(a, 12_100, 15_000, () => ({ throttle: 95, armed: true })).eff).toBe('daily');
    expect(run(a, 15_100, 15_100, () => ({ throttle: 0 })).eff).toBe('backroad');
  });
  test('the target stays up through a shift, rises with the gas, and a mode switch waits for the cue', () => {
    const h = new ShiftTargetHold();
    const f = (t: number, target: number | null, gear: number, armed: boolean, mode = 'daily') => h.feed({ t, target, gear, mode, armed });
    expect(f(0, 3400, 2, false)).toBe(3400);
    expect(f(100, 3300, 2, true)).toBe(3400); // easing off to shift: held
    expect(f(200, 4300, 2, true)).toBe(4300); // more gas: rises at once, so light-gas cues never fire at full gas
    expect(f(300, 5800, 2, true, 'backroad')).toBe(4300); // mode switched mid-pull: held
    expect(f(400, 5800, 2, false, 'backroad')).toBe(5800);
    expect(f(500, 3000, 3, true, 'backroad')).toBe(3000); // new gear
    expect(f(600, null, 3, true)).toBeNull();
  });
});

// ---------------------------------------------------------------- auto-connect
function harness(opts: { powerOnAt?: number; foreground?: boolean; enabled?: boolean } = {}) {
  let now = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let id = 0, status = 'idle', calls = 0, concurrent = 0, maxConcurrent = 0;
  const states: string[] = [];
  const ac = new AutoConnector<{ classic: string }>({
    now: () => now,
    setTimer: (fn, ms) => { timers.push({ at: now + ms, fn, id: ++id }); return id; },
    clearTimer: (h) => { const i = timers.findIndex((t) => t.id === h); if (i >= 0) timers.splice(i, 1); },
    saved: () => ({ classic: '00:04:3E:MX:PL:US' }),
    enabled: () => opts.enabled ?? true,
    foreground: () => opts.foreground ?? true,
    engineStatus: () => status,
    phoneOnly: () => false,
    connect: async () => {
      calls++; concurrent++; maxConcurrent = Math.max(maxConcurrent, concurrent);
      status = 'connecting';
      await Promise.resolve(); now += 4000; // a Bluetooth Classic connect that fails takes a few seconds
      concurrent--;
      const ok = opts.powerOnAt != null && now >= opts.powerOnAt;
      status = ok ? 'live' : 'idle';
      return ok;
    },
    onState: (s) => states.push(s.phase),
  });
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift(); now = Math.max(now, t.at); t.fn();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    }
    now = Math.max(now, end);
  };
  return { ac, advance, get calls() { return calls; }, get maxConcurrent() { return maxConcurrent; }, get status() { return status; }, states, setStatus: (s: string) => { status = s; } };
}

describe('auto-connect to the saved OBDLink MX+', () => {
  test('backoff 0, 3, 5, 10, 20, 30 s then every 30 s', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 12].map(backoffMs)).toEqual([0, 3000, 5000, 10000, 20000, 30000, 30000, 30000]);
  });
  test('app open before the adapter has power: connects by itself once it powers up, one attempt at a time', async () => {
    const h = harness({ powerOnAt: 60_000 });
    h.ac.kick('start');
    h.ac.kick('foreground'); h.ac.kick('foreground'); // repeated kicks don't stack attempts
    await h.advance(120_000);
    expect(h.status).toBe('live');
    expect(h.ac.state.phase).toBe('connected');
    expect(h.maxConcurrent).toBe(1);
    expect(h.calls).toBeGreaterThan(2);
    expect(h.calls).toBeLessThan(10);
  });
  test('unpowered: bounded, then it stops and says so', async () => {
    const h = harness();
    h.ac.kick('start');
    await h.advance(60 * 60_000);
    expect(h.calls).toBe(ATTEMPTS_PER_WINDOW);
    expect(h.ac.state.phase).toBe('gaveUp');
    expect(autoConnectText(h.ac.state, 'OBDLink MX+', 0)).toContain('Reconnect');
    h.ac.kick('manual'); await h.advance(1000);
    expect(h.calls).toBe(ATTEMPTS_PER_WINDOW + 1); // Reconnect opens a fresh window
  });
  test('manual Disconnect is honoured until you connect again', async () => {
    const h = harness({ powerOnAt: 0 });
    h.ac.hold();
    h.ac.kick('foreground'); h.ac.kick('carBt');
    await h.advance(60_000);
    expect(h.calls).toBe(0);
    expect(h.ac.state.phase).toBe('held');
    h.ac.manualConnect(); h.ac.kick('foreground');
    await h.advance(1000);
    expect(h.calls).toBe(1);
  });
  test('only on screen, and not with link mode Manual unless you tap Reconnect', async () => {
    const bg = harness({ foreground: false, powerOnAt: 0 });
    bg.ac.kick('start'); await bg.advance(10_000);
    expect(bg.calls).toBe(0);
    const man = harness({ enabled: false, powerOnAt: 0 });
    man.ac.kick('start'); await man.advance(10_000);
    expect(man.calls).toBe(0);
    man.ac.kick('manual'); await man.advance(10_000);
    expect(man.calls).toBe(1);
  });
  test('already live or connecting: nothing to do', async () => {
    const h = harness();
    h.setStatus('live');
    h.ac.kick('start'); await h.advance(10_000);
    expect(h.calls).toBe(0);
  });
});

// ---------------------------------------------------------------- Coach lag + fill
describe('Coach lag probe and fill motion', () => {
  test('stage gaps per sample, first mark wins', () => {
    const p = new LagProbe();
    for (let i = 0; i < 10; i++) {
      const id = 1000 + i * 200;
      p.mark('arrive', id, id); p.mark('emit', id, id + 2); p.mark('coach', id, id + 3); p.mark('fill', id, id + 15);
      p.mark('fill', id, id + 99); // a later frame can't move it
    }
    const s = p.stats();
    expect(s.arriveToEmit).toEqual({ p50: 2, p95: 2 });
    expect(s.coachToFill).toEqual({ p50: 12, p95: 12 });
    expect(s.arriveToFill).toEqual({ p50: 15, p95: 15 });
    expect(s.sampleMs).toBe(200);
    expect(lagText(s)).toContain('rpm every 200 ms');
  });
  test('one short interpolation: rises over about one sample, falls faster, a post-shift drop lands at once', () => {
    expect(fillDuration(0.3, 0.4, 200)).toBe(FILL_MOTION.riseMax);
    expect(fillDuration(0.3, 0.4, 100)).toBe(80);
    expect(fillDuration(0.3, 0.4, 20)).toBe(FILL_MOTION.riseMin);
    expect(fillDuration(0.5, 0.45, 200)).toBe(FILL_MOTION.fall);
    expect(fillDuration(0.95, 0.4, 200)).toBe(FILL_MOTION.drop);
    expect(FILL_MOTION.fall).toBeLessThan(FILL_MOTION.riseMin);
  });
  test('the fill is fed raw rpm straight from the sample; the old EMA-free timing only (no spring stacked)', () => {
    const src = read('src/screens/CoachFill.tsx');
    expect(src).not.toMatch(/withSpring/);
    expect(src).toMatch(/fillDuration\(/);
    const coach = read('src/screens/Coach.tsx');
    expect(coach).toMatch(/fill\.current\?\.set\(coachLevel\(cur\.state, smp\.rpm/);
  });
  test('engine publishes the sample right after the fast batch, with the shift light in the same update', () => {
    const e = read('src/telemetry/engine.ts');
    const fast = e.indexOf('const fr = prio ? await this.readHigh(prio) : await this.elm.readMany(fast);');
    const emitAfterFast = e.indexOf('this.emit(Date.now()); emitted = true;');
    const slow = e.indexOf('const r = await this.elm.readAll(slow[slowIdx++ % slow.length]);');
    expect(fast).toBeGreaterThan(0);
    expect(emitAfterFast).toBeGreaterThan(fast);
    expect(emitAfterFast).toBeLessThan(slow);
    expect(e).toMatch(/this\.pendingPatch = \{ shiftLight:/);
    expect(e).not.toMatch(/this\.set\(\{ shiftLight: \{ \.\.\.sl, target \}/);
  });
});

// ---------------------------------------------------------------- calibration wizard
describe('phone calibration wizard (watch captures and saves, phone mirrors)', () => {
  const T0 = 1_800_000_000_000;
  const msg = (w: { sid: string }, seq: number, o: Record<string, unknown>) => ({ sid: w.sid, seq, step: null, index: 0, total: 16, stage: '', progress: 0, message: null, issues: [], redo: [], canSave: false, canReview: false, pick: true, done: [], optional: false, savedVersion: null, prevVersion: 3, parked: true, ...o });
  test('parked only', () => {
    expect(startWizard(T0, { speedKmh: 40, prevVersion: 3 }).phase).toBe('blocked');
    expect(startWizard(T0, { speedKmh: 0, prevVersion: 3 }).phase).toBe('opening');
    expect(startWizard(T0, { speedKmh: null, prevVersion: null }).phase).toBe('opening');
  });
  test('gears are tapped on the phone: once round, then a second time, then Finish', () => {
    let w = startWizard(T0, { speedKmh: 0, prevVersion: 3, sid: 'c1' });
    expect(canPick(w)).toBe(false); // nothing to tap until the watch answers
    w = onWatchState(w, msg(w, 1, { phase: 'pick' }), T0 + 1000);
    expect(canPick(w)).toBe(true);
    expect(nextGear(w)).toBe('N');
    expect(instruction(w)).toContain('Neutral');
    // any gear can be tapped, not just the suggested one
    w = pressed(w, 'pick', T0 + 2000, '3');
    expect(w.phase).toBe('capturing');
    expect(w.step).toMatchObject({ key: '3', pass: 1 });
    w = onWatchState(w, msg(w, 2, { phase: 'failed', step: { key: '3', pass: 1, label: '3RD' }, message: 'Never steady long enough' }), T0 + 13_000);
    expect(instruction(w)).toContain('Never steady');
    expect(canPick(w)).toBe(true);
    const round1 = ['N:1', '1:1', '2:1', '3:1', '4:1', '5:1', '6:1'];
    w = onWatchState(w, msg(w, 3, { phase: 'pick', done: round1 }), T0 + 40_000);
    expect(nextGear(w)).toBe('N');
    expect(instruction(w)).toContain('Second round');
    expect(pressed(w, 'pick', T0 + 41_000, '1').step).toMatchObject({ key: '1', pass: 2 });
    const rows = stepRows(w);
    expect(rows.map((r) => r.key)).toEqual(['N', '1', '2', '3', '4', '5', '6', 'R']);
    expect(rows.filter((r) => r.passes === 1).length).toBe(7);
    w = onWatchState(w, msg(w, 4, { phase: 'pick', canReview: true, done: round1.flatMap((d) => [d, d.replace(':1', ':2')]) }), T0 + 80_000);
    expect(nextGear(w)).toBeNull();
    expect(w.canReview).toBe(true);
    expect(instruction(w)).toContain('FINISH');
    // an older, out-of-order message changes nothing
    expect(onWatchState(w, msg(w, 2, { phase: 'failed' }), T0 + 81_000).phase).toBe('pick');
    // another wizard's session is ignored
    expect(onWatchState(w, { ...msg(w, 9, { phase: 'review' }), sid: 'other' }, T0 + 81_000)).toBe(w);
  });
  test('an old watch app is named instead of a silent wait (Dec 24: the watch was on build 131)', () => {
    const old = startWizard(T0, { speedKmh: 0, prevVersion: null, sid: 'c1', watchBuild: 131 });
    expect(old.phase).toBe('outdated');
    expect(instruction(old)).toContain('build 131');
    // builds 158-262 answer, but can't take gear picks
    const { pick: _pick, ...noPick } = msg({ sid: 'c1' }, 1, { phase: 'ready' });
    expect(onWatchState(startWizard(T0, { speedKmh: 0, prevVersion: null, sid: 'c1' }), noPick, T0 + 500).phase).toBe('outdated');
    // a newer app installed from the PC keeps the old build number: its answer wins
    expect(onWatchState(old, msg(old, 1, { phase: 'pick' }), T0 + 500).phase).toBe('pick');
    expect(startWizard(T0, { speedKmh: 0, prevVersion: null, watchBuild: -1 }).phase).toBe('opening');
  });
  test('the calibration survives a lowered wrist, and both places on the phone open the gear picker', () => {
    const app = read('wear/app/src/main/java/com/jay/zlink/wear/ZLinkWatchApp.kt');
    expect(app).toMatch(/val showApp = !s\.ambient \|\| s\.calib\.active/);
    expect(app).not.toMatch(/onDispose \{ if \(vm\.ui\.value\.calib/);
    expect(read('wear/app/src/main/java/com/jay/zlink/wear/MainActivity.kt')).toMatch(/s\.keepScreenOn\) \|\| s\.calib\.active/);
    const mf = read('wear/app/src/main/AndroidManifest.xml');
    expect(mf).toContain('android:screenOrientation="locked"');
    expect(mf).toMatch(/android:scheme="zlinkwatch" android:host="calibrate"/);
    expect(read('src/wear/watchBridge.ts')).toContain('zlinkwatch://calibrate?sid=');
    for (const f of ['src/screens/Coach.tsx', 'src/screens/GarageWatch.tsx']) expect(read(f)).toMatch(/<CalibWizard /);
  });
  test('Link Lost when the watch goes quiet; Reconnect resumes', () => {
    let w = startWizard(T0, { speedKmh: 0, prevVersion: 3, sid: 'c1' });
    expect(tickWizard(w, T0 + OPEN_WAIT_MS + 1).phase).toBe('linkLost');
    w = onWatchState(w, msg(w, 1, { phase: 'capturing', step: { key: '3', pass: 2, label: '3RD' } }), T0 + 1000);
    expect(tickWizard(w, T0 + 1000 + LINK_LOST_MS - 1).phase).toBe('capturing');
    const lost = tickWizard(w, T0 + 1000 + LINK_LOST_MS + 1);
    expect(lost.phase).toBe('linkLost');
    expect(instruction(lost)).toContain('previous profile is still in use');
    const back = pressed(lost, 'reconnect', T0 + 20_000);
    expect(back.phase).toBe('capturing');
    expect(onWatchState(back, msg(w, 2, { phase: 'pick' }), T0 + 21_000).phase).toBe('pick');
  });
  test('the previous profile stays until the watch confirms the save and the new profile arrives', () => {
    let w = startWizard(T0, { speedKmh: 0, prevVersion: 3, sid: 'c1' });
    w = onWatchState(w, msg(w, 5, { phase: 'review', canSave: true }), T0 + 1000);
    w = pressed(w, 'save', T0 + 2000);
    expect(w.phase).toBe('saving');
    // a stale profile (the old v3) doesn't confirm anything
    expect(onProfile(w, { version: 3, at: T0 - 86_400_000 }).profileIn).toBe(false);
    w = onWatchState(w, msg(w, 6, { phase: 'saved', savedVersion: 4 }), T0 + 2500);
    expect(w.phase).toBe('saved');
    expect(w.profileIn).toBe(false);
    expect(instruction(w)).toContain('waiting for it to reach the phone');
    w = onProfile(w, { version: 4, at: T0 + 2400 });
    expect(w.profileIn).toBe(true);
    expect(instruction(w)).toContain('profile v4');
  });
  test('Cancel keeps the old profile', () => {
    const w = pressed(startWizard(T0, { speedKmh: 0, prevVersion: 3 }), 'cancel', T0);
    expect(w.phase).toBe('cancelled');
    expect(w.message).toContain('v3 stays in use');
  });
});

// ---------------------------------------------------------------- repeatable telemetry replay (simulation)
/**
 * Scripted 10 Hz drive through the engine's shift-light wiring: AutoMode → watch cue mode → ShiftTargetHold →
 * ShiftLight, the same order as engine.feedWatch. Rising and falling rpm, rpm jitter around the Get Ready threshold,
 * the AUTO switch, and cue timing against the target crossing.
 */
function replay() {
  const auto = new AutoMode(), cues = new WatchShiftCues(), hold = new ShiftTargetHold(), sl = new ShiftLight();
  let stage: string = 'off';
  const out: { t: number; rpm: number; gear: number; eff: string; target: number | null; stage: string; event: string | null; level: number }[] = [];
  const frame = (t: number, rpm: number, throttle: number, gear: number) => {
    const s = { t, rpm, speed: 15 + gear * 12, throttle, boost: throttle > 60 ? 80 : 0, gear, v: { oil: 95 } };
    const armed = stage === 'ready' || stage === 'shift' || stage === 'overRev';
    const a = auto.feed({ t, kph: s.speed, throttle, boostKpa: s.boost, coolC: 90, oilC: 95, armed });
    cues.shiftRpm = (x) => shiftPointFor(a.eff === 'backroad' ? 'backroad' : 'daily', x.gear, x.throttle);
    const sh = cues.feed(toCoachFrame(s, null, null), a.eff === 'backroad' ? 'spirited' : 'street');
    const target = hold.feed({ t, target: sh.target, gear, mode: a.eff, armed });
    const o = sl.feed({ t, rpm, gear, throttle, kph: s.speed, target, ageMs: 50 });
    stage = o.stage;
    const cs = o.stage === 'shift' || o.stage === 'overRev' ? 'shift' : o.stage === 'ready' ? 'ready' : 'cruise';
    out.push({ t, rpm, gear, eff: a.eff, target, stage: o.stage, event: o.event, level: coachLevel(cs as any, rpm, target) });
  };
  let t = 0;
  for (; t < 25_000; t += 100) frame(t, 2200 + 300 * Math.sin(t / 3000), 25, 4); // daily cruise
  // two hard pulls in 3rd (each ends with an upshift and the rpm falling)
  for (const p0 of [25_000, 40_000]) {
    for (; t < p0; t += 100) frame(t, 2600, 30, 3);
    for (; t < p0 + 4000; t += 100) frame(t, Math.min(6900, 3000 + (t - p0) * 0.95), 95, 3);
    for (let k = 0; k < 10; k++, t += 100) frame(t, 6900 - k * 350, 60, 4); // upshift: rpm falls
  }
  for (; t < 60_000; t += 100) frame(t, 3000, 30, 4);
  // jitter: rpm wobbling ±40 around the Get Ready threshold of the Backroad 3rd gear target
  const ready = 5650 - 300;
  for (let k = 0; k < 40; k++, t += 100) frame(t, ready + (k % 2 ? 40 : -40), 85, 3);
  for (; t < 70_000; t += 100) frame(t, 3000, 20, 4);
  return out;
}

describe('repeatable replay (simulation): rising/falling rpm, jitter, AUTO change, cue timing', () => {
  const r = replay();
  test('same input, same output (repeatable)', () => { expect(JSON.stringify(replay())).toBe(JSON.stringify(r)); });
  test('AUTO starts Daily and switches to Backroad in the first pull, never while a cue is armed', () => {
    expect(r.find((x) => x.t === 20_000)!.eff).toBe('daily');
    const sw = r.find((x) => x.eff === 'backroad')!;
    expect(sw.t).toBeGreaterThanOrEqual(26_000);
    const prev = r[r.indexOf(sw) - 1];
    expect(['ready', 'shift', 'overRev'].includes(prev.stage)).toBe(false);
  });
  test('the target never moves while a cue is armed', () => {
    for (let i = 1; i < r.length; i++) {
      const a = r[i - 1], b = r[i];
      const armed = (x: typeof a) => x.stage === 'ready' || x.stage === 'shift' || x.stage === 'overRev';
      if (armed(a) && armed(b) && a.gear === b.gear && a.target != null && b.target != null) expect(`${b.t}: ${b.target}`).toBe(`${b.t}: ${a.target}`);
    }
  });
  test('cue timing: Shift fires no later than the sample where rpm reaches the target', () => {
    const p2 = r.filter((x) => x.t >= 40_000 && x.t < 44_000);
    const shiftAt = p2.find((x) => x.event === 'shift');
    const crossAt = p2.find((x) => x.target != null && x.rpm >= x.target);
    expect(shiftAt).toBeDefined();
    expect(shiftAt!.t).toBeLessThanOrEqual(crossAt!.t);
  });
  test('falling rpm after the shift empties the fill at once (drop timing)', () => {
    const peak = r.filter((x) => x.t >= 44_000 && x.t < 45_000);
    expect(peak[peak.length - 1].level).toBeLessThan(0.5);
    expect(fillDuration(1, peak[peak.length - 1].level, 100)).toBe(FILL_MOTION.drop);
  });
  test('rpm jitter around Get Ready gives one Ready cue, not a buzz per wobble', () => {
    const j = r.filter((x) => x.t >= 60_000 && x.t < 64_000);
    expect(j.filter((x) => x.event === 'ready').length).toBeLessThanOrEqual(1);
  });
});
