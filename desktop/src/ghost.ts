/**
 * Ghost Z: an earlier drive of the same road, replayed next to the open one as a see-through car.
 * Pure, so test/studio-ghost.test.ts can drive it without a DOM.
 *
 * "Same road" is decided by telemetry-core roads.ts, the same rules as the phone's trip card. Both cars start the shared
 * stretch together, and only time spent moving counts: while this car waits at a light the ghost waits too, and the
 * ghost's own waits are skipped. So the gap is about driving, not about traffic lights. The ghost is always at a place
 * and speed that were really recorded; nothing is drawn outside the shared stretch.
 */
import { bundleSamples, type TripBundle } from '@core/bundle';
import { cleanRecorded } from '@core/recorded';
import { roadTrack, sameRoad, sharedStretch, type RoadTrack, type Stretch } from '@core/roads';
import { roadSpeed, type Sample } from '@core/types';

const STEP_M = 25, MOVING_KMH = 3; // as in roads.ts
/** Earlier drives looked through, newest first (the phone's card looks back as far). */
const LOOK_BACK = 40;

/** Ghost against this car at one moment. aheadM and aheadS: + = the ghost is in front. done = it has reached the end of the stretch. */
export type GhostAt = { idx: number; kmh: number; aheadM: number; aheadS: number; done: boolean };
export type Ghost = {
  bundle: TripBundle;
  /** the shared stretch on this drive's replay clock */
  from: number; to: number; km: number;
  at: (elapsedMs: number) => GhostAt | null;
};

const real = (b: TripBundle) => (b.trip.source ?? 'obd') === 'obd';
const tracks = new WeakMap<TripBundle, RoadTrack>();
function trackOf(b: TripBundle): RoadTrack {
  let t = tracks.get(b);
  if (!t) tracks.set(b, (t = roadTrack(cleanRecorded(bundleSamples(b)))));
  return t;
}

/** Last index in lo..hi whose value is at or below x (values never fall). */
function lastAt(v: ArrayLike<number>, x: number, lo = 0, hi = v.length - 1): number {
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (v[m] <= x) lo = m; else hi = m - 1; }
  return lo;
}
/** Position between points for value x, and the value at a position between points. */
const posOf = (v: ArrayLike<number>, x: number, lo: number, hi: number) => {
  const i = lastAt(v, x, lo, hi);
  return i >= hi || v[i + 1] <= v[i] ? i : i + Math.max(0, Math.min(1, (x - v[i]) / (v[i + 1] - v[i])));
};
const valueAt = (v: ArrayLike<number>, p: number) => { const i = Math.floor(p); return i + 1 < v.length ? v[i] + (v[i + 1] - v[i]) * (p - i) : v[i]; };

/** ms spent moving up to each sample, counted the way roadTrack does */
function movingMs(s: Sample[]): Float64Array {
  const out = new Float64Array(s.length);
  for (let i = 1; i < s.length; i++) out[i] = out[i - 1] + (roadSpeed(s[i]) > MOVING_KMH ? Math.max(0, s[i].t - s[i - 1].t) : 0);
  return out;
}

/** For each point of the stretch in `a`, where the other drive passed that place: a position between its points, never going back. */
function places(a: RoadTrack, b: RoadTrack, st: Stretch): Float64Array {
  const out = new Float64Array(st.a1 - st.a0 + 1);
  let at = st.b0;
  for (let k = 0; k < out.length; k++) {
    const la = a.lat[st.a0 + k], lo = a.lon[st.a0 + k], c = Math.cos((la / 1e5) * (Math.PI / 180));
    let best = at, near = Infinity;
    const j0 = Math.floor(at);
    for (let j = j0; j < Math.min(j0 + 8, st.b1); j++) {
      const ux = (b.lon[j + 1] - b.lon[j]) * c, uy = b.lat[j + 1] - b.lat[j], wx = (lo - b.lon[j]) * c, wy = la - b.lat[j];
      const f = Math.max(0, Math.min(1, (ux * wx + uy * wy) / (ux * ux + uy * uy || 1))), d = Math.hypot(wx - ux * f, wy - uy * f);
      if (d < near - 0.01 && j + f >= at) { near = d; best = j + f; }
    }
    out[k] = at = best;
  }
  return out;
}

/** `s` are this drive's samples, `gs` the other's; null when they don't share a mile of road in the same direction. */
export function makeGhost(own: RoadTrack, s: Sample[], bundle: TripBundle, other: RoadTrack, gs: Sample[]): Ghost | null {
  const st = sharedStretch(own, other);
  if (!st || !s.length || !gs.length) return null;
  const mine = movingMs(s), its = movingMs(gs), place = places(own, other, st), last = place.length - 1;
  const start = own.m[st.a0] * 100, end = own.m[st.a1] * 100, ghostStart = valueAt(other.m, place[0]) * 100;
  const times = s.map((x) => x.t), t0 = times[0], i0 = Math.min(lastAt(mine, start) + 1, s.length - 1), i1 = Math.max(i0, lastAt(mine, end));
  const at = (elapsedMs: number): GhostAt | null => {
    const i = lastAt(times, t0 + elapsedMs);
    if (i < i0 || i > i1) return null;
    const ran = Math.max(0, mine[i] - start);
    const k = posOf(own.m, (start + ran) / 100, st.a0, st.a1) - st.a0;
    // where the ghost is after driving for as long, as a place on this drive's road; it waits at the end once it is done
    const gb = Math.min(posOf(other.m, (ghostStart + ran) / 100, st.b0, st.b1), place[last]);
    const gk = posOf(place, gb, 0, last);
    const idx = lastAt(its, valueAt(other.m, gb) * 100);
    return { idx, done: gb >= place[last], kmh: roadSpeed(gs[idx]), aheadM: (gk - k) * STEP_M, aheadS: ran / 1000 - (valueAt(other.m, valueAt(place, k)) * 100 - ghostStart) / 1000 };
  };
  return { bundle, from: times[i0] - t0, to: times[i1] - t0, km: (last * STEP_M) / 1000, at };
}

/**
 * The ghost for a drive: trip B when one is picked and it took the same road, else the last time before this drive.
 * Null when there is none. `breathe` runs between drives so the replay stays smooth.
 */
export async function findGhost(own: TripBundle, s: Sample[], picked: TripBundle | null, library: TripBundle[], samplesOf: (b: TripBundle) => Sample[], breathe: () => Promise<unknown>): Promise<Ghost | null> {
  if (!real(own)) return null;
  const track = trackOf(own);
  if (!track.lat.length) return null;
  const ghost = (b: TripBundle) => makeGhost(track, s, b, trackOf(b), samplesOf(b));
  if (picked && real(picked)) { const g = ghost(picked); if (g) return g; }
  const earlier = library.filter((b) => b.tripUuid !== own.tripUuid && real(b) && b.trip.startedAt < own.trip.startedAt).sort((x, y) => y.trip.startedAt - x.trip.startedAt).slice(0, LOOK_BACK);
  const drives = [];
  for (const [id, b] of earlier.entries()) { drives.push({ id, track: trackOf(b) }); await breathe(); }
  const hit = await sameRoad({ id: -1, track }, drives, breathe);
  return hit && ghost(earlier[hit.last.id]);
}

/** "12 s ahead", in whole seconds because phone GPS is no better than that. */
export function gapText(aheadS: number): string {
  const n = Math.round(Math.abs(aheadS));
  return n === 0 ? 'level' : `${n >= 60 ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')} min` : `${n} s`} ${aheadS > 0 ? 'ahead' : 'behind'}`;
}
