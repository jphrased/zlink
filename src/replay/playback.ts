/**
 * Trip Replay playback clock (pure, unit-tested in test/replay.test.ts).
 *
 * Why Play used to do nothing: the old loop ran every 40 ms and computed the next target time from the
 * CURRENT SAMPLE's timestamp (`samples[i].t + 40 ms × rate`) instead of from an elapsed-time clock. Real
 * OBD-II trips arrive at ~5.2 Hz (≈190 ms apart), so at 1× / 2× / 4× the target (40 / 80 / 160 ms ahead)
 * never reached the next sample and the cursor stayed put; the leftover time was thrown away each tick.
 * The demo drive records faster, which is why it was never seen before the first real drive. Dragging
 * worked because seeking sets the index directly.
 *
 * Now: one clock in trip milliseconds, advanced by monotonic frame time × rate (requestAnimationFrame
 * delta), and the cursor is derived from it by binary search. Charts, gauges, event markers and the
 * map all read the same cursor. Recording gaps stay visible: during a gap the cursor holds the last
 * sample before it, the clock keeps running, and `inGap` is true.
 */
export type ReplaySample = { t: number };

/** Index of the last sample at or before trip time `ms` (ms from the first sample). */
export function cursorAt(samples: ReplaySample[], ms: number): number {
  const n = samples.length;
  if (!n) return 0;
  const t = samples[0].t + ms;
  if (t <= samples[0].t) return 0;
  if (t >= samples[n - 1].t) return n - 1;
  let lo = 0, hi = n - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (samples[m].t <= t) lo = m; else hi = m - 1; }
  return lo;
}

/** Trip time (ms from the first sample) of sample i. */
export const timeOf = (samples: ReplaySample[], i: number) => (samples.length ? samples[Math.max(0, Math.min(samples.length - 1, i))].t - samples[0].t : 0);

export const RATES = [1, 2, 4] as const;
export type Rate = (typeof RATES)[number];
/** A frame longer than this (app backgrounded, JS thread blocked) is clamped so playback never leaps ahead. */
export const MAX_FRAME_MS = 250;
/** Gap between samples treated as a recording gap (matches the 2 s rule of linkMarkers). */
export const GAP_MS = 2000;

export type ClockSnap = { ms: number; idx: number; playing: boolean; ended: boolean; rate: number; loop: boolean; inGap: boolean };

export class PlaybackClock {
  ms = 0;
  rate: number = 1;
  playing = false;
  ended = false;
  loop = false;
  private last: number | null = null;
  readonly duration: number;
  constructor(private samples: ReplaySample[]) { this.duration = timeOf(samples, samples.length - 1); }

  /** Start (or resume) at monotonic time `now`. At the end, Play restarts from the beginning. */
  play(now: number) {
    if (this.samples.length < 2) return;
    if (this.ended || this.ms >= this.duration) { this.ms = 0; this.ended = false; }
    this.playing = true;
    this.last = now;
  }
  pause() { this.playing = false; this.last = null; }
  /** Scrub: works while playing (playback continues from the new spot). */
  seekMs(ms: number) { this.ms = Math.max(0, Math.min(this.duration, ms)); this.ended = false; }
  seekIdx(i: number) { this.seekMs(timeOf(this.samples, i)); }
  setRate(r: number, now: number) { if (this.playing) this.tick(now); this.rate = r; }

  /** Advance to monotonic time `now` (requestAnimationFrame / performance.now). Returns true when the trip ended this frame. */
  tick(now: number): boolean {
    if (!this.playing) return false;
    const dt = this.last == null ? 0 : Math.max(0, Math.min(MAX_FRAME_MS, now - this.last));
    this.last = now;
    this.ms += dt * this.rate;
    if (this.ms >= this.duration) {
      if (this.loop) { this.ms = this.duration > 0 ? this.ms % this.duration : 0; return false; }
      this.ms = this.duration;
      this.playing = false;
      this.ended = true;
      this.last = null;
      return true;
    }
    return false;
  }

  snap(): ClockSnap {
    const idx = cursorAt(this.samples, this.ms);
    const s = this.samples;
    const next = s[idx + 1];
    const inGap = next != null && next.t - s[idx].t > GAP_MS && s[0].t + this.ms > s[idx].t;
    return { ms: this.ms, idx, playing: this.playing, ended: this.ended, rate: this.rate, loop: this.loop, inGap };
  }
}

/**
 * The shared replay cursor: one clock, many subscribers (chart, gauges, G-circle, map marker, time label).
 * Each subscriber re-renders only itself; the trip screen around them doesn't re-render per frame.
 * `raf`/`now` are injectable for tests.
 */
export class ReplayCursor {
  readonly clock: PlaybackClock;
  private ls = new Set<() => void>();
  private snapV: ClockSnap;
  private frame: number | null = null;
  constructor(
    samples: ReplaySample[],
    private raf: (cb: (t: number) => void) => number = (cb) => requestAnimationFrame(cb),
    private caf: (h: number) => void = (h) => cancelAnimationFrame(h),
    private now: () => number = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now()),
  ) {
    this.clock = new PlaybackClock(samples);
    this.snapV = this.clock.snap();
  }
  subscribe = (l: () => void) => { this.ls.add(l); return () => { this.ls.delete(l); }; };
  get = () => this.snapV;
  private publish() {
    const s = this.clock.snap();
    const p = this.snapV;
    // only notify when something a view shows changed (index, play state, gap, rate); ms alone moves the time label
    if (s.idx === p.idx && s.playing === p.playing && s.ended === p.ended && s.rate === p.rate && s.loop === p.loop && s.inGap === p.inGap && Math.floor(s.ms / 1000) === Math.floor(p.ms / 1000)) { this.snapV = s; return; }
    this.snapV = s;
    this.ls.forEach((l) => l());
  }
  private loop = (t: number) => {
    this.frame = null;
    this.clock.tick(t);
    this.publish();
    if (this.clock.playing) this.frame = this.raf(this.loop);
  };
  play() {
    this.clock.play(this.now());
    this.publish();
    if (this.frame == null && this.clock.playing) this.frame = this.raf(this.loop);
  }
  pause() {
    if (this.frame != null) { this.caf(this.frame); this.frame = null; }
    this.clock.pause();
    this.publish();
  }
  toggle() { if (this.clock.playing) this.pause(); else this.play(); }
  seekIdx(i: number) { this.clock.seekIdx(i); this.publish(); }
  seekMs(ms: number) { this.clock.seekMs(ms); this.publish(); }
  setRate(r: number) { this.clock.setRate(r, this.now()); this.publish(); }
  setLoop(on: boolean) { this.clock.loop = on; this.publish(); }
  /** Screen left or app backgrounded: stop the clock and cancel the frame callback. */
  dispose() { this.pause(); this.ls.clear(); }
}

/**
 * Portrait ⇄ landscape replay hand-off. Each layout has its own cursor, but only one ever runs: the layout being left
 * pauses and saves its state here; the layout being opened takes it (once) and resumes from the same place, paused,
 * with the same rate, loop setting and selected event. Keyed by trip, so a deliberate switch to another trip never
 * inherits a position (it starts at that trip's beginning).
 */
export type ReplayState = { tripId: number; ms: number; rate: number; loop: boolean; selected: number | null };
let pendingHandoff: ReplayState | null = null;
export const replayHandoff = {
  /** Pause `cursor` and remember where it was. */
  leave(tripId: number, cursor: ReplayCursor | null, selected: number | null = null) {
    if (!cursor) { pendingHandoff = null; return; }
    cursor.pause();
    const c = cursor.clock;
    pendingHandoff = { tripId, ms: c.ms, rate: c.rate, loop: c.loop, selected };
  },
  /** Restore onto `cursor` (paused) if the saved state is for this trip. Returns it (for the selected event). */
  enter(tripId: number, cursor: ReplayCursor | null): ReplayState | null {
    const h = pendingHandoff;
    if (!h || h.tripId !== tripId || !cursor) { if (h && h.tripId !== tripId) pendingHandoff = null; return null; }
    pendingHandoff = null;
    cursor.pause();
    cursor.seekMs(h.ms);
    cursor.setRate(h.rate);
    cursor.setLoop(h.loop);
    return h;
  },
  clear() { pendingHandoff = null; },
  peek: () => pendingHandoff,
};
