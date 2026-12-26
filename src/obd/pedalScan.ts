/**
 * Pedal scan (Data → Enhanced PID Scanner → Brake / Clutch pedal): asks one computer for every code in a range, then re-reads only the
 * codes that answered while the pedal is held and released. Sends nothing but Mode 22 reads (and Mode 01 speed, to make
 * sure the car is parked). Rules for what counts as a match: telemetry-core/mode22Diff.ts.
 */
import { ModuleResult, movedWhenPressed, ScanHit, ScanTarget } from '../../packages/telemetry-core/src/mode22Diff';
import type { Elm327, Read22 } from './elm327';
import { PID_BY_KEY } from './pids';

export type ScanElm = Pick<Elm327, 'read22' | 'findAnswer' | 'engineHeader' | 'read'>;
export type Pass = 'half' | 'down' | 'again';
export type ScanOpts = {
  /** true = stop as soon as possible */
  stop?: () => boolean;
  onProgress?: (frac: number) => void;
  /** Demo Drive never parks */
  demo?: boolean;
};
/** a computer that is there says "no" to a code it doesn't have; this many unanswered in a row means nobody is home */
export const SILENT_AFTER = 24;
const PARK_EVERY = 64, MAX_ERRORS = 5;
/** readings per code and pass; fewer when there are many codes, so the pedal isn't held for long */
export const rounds = (n: number) => (n > 40 ? 2 : 3);

async function mustBeParked(elm: ScanElm, o: ScanOpts) {
  if (o.demo) return;
  await elm.engineHeader();
  const v = await elm.read(PID_BY_KEY.get('speed')!).catch(() => null);
  if (v != null && v > 0) throw new Error('The car is moving, so the scan stopped. Park first, then start again.');
}

/** One code, asked again once if the reply was damaged. Gives up when the adapter itself stops answering. */
function reader(elm: ScanElm) {
  let errors = 0;
  return async (did: number, header: string): Promise<Read22> => {
    for (let k = 0; ; k++) {
      const r = await elm.read22(did, header).catch((): Read22 => ({ kind: 'unclear' }));
      if (r.kind !== 'unclear') { errors = 0; return r; }
      if (++errors >= MAX_ERRORS) throw new Error('The adapter stopped answering. Check the connection and scan again.');
      if (k) return r;
    }
  };
}

export function emptyResult(t: ScanTarget): ModuleResult {
  return { ...t, asked: 0, readable: 0, refused: {}, silent: 0, unclear: 0, answerId: null, stopped: false, test: null };
}

/** Pedal up: every code in the range once, then the ones that answered again, so drifting values are known as such. */
export async function scanModule(elm: ScanElm, t: ScanTarget, o: ScanOpts = {}): Promise<{ result: ModuleResult; hits: ScanHit[] }> {
  const ask = reader(elm), total = t.end - t.start + 1;
  let result = emptyResult(t), hits: ScanHit[] = [], looked = false;
  await mustBeParked(elm, o);
  for (let did = t.start; did <= t.end; did++) {
    if (o.stop?.()) { result.stopped = true; break; }
    if (result.asked && result.asked % PARK_EVERY === 0) await mustBeParked(elm, o);
    const r = await ask(did, t.header);
    result.asked++;
    if (r.kind === 'data') { result.readable++; hits.push({ header: t.header, did, up: [r.bytes], half: [], down: [], again: [] }); }
    else if (r.kind === 'refused') result.refused[r.code] = (result.refused[r.code] ?? 0) + 1;
    else if (r.kind === 'silent') result.silent++;
    else result.unclear++;
    if (result.silent >= SILENT_AFTER && result.silent + result.unclear === result.asked) {
      if (looked) break;
      // never heard: is it answering on an address we don't listen to? If so start over there, else move on
      looked = true;
      const id = await elm.findAnswer(t.header, t.start);
      if (id == null) break;
      result = { ...emptyResult(t), answerId: id }; hits = []; did = t.start - 1;
      continue;
    }
    o.onProgress?.((result.asked / total) * 0.8);
  }
  const extra = rounds(hits.length) - 1;
  for (let k = 0; k < extra && !o.stop?.(); k++) {
    await readAgain(elm, hits, 'up', 1, { ...o, onProgress: (f) => o.onProgress?.(0.8 + (0.2 * (k + f)) / extra) });
  }
  return { result, hits };
}

/** Re-read saved codes only. Goes round the whole list each time, so the readings of one code are spread out in time. */
async function readAgain(elm: ScanElm, hits: ScanHit[], pass: 'up' | Pass, times: number, o: ScanOpts) {
  const ask = reader(elm);
  await mustBeParked(elm, o);
  let n = 0;
  for (let k = 0; k < times; k++) for (const h of hits) {
    if (o.stop?.()) return;
    const r = await ask(h.did, h.header);
    if (r.kind === 'data') h[pass].push(r.bytes);
    o.onProgress?.(++n / (times * hits.length));
  }
}

/** Pedal half way (`half`), pressed (`down`) or let go (`again`). Returns copies, so a pass that fails half way leaves the saved ones alone. */
export async function capturePass(elm: ScanElm, saved: ScanHit[], pass: Pass, o: ScanOpts = {}): Promise<ScanHit[]> {
  const hits = saved.map((h): ScanHit => ({ ...h, half: pass === 'half' ? [] : h.half, down: pass === 'again' ? h.down : [], again: [] }));
  // released: only the codes that moved need checking
  const list = pass === 'again' ? hits.filter(movedWhenPressed) : hits;
  await readAgain(elm, list, pass, rounds(list.length), o);
  if (list.length && !list.some((h) => h[pass].length) && !o.stop?.()) throw new Error('The computer stopped answering. Is the ignition still on?');
  return hits;
}
