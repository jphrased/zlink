import { hex2, PidDef } from './pids';

/**
 * Priority polling (Coach). What is asked how often, kept apart from the engine so it can be tested:
 *   high  every cycle     rpm + gas pedal (PID 49, else 11), plus the clutch switch
 *   mid   ~5 a second     speed, manifold pressure, load, throttle plate: gear, boost, the shift
 *                         point and Driver DNA (car blip or foot blip) need them
 *   low   each every 5 s  everything else (temperatures, fuel, trims…), batched
 */
export const MID_MS = 200, LOW_MS = 5000;
const MID = ['speed', 'map', 'load', 'throttle', 'torqueActual'];

export type Tiers = { high: PidDef[]; mid: PidDef[]; low: PidDef[] };
export function tiers(supported: PidDef[]): Tiers {
  const by = (k: string) => supported.find((p) => p.key === k);
  const gas = by('pedal') ?? by('throttle');
  const high = [by('rpm'), gas].filter((p): p is PidDef => !!p);
  const mid = supported.filter((p) => MID.includes(p.key) && !high.includes(p));
  return { high, mid, low: supported.filter((p) => !high.includes(p) && !mid.includes(p)) };
}

/** data bytes in the reply to one request: service byte + PID + data each */
export const replyLen = (g: PidDef[]) => 1 + g.reduce((n, d) => n + 1 + d.bytes, 0);
/** A reply of up to 7 bytes is one CAN frame, so the adapter can be told to return after the first (no wait for more). */
export const oneFrame = (g: PidDef[]) => replyLen(g) <= 7;

/** Split into requests of at most `max` PIDs; `single` also keeps every reply inside one CAN frame. */
export function pack(defs: PidDef[], max: number, single = false): PidDef[][] {
  const out: PidDef[][] = [];
  for (const d of defs) {
    const g = out[out.length - 1];
    if (g && g.length < max && (!single || oneFrame([...g, d]))) g.push(d); else out.push([d]);
  }
  return out;
}

/** Decides which mid / low request (if any) rides along after a high-priority one: never more than one per cycle. */
export class PriorityPlan {
  private mid: PidDef[][]; private low: PidDef[][];
  private midI = 0; private lowI = 0; private midAt = 0; private lowAt = 0;
  readonly high: PidDef[][];
  constructor(t: Tiers, batch: number) {
    this.high = pack(t.high, batch, true);
    this.mid = pack(t.mid, batch, true);
    this.low = pack(t.low, batch);
  }
  next(now: number): PidDef[] | null {
    if (this.mid.length && now - this.midAt >= MID_MS / this.mid.length) { this.midAt = now; return this.mid[this.midI++ % this.mid.length]; }
    if (this.low.length && now - this.lowAt >= LOW_MS / this.low.length) { this.lowAt = now; return this.low[this.lowI++ % this.low.length]; }
    return null;
  }
}

/** One request the adapter repeats by itself while it listens (STN chips, STPPMA): 8 raw bytes, PCI length first. */
export type Periodic = { ms: number; data: string };
const raw = (g: PidDef[]) => (hex2(1 + g.length) + '01' + g.map((d) => hex2(d.pid)).join('')).padEnd(16, '0');
/**
 * Requests for the streaming mode. Only single-frame replies: a longer reply needs flow control in between, so those
 * PIDs are returned as `rest` and read during the short breaks. Periods share no common factor, so requests rarely land
 * on the ECU at the same moment.
 */
export function periodics(t: Tiers): { list: Periodic[]; rest: PidDef[] } {
  const small = t.low.filter((d) => oneFrame([d]));
  const list = [
    ...pack(t.high, 6, true).map((g) => ({ ms: 41, data: raw(g) })),
    ...pack(t.mid, 6, true).map((g, i) => ({ ms: [211, 307, 401][Math.min(i, 2)], data: raw(g) })),
    ...pack(small, 6, true).map((g, i) => ({ ms: 5003 + i * 2 * 47, data: raw(g) })),
  ];
  return { list, rest: t.low.filter((d) => !small.includes(d)) };
}
