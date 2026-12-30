/**
 * Pedal telemetry (gas + clutch) for the Coach strip and Trip Replay. One PedalTracker makes both: live it is fed each
 * sample as it arrives, in replay buildPedalTrack() runs the recorded samples through the same rules, so what you
 * review afterwards is what the strip showed.
 *
 *  - Gas: Sample.throttle (accelerator pedal PID 49 rescaled to real travel, else throttle plate PID 11). null when the
 *    recording has neither (phone-only / watch trips).
 *  - Clutch: v.clutchSw, the car's on/off pedal switch (1 = pressed). null when there is no such reading: a clutch state
 *    is NEVER worked out from rpm and shown as if it were the pedal. Durations are timed between the readings around
 *    each change, so they are only as sharp as the polling (resMs says how sharp).
 *  - Brake: v.brakeSw, the car's brake pedal switch (1 = pressed), only ever shown; null when there is no such reading.
 *  - Ghost: a coaching target from simple rules (lift at the shift point, hold off while the gear is out, feed back in,
 *    or a blip on the way down). It is not a recording of an ideal driver and the numbers are below, in PEDAL.
 *
 * Pure: tested in test/pedals.test.ts.
 */
import { FS6R31A, REDLINE, rpmAt } from './gearRatio';
import type { Sample } from './types';

export const PEDAL = {
  /** gas above this with the clutch pressed on an upshift = overlap (amber) */
  overlapGas: 15,
  /** the foot needs a moment to come off: overlap only counts this long after the press */
  overlapGraceMs: 120,
  /** gas above this with the clutch pressed, for clashMs = hard clash (red) */
  clashGas: 50, clashMs: 200,
  /** engine flaring this far above its rpm at the press with gas on = hard clash (red) */
  flareRpm: 600,
  /** over-rev (red): the published 6,800 maximum, the same line as the shift light */
  overRevRpm: REDLINE,
  /** shift window: opens this far below the shift point, ring shows from nearRpm below */
  openRpm: 150, nearRpm: 600,
  /** pressing this long after the window opened (or not at all) = late */
  lateMs: 600,
  /** a longer clutch-in than this isn't a crisp shift */
  crispMs: 900,
  holdMs: 1500, // peak-hold tick
  decayPerSec: 60, // …then it falls this many % per second
  ghostMaxMs: 1500, // lift / blip target gives up after this (neutral, rolling to a stop)
  rampMs: 350, // clutch out → back to the gas you had before
  /** this far above the ramp = all the gas before the clutch has bitten (amber) */
  rampOver: 45,
  toneHoldMs: 800, cleanPulseMs: 900,
  gapMs: 2000, // recording gap: nothing is timed across it
} as const;

export type PedalTone = 'base' | 'warn' | 'clean' | 'clash';
export type GhostPhase = 'hold' | 'lift' | 'blip' | 'ramp';
export type PedalEdge = { kind: 'clutchIn' | 'clutchOut'; t: number; ms: number | null; resMs: number };
export type ShiftTiming = 'early' | 'on time' | 'late';
export type PedalFrame = {
  t: number;
  gas: number | null; peak: number | null;
  /** true = pressed (IN), false = released (OUT), null = the car / recording doesn't report it */
  clutch: boolean | null;
  /** same for the brake pedal switch */
  brake: boolean | null;
  /** when the current press started; ms so far */
  inAt: number | null; heldMs: number | null;
  /** the last finished press */
  /** time between the readings around the press */
  heldRes: number;
  last: { ms: number; resMs: number; endedAt: number } | null;
  ring: 'off' | 'near' | 'open';
  ghost: { lo: number; hi: number; phase: GhostPhase } | null;
  gasTone: PedalTone; clutchTone: PedalTone;
  note: string;
  edge: PedalEdge | null;
};
export type PedalIn = {
  t: number; gas: number | null; clutch: boolean | null; brake?: boolean | null;
  rpm: number; gear: number | null; kph: number; gLon: number;
  /** shift point for this gear (null = no shift light) */
  target: number | null;
  /** a lower gear is being advised (live), or is what happened next (replay) */
  down?: { gear: number; blipRpm?: number } | null;
  /** replay knows which way the coming shift goes */
  hint?: { dir: 'up' | 'down'; gear: number } | null;
  /** set on the sample the new gear locked */
  shift?: { from: number; to: number; quality: 'smooth' | 'ok' | 'rough' } | null;
  /** when the switch itself changed, if known better than "between these two samples" (broadcast CAN frames) */
  flip?: { t: number; resMs: number } | null;
  tireCircM: number;
};
/** readings further apart than this (under 10 a second) make a clutch time approximate: shown with ≈ */
export const APPROX_MS = 100;

export const gasOf = (s: Pick<Sample, 'throttle' | 'v'>): number | null =>
  (s.v.pedal == null && s.v.throttle == null ? null : Math.max(0, Math.min(100, s.throttle)));
export const clutchOf = (v: Record<string, number>): boolean | null => (v.clutchSw == null ? null : v.clutchSw >= 0.5);
export const brakeOf = (v: Record<string, number>): boolean | null => (v.brakeSw == null ? null : v.brakeSw >= 0.5);

const clamp = (x: number) => Math.max(0, Math.min(100, x));
type Kind = 'up' | 'down' | 'launch';

export class PedalTracker {
  private prev: PedalIn | null = null;
  private peak = 0; private peakAt = 0;
  private inAt: number | null = null; private firstIn = 0; private pressRpm = 0;
  private last: PedalFrame['last'] = null; private inRes = 0;
  private outAt: number | null = null;
  /** gear out (clutch switch if there is one, else no gear matching): only steers the ghost, never shown as the clutch */
  private freeAt: number | null = null; private kind: Kind = 'up'; private pre = 0; private blip = 0;
  private lastGear: number | null = null;
  private recent: { t: number; gas: number }[] = [];
  private pullAt: number | null = null; private pullGas = 0;
  private openAt: number | null = null;
  /** shift point during the pull: load-based targets drop the moment the foot lifts */
  private aim: number | null = null;
  private timing: ShiftTiming | null = null; private timingAt = -Infinity;
  private ramp: { t: number; to: number } | null = null;
  private hardAt: number | null = null;
  private flagged = false; private minGas = 100;
  private pending: { at: number; ok: boolean } | null = null;
  private warnGas = -Infinity; private warnClutch = -Infinity; private clash = -Infinity;
  private clean = -Infinity; private cleanClutch = false;
  private why = '';

  feed(i: PedalIn): PedalFrame {
    const p = this.prev;
    if (p && (i.t - p.t > PEDAL.gapMs || i.t < p.t)) { this.reset(); }
    const prev = this.prev;
    const dt = prev ? i.t - prev.t : 0;
    this.prev = i;
    const { t } = i, gas = i.gas, g = gas ?? 0;

    // peak hold
    if (g >= this.peak) { this.peak = g; this.peakAt = t; }
    else if (t - this.peakAt > PEDAL.holdMs) this.peak = Math.max(g, this.peak - (PEDAL.decayPerSec * dt) / 1000);

    // clutch switch: time each change halfway between the two readings around it
    let edge: PedalEdge | null = null;
    const was = prev?.clutch ?? null;
    if (i.clutch == null) this.inAt = null; // signal lost mid-press: not timed
    else if (was != null && i.clutch !== was) {
      const at = i.flip?.t ?? t - dt / 2, res = i.flip?.resMs ?? dt;
      if (i.clutch) { this.inAt = at; this.inRes = res; this.firstIn = t; edge = { kind: 'clutchIn', t: at, ms: null, resMs: res }; }
      else {
        const ms = this.inAt != null ? Math.round(at - this.inAt) : null;
        if (ms != null) this.last = { ms, resMs: Math.max(res, this.inRes), endedAt: t };
        this.inAt = null; this.outAt = t;
        edge = { kind: 'clutchOut', t: at, ms, resMs: res };
      }
    }

    // gear out / back in
    const free = i.clutch ?? (i.gear == null && i.kph > 8);
    const target = i.target, aim = this.aim;
    if (free && this.freeAt == null) {
      this.freeAt = t; this.flagged = false; this.minGas = g; this.hardAt = null; this.pressRpm = prev?.rpm ?? i.rpm; this.ramp = null;
      this.pre = this.recent.reduce((m, r) => Math.max(m, r.gas), 0);
      this.kind = this.kindOf(i);
      const lower = (i.hint?.dir === 'down' ? i.hint.gear : i.down?.gear) ?? (this.lastGear != null && this.lastGear > 1 ? this.lastGear - 1 : null);
      this.blip = this.kind === 'down' && lower != null && lower <= FS6R31A.ratios.length ? i.down?.blipRpm ?? rpmAt(lower, i.kph, i.tireCircM) : 0;
      // early / on time / late, only when this press answers a pull toward the shift point
      if (this.kind === 'up' && aim != null && this.pre >= 25 && this.pressRpm >= aim * 0.75) {
        this.timing = this.openAt == null ? (this.pressRpm < aim - 2 * PEDAL.openRpm ? 'early' : 'on time') : t - this.openAt > PEDAL.lateMs ? 'late' : 'on time';
        this.timingAt = t;
        if (this.timing === 'late' && i.clutch != null) this.warnClutch = t;
      } else this.timing = null;
      this.openAt = null; this.aim = null;
    } else if (!free && this.freeAt != null) {
      if (this.kind === 'up' && this.pre >= 20 && t - this.freeAt <= 3000) this.ramp = { t, to: this.pre };
      this.freeAt = null;
    }
    if (this.freeAt != null) this.minGas = Math.min(this.minGas, g);
    else { this.recent.push({ t, gas: g }); while (this.recent.length && t - this.recent[0].t > 1000) this.recent.shift(); }
    if (i.gear != null) {
      if (this.lastGear !== i.gear) this.openAt = null;
      this.lastGear = i.gear;
    }

    // shift window (clutch ring)
    let ring: PedalFrame['ring'] = 'off';
    const pulling = !free && i.gear != null && i.gear < FS6R31A.ratios.length && g >= 10;
    if (pulling) this.aim = target;
    if (target != null && pulling) {
      if (i.rpm >= target - PEDAL.openRpm) { this.openAt ??= t; ring = 'open'; }
      else if (i.rpm >= target - PEDAL.nearRpm) ring = 'near';
      if (i.rpm < target - PEDAL.nearRpm) this.openAt = null;
      if (this.openAt != null && i.clutch === false && t - this.openAt > PEDAL.lateMs && t - this.openAt < 3000) this.warnClutch = t;
    } else if (!free && g < 10) this.openAt = null;
    if (!free && i.down) ring = 'open';

    // ghost target for the gas
    const freeMs = this.freeAt != null ? t - this.freeAt : 0;
    let ghost: PedalFrame['ghost'] = null;
    if (!free && g >= 40 && i.rpm >= 2000 && i.gear != null) {
      this.pullAt ??= t;
      this.pullGas = t - this.pullAt < 400 ? g : Math.max(g, this.pullGas - (15 * dt) / 1000);
    } else this.pullAt = null;
    if (free) {
      if (freeMs <= PEDAL.ghostMaxMs && this.kind === 'up') ghost = { lo: 0, hi: 10, phase: 'lift' };
      else if (freeMs <= PEDAL.ghostMaxMs && this.kind === 'down' && this.blip > 1500) ghost = i.rpm < this.blip * 0.95 ? { lo: 20, hi: 50, phase: 'blip' } : { lo: 0, hi: 15, phase: 'lift' };
    } else if (this.ramp && t - this.ramp.t <= PEDAL.rampMs + 200) {
      const c = this.ramp.to * Math.min(1, (t - this.ramp.t) / PEDAL.rampMs);
      ghost = { lo: clamp(c - 12), hi: clamp(c + 12), phase: 'ramp' };
    } else if (ring === 'open' && !i.down) ghost = { lo: 0, hi: 10, phase: 'lift' };
    else if (this.pullAt != null && t - this.pullAt >= 400) ghost = { lo: clamp(this.pullGas - 7), hi: clamp(this.pullGas + 7), phase: 'hold' };

    // coaching: only what the clutch switch proves; a blip on the way down and slipping the clutch from rest are fine
    if (i.rpm >= PEDAL.overRevRpm) { this.clash = t; this.why = 'OVER-REV'; this.flagged = true; }
    if (i.clutch === true && gas != null && t - this.firstIn >= PEDAL.overlapGraceMs && this.kind !== 'launch') {
      if (this.kind === 'up' && g > PEDAL.overlapGas) {
        this.warnGas = t; this.flagged = true; if (t - this.clash >= PEDAL.toneHoldMs) this.why = 'OVERLAP';
        if (g >= PEDAL.clashGas) this.hardAt ??= t; else this.hardAt = null;
        // red only for a press at the shift point: with gas on below it, this may be a rev-matched downshift for power
        if (this.timing != null && this.timing !== 'early' && ((this.hardAt != null && t - this.hardAt >= PEDAL.clashMs) || i.rpm - this.pressRpm >= PEDAL.flareRpm)) { this.clash = t; this.why = 'CLASH'; }
      }
    }
    if (ghost?.phase === 'ramp' && g > ghost.hi + PEDAL.rampOver) { this.warnGas = t; this.flagged = true; this.why = 'EASE IN'; }

    // it turned out to be a downshift under power: early / late was about an upshift that never came
    if (i.shift && i.shift.to < i.shift.from && this.kind === 'up') this.timing = null;

    // clean shift: smooth rev match + clean lift, and (when the switch is there) a crisp press that wasn't late
    if (i.shift) this.pending = { at: t, ok: i.shift.quality === 'smooth' && !this.flagged && gas != null && (i.shift.to < i.shift.from || this.minGas <= 10) && this.timing !== 'late' };
    if (this.pending && t - this.pending.at > 1200) this.pending = null;
    if (this.pending && i.clutch !== true && t - Math.max(this.pending.at, this.outAt ?? 0) >= 150) {
      const known = i.clutch === false;
      const crisp = !known || (this.last != null && this.pending.at - this.last.endedAt < 1500 && this.last.ms <= PEDAL.crispMs);
      if (this.pending.ok && !this.flagged && crisp) { this.clean = t; this.cleanClutch = known; }
      this.pending = null;
    }

    const held = (x: number) => t - x < PEDAL.toneHoldMs;
    const red = held(this.clash), green = t - this.clean < PEDAL.cleanPulseMs;
    const gasTone: PedalTone = gas == null ? 'base' : red ? 'clash' : held(this.warnGas) ? 'warn' : green ? 'clean' : 'base';
    const clutchTone: PedalTone = i.clutch == null ? 'base' : red ? 'clash' : held(this.warnClutch) ? 'warn' : green && this.cleanClutch ? 'clean' : 'base';
    const timing = this.timing && t - this.timingAt < 2500 ? this.timing.toUpperCase() : '';
    const note = red || held(this.warnGas) ? this.why : held(this.warnClutch) ? 'LATE' : green ? 'CLEAN SHIFT' : timing;
    return {
      t, gas, peak: gas == null ? null : this.peak, clutch: i.clutch, brake: i.brake ?? null, inAt: this.inAt, heldMs: this.inAt != null ? Math.max(0, Math.round(t - this.inAt)) : null,
      heldRes: this.inRes, last: this.last, ring, ghost: gas == null ? null : ghost, gasTone, clutchTone, note, edge,
    };
  }

  private kindOf(i: PedalIn): Kind {
    if (i.kph < 8) return 'launch';
    if (i.hint) return i.hint.dir;
    if (i.down || (this.lastGear != null && this.lastGear >= FS6R31A.ratios.length)) return 'down';
    if (this.lastGear === 1) return 'up';
    // hard on the gas far below the shift point: more likely a downshift for power than an upshift, so don't judge it as one
    if (this.aim != null && this.pre >= 50 && this.pressRpm < this.aim - 800) return 'down';
    return this.pre >= 12 && i.gLon > -0.12 ? 'up' : 'down';
  }

  private reset() { const last = this.last; Object.assign(this, new PedalTracker()); this.last = last; }
}

type ShiftRow = { idx: number; from: number; to: number; quality: 'smooth' | 'ok' | 'rough' };
/** The whole trip's pedal frames, one per sample: scrubbing just reads track[idx]. */
export function buildPedalTrack(samples: Sample[], shifts: ShiftRow[] | undefined, tireCircM: number): PedalFrame[] {
  const tr = new PedalTracker(), rows = (shifts ?? []).filter((s) => samples[s.idx]).sort((a, b) => a.idx - b.idx);
  let k = 0;
  return samples.map((s, idx) => {
    while (k < rows.length && rows[k].idx < idx) k++;
    const next = rows[k];
    const near = next && samples[next.idx].t - s.t <= 3000 ? next : null;
    return tr.feed({
      t: s.t, gas: gasOf(s), clutch: clutchOf(s.v), brake: brakeOf(s.v), rpm: s.rpm, gear: s.gear, kph: s.speed, gLon: s.gLon,
      target: s.v.shiftTgt ?? null, hint: near ? { dir: near.to > near.from ? 'up' : 'down', gear: near.to } : null,
      shift: next?.idx === idx ? next : null, tireCircM,
    });
  });
}

/** Clutch-in time (ms) for each shift, from the switch; null where the recording has none. */
export function clutchInPerShift(track: PedalFrame[], shifts: { idx: number }[]): (number | null)[] {
  const outs = track.filter((f) => f.edge?.kind === 'clutchOut' && f.edge.ms != null).map((f) => f.edge as PedalEdge);
  return shifts.map((s) => {
    const lock = track[s.idx]?.t;
    if (lock == null) return null;
    // the gear can match a moment before the pedal is fully up
    const hit = outs.filter((o) => o.t >= lock - 1500 && o.t <= lock + 700).sort((a, b) => Math.abs(a.t - lock) - Math.abs(b.t - lock))[0];
    return hit?.ms ?? null;
  });
}

/** What the clutch timer shows: running while pressed, then the finished time for a moment. ≈ = read too slowly to be sharp. */
export function clutchReadout(f: PedalFrame, unit: 's' | 'ms', extraMs = 0): string {
  const fmt = (ms: number, res: number) => (res > APPROX_MS ? '≈' : '') + (unit === 'ms' ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)}s`);
  if (f.clutch == null) return '';
  if (f.heldMs != null) return f.heldMs + extraMs > 9990 ? '' : fmt(f.heldMs + extraMs, f.heldRes);
  if (f.last && f.t - f.last.endedAt < 2500 && f.last.ms < 9990) return fmt(f.last.ms, f.last.resMs);
  return '';
}
