/**
 * Replay clock: ONE monotonic elapsed-time source for the map marker, chart cursor, readouts, scrubber and
 * report links. Pure (time source injected) so test/studio-playback.test.ts can drive it.
 *
 * elapsed = trip milliseconds from the first sample. Playing: anchorElapsed + (now − anchorWall) × rate.
 * Seek, rate changes and pause re-anchor, so the position never jumps. At the end it stops (ended = true,
 * the bar shows Replay) unless Loop is on. The clock runs in real trip time, including recording gaps:
 * during a gap every view shows "no data" instead of sliding through invented values.
 */
export type ClockState = { elapsed: number; playing: boolean; rate: number; loop: boolean; ended: boolean; duration: number };

export class PlaybackClock {
  private anchorWall = 0;
  private anchorElapsed = 0;
  playing = false;
  rate = 1;
  loop = false;
  ended = false;
  constructor(public duration: number, private now: () => number = () => performance.now()) {}

  /** Current position; also applies end-of-trip (stop or loop). */
  elapsed(): number {
    if (!this.playing) return this.anchorElapsed;
    let e = this.anchorElapsed + (this.now() - this.anchorWall) * this.rate;
    if (e >= this.duration) {
      if (this.loop && this.duration > 0) {
        e = e % this.duration;
        this.anchorElapsed = e; this.anchorWall = this.now();
      } else {
        this.anchorElapsed = this.duration; this.playing = false; this.ended = true;
        return this.duration;
      }
    }
    return e;
  }
  private reanchor() { this.anchorElapsed = this.elapsed(); this.anchorWall = this.now(); }
  play() {
    if (this.playing) return;
    if (this.ended || this.anchorElapsed >= this.duration) this.anchorElapsed = 0;
    this.ended = false;
    this.anchorWall = this.now();
    this.playing = true;
  }
  pause() { if (!this.playing) return; this.reanchor(); this.playing = false; }
  toggle() { if (this.playing) this.pause(); else this.play(); }
  seek(ms: number) {
    this.anchorElapsed = Math.max(0, Math.min(this.duration, ms));
    this.anchorWall = this.now();
    this.ended = false;
  }
  setRate(r: number) { this.reanchor(); this.rate = r; }
  setLoop(on: boolean) { this.loop = on; }
  /** A different trip: keep rate/loop, reset position. */
  load(duration: number, at = 0) { this.duration = duration; this.playing = false; this.ended = false; this.anchorElapsed = Math.max(0, Math.min(duration, at)); this.anchorWall = this.now(); }
  state(): ClockState { const e = this.elapsed(); return { elapsed: e, playing: this.playing, rate: this.rate, loop: this.loop, ended: this.ended, duration: this.duration }; }
}

/** Sample index at or before trip time `ms` (from t0). No interpolation. */
export function indexAt(t: ArrayLike<number>, t0: number, ms: number): number {
  const x = t0 + ms;
  let lo = 0, hi = t.length - 1;
  if (hi < 0 || x <= t[0]) return 0;
  if (x >= t[hi]) return hi;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= x) lo = m; else hi = m; }
  return lo;
}

/** Is trip time `ms` inside a recording gap (no sample for > gapMs on either side)? */
export function inGap(t: ArrayLike<number>, t0: number, ms: number, gapMs = 1000): boolean {
  const i = indexAt(t, t0, ms);
  const x = t0 + ms;
  // past the normal sample spacing (~0.2 s) inside a > gapMs hole = no data, not the last value held
  return i < t.length - 1 && t[i + 1] - t[i] > gapMs && x - t[i] > Math.min(250, gapMs / 2);
}

/**
 * Value of a channel at sample i plus how old its last real reading is. `fresh` marks samples that carried a
 * new reading; slow PIDs (0.2 Hz temps) report their true age instead of looking live.
 */
export function readingAt(col: (number | null)[] | undefined, fresh: boolean[] | undefined, t: ArrayLike<number>, i: number): { v: number | null; ageMs: number | null } {
  if (!col) return { v: null, ageMs: null };
  const v = col[i] ?? null;
  if (v == null) return { v: null, ageMs: null };
  if (!fresh) return { v, ageMs: 0 };
  for (let k = i, n = 0; k >= 0 && n < 5000; k--, n++) if (fresh[k]) return { v, ageMs: t[i] - t[k] };
  return { v, ageMs: null };
}

export const fmtClock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
};
