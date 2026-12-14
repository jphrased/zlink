import { afterEach, describe, expect, test } from '@jest/globals';
/**
 * Durable phone recording (src/telemetry/tripRecorder.ts + src/db/trips.ts) against the real SQLite schema, with
 * failures injected at the SQLite boundary (test/mocks/expo-sqlite.js __faults): the same rejected promises a device
 * would produce, going through the same recovery path production uses.
 */
import { pullSession } from '../src/telemetry/simScript';
import { addSaveGap, appendSamples, createTrip, finishTrip, getSamples, getTripEvents, rawDb, recoverOpenTrips, tripsPendingDrive } from '../src/db/trips';
import { recordingNotice, REC_IDLE, TripRecorder, FinalizeMeta } from '../src/telemetry/tripRecorder';
import type { Sample } from '../src/telemetry/types';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { __faults } = require('expo-sqlite') as { __faults: { add: (f: object) => { fired: number }; clear: () => void } };
afterEach(() => __faults.clear());

const S: Sample[] = pullSession({}, 2).samples;
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean | Promise<boolean>, ms = 3000) => { const t0 = Date.now(); while (!(await f())) { if (Date.now() - t0 > ms) throw new Error('timed out'); await tick(); } };
const meta = (reason = 'manual_stop'): FinalizeMeta => ({ reason, mode: () => 'daily', source: 'obd', restingV: null, startedAt: S[0].t });
const fast = { backoff: () => 5, drainMs: 300, finalizeRetryMs: 40 };
const frames = async (id: number) => (await (await rawDb()).getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM telemetry_frames WHERE trip_id = ?', id))!.n;
const summaryOf = async (id: number) => (await (await rawDb()).getFirstAsync<{ summary: string | null }>('SELECT summary FROM trips WHERE id = ?', id))?.summary ?? null;
/** feed samples [a, b) and cut a batch every `per` samples, like the engine's 2 s flush */
const feed = (r: TripRecorder, a: number, b: number, per = 40) => { for (let i = a; i < b; i++) { r.add(S[i]); if ((i - a + 1) % per === 0) r.cut(); } r.cut(); };
const ordered = (xs: Sample[]) => xs.every((x, i) => i === 0 || x.t > xs[i - 1].t);

describe('trip start', () => {
  test('initial trip insert fails: no active recording, actionable status, clean retry creates exactly one trip', async () => {
    const seen: string[] = [];
    const r = new TripRecorder(undefined, { ...fast, onStatus: (s) => seen.push(s.phase) });
    const before = (await (await rawDb()).getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM trips'))!.n;
    __faults.add({ match: /INSERT INTO trips/ });
    expect(await r.start('daily', 'manual_rec')).toBeNull();
    expect(r.status.phase).toBe('startFailed');
    expect(r.tripId).toBeNull();
    expect(seen).toEqual(['starting', 'startFailed']); // never "recording" before the row exists
    const n = recordingNotice(r.status)!;
    expect(n.title).toBe('NOT RECORDING');
    expect(n.action).toBe('retryStart');
    expect(n.text).toMatch(/injected failure/);
    r.add(S[0]); r.cut(); // samples while not recording are ignored, not queued for a phantom trip
    const id = (await r.start('daily', 'manual_rec'))!;
    expect(id).toBeGreaterThan(0);
    expect(r.status.phase).toBe('recording');
    expect(recordingNotice(r.status)).toBeNull();
    expect((await (await rawDb()).getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM trips'))!.n).toBe(before + 1);
    await r.stop(meta());
  });

  test('concurrent starts share one attempt (one trip row)', async () => {
    const r = new TripRecorder(undefined, fast);
    const [a, b] = await Promise.all([r.start('daily', 'engine_start'), r.start('daily', 'engine_start')]);
    expect(a).toBe(b);
    await r.stop(meta());
  });
});

describe('sample persistence', () => {
  test('a middle batch fails: it is retried in order, the status says so, nothing is lost or doubled', async () => {
    const statuses: string[] = [];
    const r = new TripRecorder(undefined, { ...fast, backoff: () => 30, onStatus: (s) => statuses.push(s.saving) });
    const id = (await r.start('daily', 'manual_rec'))!;
    feed(r, 0, 40);
    await until(async () => (await frames(id)) === 40);
    __faults.add({ match: /INSERT INTO telemetry_frames/, times: 2 });
    feed(r, 40, 120);
    await until(() => r.status.saving === 'retrying');
    expect(recordingNotice(r.status)?.title).toBe('TRIP NOT SAVING');
    expect(r.status.pending).toBeGreaterThan(0);
    await until(async () => (await frames(id)) === 120);
    expect(r.status.saving).toBe('ok');
    const got = await getSamples(id);
    expect(got.map((x) => x.t)).toEqual(S.slice(0, 120).map((x) => x.t));
    expect(statuses).toContain('retrying');
    await r.stop(meta());
  });

  test('ambiguous failure (committed, then reported as an error): the retry is recognised, no duplicate frames', async () => {
    const r = new TripRecorder(undefined, fast);
    const id = (await r.start('daily', 'manual_rec'))!;
    __faults.add({ match: /INSERT INTO telemetry_frames/, when: 'afterCommit' });
    feed(r, 0, 60, 60);
    await until(() => r.status.pending === 0 && r.status.saving === 'ok');
    expect(await frames(id)).toBe(60);
    expect((await (await rawDb()).getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM frame_batches WHERE trip_id = ?', id))!.n).toBe(1);
    // and the store-level contract: same (trip, seq) twice → 'duplicate'
    expect(await appendSamples(id, S.slice(0, 5), 1)).toBe('duplicate');
    expect(await frames(id)).toBe(60);
    await r.stop(meta());
  });

  test('final batch fails at stop: the trip stays open and recoverable, the failure is visible, and it finishes itself once storage recovers', async () => {
    const done: number[] = [];
    const r = new TripRecorder(undefined, { ...fast, backoff: () => 60, onFinalized: (id) => { done.push(id); } });
    const id = (await r.start('daily', 'manual_rec'))!;
    feed(r, 0, 100);
    await until(async () => (await frames(id)) === 100);
    __faults.add({ match: /INSERT INTO telemetry_frames/, times: 8 });
    feed(r, 100, 140);
    const s = await r.stop(meta());
    expect(s).toBeNull();
    expect(r.status.phase).toBe('finalizeFailed');
    expect(r.status.unfinished).toEqual([id]);
    expect(recordingNotice(r.status)?.title).toBe('TRIP NOT FINISHED');
    expect(await summaryOf(id)).toBeNull(); // recoverable: crash recovery would pick it up
    expect(done).toEqual([]); // no report / Drive hand-off for a trip that isn't durable
    expect(r.ownedTrips()).toContain(id); // and recovery leaves it to this process meanwhile
    await until(() => done.includes(id), 5000);
    expect(await frames(id)).toBe(140);
    expect(JSON.parse((await summaryOf(id))!).samples).toBe(140);
    expect(r.status.phase).toBe('idle');
    expect(recordingNotice(r.status)).toBeNull();
  });

  test('bounded buffer during a long storage failure: oldest queued batches are dropped and recorded as a save gap', async () => {
    const r = new TripRecorder(undefined, { ...fast, max: 60, backoff: () => 20 });
    const id = (await r.start('daily', 'manual_rec'))!;
    const f = __faults.add({ match: /INSERT INTO telemetry_frames/, times: Infinity });
    feed(r, 0, 200, 20);
    expect(r.status.pending).toBeLessThanOrEqual(80); // cap + the batch in flight
    expect(r.status.dropped).toBeGreaterThan(0);
    await until(() => r.status.saving === 'retrying');
    expect(recordingNotice(r.status)?.text).toMatch(/marked as a gap/);
    __faults.clear();
    expect(f.fired).toBeGreaterThan(0);
    const s = (await r.stop(meta()))!;
    expect(s.saveGaps?.length).toBeGreaterThan(0);
    const kept = await getSamples(id);
    expect(ordered(kept)).toBe(true);
    expect(kept.length + s.saveGaps!.reduce((n, g) => n + g.samples, 0)).toBe(200); // every sample is either saved or accounted for
    // the gap is real time with no frames in it
    const g = s.saveGaps![0];
    expect(kept.some((x) => x.t > g.from && x.t < g.to)).toBe(false);
  });
});

describe('finalization', () => {
  test('duplicate stop triggers (manual + engine off + disconnect) share one finalization', async () => {
    let finalized = 0;
    const r = new TripRecorder(undefined, { ...fast, onFinalized: () => { finalized++; } });
    const id = (await r.start('daily', 'manual_rec'))!;
    feed(r, 0, 120);
    const [a, b, c] = await Promise.all([r.stop(meta('manual_stop')), r.stop(meta('engine_off')), r.stop(meta('disconnect'))]);
    expect(a).not.toBeNull();
    expect(b).toEqual(a); expect(c).toEqual(a);
    expect(finalized).toBe(1);
    expect(a!.samples).toBe(120);
    expect(a!.endReason).toBe('manual_stop');
    // finishTrip itself is idempotent: a second call returns the stored summary and adds no dyno runs
    const dyno = async () => (await (await rawDb()).getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM dyno_runs WHERE trip_id = ?', id))!.n;
    const n0 = await dyno();
    expect((await finishTrip(id, Date.now(), 'daily', 'obd'))!.samples).toBe(120);
    expect(await dyno()).toBe(n0);
    expect(await tripsPendingDrive()).toContain(id); // durable + flagged for the Drive hand-off
  });

  test('summary write fails: trip stays open with all samples, retried on a timer, Drive/report hooks run once after success', async () => {
    const done: number[] = [];
    const r = new TripRecorder(undefined, { ...fast, onFinalized: (id) => { done.push(id); } });
    const id = (await r.start('daily', 'manual_rec'))!;
    feed(r, 0, 80);
    __faults.add({ match: /UPDATE trips SET ended_at/ });
    expect(await r.stop(meta())).toBeNull();
    expect(await summaryOf(id)).toBeNull();
    expect(await frames(id)).toBe(80);
    await until(() => done.length === 1);
    expect(done).toEqual([id]);
    expect(await summaryOf(id)).not.toBeNull();
  });

  test('a new trip starts while the previous trip still has delayed writes: each write lands in its own trip, in order', async () => {
    // (all writes share one queue, so the held batch also holds B's row creation: B is "starting", never half-active)
    const r = new TripRecorder(undefined, fast);
    const a = (await r.start('daily', 'manual_rec'))!;
    let release!: () => void;
    __faults.add({ match: /INSERT OR IGNORE INTO frame_batches/, hold: new Promise<void>((res) => { release = res; }) });
    feed(r, 0, 50);
    const bm = r.bookmark(S[30].t)!; // queued behind the held batch
    const stopA = r.stop(meta());
    expect(r.bookmark(S[40].t)).toBeNull(); // A is no longer active: nothing new can be attached to it
    const startB = r.start('daily', 'engine_start'); // requested while A's write is still held (B's row waits its turn)
    await tick(20);
    expect(r.status.phase).toBe('starting');
    release();
    const b = (await startB)!;
    expect(b).not.toBe(a);
    expect(r.tripId).toBe(b);
    feed(r, 50, 110);
    const evB = r.event(S[60].t, 'phoneShift', 120);
    await Promise.all([stopA, bm, evB]);
    await r.stop(meta());
    const sa = await getSamples(a), sb = await getSamples(b);
    expect(sa.map((x) => x.t)).toEqual(S.slice(0, 50).map((x) => x.t));
    expect(sb.map((x) => x.t)).toEqual(S.slice(50, 110).map((x) => x.t));
    const bmA = await (await rawDb()).getAllAsync<{ t: number }>('SELECT t FROM bookmarks WHERE trip_id = ?', a);
    expect(bmA.map((x) => x.t)).toEqual([S[30].t]);
    expect((await getTripEvents(b)).map((e) => e.kind)).toEqual(['phoneShift']);
    expect((await getTripEvents(a)).length).toBe(0);
  });

  test('bookmark confirmation waits for the write; a failed write is retried and stored once', async () => {
    const r = new TripRecorder(undefined, fast);
    const id = (await r.start('daily', 'manual_rec'))!;
    feed(r, 0, 20);
    __faults.add({ match: /INSERT INTO bookmarks/, times: 2 });
    let confirmed = false;
    const p = r.bookmark(S[10].t)!.then(() => { confirmed = true; });
    await tick(2);
    expect(confirmed).toBe(false);
    await p;
    expect(confirmed).toBe(true);
    const rows = await (await rawDb()).getAllAsync<{ t: number }>('SELECT t FROM bookmarks WHERE trip_id = ?', id);
    expect(rows.length).toBe(1);
    expect(r.bookmark).toBeDefined();
    await r.stop(meta());
    expect(new TripRecorder().bookmark(1)).toBeNull(); // no trip, no phantom bookmark
  });
});

describe('restart recovery', () => {
  test('a trip left open by process death is finished from what is on disk (end = last saved sample), owned trips are skipped', async () => {
    const id = await createTrip(S[0].t, 'daily');
    await appendSamples(id, S.slice(0, 90), 1);
    await addSaveGap(id, { from: S[90].t, to: S[99].t, samples: 10 });
    const other = await createTrip(S[0].t, 'daily');
    await appendSamples(other, S.slice(0, 30), 1);
    const res = await recoverOpenTrips([other]);
    expect(res.finished).toContain(id);
    expect(res.finished).not.toContain(other);
    const s = JSON.parse((await summaryOf(id))!);
    expect(s.endedAt).toBe(S[89].t);
    expect(s.endReason).toBe('crash_recovery');
    expect(s.saveGaps).toEqual([{ from: S[90].t, to: S[99].t, samples: 10 }]);
    expect(await summaryOf(other)).toBeNull();
    // one failing trip doesn't block the others
    __faults.add({ match: /UPDATE trips SET ended_at/ });
    const third = await createTrip(S[0].t, 'daily');
    await appendSamples(third, S.slice(0, 30), 1);
    const r2 = await recoverOpenTrips();
    expect(r2.failed.length + r2.finished.length).toBe(2);
    expect(r2.finished.length).toBe(1);
    await recoverOpenTrips();
    expect(await summaryOf(third)).not.toBeNull();
    expect(await summaryOf(other)).not.toBeNull();
  });

  test('status starts idle with nothing to report', () => {
    expect(recordingNotice(REC_IDLE)).toBeNull();
  });
});
