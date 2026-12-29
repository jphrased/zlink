/**
 * What sits between the shift points (shiftPoints.ts) and a cue: a steady target, how early to speak, and heat first.
 * Nothing here changes a shift point. Pure: tested in test/shift-cues.test.ts.
 */
import T from '../shared/shift-light.json';
import { CRITICAL } from './domain/health/critical';
import { FS6R31A } from './gearRatio';

/** How long the target stays up after the gas eases: the time the shift light already allows for a shift. */
export const TARGET_HOLD_MS = T.lockWaitMs;

/**
 * Keeps the target steady while you shift. Daily's point rises with the gas pedal, so lifting to shift used to drop it
 * under the engine's rpm and call a second shift. Now:
 *   gas eases   the highest target of the last 1.5 s stays, then it follows the pedal down
 *   gas rises   the target rises with it at once, armed or not. A point meant for light gas would otherwise call the
 *               upshift at full gas and leave the next gear too low to pull
 *   mode change waits while a cue is armed; otherwise the new mode's point counts at once
 */
export class ShiftTargetHold {
  private recent: { t: number; target: number }[] = [];
  private gear: number | null = null;
  private mode: string | null = null;
  feed(i: { t: number; target: number | null; gear: number | null; mode: string; armed: boolean }): number | null {
    if (i.target == null) { this.reset(); return null; }
    const last = this.recent[this.recent.length - 1];
    const newGear = i.gear != null && this.gear != null && i.gear !== this.gear;
    if (newGear || (last && i.t < last.t)) this.recent = [];
    else if (i.mode !== this.mode && last) {
      if (i.armed) return Math.max(...this.recent.map((r) => r.target));
      this.recent = [];
    }
    if (i.gear != null) this.gear = i.gear;
    this.mode = i.mode;
    this.recent = this.recent.filter((r) => i.t - r.t <= TARGET_HOLD_MS);
    this.recent.push({ t: i.t, target: i.target });
    return Math.max(...this.recent.map((r) => r.target));
  }
  reset() { this.recent = []; this.gear = null; this.mode = null; }
}

/** Where the next gear picks up after an upshift at this rpm. */
export const landingRpm = (gear: number, rpm: number) => (gear >= 1 && gear < FS6R31A.ratios.length ? Math.round((rpm * FS6R31A.ratios[gear]) / FS6R31A.ratios[gear - 1]) : null);

/**
 * How far ahead of the target a cue fires: the climb rate times the delays between the engine and your hand.
 *   reading  how old the newest rpm reading is, plus half the time between readings (the target is crossed in between)
 *   hand     the reaction lead from Garage
 * The Bluetooth hop to the watch isn't measured, so it isn't included.
 * Climb rate: a straight line through the last 450 ms. On Jay's 11 drives that missed the rpm 280 ms ahead by 22 on
 * average, against 31 for the running average it replaces.
 */
export const LEAD = {
  windowMs: 450, gapMs: 1000, maxLeadMs: 700,
  /** faster than this isn't a pull in gear (clutch slip, a blip): full gas in 2nd reached 2,200 rpm/s on the drives */
  maxRate: 4000,
} as const;
export class CueLead {
  private pts: { t: number; rpm: number }[] = [];
  private gear: number | null = null;
  feed(i: { t: number; rpm: number; gear: number | null; ageMs: number | null | undefined; handMs: number }): { rpm: number; leadMs: number; rate: number } {
    const last = this.pts[this.pts.length - 1];
    if ((i.gear != null && i.gear !== this.gear) || (last && (i.t <= last.t || i.t - last.t > LEAD.gapMs))) this.pts = [];
    if (i.gear != null) this.gear = i.gear;
    this.pts.push({ t: i.t, rpm: i.rpm });
    while (this.pts.length > 3 && i.t - this.pts[0].t > LEAD.windowMs) this.pts.shift();
    const n = this.pts.length;
    if (n < 3 || i.gear == null) return { rpm: 0, leadMs: 0, rate: 0 };
    const step = (i.t - this.pts[0].t) / (n - 1);
    const mt = this.pts.reduce((a, p) => a + (p.t - i.t), 0) / n, mr = this.pts.reduce((a, p) => a + p.rpm, 0) / n;
    let num = 0, den = 0;
    for (const p of this.pts) { const d = p.t - i.t - mt; num += d * (p.rpm - mr); den += d * d; }
    const rate = den > 0 ? (num / den) * 1000 : 0;
    if (rate > LEAD.maxRate) return { rpm: 0, leadMs: 0, rate };
    const leadMs = Math.min(LEAD.maxLeadMs, Math.max(0, i.ageMs ?? 0) + step / 2 + Math.max(0, i.handMs));
    return { rpm: Math.max(0, rate) * (leadMs / 1000), leadMs, rate };
  }
}

/** "What Coach said" for <trip>-report.md: every cue with the rpm it came at. Empty when there was none. */
export function cueReport(events: readonly { t: number; kind: string }[], t0: number): string {
  const rows = events.filter((e) => e.kind.startsWith('cue:')).map((e) => {
    const s = Math.max(0, e.t - t0) / 1000;
    return `- \`${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}\` ${cueLabel(e.kind) ?? e.kind}`;
  });
  return rows.length ? `\n\n## What Coach said\n\n${rows.join('\n')}\n` : '';
}

export type HeatIn = {
  t: number;
  coolC: number | null; oilC: number | null;
  /** ms since each reading (null = none): a reading older than HEAT.freshMs can't switch the warning on or off */
  coolAge: number | null; oilAge: number | null;
  limits: { coolC: number; oilC: number };
};
export type HeatState = { kind: 'coolant' | 'oil'; tempC: number; limitC: number; since: number };
/** Over the Garage limit for 5 s (as the overheat alert) turns it on; 3 °C under it for 5 s (as the watch) turns it off. */
export const HEAT = { holdMs: CRITICAL.holdMs.overheat, clearC: 3, freshMs: 15_000 } as const;

/** Too hot: Coach shows the warning in every mode, Circuit and Drag included, and gives no shift advice. */
export class HeatGuard {
  private ch = { coolant: { on: false, since: null as number | null }, oil: { on: false, since: null as number | null } };
  private onAt = 0;
  private state: HeatState | null = null;
  private lastT: number | null = null;
  feed(i: HeatIn): HeatState | null {
    if (this.lastT != null && (i.t < this.lastT || i.t - this.lastT > 2000)) this.ch.coolant.since = this.ch.oil.since = null; // a gap proves nothing
    this.lastT = i.t;
    const read = [['coolant', i.coolC, i.coolAge, i.limits.coolC], ['oil', i.oilC, i.oilAge, i.limits.oilC]] as const;
    for (const [k, c, age, lim] of read) {
      const s = this.ch[k];
      const known = c != null && age != null && age <= HEAT.freshMs;
      const flip = known && (s.on ? c < lim - HEAT.clearC : c > lim);
      if (!flip) { s.since = null; continue; }
      if (i.t - (s.since ??= i.t) >= HEAT.holdMs) { s.on = !s.on; s.since = null; }
    }
    const hot = read.find(([k]) => this.ch[k].on);
    if (!hot) return (this.state = null);
    if (!this.state) this.onAt = i.t;
    return (this.state = { kind: hot[0], tempC: hot[1] ?? this.state?.tempC ?? hot[3], limitC: hot[3], since: this.onAt });
  }
}

/**
 * One cue as it's saved with the trip. The event kind carries it all, so old trips and old Studio builds are unaffected:
 *   cue:<shift|ready|overRev|down>:<from><to>:<mode>:<points>:<target>:<rpm>:<lead rpm>
 *   cue:heat:<coolant|oil>:<°C>:<limit °C>    cue:heatEnd
 * mode is what Coach was using: daily, cold (Daily locked to light gas), spirited, backroad, circuit or drag; points names the shift table.
 */
export type CueRecord = { stage: 'ready' | 'shift' | 'overRev' | 'down'; from: number; to: number; mode: string; points: string; target: number; rpm: number; lead: number };
export const cueKind = (c: CueRecord) => `cue:${c.stage}:${c.from}${c.to}:${c.mode}:${c.points}:${Math.round(c.target)}:${Math.round(c.rpm)}:${Math.round(c.lead)}`;
export function parseCueKind(kind: string): CueRecord | null {
  const m = /^cue:(ready|shift|overRev|down):(\d)(\d):([a-z]+):([\w-]+):(\d+):(\d+):(\d+)$/.exec(kind);
  return m ? { stage: m[1] as CueRecord['stage'], from: +m[2], to: +m[3], mode: m[4], points: m[5], target: +m[6], rpm: +m[7], lead: +m[8] } : null;
}
const STAGE = { ready: 'Get ready', shift: 'Shift now', overRev: 'Over-rev', down: 'Shift down' } as const;
/** Plain text for Studio and the trip file. */
export function cueLabel(kind: string): string | null {
  const c = parseCueKind(kind), n = (x: number) => x.toLocaleString('en-US');
  if (c) return `${STAGE[c.stage]} ${c.from}→${c.to} at ${n(c.rpm)} rpm · ${c.stage === 'down' ? 'blip to' : 'target'} ${n(c.target)} · ${c.mode === 'cold' ? 'Daily, warming up' : c.mode[0].toUpperCase() + c.mode.slice(1)} · points ${c.points}`;
  const h = /^cue:heat:(coolant|oil):(-?\d+):(\d+)$/.exec(kind);
  if (h) return `Engine hot: ${h[1]} ${Math.round(+h[2] * 1.8 + 32)} °F (limit ${Math.round(+h[3] * 1.8 + 32)}), shift cues off`;
  return kind === 'cue:heatEnd' ? 'Engine cooled down, shift cues back on' : null;
}
