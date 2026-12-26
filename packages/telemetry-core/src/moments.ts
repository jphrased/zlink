/**
 * The moments of a drive that AI Coach may point at, shared by the phone and ZLink Studio. The app finds them in the
 * recording, Coach gets them as a list of times, and a time in its answer becomes a link only when it is on that list
 * (or inside one of those moments). So a link always opens something that was really recorded.
 * No location data. "late" and "early" are never worked out here: they are the shift light's own grade, saved on the drive.
 */
import { clock } from './askZ';
import { analyzeDriveDna } from './domain/driver/shifts';
import { parseCueKind } from './shiftCues';
import { roadSpeed, type Sample } from './types';

const G = 9.80665;
const PULL = { pedal: 60, boostKpa: 35, liftMs: 1200, minMs: 2000, gainKmh: 25 };
const BRAKE = { g: 0.35, dropKmh: 30 };
/** a hole this long between two samples is a recording gap */
const GAP_MS = 2000;

/** Stretches where `on` holds, bridging breaks up to `bridgeMs` (a shift inside a pull). First and last sample index. */
export function stretches(s: { t: number }[], on: (i: number) => boolean, bridgeMs: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < s.length; i++) {
    if (!on(i)) continue;
    const last = out[out.length - 1];
    if (last && s[i].t - s[last[1]].t <= Math.max(bridgeMs, i - last[1] === 1 ? 1000 : 0)) last[1] = i;
    else out.push([i, i]);
  }
  return out;
}

/** Index of the last sample at or before t. */
function indexAt(s: { t: number }[], t: number): number {
  let lo = 0, hi = s.length - 1;
  if (hi < 0 || t <= s[0].t) return 0;
  if (t >= s[hi].t) return hi;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m].t <= t) lo = m; else hi = m; }
  return lo;
}
const maxOf = (s: Sample[], a: number, b: number, f: (x: Sample) => number) => { let m = -Infinity; for (let i = a; i <= b; i++) m = Math.max(m, f(s[i])); return m; };
/** a jump between the car's speed and GPS speed is not the car speeding up or braking */
const sameSpeedSource = (s: Sample[], a: number, b: number) => { for (let i = a + 1; i <= b; i++) if ((s[i].v.spdGps ?? 0) !== (s[a].v.spdGps ?? 0)) return false; return true; };

/** a..b = first and last sample index on the gas */
export type HardPull = { a: number; b: number; ms: number; fromKmh: number; toKmh: number; boostKpa: number; rpm: number };
/** On the gas or in boost, through the shifts, until the driver lifts for good. */
export function hardPulls(s: Sample[]): HardPull[] {
  const out: HardPull[] = [];
  for (const [a, b] of stretches(s, (i) => (s[i].v.pedal ?? s[i].throttle) >= PULL.pedal || s[i].boost >= PULL.boostKpa, PULL.liftMs)) {
    const end = indexAt(s, s[b].t + 300); // the car's speed trails the engine by up to a quarter second
    const ms = s[b].t - s[a].t, fromKmh = roadSpeed(s[a]), toKmh = roadSpeed(s[end]);
    if (ms < PULL.minMs || toKmh - fromKmh < PULL.gainKmh || !sameSpeedSource(s, a, end)) continue;
    out.push({ a, b, ms, fromKmh, toKmh, boostKpa: maxOf(s, a, b, (x) => x.boost), rpm: maxOf(s, a, b, (x) => x.rpm) });
  }
  return out;
}
export const PULL_BOOST_KPA = PULL.boostKpa;

export type HardBrake = { a: number; b: number; fromKmh: number; toKmh: number; g: number };
/** From how fast road speed falls over 1.5 s (long enough that the car's 2 km/h speed steps don't matter), never the recorded G. */
export function hardBrakes(s: Sample[]): HardBrake[] {
  const decel = s.map((x, i) => {
    const a = indexAt(s, x.t - 750), b = indexAt(s, x.t + 750), dt = (s[b].t - s[a].t) / 1000;
    return dt >= 1 && dt <= 2 && b > i && a < i && sameSpeedSource(s, a, b) ? (roadSpeed(s[a]) - roadSpeed(s[b])) / 3.6 / dt / G : 0;
  });
  const out: HardBrake[] = [];
  for (const [i, j] of stretches(s, (k) => decel[k] >= BRAKE.g, 300)) {
    const a = indexAt(s, s[i].t - 750), b = indexAt(s, s[j].t + 750), fromKmh = roadSpeed(s[a]), toKmh = roadSpeed(s[b]);
    if (fromKmh - toKmh < BRAKE.dropKmh) continue;
    let g = 0; for (let k = i; k <= j; k++) g = Math.max(g, decel[k]);
    out.push({ a, b, fromKmh, toKmh, g });
  }
  return out;
}

export type CoachMoment = {
  kind: 'shift' | 'pull' | 'brake' | 'bookmark' | 'other';
  /** epoch ms: where the replay goes */
  at: number;
  /** the moment itself, epoch ms */
  from: number; to: number;
  /** plain text in the driver's units */
  label: string;
};
export type MomentsIn = {
  samples: Sample[];
  /** the summary's own moments, already filtered for what this drive measured (trustedMoments, withoutShiftGrades) */
  moments?: { category: string; label: string; startTimeMs: number; endTimeMs: number }[];
  /** summary.events: only top speed and peak boost are used, the others rest on G */
  peaks?: { kind: string; t: number; value: number }[];
  /** the drive's saved events: `sl:late:23` on the phone, kind shiftLight with "2→3 late · …" in a Studio file */
  events?: { t: number; kind: string; ms?: number | null; score?: number | null; label?: string; value?: number | null }[];
  imperial: boolean;
};

type Light = { t: number; from: number; to: number; grade: string; ms: number | null; over: boolean };
function lightGrade(e: NonNullable<MomentsIn['events']>[number]): Light | null {
  const phone = /^sl:(\w+):(\d)(\d)$/.exec(e.kind);
  if (phone) return { t: e.t, grade: phone[1], from: +phone[2], to: +phone[3], ms: e.ms ?? null, over: !!e.score };
  const studio = e.kind === 'shiftLight' ? /^(\d)→(\d) (\w+)/.exec(e.label ?? '') : null;
  return studio ? { t: e.t, from: +studio[1], to: +studio[2], grade: studio[3], ms: e.value ?? null, over: /over-rev/.test(e.label!) } : null;
}

const EVENT_LABEL: Record<string, string> = { diagMark: 'You marked an issue', obdDrop: 'OBD link dropped', obdLost: 'OBD link lost', launch: 'Launch', 'cue:heatEnd': 'Engine cooled down, shift cues back on' };
const thousands = (n: number) => Math.round(n).toLocaleString('en-US');
/** The stored labels are metric. */
export function labelInUnits(label: string, imperial: boolean): string {
  if (!imperial) return label;
  const mph = (x: string) => String(Math.round(+x * 0.621371));
  return label
    .replace(/entry (\d+), apex (\d+), exit (\d+) km\/h/, (_, a, b, c) => `entry ${mph(a)}, apex ${mph(b)}, exit ${mph(c)} mph`)
    .replace(/(\d+) km\/h/g, (_, x) => `${mph(x)} mph`)
    .replace(/(-?\d+) kPa/g, (_, x) => `${(+x * 0.145038).toFixed(1)} psi`)
    .replace(/(-?\d+(?:\.\d+)?)°C/g, (_, x) => `${Math.round(+x * 1.8 + 32)}°F`);
}

/** Most moments listed for one drive. Upshifts nobody graded go first when there are more. */
export const MAX_MOMENTS = 100;

/** Every moment of a drive Coach may point at, in the order they happened. */
export function coachMoments(i: MomentsIn): CoachMoment[] {
  const s = i.samples;
  if (!s.length) return [];
  const speed = (kmh: number) => Math.round(i.imperial ? kmh * 0.621371 : kmh), speedUnit = i.imperial ? 'mph' : 'km/h';
  const boost = (kpa: number) => (i.imperial ? `${(kpa * 0.145038).toFixed(1)} psi` : `${Math.round(kpa)} kPa`);
  const hole = (from: number, to: number) => { for (let k = indexAt(s, from) + 1; k < s.length && s[k - 1].t < to; k++) if (s[k].t - s[k - 1].t > GAP_MS) return true; return false; };
  const out: (CoachMoment & { minor?: boolean })[] = [];
  const events = i.events ?? [];

  // Upshifts. Driver DNA says where (it works the gear out again from rpm and speed), the shift light's saved grade says how.
  const lights = events.map(lightGrade).filter((l): l is Light => l != null && l.to === l.from + 1), used = new Set<Light>();
  const cues = events.map((e) => ({ t: e.t, c: parseCueKind(e.kind) })).filter((x) => x.c && (x.c.stage === 'shift' || x.c.stage === 'ready'));
  /** Graded only against a cue saved with its shift point (phone build 285 on). Older drives followed points Jay never approved. */
  const verdict = (l: Light | undefined): string => {
    if (!l) return '';
    const cue = cues.filter((x) => x.c!.from === l.from && x.t <= l.t && x.t >= l.t - (l.ms ?? 3000) - 500).pop()?.c;
    if (!cue) return '';
    const how = l.ms == null ? (l.grade === 'early' ? `, just before Coach's shift cue: early` : '')
      : `, in the next gear ${(l.ms / 1000).toFixed(1)} s after Coach's shift cue: ${l.grade === 'good' ? 'on time' : l.grade === 'ok' ? 'a little late' : l.grade}`;
    return `${how} (Coach's point ${thousands(cue.target)} rpm)${l.over ? ', over-rev' : ''}`;
  };
  const pedals = s.map((x) => x.v.pedal ?? Infinity), offGas = pedals.reduce((a, b) => Math.min(a, b), Infinity) + 4;
  for (const x of analyzeDriveDna(s).shifts) {
    if (x.to !== x.from + 1) continue;
    const l = lights.find((q) => !used.has(q) && q.from === x.from && q.t >= x.at - 500 && q.t <= x.at + x.ms + 1500);
    if (l) used.add(l);
    // On the gas the car's speed trails its rpm, so the old gear can stop matching well before the shift. The shift is
    // where the foot comes off; revs that flare up from then on (clutch in) don't count.
    const a = indexAt(s, x.at), z = indexAt(s, x.at + x.ms);
    let lift = a;
    while (lift < z && pedals[lift] > offGas) lift++;
    lift = lift === z ? a : Math.max(a, lift - 1); // the last reading on the gas; a if it never came off or there is no pedal reading
    out.push({ kind: 'shift', at: s[lift].t, from: s[lift].t - 500, to: Math.max(s[lift].t, x.at + x.ms), label: `${x.from}→${x.to} upshift at ${thousands(maxOf(s, indexAt(s, s[lift].t - 800), lift, (q) => q.rpm))} rpm${verdict(l)}`, minor: !l });
  }
  for (const l of lights) {
    const how = used.has(l) ? '' : verdict(l);
    if (!how || l.t < s[0].t || l.t > s[s.length - 1].t) continue;
    const at = l.t - Math.min(l.ms ?? 1000, 1500);
    if (!hole(at, l.t)) out.push({ kind: 'shift', at, from: at - 500, to: l.t, label: `${l.from}→${l.to} upshift${how}` });
  }

  for (const p of hardPulls(s)) {
    if (hole(s[p.a].t, s[p.b].t)) continue;
    out.push({ kind: 'pull', at: s[p.a].t, from: s[p.a].t, to: s[p.b].t,
      label: `Hard pull, ${speed(p.fromKmh)} to ${speed(p.toKmh)} ${speedUnit} in ${(p.ms / 1000).toFixed(1)} s, up to ${thousands(p.rpm)} rpm${p.boostKpa >= PULL.boostKpa ? ` and ${boost(p.boostKpa)} boost` : ''}` });
  }
  for (const b of hardBrakes(s)) {
    if (hole(s[b.a].t, s[b.b].t)) continue;
    out.push({ kind: 'brake', at: s[b.a].t, from: s[b.a].t, to: s[b.b].t, label: `Hard braking, ${speed(b.fromKmh)} to ${speed(b.toKmh)} ${speedUnit}` });
  }
  for (const p of i.peaks ?? []) {
    if (p.kind === 'topSpeed' && p.value > 0) out.push({ kind: 'other', at: p.t, from: p.t, to: p.t, label: `Top speed, ${speed(p.value)} ${speedUnit}` });
    if (p.kind === 'peakBoost' && p.value > 0) out.push({ kind: 'other', at: p.t, from: p.t, to: p.t, label: `Peak boost, ${boost(p.value)}` });
  }
  const summary = i.moments ?? [];
  for (const m of summary) {
    // a bookmark's window opens 8 s before the press
    const at = m.category === 'bookmark' ? Math.min(m.startTimeMs + 8000, m.endTimeMs) : m.startTimeMs;
    out.push({ kind: m.category === 'bookmark' ? 'bookmark' : m.category === 'shift' ? 'shift' : 'other', at, from: m.startTimeMs, to: m.endTimeMs, label: labelInUnits(m.label, i.imperial).replace('Driver bookmark:', 'You bookmarked this:') });
  }
  for (const e of events) {
    if (e.kind === 'bookmark' && !summary.some((m) => m.category === 'bookmark' && e.t >= m.startTimeMs - 100 && e.t <= m.endTimeMs + 100)) out.push({ kind: 'bookmark', at: e.t, from: e.t, to: e.t, label: 'You bookmarked this' });
    const heat = /^cue:heat:(coolant|oil):(-?\d+):/.exec(e.kind);
    const label = heat ? `Engine hot: ${heat[1]} ${labelInUnits(`${heat[2]}°C`, i.imperial)}` : EVENT_LABEL[e.kind];
    if (label) out.push({ kind: 'other', at: e.t, from: e.t, to: e.t, label });
  }

  const real = out.filter((m) => m.at >= s[0].t && m.at <= s[s.length - 1].t).sort((a, b) => a.at - b.at);
  let extra = real.length - MAX_MOMENTS;
  return real.filter((m) => !(m.minor && extra-- > 0)).slice(0, MAX_MOMENTS).map(({ minor: _, ...m }) => m);
}

const secOf = (m: CoachMoment, t0: number) => Math.round((m.at - t0) / 1000);
/** The list as Coach reads it. Each line starts with the tag to copy: [9:31], or [#12 9:31] when drives have tags. */
export const momentLines = (ms: CoachMoment[], t0: number, ref?: string): string => ms.map((m) => `[${ref ? `#${ref} ` : ''}${clock(secOf(m, t0))}] ${m.label}`).join('\n');

/**
 * What a cited time stands for: the moment listed at that time (Coach may be a second off), else the shortest one the
 * time falls inside. Null: nothing listed there, so it must not become a link.
 */
export function momentAt(ms: CoachMoment[], t0: number, sec: number): CoachMoment | null {
  const near = ms.filter((m) => Math.abs(secOf(m, t0) - sec) <= 1).sort((a, b) => Math.abs(secOf(a, t0) - sec) - Math.abs(secOf(b, t0) - sec));
  if (near.length) return near[0];
  const t = t0 + sec * 1000;
  const inside = ms.filter((m) => t >= m.from - 500 && t <= m.to + 500).sort((a, b) => a.to - a.from - (b.to - b.from))[0];
  return inside ? { ...inside, at: t } : null;
}

export type DriveMoments = { t0: number; list: CoachMoment[] };
/** The rule that goes with the list, in every Coach prompt. */
export const MOMENT_RULES = `- When you say something about one shift, pull, braking or other moment, put its tag from the "Moments" list right after it, copied exactly. The owner opens the replay at that time to check you, so never use a time that is not on the list.
- Call a shift late or early only when its line in the list says so. A line without that was not graded. The list holds what was clearly recorded, so a shift can be missing from it.`;
