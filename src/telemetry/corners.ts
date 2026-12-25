import { roadSpeed } from './types';
import { Sample } from './types';

/**
 * Corner analysis. A corner is a stretch where lateral G stays above 0.25 g for
 * at least a second and the heading turns at least 25°. For each one: speed at
 * entry, minimum speed (the apex), speed at exit, peak lateral G, and throttle
 * at the apex. Corners keep their GPS position so the same bend can be matched
 * across trips (within 35 m and the same direction).
 */
export type Corner = {
  n: number; dir: 'L' | 'R';
  startIdx: number; apexIdx: number; endIdx: number;
  lat: number; lon: number; // apex position
  entryKmh: number; apexKmh: number; exitKmh: number;
  apexG: number; apexThrottle: number; turnDeg: number; seconds: number;
};

const turn = (a: number, b: number) => ((b - a + 540) % 360) - 180;

export function findCorners(s: Sample[]): Corner[] {
  const out: Corner[] = [];
  let i = 0;
  while (i < s.length) {
    if (Math.abs(s[i].gLat) < 0.25 || s[i].lat == null) { i++; continue; }
    const sign = Math.sign(s[i].gLat);
    let j = i;
    // allow short dips (≤0.4 s) below threshold inside the same corner
    let lastIn = i;
    while (j + 1 < s.length) {
      j++;
      if (Math.sign(s[j].gLat) === sign && Math.abs(s[j].gLat) >= 0.25) lastIn = j;
      else if (s[j].t - s[lastIn].t > 400) break;
    }
    const a = i, b = lastIn;
    i = j + 1;
    if (s[b].t - s[a].t < 1000) continue;
    let deg = 0, apex = a, peak = 0;
    for (let k = a + 1; k <= b; k++) {
      if (s[k].heading != null && s[k - 1].heading != null) deg += turn(s[k - 1].heading!, s[k].heading!);
      if (s[k].speed < s[apex].speed) apex = k;
      peak = Math.max(peak, Math.abs(s[k].gLat));
    }
    if (Math.abs(deg) < 25 && s[a].heading != null) continue;
    // entry/exit: 1.5 s outside the loaded stretch, where braking starts / the car straightens
    const at = (t: number) => { let k = a; while (k > 0 && s[k].t > t) k--; while (k < s.length - 1 && s[k].t < t) k++; return k; };
    const e0 = at(s[a].t - 1500), e1 = at(s[b].t + 1500);
    const ap = s[apex];
    out.push({
      n: out.length + 1, dir: sign > 0 ? 'R' : 'L', startIdx: a, apexIdx: apex, endIdx: b,
      lat: ap.lat!, lon: ap.lon!, entryKmh: roadSpeed(s[e0]), apexKmh: roadSpeed(ap), exitKmh: roadSpeed(s[e1]),
      apexG: peak, apexThrottle: ap.throttle, turnDeg: Math.abs(deg), seconds: (s[b].t - s[a].t) / 1000,
    });
  }
  return out;
}

const distM = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const k = Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * k);
};

/** For each corner, the best apex speed seen at the same bend on other trips. */
export function matchCorners(mine: Corner[], others: Corner[][]): (Corner | null)[] {
  return mine.map((c) => {
    let best: Corner | null = null;
    for (const list of others) for (const o of list) {
      if (o.dir === c.dir && distM(c, o) < 35 && (!best || o.apexKmh > best.apexKmh)) best = o;
    }
    return best;
  });
}
