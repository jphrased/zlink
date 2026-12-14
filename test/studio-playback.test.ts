import { describe, expect, it } from '@jest/globals';
/** ZLink Studio replay clock (desktop/src/playback.ts): one monotonic elapsed time for every view. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PlaybackClock, indexAt, inGap, readingAt, fmtClock } from '../desktop/src/playback';
import { bitsetDecode } from '@core/bundle';

function clock(duration: number) {
  let now = 1000;
  const c = new PlaybackClock(duration, () => now);
  return { c, adv: (ms: number) => { now += ms; } };
}

describe('playback clock', () => {
  it('plays at 1×, pauses, resumes without jumping', () => {
    const { c, adv } = clock(60_000);
    c.play(); adv(1500); expect(c.elapsed()).toBe(1500);
    c.pause(); adv(5000); expect(c.elapsed()).toBe(1500);
    c.play(); adv(500); expect(c.elapsed()).toBe(2000);
  });
  it('changes speed mid-play from the current position', () => {
    const { c, adv } = clock(60_000);
    c.play(); adv(1000); c.setRate(2); adv(1000); expect(c.elapsed()).toBe(3000);
    c.setRate(4); adv(1000); expect(c.elapsed()).toBe(7000);
  });
  it('seeks while playing and keeps playing from there', () => {
    const { c, adv } = clock(60_000);
    c.play(); adv(1000); c.seek(30_000); adv(1000); expect(c.elapsed()).toBe(31_000); expect(c.playing).toBe(true);
    c.seek(-5); expect(c.elapsed()).toBe(0); c.seek(99_999); expect(c.elapsed()).toBe(60_000);
  });
  it('stops at the end (Replay), or loops', () => {
    const { c, adv } = clock(10_000);
    c.play(); adv(12_000);
    expect(c.state()).toMatchObject({ elapsed: 10_000, playing: false, ended: true });
    c.play(); expect(c.elapsed()).toBe(0); adv(1000); expect(c.elapsed()).toBe(1000);
    c.setLoop(true); c.seek(9_000); adv(2_000); expect(c.elapsed()).toBe(1000); expect(c.playing).toBe(true);
  });
  it('a different trip resets the position but keeps rate and loop', () => {
    const { c, adv } = clock(10_000);
    c.setRate(2); c.setLoop(true); c.play(); adv(1000);
    c.load(50_000);
    expect(c.state()).toMatchObject({ elapsed: 0, playing: false, rate: 2, loop: true, duration: 50_000 });
  });
  it('formats clock times', () => { expect(fmtClock(577_000)).toBe('09:37'); expect(fmtClock(3_723_000)).toBe('1:02:03'); });
});

describe('cursor on the real (derived) trip 351ba681', () => {
  const b = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'studio-351ba681-derived.zlink-trip'), 'utf8'));
  const t: number[] = b.columns.t, t0 = t[0];
  const gapAt = t.findIndex((x, i) => i > 0 && x - t[i - 1] > 1000);
  it('has the real 2.4 s recording gap', () => { expect(gapAt).toBeGreaterThan(0); expect(t[gapAt] - t[gapAt - 1]).toBeGreaterThan(2000); });
  it('never interpolates: the index is the last sample at or before the clock', () => {
    const mid = (t[10] + t[11]) / 2 - t0;
    expect(indexAt(t, t0, mid)).toBe(10);
    expect(indexAt(t, t0, t[10] - t0)).toBe(10);
    expect(indexAt(t, t0, -1)).toBe(0);
    expect(indexAt(t, t0, 1e9)).toBe(t.length - 1);
  });
  it('inside the recording gap every view reports no data', () => {
    const gs = t[gapAt - 1] - t0;
    expect(inGap(t, t0, gs + 100)).toBe(false); // still within normal sample spacing
    expect(inGap(t, t0, gs + 1000)).toBe(true);
    expect(inGap(t, t0, t[gapAt] - t0)).toBe(false);
    expect(inGap(t, t0, (t[5] - t0) + 100)).toBe(false);
  });
  it('slow channels report the age of their last real reading', () => {
    const fresh = bitsetDecode(b.readings['v.oil'], b.n);
    const i = fresh.lastIndexOf(true) + 3 < b.n ? fresh.lastIndexOf(true) + 3 : b.n - 1;
    const r = readingAt(b.columns['v.oil'], fresh, t, i);
    expect(r.v).not.toBeNull();
    expect(r.ageMs).toBe(t[i] - t[fresh.lastIndexOf(true)]);
    const rpm = readingAt(b.columns.rpm, bitsetDecode(b.readings.rpm, b.n), t, 20);
    expect(rpm.ageMs).toBeLessThan(1000);
  });
});
