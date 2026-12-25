import { Sample } from './types';

/**
 * Acceleration run timing (Dragy/TrackAddict style). Feed samples in order; it
 * reports completed runs. Standing runs start when the car leaves a stop;
 * rolling runs start when speed crosses the lower bound while accelerating.
 * Crossing times are interpolated between samples. Slope % comes from GPS
 * altitude change over the run distance (runs on more than ±1% slope are not
 * comparable, like Dragy's verification).
 */
export type RunResult = {
  kind: string; // '0-60 mph', '30-70 mph', '40-80 mph', '1/4 mile', '60 ft', '1/8 mile'
  seconds: number;
  trapKmh?: number;
  slopePct: number | null;
  distM: number;
  t: number; // when the run started
  endT: number;
  /** standing runs: engine rpm at launch and worst wheel slip in the first 60 ft */
  launchRpm?: number;
  slipPct?: number | null;
};

const MPH = 1.609344;
const ROLLING: [number, number][] = [[30, 70], [40, 80]];
const DIST: [string, number][] = [['60 ft', 18.288], ['1/8 mile', 201.168], ['1/4 mile', 402.336]];

/** Still short of 60 ft after this long = an ordinary pull-away, not a launch (Dec drives: a 12.1 s "60 ft"). 4 s is about 0.25 g. */
const PULL_AWAY_MS = 4000;

type Standing = { t0: number; alt0: number | null; dist: number; maxV: number; done: Set<string>; launchRpm: number; slip: number | null };
type Braking = { t0: number; dist: number; minV: number };
type Rolling = { lo: number; hi: number; t0: number; alt0: number | null; dist: number; maxV: number };

export class RunTracker {
  private prev: Sample | null = null;
  private stoppedSince: number | null = null;
  private standing: Standing | null = null;
  private rolling: Rolling[] = [];
  private braking: Braking | null = null;
  results: RunResult[] = [];
  /** Live state for the Drag screen */
  status: 'idle' | 'armed' | 'running' = 'idle';
  elapsed = 0;
  distM = 0;

  feed(raw: Sample): RunResult[] {
    const s: Sample = raw.v?.spd != null ? { ...raw, speed: raw.v.spd } : raw; // the corrected speed (roadSpeed)
    const out: RunResult[] = [];
    const p = this.prev;
    this.prev = s;
    if (!p) return out;
    const dt = (s.t - p.t) / 1000;
    // a switch between the car's speed and GPS is a jump, not acceleration
    if (dt <= 0 || dt > 2 || (p.v?.spdGps ?? 0) !== (s.v?.spdGps ?? 0)) { this.standing = null; this.rolling = []; this.status = 'idle'; return out; }
    const ds = (((p.speed + s.speed) / 2) / 3.6) * dt;
    const cross = (target: number) => p.t + ((target - p.speed) / (s.speed - p.speed || 1)) * (s.t - p.t);
    const slope = (alt0: number | null, dist: number) => (alt0 != null && s.alt != null && dist > 50 ? ((s.alt - alt0) / dist) * 100 : null);

    // --- standing start ---
    if (s.speed < 0.5) {
      this.stoppedSince ??= s.t;
      this.standing = null;
      this.status = s.t - this.stoppedSince > 800 ? 'armed' : 'idle';
    } else {
      if (this.status === 'armed' && !this.standing) {
        // launch: back-date to when speed left zero
        this.standing = { t0: p.speed < 0.5 ? cross(0.5) - 80 : p.t, alt0: s.alt, dist: 0, maxV: 0, done: new Set(), launchRpm: Math.round(p.rpm), slip: null };
        this.status = 'running';
      }
      this.stoppedSince = null;
    }
    const st = this.standing;
    if (st) {
      const before = st.dist;
      st.dist += ds;
      st.maxV = Math.max(st.maxV, s.speed);
      if (st.dist < 18.3 && s.v.slip != null) st.slip = Math.max(st.slip ?? 0, s.v.slip);
      const extra = { launchRpm: st.launchRpm, slipPct: st.slip };
      this.elapsed = (s.t - st.t0) / 1000;
      this.distM = st.dist;
      for (const [name, mph] of [['0-30 mph', 30], ['0-60 mph', 60], ['0-100 km/h', 100 / MPH], ['0-100 mph', 100]] as [string, number][]) {
        const target = mph * MPH;
        if (!st.done.has(name) && p.speed < target && s.speed >= target) {
          st.done.add(name);
          out.push({ kind: name, seconds: (cross(target) - st.t0) / 1000, slopePct: slope(st.alt0, st.dist), distM: st.dist, t: st.t0, endT: s.t, ...extra });
        }
      }
      for (const [name, d] of DIST) {
        if (!st.done.has(name) && before < d && st.dist >= d) {
          st.done.add(name);
          const f = (d - before) / (ds || 1);
          const te = p.t + f * (s.t - p.t);
          out.push({ kind: name, seconds: (te - st.t0) / 1000, trapKmh: p.speed + f * (s.speed - p.speed), slopePct: slope(st.alt0, st.dist), distM: d, t: st.t0, endT: te, ...extra });
        }
      }
      if (st.dist < 18.288 && s.t - st.t0 > PULL_AWAY_MS) { this.standing = null; this.status = 'idle'; }
      // run over: lifted (lost 5 km/h from peak), quarter mile done, or not a launch at all (no 60 mph within 15 s:
      // an ordinary pull-away that later speeds up must not become a "27 s 0–60")
      if (s.speed < st.maxV - 5 || st.done.has('1/4 mile') || (!st.done.has('0-60 mph') && s.t - st.t0 > 15000)) { this.standing = null; this.status = 'idle'; }
    }

    // --- rolling runs ---
    for (const [lo, hi] of ROLLING) {
      const a = lo * MPH, b = hi * MPH;
      if (p.speed < a && s.speed >= a && !this.rolling.some((r) => r.lo === lo)) {
        this.rolling.push({ lo, hi, t0: cross(a), alt0: s.alt, dist: 0, maxV: s.speed });
      }
    }
    this.rolling = this.rolling.filter((r) => {
      r.dist += ds;
      r.maxV = Math.max(r.maxV, s.speed);
      const b = r.hi * MPH;
      if (p.speed < b && s.speed >= b) {
        out.push({ kind: `${r.lo}-${r.hi} mph`, seconds: (cross(b) - r.t0) / 1000, slopePct: slope(r.alt0, r.dist), distM: r.dist, t: r.t0, endT: s.t });
        return false;
      }
      return s.speed > r.maxV - 4 && s.speed > r.lo * MPH - 3;
    });

    // --- 60–0 mph braking: starts crossing 60 mph downward, must decelerate all the way to a stop ---
    const b60 = 60 * MPH;
    if (!this.braking && p.speed >= b60 && s.speed < b60) this.braking = { t0: cross(b60), dist: 0, minV: s.speed };
    const br = this.braking;
    if (br) {
      br.dist += ds;
      if (s.speed > br.minV + 2) this.braking = null; // got back on the gas: not a stop
      else {
        br.minV = Math.min(br.minV, s.speed);
        if (s.speed < 0.5) {
          const secs = (s.t - br.t0) / 1000;
          if (secs < 8) out.push({ kind: '60-0 mph', seconds: secs, slopePct: null, distM: br.dist, t: br.t0, endT: s.t });
          this.braking = null;
        }
      }
    }

    this.results.push(...out);
    return out;
  }
}

/** Find every acceleration run in a recorded trip. */
export function findRuns(samples: Sample[]): RunResult[] {
  const tr = new RunTracker();
  for (const s of samples) tr.feed(s);
  return tr.results;
}

/** Best (quickest) result per kind. */
export function bestRuns(runs: RunResult[]): RunResult[] {
  const m = new Map<string, RunResult>();
  for (const r of runs) if (!m.has(r.kind) || r.seconds < m.get(r.kind)!.seconds) m.set(r.kind, r);
  return [...m.values()];
}
