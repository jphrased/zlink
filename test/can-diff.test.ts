/** CAN Diff Finder, passive listening (AT MA / STM) with its fallbacks, Coach priority polling, thinned recording. */
import { afterEach, expect, test } from '@jest/globals';
import { candidateFormula, candidateName, CanSnapshot, diffSnapshots, isSingleBit, parseCanLine } from '../packages/telemetry-core/src/canDiff';
import { GearTracker, rpmAt } from '../packages/telemetry-core/src/gearRatio';
import { compileFormula, evalFormula } from '../packages/telemetry-core/src/mode22';
import { Elm327 } from '../src/obd/elm327';
import { PIDS } from '../src/obd/pids';
import { oneFrame, pack, periodics, PriorityPlan, tiers } from '../src/obd/priority';
import { SIM_REPLY_MS, simTransport } from '../src/obd/sim';
import type { Transport } from '../src/obd/transport';
import { RecordThin } from '../src/telemetry/recordThin';
import { SimModel } from '../src/telemetry/simModel';
import type { Sample } from '../src/telemetry/types';

SIM_REPLY_MS.min = 1; SIM_REPLY_MS.spread = 0;
let open: Elm327[] = [];
afterEach(async () => { for (const e of open) await e.close(); open = []; });

/** Snapshot from rows of [id, bytes], each repeated 5 times; a function byte changes on every frame. */
type B = number | ((n: number) => number);
const snap = (rows: [number, B[]][], n = 5) => {
  const s = new CanSnapshot();
  for (let k = 0; k < n; k++) for (const [id, b] of rows) s.add({ id, bytes: b.map((x) => (typeof x === 'number' ? x : x(k))) });
  return s;
};
const count = (n: number) => n * 3;

test('one adapter line → id + bytes; adapter text and damaged lines are skipped', () => {
  expect(parseCanLine('2166C0012')).toEqual({ id: 0x216, bytes: [0x6c, 0, 0x12] });
  expect(parseCanLine('216 6C 00 12')).toEqual({ id: 0x216, bytes: [0x6c, 0, 0x12] });
  expect(parseCanLine('18DAF1106C00', true)).toEqual({ id: 0x18daf110, bytes: [0x6c, 0] });
  for (const bad of ['STOPPED', 'BUFFER FULL', '<RX ERROR', '2166C0', '216', '', '21601020304050607080A'])
    if (bad !== '2166C0') expect(parseCanLine(bad)).toBeNull();
  expect(parseCanLine('2166C0')).toBeNull(); // half a byte missing
});

test('the 370Z example 0x64 → 0x6C is a single bit 3 flip and ranks first; counters never show', () => {
  const up = snap([[0x216, [0x64, 0, count]], [0x300, [0x10, count]], [0x310, [0x0f]]]);
  const down = snap([[0x216, [0x6c, 0, count]], [0x300, [0x10, count]], [0x310, [0xf0]]]);
  const c = diffSnapshots(up, down);
  expect(c.map((x) => x.id)).toEqual([0x216, 0x310]);
  expect(c[0]).toMatchObject({ byte: 0, mask: 8, up: 100, down: 108, at: null, noisy: false });
  expect(c[0].hint).toMatch(/370Z/);
  expect(isSingleBit(c[0])).toBe(true); expect(isSingleBit(c[1])).toBe(false);
  expect(candidateName(c[0])).toBe('0x216 · byte A · bit 3');
});

test('a hint only breaks ties: a real single-bit flip beats a hinted byte that changed in several bits', () => {
  const c = diffSnapshots(snap([[0x216, [0x00]], [0x111, [0x00]]]), snap([[0x216, [0x0f]], [0x111, [0x20]]]));
  expect(c[0].id).toBe(0x111);
});

test('a switch that shares its byte with a counter is still found, ranked below a clean one', () => {
  const low = (n: number) => n & 3;
  const c = diffSnapshots(snap([[0x100, [(n) => 0x80 | low(n)]], [0x200, [0]]]), snap([[0x100, [low]], [0x200, [1]]]));
  expect(c.map((x) => [x.id, x.mask, x.noisy])).toEqual([[0x200, 1, false], [0x100, 0x80, true]]);
});

test('half press tells the upper switch from the lower one, also inside one byte; upper first', () => {
  const at = (b: number) => snap([[0x2a4, [0x90 ^ b]]]);
  const c = diffSnapshots(at(0), at(0x18), at(0x10));
  expect(c.map((x) => [x.at, x.mask])).toEqual([['half', 0x10], ['floor', 0x08]]);
});

test('pedal up again removes what did not come back; frames seen only once or twice are ignored', () => {
  const up = snap([[0x216, [0]], [0x551, [4]]]), down = snap([[0x216, [8]], [0x551, [5]]]);
  expect(diffSnapshots(up, down)).toHaveLength(2);
  expect(diffSnapshots(up, down, null, snap([[0x216, [0]], [0x551, [6]]])).map((x) => x.id)).toEqual([0x216]);
  expect(diffSnapshots(snap([[0x216, [0]]], 2), down)).toHaveLength(0);
});

test('saved formula reads 1 = pressed whichever way the switch is wired', () => {
  const on = candidateFormula({ byte: 0, mask: 8, down: 0x6c }), off = candidateFormula({ byte: 2, mask: 0x10, down: 0x80 });
  expect(compileFormula(on)).not.toBeNull(); expect(compileFormula(off)).not.toBeNull();
  expect([evalFormula(on, [0x64]), evalFormula(on, [0x6c])]).toEqual([0, 1]);
  expect([evalFormula(off, [0, 0, 0x90]), evalFormula(off, [0, 0, 0x80])]).toEqual([0, 1]);
});

// ---------------------------------------------------------------- the adapter side, over the simulator

async function connect(wrap: (t: Transport) => Transport = (t) => t) {
  const m = new SimModel(), sent: string[] = [];
  const t = simTransport(m), w = t.write.bind(t);
  t.write = (x) => { sent.push(x.trim()); return w(x); };
  const elm = new Elm327(wrap(t));
  await elm.init();
  open.push(elm);
  return { elm, m, sent };
}
/** delivers replies in odd-sized pieces, like Bluetooth does */
const choppy = (t: Transport): Transport => ({ ...t, onData: (cb) => t.onData((s) => { for (let i = 0; i < s.length; i += 7) cb(s.slice(i, i + 7)); }) });

test('guided capture end to end: finds both simulated switches, then normal requests work again', async () => {
  const { elm, m, sent } = await connect(choppy);
  const grab = async (p: 'up' | 'half' | 'floor') => { m.pedalPos = p; const r = await elm.captureBus(200); expect(r.end).toBe('ok'); return r.snap; };
  const up = await grab('up'), half = await grab('half'), floor = await grab('floor'), again = await grab('up');
  const c = diffSnapshots(up, floor, half, again);
  expect(c.map((x) => [x.id, x.byte, x.mask, x.at])).toEqual([[0x2a4, 2, 16, 'half'], [0x216, 0, 8, 'floor']]); // upper first
  expect((await elm.readMany(PIDS.filter((p) => p.key === 'coolant'))).coolant).toBeGreaterThan(0);
  expect(sent.slice(sent.lastIndexOf('ATMA'))).toEqual(expect.arrayContaining(['ATH0', 'ATCAF1', 'ATCRA', 'ATSH7E0']));
});

test('live check follows one frame and stops when told', async () => {
  const { elm, m } = await connect();
  const seen: boolean[] = [];
  m.pedalPos = 'up';
  const end = await elm.watchFrame(0x216, () => seen.length >= 6, (f) => { seen.push(!!(f.bytes[0] & 8)); m.pedalPos = seen.length >= 3 ? 'floor' : 'up'; });
  expect(end).toBe('ok');
  expect(seen[0]).toBe(false); expect(seen[seen.length - 1]).toBe(true);
});

/** an adapter whose monitor command answers with `text` instead of frames */
const monitorSays = (text: string | null) => (t: Transport): Transport => {
  let cb: (s: string) => void = () => undefined;
  let on = false;
  return { ...t, onData: (c) => { cb = c; t.onData(c); }, write: async (x) => {
    if (on) { on = false; cb('STOPPED\r\r>'); return; }
    if (x.trim() !== 'ATMA' && x.trim() !== 'STM') return t.write(x);
    if (text == null) on = true; else setTimeout(() => cb(text + '\r\r>'), 1);
  } };
};
test('adapter without AT MA → unsupported; a silent port → silent; both leave the adapter usable', async () => {
  const a = await connect(monitorSays('?'));
  expect((await a.elm.captureBus(100)).end).toBe('unsupported');
  expect(await a.elm.watchFrame(0x216, () => false, () => undefined)).toBe('unsupported');
  expect(await a.elm.stream(0x216, [], () => false, () => undefined, () => undefined)).toBe(false);
  expect(await a.elm.query(0x0c)).toHaveLength(2);
  const b = await connect(monitorSays(null));
  expect((await b.elm.captureBus(100)).end).toBe('silent');
  expect(await b.elm.query(0x0c)).toHaveLength(2);
});

test('buffer overflow: keeps what arrived and re-reads the bus in eight ID ranges', async () => {
  const { elm, sent } = await connect(monitorSays('2166400\rBUFFER FULL'));
  const r = await elm.captureBus(120);
  expect(r.sliced).toBe(true); expect(r.end).toBe('ok');
  expect(r.snap.ids.get(0x216)!.n).toBeGreaterThanOrEqual(2);
  expect(sent.filter((x) => x.startsWith('ATCF'))).toHaveLength(8);
});

test('streaming: rpm, gas and the clutch frame arrive together, slower values less often, and it cleans up', async () => {
  const { elm, m, sent } = await connect(choppy);
  const { list } = periodics(tiers(elm.supportedDefs()));
  let rpm = 0, clutch = 0, speed = 0, gas = 0;
  m.pedalPos = 'floor';
  const t0 = Date.now();
  const ok = await elm.stream(0x216, list, () => Date.now() - t0 > 1200, (v) => { if (v.rpm != null) rpm++; if (v.pedal != null) gas++; if (v.speed != null) speed++; }, (f) => { if (f.bytes[0] & 8) clutch++; });
  expect(ok).toBe(true);
  expect(rpm).toBeGreaterThan(10); expect(gas).toBe(rpm);
  expect(clutch).toBeGreaterThan(rpm); expect(speed).toBeGreaterThan(1); expect(speed).toBeLessThan(rpm / 2);
  expect(sent.slice(sent.lastIndexOf('STM'))).toEqual(expect.arrayContaining(['STPPMC', 'STCMM0', 'STFA', 'ATCRA']));
  expect(await elm.query(0x0c)).toHaveLength(2);
});

test('fast requests ask for one reply; an adapter that rejects the extra digit falls back for good', async () => {
  const rpm = PIDS.filter((p) => p.key === 'rpm' || p.key === 'pedal');
  const a = await connect();
  expect(Object.keys(await a.elm.readFast(rpm)).sort()).toEqual(['pedal', 'rpm']);
  expect(a.sent[a.sent.length - 1]).toBe('010C491');
  const b = await connect((t) => ({ ...t, write: (x) => t.write(/^01.*[^\r]1\r$/.test(x) && x.trim().length % 2 ? 'XX\r' : x) }));
  expect((await b.elm.readFast(rpm)).rpm).toBeGreaterThan(0);
  await b.elm.readFast(rpm);
  expect(b.sent.slice(-2)).toEqual(['010C49', '010C49']);
});

// ---------------------------------------------------------------- what is polled how often

const Z = [0x04, 0x05, 0x06, 0x0b, 0x0c, 0x0d, 0x0e, 0x11, 0x2f, 0x33, 0x42, 0x46, 0x49, 0x5c, 0x62, 0x68];
const car = (skip: number[] = []) => PIDS.filter((p) => Z.includes(p.pid) && !skip.includes(p.pid));
test('high = rpm + pedal (throttle plate only without a pedal PID), temperatures are low', () => {
  expect(tiers(car()).high.map((p) => p.key)).toEqual(['rpm', 'pedal']);
  expect(tiers(car([0x49])).high.map((p) => p.key)).toEqual(['rpm', 'throttle']);
  expect(tiers(car()).low.map((p) => p.key)).toEqual(expect.arrayContaining(['coolant', 'oil', 'fuel']));
  // the car answers 0x46 (outside air), but it reads far below the weather here, so it is never asked for
  expect(PIDS.some((p) => p.pid === 0x46)).toBe(false);
  expect(oneFrame(tiers(car()).high)).toBe(true);
});

test('a minute at 20 cycles a second: every slow value about every 5 s, speed ~5 a second, most cycles stay free', () => {
  const plan = new PriorityPlan(tiers(car()), 6), seen: Record<string, number> = {};
  let extra = 0;
  for (let t = 0; t < 60_000; t += 50) { const g = plan.next(1e6 + t); if (g) { extra++; for (const p of g) seen[p.key] = (seen[p.key] ?? 0) + 1; } }
  for (const k of ['coolant', 'oil', 'fuel']) { expect(seen[k]).toBeGreaterThanOrEqual(11); expect(seen[k]).toBeLessThanOrEqual(30); }
  expect(seen.speed).toBeGreaterThan(200);
  expect(seen.rpm).toBeUndefined();
  expect(extra).toBeLessThan(1200 * 0.6);
});

test('streamed requests: 8 raw bytes each, single-frame replies only, long ones left for the breaks', () => {
  const { list, rest } = periodics(tiers(car()));
  expect(list[0]).toEqual({ ms: 41, data: '03010C4900000000' });
  for (const p of list) expect(p.data).toMatch(/^0[2-7]01[0-9A-F]{12}$/);
  expect(rest.map((p) => p.key)).toEqual(['iatSensor']);
  expect(pack(tiers(car()).low, 6, true).filter((g) => g.length > 1).every(oneFrame)).toBe(true);
});

test('fast readings: a heel-toe blip sweeping through other gears still is not a shift', () => {
  const g = new GearTracker(), kph = 80, r4 = rpmAt(4, kph, 2.07), r3 = rpmAt(3, kph, 2.07);
  let t = 0;
  for (; t < 500; t += 41) g.feed(r4, kph, 2.07, t);
  const seen = new Set<number | null>();
  for (let k = 0; k <= 7; k++, t += 41) seen.add(g.feed(r4 + (r3 * 1.25 - r4) * (k / 7), kph, 2.07, t).gear);
  expect(seen.has(3)).toBe(false);
  for (let k = 0; k < 6; k++, t += 41) g.feed(r3, kph, 2.07, t);
  expect(g.feed(r3, kph, 2.07, t).gear).toBe(3); // the real shift still locks
});

test('recording: every reading around pedal work, about 8 a second while cruising, slow adapters untouched', () => {
  const smp = (t: number, throttle: number, clutchSw = 0): Sample => ({ t, throttle, gear: 4, speed: 90, rpm: 2500, boost: 0, gLat: 0, gLon: 0, gTot: 0, intensity: 0, lat: null, lon: null, alt: null, heading: null, v: { clutchSw }, fresh: ['rpm'] });
  const fast = new RecordThin();
  let quiet = 0, busy = 0, t = 0;
  for (; t < 10_000; t += 40) if (fast.keep(smp(t, 20))) quiet++;
  for (const end = t + 400; t < end; t += 40) if (fast.keep(smp(t, 0, 1))) busy++;
  expect(quiet).toBeGreaterThan(75); expect(quiet).toBeLessThan(90);
  expect(busy).toBe(10);
  const slow = new RecordThin();
  let n = 0;
  for (let k = 0; k < 50; k++) if (slow.keep(smp(k * 190, 20))) n++;
  expect(n).toBe(50);
});
