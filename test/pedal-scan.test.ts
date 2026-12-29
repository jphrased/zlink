/** Guided Mode 22 brake / clutch scan: ranking, silent vs refused computers, answer address, read-only, copyable result. */
import { afterEach, describe, expect, test } from '@jest/globals';
import { evalFormula } from '../packages/telemetry-core/src/mode22';
import { diffPasses, matchFormula, matchPlace, movedWhenPressed, reportText, ScanHit, verdict } from '../packages/telemetry-core/src/mode22Diff';
import { Elm327, parse22 } from '../src/obd/elm327';
import { capturePass, scanModule, SILENT_AFTER } from '../src/obd/pedalScan';
import { SIM_REPLY_MS, simTransport } from '../src/obd/sim';
import type { Transport } from '../src/obd/transport';
import { PARK_EVERY_MS, parkRead } from '../src/telemetry/parkBrake';
import { SimModel } from '../src/telemetry/simModel';

SIM_REPLY_MS.min = 0; SIM_REPLY_MS.spread = 0;
let open: Elm327[] = [];
afterEach(async () => { for (const e of open) await e.close(); open = []; });

const hit = (did: number, up: number[][], down: number[][], again: number[][], half: number[][] = []): ScanHit => ({ header: '740', did, up, half, down, again });
const x3 = (b: number[]) => [b, b, b];

/** An adapter in front of a pretend car. `car` answers a Mode 22 request sent to `header`, with the ID it answers on. */
function adapter(car: (header: string, did: number) => { id: number; data: string } | null, speed = '00') {
  const sent: string[] = []; let cb: (s: string) => void = () => undefined, header = '7E0', filter: number | null = null, wide = false, headers = false;
  const reply = (c: string): string => {
    let m: RegExpMatchArray | null;
    if ((m = c.match(/^ATSH(\w+)$/))) { header = m[1]; return 'OK'; }
    if ((m = c.match(/^ATCRA(\w*)$/))) { filter = m[1] ? parseInt(m[1], 16) : null; wide = false; return 'OK'; }
    if (/^ATC[FM]700$/.test(c)) { wide = true; return 'OK'; }
    if (/^ATH/.test(c)) { headers = c === 'ATH1'; return 'OK'; }
    if (c === '010D') return header === '7E0' ? '410D' + speed : 'NO DATA';
    if ((m = c.match(/^22(\w{4})$/))) {
      const r = car(header, parseInt(m[1], 16));
      if (!r || !(wide || (filter != null ? r.id === filter : r.id >= 0x7e8))) return 'NO DATA';
      return (headers ? r.id.toString(16).toUpperCase() + (r.data.length / 2).toString(16).padStart(2, '0').toUpperCase() : '') + r.data;
    }
    return 'OK';
  };
  const t = { name: 'fake', onData: (f: (s: string) => void) => { cb = f; }, write: async (s: string) => { const c = s.trim(); sent.push(c); setTimeout(() => cb(reply(c) + '\r\r>'), 0); }, close: async () => undefined } as unknown as Transport;
  const e = new Elm327(t); e.isCan = true; e.protocol = 'A6';
  return { e, sent };
}
const h4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

describe('ranking', () => {
  test('a clean single bit beats a noisy one, several bits and a level; what did not return is background', () => {
    const { matches, background } = diffPasses([
      hit(0x1101, x3([0x00]), x3([0x0f]), x3([0x00])), // several bits
      hit(0x1102, x3([2]), [[60], [64], [71]], x3([2])), // pressure
      hit(0x1103, [[0x80], [0x81], [0x82]], [[0x03], [0x01], [0x02]], [[0x81], [0x80], [0x83]]), // bit 7 next to a counter
      hit(0x1104, x3([0x14, 0x55]), x3([0x1c, 0x55]), x3([0x14, 0x55])), // the switch
      hit(0x1105, x3([10]), x3([11]), x3([12])), // slow counter
      hit(0x1106, x3([7]), x3([7]), x3([7])),
    ]);
    expect(matches.map((m) => [m.did, m.kind, m.mask, m.noisy])).toEqual([[0x1104, 'bit', 8, false], [0x1103, 'bit', 0x80, true], [0x1101, 'bits', 0x0f, false], [0x1102, 'level', expect.any(Number), false]]);
    expect(matchPlace(matches[0])).toBe('byte A · bit 3');
    expect(background).toBe(1);
  });
  test('half press splits upper from lower inside one byte, upper first; a wobbling bit gets no tag', () => {
    const h = hit(0x1114, x3([0x80]), x3([0xa4]), x3([0x80]), x3([0x84]));
    expect(diffPasses([h]).matches.map((m) => [m.at, m.mask, m.kind])).toEqual([['half', 0x04, 'bit'], ['floor', 0x20, 'bit']]);
    expect(diffPasses([{ ...h, half: [[0x80], [0x84]] }]).matches.map((m) => [m.mask, m.at])).toEqual([[0x04, null], [0x20, 'floor']]);
    expect(diffPasses([{ ...h, half: [] }]).matches.map((m) => [m.at, m.mask])).toEqual([[null, 0x24]]);
  });
  test('clutch formula reads 1 when pressed, whichever way round the switch is wired; no formula for a level or past byte Z', () => {
    const [on] = diffPasses([hit(1, x3([0, 0x10]), x3([0, 0x18]), x3([0, 0x10]))]).matches, [off] = diffPasses([hit(1, x3([0x18]), x3([0x10]), x3([0x18]))]).matches;
    expect([evalFormula(matchFormula(on)!, [0, 0x10]), evalFormula(matchFormula(on)!, [0, 0x18])]).toEqual([0, 1]);
    expect([evalFormula(matchFormula(off)!, [0x18]), evalFormula(matchFormula(off)!, [0x10])]).toEqual([0, 1]);
    expect(matchFormula({ ...on, kind: 'level' })).toBeNull();
    // a meter answer can be longer than eight bytes: byte 18 is letter S
    const far = matchFormula({ ...on, byte: 18 })!, long = Array(24).fill(0);
    expect([evalFormula(far, long), evalFormula(far, long.map((_, i) => (i === 18 ? 0x18 : 0)))]).toEqual([0, 1]);
    expect(matchFormula({ ...on, byte: 26 })).toBeNull();
  });
  test('a code that never answered with the pedal down is not a match', () => {
    expect(movedWhenPressed(hit(1, x3([1]), [], []))).toBe(false);
    expect(diffPasses([hit(1, x3([1]), [], [])])).toEqual({ matches: [], background: 0 });
  });
});

test('one reply: data, refused with its reason, still working then data, silent, damaged', () => {
  expect(parse22('62 11 01 0A', 0x1101)).toEqual({ kind: 'data', bytes: [10] });
  expect(parse22('7F2231', 0x1101)).toEqual({ kind: 'refused', code: '31' });
  expect(parse22('7F2278\n6211010B', 0x1101)).toEqual({ kind: 'data', bytes: [11] });
  expect(parse22('NO DATA', 0x1101)).toEqual({ kind: 'silent' });
  for (const bad of ['CAN ERROR', '?', '6211020A', '621101']) expect(parse22(bad, 0x1101)).toEqual({ kind: 'unclear' });
});

describe('one computer', () => {
  const range = { header: '740', start: 0x1100, end: 0x113f };
  test('silent: gives up early and is not confused with "answered, nothing readable"', async () => {
    const a = adapter(() => null);
    const r = await scanModule(a.e, range);
    expect(verdict(r.result)).toBe('silent'); expect(r.result.asked).toBe(SILENT_AFTER); expect(r.hits).toEqual([]);
    const b = adapter((h) => ({ id: 0x760, data: '7F2231' }));
    const q = await scanModule(b.e, range);
    expect(verdict(q.result)).toBe('refused'); expect(q.result.refused).toEqual({ '31': 64 });
  });
  test('answers on another address: found, then scanned in full, and the adapter is put back', async () => {
    const { e, sent } = adapter((h, did) => (h === '740' ? { id: 0x74c, data: did === 0x1105 ? '6211050A' : '7F2231' } : null));
    const { result, hits } = await scanModule(e, range);
    expect(result).toMatchObject({ answerId: 0x74c, asked: 64, readable: 1, silent: 0 });
    expect(hits[0].up).toEqual([[10], [10], [10]]); // scan + two more for the baseline
    expect(sent).toContain('ATCRA74C');
    await e.engineHeader();
    expect(sent.slice(-3)).toEqual(['ATFCSM0', 'ATCRA', 'ATSH7E0']);
    expect(await e.query(0x0d)).toEqual([0]);
  });
  test('refuses to run while the car moves, and stops when the adapter dies', async () => {
    await expect(scanModule(adapter(() => null, '05').e, range)).rejects.toThrow(/moving/);
    const { e } = adapter(() => ({ id: 0x760, data: 'FFFF' }));
    await expect(scanModule(e, range)).rejects.toThrow(/stopped answering/);
  });
  test('sends nothing to the car but Mode 22 reads and the speed check; later passes ask only the saved codes', async () => {
    let down = false;
    const { e, sent } = adapter((_h, did) => ({ id: 0x760, data: did === 0x1102 ? `621102${down ? '08' : '00'}` : did === 0x1103 ? '62110377' : '7F2231' }));
    const { hits } = await scanModule(e, range);
    expect(sent.filter((c) => !/^(AT|22[0-9A-F]{4}$|010D$)/.test(c))).toEqual([]);
    sent.length = 0; down = true;
    const pressed = await capturePass(e, hits, 'down');
    expect(sent.filter((c) => c.startsWith('22'))).toEqual(['221102', '221103', '221102', '221103', '221102', '221103']);
    sent.length = 0; down = false;
    const done = await capturePass(e, pressed, 'again');
    expect([...new Set(sent.filter((c) => c.startsWith('22')))]).toEqual(['221102']); // only what moved
    expect(diffPasses(done).matches.map((m) => m.did)).toEqual([0x1102]);
    expect(hits[0].down).toEqual([]); // the saved baseline is left alone
  });
});

const demo = async () => {
  const model = new SimModel(), e = new Elm327(simTransport(model));
  await e.init(); open.push(e);
  return { model, e };
};
test('Demo Drive brake scan finds the made-up switch first and reports it as text without location or VIN', async () => {
  const { model, e } = await demo(), o = { demo: true };
  const { result, hits } = await scanModule(e, { header: '740', start: 0x1100, end: 0x112f }, o);
  model.brakeHeld = true;
  let h = await capturePass(e, hits, 'down', o);
  model.brakeHeld = false;
  h = await capturePass(e, h, 'again', o);
  const d = diffPasses(h);
  expect(d.matches[0]).toMatchObject({ did: 0x1102, byte: 1, mask: 8, kind: 'bit' });
  expect(d.matches.some((m) => m.did === 0x1108 && m.kind === 'level')).toBe(true);
  expect(d.matches.some((m) => m.did === 0x1110)).toBe(false);
  const text = reportText({ pedal: 'brake', at: 0, adapter: 'STN', build: '1', demo: true, results: [{ ...result, test: { matches: d.matches.length, background: d.background } }], hits: h });
  expect(text).toContain('1. 740:1102 byte B · bit 3 (one bit) | up 00 14 80 | down 00 1C 80 | up 00 14 80 | mask 00 08 00');
  expect(text).toContain('ABS 740 · 1100-112F');
});
test('Demo Drive clutch scan at the engine computer: upper and lower switch, half press in the text', async () => {
  const { model, e } = await demo(), o = { demo: true };
  model.pedalPos = 'up';
  const { result, hits } = await scanModule(e, { header: '7E0', start: 0x1110, end: 0x1118 }, o);
  let h = hits;
  for (const [pass, pos] of [['half', 'half'], ['down', 'floor'], ['again', 'up']] as const) { model.pedalPos = pos; h = await capturePass(e, h, pass, o); }
  const { matches } = diffPasses(h);
  expect(matches.map((m) => [m.at, m.mask])).toEqual([['half', 4], ['floor', 32]]);
  const text = reportText({ pedal: 'clutch', at: 0, adapter: 'STN', build: '1', demo: true, results: [{ ...result, test: { matches: 2, background: 0 } }], hits: h });
  expect(text).toContain('(one bit, UPPER) | up 80 07 | half 84 07 | floor A4 07 | up 80 07 | mask 04 00');
});
test('a report says SILENT for a computer that never answered', () => {
  const r = { header: '745', start: 0x1100, end: 0x11ff, asked: 24, readable: 0, refused: {}, silent: 24, unclear: 0, answerId: null, stopped: false, test: null };
  expect(reportText({ pedal: 'brake', at: 0, adapter: '', build: '1', demo: false, results: [r], hits: [] })).toContain('SILENT: no reply to 24 requests');
});

describe('parking brake', () => {
  const still = { speed: 0, rpm: 750, throttle: 0, clutchIn: false, drag: false, ecuSilent: false };
  test('only asked while standing still and idle, every 5 s; the reading is dropped once the car moves or the ECU is off', () => {
    expect(parkRead(still, PARK_EVERY_MS)).toBe('read');
    expect(parkRead({ ...still, rpm: 0 }, 1e9)).toBe('read'); // ignition on, engine off
    expect(parkRead(still, PARK_EVERY_MS - 1)).toBe('keep');
    for (const busy of [{ throttle: 20 }, { clutchIn: true }, { drag: true }, { rpm: 3500 }]) expect(parkRead({ ...still, ...busy }, 1e9)).toBe('keep');
    for (const gone of [{ speed: 2 }, { speed: undefined }, { ecuSilent: true }]) expect(parkRead({ ...still, ...gone }, 1e9)).toBe('drop');
  });
  test('Demo Drive: lever on, lowered, on again finds the switch, and the bound formula reads 1 when it is ON', async () => {
    const { model, e } = await demo(), o = { demo: true };
    const { result, hits } = await scanModule(e, { header: '743', start: 0x0e00, end: 0x0e38 }, o);
    model.parkOn = false;
    let h = await capturePass(e, hits, 'down', o);
    model.parkOn = true;
    h = await capturePass(e, h, 'again', o);
    const { matches } = diffPasses(h), formula = matchFormula(matches[0], 'park')!;
    expect(matches.map((m) => [m.did, m.mask, m.kind])).toEqual([[0x0e12, 2, 'bit']]);
    expect([evalFormula(formula, [0x42, 0x19]), evalFormula(formula, [0x40, 0x19])]).toEqual([1, 0]);
    const text = reportText({ pedal: 'park', at: 0, adapter: 'STN', build: '1', demo: true, results: [{ ...result, test: { matches: 1, background: 0 } }], hits: h });
    expect(text).toContain('| on 42 19 | off 40 19 | on 42 19 | mask 02 00');
    expect(text).toContain('Meter 743');
  });
});
