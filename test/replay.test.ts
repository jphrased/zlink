/**
 * Trip Replay: the Play button regression (first real drive, trip 351ba681) and the shared playback clock.
 * Sample times below are the real fast-loop request times from that trip's black-box raw adapter log
 * (19:16:13.492 … 19:16:20.355, ~5.2 Hz), repeated to make a longer trip, with the trip's real 2.4 s gap.
 */
import { describe, expect, test } from '@jest/globals';
import { cursorAt, PlaybackClock, ReplayCursor, timeOf } from '../src/replay/playback';

const REAL = [13.492, 13.7, 13.918, 14.112, 14.296, 14.536, 14.816, 15.112, 15.375, 15.586, 15.797, 15.99, 16.188, 16.387, 16.641, 16.812, 17.0, 17.199, 17.382, 17.598, 17.789, 18.003, 18.177, 18.507, 18.706, 18.911, 19.09, 19.295, 19.516, 19.728, 19.913, 20.089, 20.355];
function realTrip(reps = 20, gapAfter = 300) {
  const iv = REAL.slice(1).map((t, i) => Math.round((t - REAL[i]) * 1000));
  const out: { t: number }[] = [{ t: 1_765_000_000_000 }];
  for (let k = 0; out.length < reps * iv.length; k++) {
    const dt = iv[k % iv.length] + (out.length === gapAfter ? 2400 : 0); // the 2.4 s recording gap seen at 09:37
    out.push({ t: out[out.length - 1].t + dt });
  }
  return out;
}

/** The replay loop as it was before this fix (TripDetail.tsx, setInterval every 40 ms). */
function legacyTick(samples: { t: number }[], i: number, rate: number) {
  const target = samples[i].t + 40 * rate;
  let j = i;
  while (j < samples.length - 1 && samples[j + 1].t <= target) j++;
  return j;
}

describe('Play button (regression from trip 351ba681)', () => {
  const s = realTrip();
  test('real sample spacing is ~5 Hz', () => {
    const hz = (s.length - 1) / ((s[s.length - 1].t - s[0].t - 2400) / 1000);
    expect(hz).toBeGreaterThan(4.5);
    expect(hz).toBeLessThan(6);
  });
  test('reproduces the bug: the old loop never leaves the first sample at 1×, 2× or 4×', () => {
    for (const rate of [1, 2, 4]) {
      let i = 0;
      for (let k = 0; k < 250; k++) i = legacyTick(s, i, rate); // 10 s of ticks
      expect(i).toBe(0);
    }
  });
  test('fixed: 10 s of frames at 1× moves the cursor ~10 s of trip time', () => {
    const c = new PlaybackClock(s);
    c.play(0);
    for (let t = 16; t <= 10_000; t += 16) c.tick(t);
    expect(c.ms).toBeGreaterThan(9_900);
    const idx = c.snap().idx;
    expect(timeOf(s, idx)).toBeLessThanOrEqual(c.ms);
    expect(timeOf(s, idx + 1)).toBeGreaterThan(c.ms);
  });
  test('2× and 4× scale trip time, not frame count', () => {
    for (const r of [2, 4]) {
      const c = new PlaybackClock(s);
      c.setRate(r, 0); c.play(0);
      for (let t = 16; t <= 5_008; t += 16) c.tick(t);
      expect(c.ms).toBeCloseTo(5_008 * r, -2);
    }
  });
});

describe('playback clock', () => {
  const s = realTrip(4);
  /** advance in 16 ms frames from a to b */
  const run = (c: PlaybackClock, a: number, b: number) => { for (let t = a + 16; t <= b; t += 16) c.tick(t); c.tick(b); };
  test('cursorAt is the last sample at or before the time', () => {
    for (let i = 0; i < s.length; i++) expect(cursorAt(s, timeOf(s, i))).toBe(i);
    expect(cursorAt(s, timeOf(s, 5) + 1)).toBe(5);
    expect(cursorAt(s, -50)).toBe(0);
    expect(cursorAt(s, 1e12)).toBe(s.length - 1);
  });
  test('play from the middle, pause, resume', () => {
    const c = new PlaybackClock(s);
    c.seekIdx(60);
    const at = c.ms;
    c.play(1000); run(c, 1000, 1500);
    expect(c.ms).toBeCloseTo(at + 500);
    c.pause(); run(c, 1500, 9000);
    expect(c.ms).toBeCloseTo(at + 500); // paused: no movement
    c.play(20_000); run(c, 20_000, 20_100);
    expect(c.ms).toBeCloseTo(at + 600); // resume doesn't count the paused time
  });
  test('speed change mid-play keeps the time already played', () => {
    const c = new PlaybackClock(s);
    c.play(0); run(c, 0, 1000);
    c.tick(1016);
    c.setRate(4, 1032); // time up to the change counts at 1×
    run(c, 1032, 1532);
    expect(c.ms).toBeCloseTo(1032 + 500 * 4);
  });
  test('scrub while playing continues from the new spot', () => {
    const c = new PlaybackClock(s);
    c.play(0); run(c, 0, 1000);
    c.seekIdx(90);
    const at = c.ms;
    c.tick(1200);
    expect(c.playing).toBe(true);
    expect(c.ms).toBeCloseTo(at + 200);
  });
  test('a long frame (backgrounded, blocked JS) is clamped', () => {
    const c = new PlaybackClock(s);
    c.play(0); c.tick(60_000);
    expect(c.ms).toBe(250);
  });
  test('stops at the end and Play restarts from the beginning', () => {
    const c = new PlaybackClock(s);
    c.seekMs(c.duration - 100);
    c.play(0);
    expect(c.tick(200)).toBe(true);
    expect(c.snap()).toMatchObject({ ended: true, playing: false, idx: s.length - 1 });
    c.play(300);
    expect(c.ms).toBe(0);
    expect(c.playing).toBe(true);
  });
  test('loop option wraps instead of stopping', () => {
    const c = new PlaybackClock(s);
    c.loop = true;
    c.seekMs(c.duration - 100);
    c.play(0); c.tick(200);
    expect(c.playing).toBe(true);
    expect(c.ms).toBeCloseTo(100);
  });
  test('recording gaps stay visible: the cursor holds the last sample and inGap is set', () => {
    const g = realTrip(20, 300);
    const c = new PlaybackClock(g);
    c.seekMs(timeOf(g, 299) + 1000); // inside the 2.4 s gap after sample 299
    expect(c.snap()).toMatchObject({ idx: 299, inGap: true });
    c.seekMs(timeOf(g, 50) + 50);
    expect(c.snap().inGap).toBe(false);
  });
});

describe('shared replay cursor', () => {
  function fakeFrames() {
    let cbs: ((t: number) => void)[] = [];
    let now = 0;
    return {
      raf: (cb: (t: number) => void) => { cbs.push(cb); return cbs.length; },
      caf: () => { cbs = []; },
      now: () => now,
      step(ms: number) { now += ms; const run = cbs; cbs = []; run.forEach((f) => f(now)); },
      pending: () => cbs.length,
    };
  }
  const s = realTrip(4);
  test('every subscriber sees the same index; pause cancels the frame loop', () => {
    const f = fakeFrames();
    const cur = new ReplayCursor(s, f.raf, f.caf, f.now);
    const seen: number[][] = [[], [], []];
    seen.forEach((arr) => cur.subscribe(() => arr.push(cur.get().idx)));
    cur.play();
    for (let k = 0; k < 120; k++) f.step(16);
    expect(seen[0].length).toBeGreaterThan(5);
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[2]).toEqual(seen[0]);
    expect(cur.get().idx).toBe(cursorAt(s, cur.get().ms));
    cur.pause();
    expect(f.pending()).toBe(0);
    const idx = cur.get().idx;
    f.step(1000);
    expect(cur.get().idx).toBe(idx);
  });
  test('notifies per sample change, not per frame', () => {
    const f = fakeFrames();
    const cur = new ReplayCursor(s, f.raf, f.caf, f.now);
    let n = 0;
    cur.subscribe(() => n++);
    cur.play();
    for (let k = 0; k < 60; k++) f.step(16.7); // ~1 s at 60 fps
    expect(n).toBeLessThan(15); // ~5 samples + play state + 1 s label tick, not 60
  });
  test('dispose (leaving the screen) stops the clock and drops listeners', () => {
    const f = fakeFrames();
    const cur = new ReplayCursor(s, f.raf, f.caf, f.now);
    let n = 0;
    cur.subscribe(() => n++);
    cur.play();
    cur.dispose();
    const before = n;
    f.step(500);
    expect(n).toBe(before);
    expect(cur.clock.playing).toBe(false);
  });
});
