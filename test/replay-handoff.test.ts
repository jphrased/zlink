import { describe, expect, test } from '@jest/globals';
/**
 * Phone replay keeps its place: portrait ⇄ landscape hand-off (one clock running at a time, paused across the layout
 * change, same time / rate / loop / selected event; a deliberate trip change starts at the beginning), and trip
 * sample loading with explicit states (failed exits the spinner and can be retried; a slow response for the previous
 * trip never shows in the new one).
 */
import { ReplayCursor, replayHandoff } from '../src/replay/playback';
import { SampleLoader } from '../src/replay/sampleLoader';

const S = Array.from({ length: 600 }, (_, i) => ({ t: 1_700_000_000_000 + i * 190 })); // real 5.2 Hz spacing
/** a cursor with a manual frame clock */
function rig() {
  let now = 0; const q: ((t: number) => void)[] = [];
  const c = new ReplayCursor(S, (cb) => { q.push(cb); return q.length; }, () => undefined, () => now);
  const run = (ms: number) => { const end = now + ms; while (now < end) { now += 16; const f = q.splice(0); f.forEach((cb) => cb(now)); } };
  return { c, run };
}

describe('portrait ⇄ landscape', () => {
  test('seek in portrait, open landscape, return: time, rate, loop and selected event preserved; only one clock runs', () => {
    const portrait = rig();
    portrait.c.seekMs(42_000);
    portrait.c.setRate(4);
    portrait.c.setLoop(true);
    portrait.c.play();
    portrait.run(500); // playing at 4× for 0.5 s
    const at = portrait.c.clock.ms;
    expect(at).toBeGreaterThan(42_000);
    replayHandoff.leave(7, portrait.c, 3); // open landscape (selected shift 3)
    expect(portrait.c.clock.playing).toBe(false);
    const land = rig();
    const h = replayHandoff.enter(7, land.c)!;
    expect(h.selected).toBe(3);
    expect(land.c.clock.ms).toBe(at);
    expect(land.c.clock.rate).toBe(4);
    expect(land.c.clock.loop).toBe(true);
    expect(land.c.clock.playing).toBe(false); // layout change pauses; rate kept for resume
    portrait.run(1000);
    expect(portrait.c.clock.ms).toBe(at); // the portrait clock is not advancing behind the landscape one
    land.c.seekMs(10_000);
    replayHandoff.leave(7, land.c, 5);
    const back = replayHandoff.enter(7, portrait.c)!;
    expect(portrait.c.clock.ms).toBe(10_000);
    expect(back.selected).toBe(5);
    expect(portrait.c.get().idx).toBe(Math.floor(10_000 / 190));
  });
  test('a deliberate trip change starts the new trip at its beginning', () => {
    const a = rig(); a.c.seekMs(30_000);
    replayHandoff.leave(1, a.c);
    const b = rig();
    expect(replayHandoff.enter(2, b.c)).toBeNull();
    expect(b.c.clock.ms).toBe(0);
    expect(replayHandoff.peek()).toBeNull(); // the other trip's state is dropped, not kept for later
  });
  test('the hand-off is taken once (no stale jump when portrait re-renders later)', () => {
    const a = rig(); a.c.seekMs(5000);
    replayHandoff.leave(9, a.c);
    const b = rig();
    expect(replayHandoff.enter(9, b.c)).not.toBeNull();
    b.c.seekMs(9000);
    expect(replayHandoff.enter(9, b.c)).toBeNull();
    expect(b.c.clock.ms).toBe(9000);
  });
});

describe('trip sample loading', () => {
  test('a failed load exits the loading state, can be retried, and then loads', async () => {
    let fail = true;
    const l = new SampleLoader(async () => { if (fail) throw new Error('database is locked'); return S; }, 1);
    expect(l.get().status).toBe('loading');
    expect((await l.open(1)).status).toBe('failed');
    expect(l.get()).toMatchObject({ status: 'failed', error: 'database is locked' });
    fail = false;
    expect((await l.retry()).status).toBe('loaded');
  });
  test('empty and one-sample trips get their own states', async () => {
    expect((await new SampleLoader(async () => [], 1).open(1)).status).toBe('empty');
    expect((await new SampleLoader(async () => [S[0]], 1).open(1)).status).toBe('single');
  });
  test('opening a second trip while the first load is pending never shows the first trip\'s samples', async () => {
    const resolvers: Record<number, (v: { t: number }[]) => void> = {};
    const l = new SampleLoader((id: number) => new Promise<{ t: number }[]>((r) => { resolvers[id] = r; }), 1);
    const seen: number[] = [];
    l.subscribe(() => { const s = l.get(); if (s.status === 'loaded') seen.push(s.tripId); });
    const p1 = l.open(1);
    const p2 = l.open(2);
    resolvers[2](S.slice(0, 10));
    await p2;
    resolvers[1](S); // the slow first response arrives last
    await p1;
    expect(l.get()).toMatchObject({ status: 'loaded', tripId: 2 });
    expect(seen).toEqual([2]);
  });
});
