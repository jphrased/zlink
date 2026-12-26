/**
 * Highlight replay: the best moments of a drive as short clips, played one after another by the replay clock.
 * Pure, so test/studio-highlights.test.ts can drive it without a DOM.
 *
 * A moment only comes from what the recording really holds: bookmarks, hard pulls (gas, boost and road speed), timed
 * runs, high-rpm upshifts, hard braking (from the change in road speed, never the recorded G) and, only on drives
 * recorded with working G, corners. A drive with none of these has no highlights; nothing is filled in.
 *
 * Shift durations and rev-match grades are left out on purpose: the log times a shift from as little as one frame, and
 * the car's S-Mode often matches the revs itself.
 */
import { bestRuns, findRuns } from '@core/runs';
import { roadSpeed, type Sample } from '@core/types';
import type { Trip } from './analysis';
import type { StudioShift } from './shifts';
import { conv, fmtU, unitOf, type Units } from './units';
import { sampleAt } from './workspace';

export type HighlightKind = 'bookmark' | 'pull' | 'run' | 'brake' | 'corner' | 'upshift';
/** from / to are trip ms on the replay clock, lead-in included */
export type Highlight = { from: number; to: number; kind: HighlightKind; title: string; facts: string[] };
type Candidate = Highlight & { score: number };

export const MAX_CLIPS = 6;
/** No drive becomes six of the same thing. Bookmarks have no limit of their own: the driver chose them. */
const MAX_OF: Partial<Record<HighlightKind, number>> = { pull: 3, run: 3, brake: 2, corner: 2, upshift: 2 };
const LEAD_MS = 3000, TAIL_MS = 2500, MAX_CLIP_MS = 30_000;

/** The first phone build whose G is right (PR 72); stricter than trends.ts trustedG, which goes by date. Before it, G fell to about a third mid-drive and cornering read half. */
export const G_FIXED_BUILD = 300;
export function cornersTrusted(b: { app: { version: string }; trip: { source: string | null } }): boolean {
  if (b.trip.source === 'sim') return true;
  if (b.trip.source === 'watch') return false; // the wrist, not the car
  return Number(/build (\d+)/.exec(b.app.version)?.[1] ?? 0) >= G_FIXED_BUILD;
}

const G = 9.80665;
const PULL = { pedal: 60, boostKpa: 35, liftMs: 1200, minMs: 2000, gainKmh: 25 };
const BRAKE = { g: 0.35, dropKmh: 30 };
const CORNER = { g: 0.4, minMs: 1000, kmh: 40 };
const UPSHIFT_RPM = 4500;

/** Stretches where `on` holds, bridging breaks up to `bridgeMs` (a shift inside a pull). First and last sample index. */
function stretches(s: Sample[], on: (i: number) => boolean, bridgeMs: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < s.length; i++) {
    if (!on(i)) continue;
    const last = out[out.length - 1];
    if (last && s[i].t - s[last[1]].t <= Math.max(bridgeMs, i - last[1] === 1 ? 1000 : 0)) last[1] = i;
    else out.push([i, i]);
  }
  return out;
}

export function findHighlights(tr: Trip, shifts: StudioShift[], units: Units): Highlight[] {
  const s = tr.s;
  if (s.length < 2) return [];
  const times = s.map((x) => x.t), kmh = s.map((x) => roadSpeed(x));
  const end = times[times.length - 1] - tr.t0;
  const at = (t: number) => sampleAt(times, 0, t);
  const speed = (v: number) => Math.round(conv(units, 'speed', v));
  const range = (a: number, b: number) => `${speed(a)} to ${speed(b)} ${unitOf(units, 'speed')}`;
  const rpmText = (r: number) => Math.round(r).toLocaleString('en-US');
  const max = (a: number, b: number, f: (x: Sample) => number) => { let m = -Infinity; for (let i = a; i <= b; i++) m = Math.max(m, f(s[i])); return m; };
  /** a jump between the car's speed and GPS speed is not the car speeding up or braking */
  const sameSpeedSource = (a: number, b: number) => { for (let i = a + 1; i <= b; i++) if ((s[i].v.spdGps ?? 0) !== (s[a].v.spdGps ?? 0)) return false; return true; };

  const found: Candidate[] = [];
  /** t0..t1 = the moment itself, epoch ms. A recording gap inside it means it wasn't really seen; one beside it cuts the lead-in or tail. */
  const add = (kind: HighlightKind, t0: number, t1: number, score: number, title: string, facts: string[], lead = LEAD_MS, tail = TAIL_MS) => {
    if (tr.gaps.some((g) => g.fromT < t1 && g.toT > t0)) return;
    let from = t0 - lead, to = t1 + tail;
    for (const g of tr.gaps) { if (g.toT <= t0) from = Math.max(from, g.toT); if (g.fromT >= t1) to = Math.min(to, g.fromT); }
    // stop just short of the end, so the clip finishes before the clock ends or loops the trip
    found.push({ kind, from: Math.max(0, from - tr.t0), to: Math.min(end - 300, to - tr.t0), score, title, facts });
  };

  for (const e of tr.b.events) {
    if (e.kind !== 'bookmark' || e.t < tr.t0 || e.t > tr.t0 + end) continue;
    add('bookmark', e.t, e.t, 1000, 'You bookmarked this', e.label && !/^bookmark$/i.test(e.label) ? [e.label] : [], 8000, 5000);
  }

  // Hard pulls: on the gas or in boost, through the shifts, until the driver lifts for good.
  const ups = shifts.filter((w) => w.to === w.from + 1);
  for (const [a, last] of stretches(s, (i) => (s[i].v.pedal ?? s[i].throttle) >= PULL.pedal || s[i].boost >= PULL.boostKpa, PULL.liftMs)) {
    const b = at(times[last] + 300); // the car's speed trails the engine by up to a quarter second
    const ms = times[last] - times[a], gain = kmh[b] - kmh[a], boost = max(a, last, (x) => x.boost);
    if (ms < PULL.minMs || gain < PULL.gainKmh || !sameSpeedSource(a, b)) continue;
    const gears = ups.filter((w) => w.tLock >= times[a] && w.tLock <= times[last] + 500);
    // a shift the log missed would make the list wrong, so it needs the gear the pull began in, and no hole after that
    const first = s.slice(a, at(times[a] + 600) + 1).find((x) => x.gear != null)?.gear;
    const chain = gears.length && first === gears[0].from && gears.every((w, i) => !i || w.from === gears[i - 1].to) ? [gears[0].from, ...gears.map((w) => w.to)].join('→') : null;
    add('pull', times[a], times[last], gain + Math.max(0, boost) / 2, 'Hard pull', [
      `${range(kmh[a], kmh[b])} in ${(ms / 1000).toFixed(1)} s`,
      ...(boost >= PULL.boostKpa ? [`${fmtU(units, 'boost', boost)} boost`] : []),
      `${rpmText(max(a, last, (x) => x.rpm))} rpm`,
      ...(chain ? [`gears ${chain}`] : []),
    ]);
  }

  for (const r of bestRuns(findRuns(s))) {
    if (!/^(0-60|0-100|30-70|40-80|60-0) mph$|^1\/4 mile$/.test(r.kind)) continue;
    const braking = r.kind === '60-0 mph';
    add(braking ? 'brake' : 'run', r.t, r.endT, 90, braking ? 'Hard braking' : 'Timed run', [`${r.kind.replace(/^(\d+)-(\d+)/, '$1 to $2')} in ${r.seconds.toFixed(1)} s`]);
  }

  for (const w of ups) {
    const a = at(w.tStart - 1500), b = at(w.tStart), rpm = max(a, b, (x) => x.rpm);
    if (rpm < UPSHIFT_RPM || s[w.idx].rpm > rpm * 0.9) continue; // the revs must really have dropped into the next gear
    add('upshift', w.tStart, w.tLock, rpm / 100, 'High-rpm upshift', [`${w.from}→${w.to} at ${rpmText(rpm)} rpm`]);
  }

  // Hard braking: how fast road speed falls over 1.5 s (long enough that the car's 2 km/h speed steps don't matter).
  const decel = s.map((x, i) => {
    const a = at(x.t - 750), b = at(x.t + 750), dt = (times[b] - times[a]) / 1000;
    return dt >= 1 && dt <= 2 && b > i && a < i && sameSpeedSource(a, b) ? (kmh[a] - kmh[b]) / 3.6 / dt / G : 0;
  });
  for (const [i, j] of stretches(s, (k) => decel[k] >= BRAKE.g, 300)) {
    const a = at(times[i] - 750), b = at(times[j] + 750), drop = kmh[a] - kmh[b];
    if (drop < BRAKE.dropKmh) continue;
    let g = 0; for (let k = i; k <= j; k++) g = Math.max(g, decel[k]);
    add('brake', times[a], times[b], 40 + g * 60, 'Hard braking', [range(kmh[a], kmh[b]), `${g.toFixed(2)} g from the speed drop`]);
  }

  if (cornersTrusted(tr.b)) {
    const lat = s.map((x) => {
      let sum = 0, n = 0;
      for (let k = at(x.t - 500); k < s.length && times[k] <= x.t + 500; k++) { sum += s[k].gLat; n++; }
      return n ? sum / n : 0;
    });
    for (const side of [1, -1]) for (const [a, b] of stretches(s, (k) => lat[k] * side >= CORNER.g && kmh[k] >= CORNER.kmh, 300)) {
      if (times[b] - times[a] < CORNER.minMs) continue;
      let k = a; for (let i = a; i <= b; i++) if (lat[i] * side > lat[k] * side) k = i;
      const g = lat[k] * side;
      add('corner', times[a], times[b], 40 + g * 60, `Hard ${side > 0 ? 'right' : 'left'} corner`, [`${g.toFixed(2)} g at ${fmtU(units, 'speed', kmh[k])}`]);
    }
  }
  return pickClips(found);
}

/**
 * Best first, then in the order they happened. Moments that overlap play as one clip under the better one's title, so
 * the shift and the timed run inside a pull don't replay it.
 */
function pickClips(found: Candidate[]): Highlight[] {
  const picked: Highlight[] = [], count: Partial<Record<HighlightKind, number>> = {};
  for (const { score: _score, ...c } of [...found].sort((a, b) => b.score - a.score || a.from - b.from)) {
    const over = picked.filter((p) => p.from < c.to && c.from < p.to);
    if (over.length) {
      const [p] = over, from = Math.min(p.from, c.from), to = Math.max(p.to, c.to);
      if (over.length > 1 || to - from > MAX_CLIP_MS) continue;
      p.from = from; p.to = to;
      if (p.kind === 'bookmark' && c.kind !== 'bookmark') p.facts = [...p.facts, ...c.facts];
      else if (c.kind === 'run' || (c.kind !== p.kind && c.kind !== 'upshift')) p.facts = [...p.facts, ...c.facts];
      continue;
    }
    if (picked.length >= MAX_CLIPS || (count[c.kind] ?? 0) >= (MAX_OF[c.kind] ?? MAX_CLIPS)) continue;
    count[c.kind] = (count[c.kind] ?? 0) + 1;
    picked.push(c);
  }
  return picked.map((p) => ({ ...p, facts: [...new Set(p.facts)].slice(0, 5) })).sort((a, b) => a.from - b.from);
}

/** Where the reel goes from here: stay in clip i, on to the next one, or 'done'. Outside the clip counts as finished (the clock ended or looped). */
export function reelStep(clips: Highlight[], i: number, elapsedMs: number): number | 'done' {
  const c = clips[i];
  if (!c) return 'done';
  if (elapsedMs >= c.from - 1 && elapsedMs < c.to) return i;
  return i + 1 < clips.length ? i + 1 : 'done';
}

/** What to say when a drive has none. */
export function noHighlights(tr: Trip): string {
  const what = 'No highlights in this drive: no bookmarks, hard pulls, timed runs, high-rpm upshifts or hard braking.';
  return cornersTrusted(tr.b) || tr.b.trip.source === 'watch' ? what : `${what} Corners aren't used here, because drives before phone build ${G_FIXED_BUILD} recorded the wrong G.`;
}
