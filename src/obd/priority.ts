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

/** Read fast during a pull: they change with every rpm there and came only once in ~5 s (Dec 24: 3 mixture, 2 timing, 0 turbo readings in 6 pulls). */
export const PULL = ['timing', 'lambda1', 'lambda5', 'afr1', 'afr2', 'turboRpm'];
export const isPull = (throttle: number, rpm: number) => throttle >= 70 && rpm >= 2000;
/**
 * Is the clutch switch due this round? Every round, except with the foot on the gas and the pedal up: then 5 a second, so
 * rpm and the shift cue get the time. Lifting for a shift brings it back to every round at once.
 */
export const clutchDue = (sinceMs: number, throttle: number, pressed: boolean | null) => pressed !== false || throttle < 20 || sinceMs >= 200;
/**
 * Is the brake switch due? Off the gas about 7 times a second (a stop lasts seconds, nothing is timed by it); on the gas
 * once a second. Another computer than the engine's takes several commands to reach, so that one is never asked more often.
 */
export const brakeDue = (sinceMs: number, throttle: number, engineEcu = true) => sinceMs >= (engineEcu && throttle < 5 ? 150 : 1000);
/** one mixture sensor per bank: 24/28 and 34/38 are the same sensors */
export const pullPids = (s: PidDef[]) => { const has = (k: string) => s.some((p) => p.key === k); return s.filter((p) => PULL.includes(p.key) && !(p.key === 'afr1' && has('lambda1')) && !(p.key === 'afr2' && has('lambda5'))); };
/** these barely change during a drive */
export const RARE = new Set(['distMil', 'distClear', 'warmups', 'odometer', 'torqueRef']);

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
  private pull: PidDef[][]; private pullI = 0; private pullAt = 0;
  constructor(t: Tiers, batch: number) {
    this.high = pack(t.high, batch, true);
    this.mid = pack(t.mid, batch, true);
    this.low = pack(t.low, batch);
    this.pull = pack(pullPids(t.low), batch);
  }
  /** pulling: mixture, timing and turbo speed join the ~5 a second group; the rest keeps its slow turn */
  next(now: number, pulling = false): PidDef[] | null {
    // On a slow link the mid group is due again every round, and temperatures never got a turn (Dec 27: 34 s without
    // coolant or oil in Coach). Twice overdue goes first.
    const lowEvery = LOW_MS / this.low.length;
    this.lowAt ||= now - lowEvery;
    if (this.low.length && now - this.lowAt >= lowEvery * 2) return this.takeLow(now);
    if (this.mid.length && now - this.midAt >= MID_MS / this.mid.length) { this.midAt = now; return this.mid[this.midI++ % this.mid.length]; }
    if (pulling && this.pull.length && now - this.pullAt >= MID_MS / this.pull.length) { this.pullAt = now; return this.pull[this.pullI++ % this.pull.length]; }
    if (this.low.length && now - this.lowAt >= lowEvery) return this.takeLow(now);
    return null;
  }
  private takeLow(now: number) { this.lowAt = now; return this.low[this.lowI++ % this.low.length]; }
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
  const quick = pullPids(t.low).filter((d) => oneFrame([d]));
  const small = t.low.filter((d) => oneFrame([d]) && !quick.includes(d));
  const list = [
    ...pack(t.high, 6, true).map((g) => ({ ms: 41, data: raw(g) })),
    ...pack(t.mid, 6, true).map((g, i) => ({ ms: [211, 307, 401][Math.min(i, 2)], data: raw(g) })),
    // a stream can't change halfway a pull, so these run at twice a second all the time
    ...pack(quick, 6, true).map((g, i) => ({ ms: 503 + i * 10, data: raw(g) })),
    ...pack(small, 6, true).map((g, i) => ({ ms: 5003 + i * 2 * 47, data: raw(g) })),
  ];
  return { list, rest: t.low.filter((d) => !small.includes(d) && !quick.includes(d)) };
}
