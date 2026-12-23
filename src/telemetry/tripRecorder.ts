/**
 * Durable trip recording (phone). Owns the life of a recorded trip from "starting" to "finalized" and every write in
 * between, so the UI can show what is really happening and a storage failure can't silently lose a drive.
 *
 *   idle ──start()──▶ starting ──createTrip ok──▶ recording ──stop()──▶ finalizing ──▶ idle
 *                         │ fails                                          │ flush / summary fails
 *                         ▼                                                ▼
 *                    startFailed (retry)                            finalizeFailed (trip stays open, retried;
 *                                                                    crash recovery finishes it at next start)
 *
 * Writes for one trip go through one TripWriter: a FIFO of sample batches and markers (bookmarks, events), written
 * one at a time. A batch leaves the queue only after SQLite confirms it; on failure it stays at the head and is
 * retried with backoff, so order is kept. Each batch carries a per-trip sequence number stored in the same
 * transaction (frame_batches), so a retry after an ambiguous failure (committed, but reported as an error) is skipped
 * instead of writing the frames twice. Markers are idempotent by (trip, time, kind).
 *
 * The queue is bounded (MAX_PENDING samples). During a long storage failure the oldest batches that are not in
 * flight are dropped and recorded as a save gap on the trip (summary.saveGaps), never interpolated.
 *
 * What an abrupt termination (process killed, phone dies) can still lose: the samples not yet handed to SQLite, i.e.
 * the current batch (at most ~2 s) plus anything queued while storage was failing. Nothing is staged elsewhere: when
 * SQLite itself is failing, a second on-device store would most likely fail the same way. Everything SQLite confirmed
 * survives; at next start recoverOpenTrips() finalizes the trip from what is on disk (end = last saved sample).
 */
import type { Sample } from './types';
import type { SaveGap, TripSummary } from './tripModels';

export type RecPhase = 'idle' | 'starting' | 'recording' | 'finalizing' | 'startFailed' | 'finalizeFailed';
export type RecStatus = {
  phase: RecPhase;
  tripId: number | null; // the trip being recorded (or finalized)
  /** writes of the active trip: ok, or failing and being retried */
  saving: 'ok' | 'retrying';
  error: string | null; // last start / save / finalize problem, in words
  pending: number; // samples waiting to be saved (all trips this process still owns)
  dropped: number; // samples dropped this trip because storage failed for too long (shown as a gap)
  /** trips whose finalization failed: still open on disk, retried automatically */
  unfinished: number[];
};
export const REC_IDLE: RecStatus = { phase: 'idle', tripId: null, saving: 'ok', error: null, pending: 0, dropped: 0, unfinished: [] };

export interface Store {
  createTrip(startedAt: number, mode: string): Promise<number>;
  appendSamples(tripId: number, samples: Sample[], seq?: number): Promise<unknown>;
  finishTrip(tripId: number, endedAt: number, mode: string, source?: 'obd'|'phone'|'sim'|'watch', extra?: { restingV?: number|null; saveGaps?: SaveGap[] }): Promise<TripSummary|null>;
  setTripReason(id: number, which: 'start'|'end', reason: string): Promise<unknown>;
  addBookmark(id: number, t: number): Promise<unknown>;
  addWatchEvent(id: number, t: number, kind: string, ms?: number|null, score?: number|null): Promise<unknown>;
}
export type FinalizeMeta = { reason: string; mode: () => string; source: 'obd' | 'phone' | 'sim'; restingV: number | null; startedAt: number | null };

export const MAX_PENDING = 12_000; // samples (~40 min at 5 Hz, ~10 min at 20 Hz)
const backoffMs = (n: number) => Math.min(15_000, 500 * 2 ** Math.min(5, n - 1));
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Item =
  | { kind: 'frames'; seq: number; samples: Sample[] }
  | { kind: 'op'; run: () => Promise<unknown>; done: (ok: true) => void };

/** One trip's ordered, retried, bounded write queue. */
export class TripWriter {
  private q: Item[] = [];
  private seq = 0;
  private inFlight = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private waiters: (() => void)[] = [];
  failures = 0;
  lastError: string | null = null;
  gaps: SaveGap[] = [];
  dropped = 0;

  constructor(readonly tripId: number, private st: Store, private onChange: () => void, private max = MAX_PENDING, private backoff = backoffMs) {}

  get pendingSamples() { return this.q.reduce((n, x) => n + (x.kind === 'frames' ? x.samples.length : 0), 0); }
  get idle() { return this.q.length === 0; }

  pushSamples(samples: Sample[]) {
    if (!samples.length) return;
    this.q.push({ kind: 'frames', seq: ++this.seq, samples });
    this.bound();
    this.pump();
  }

  /** A marker (bookmark, event) in order with the samples. Resolves once SQLite confirmed it. */
  pushOp(run: () => Promise<unknown>): Promise<void> {
    return new Promise((done) => { this.q.push({ kind: 'op', run, done: () => done() }); this.pump(); });
  }

  /** Resolves when everything queued so far is on disk, or false after `ms` (writes keep being retried). */
  drain(ms = 8000): Promise<boolean> {
    if (this.idle) return Promise.resolve(true);
    return new Promise((res) => {
      const t = setTimeout(() => { this.waiters = this.waiters.filter((w) => w !== ok); res(false); }, ms);
      const ok = () => { clearTimeout(t); res(true); };
      this.waiters.push(ok);
      if (this.timer) this.retryNow();
    });
  }
  /** Called once the queue is empty again (the recorder uses it to re-run a failed finalization). */
  onIdle: (() => void) | null = null;

  retryNow() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.pump();
  }
  dispose() { if (this.timer) clearTimeout(this.timer); this.timer = null; }

  /** Over the cap: drop the oldest batches that aren't being written and account for them as a gap. */
  private bound() {
    let over = this.pendingSamples - this.max;
    const from = this.inFlight ? 1 : 0;
    while (over > 0) {
      const i = this.q.findIndex((x, k) => k >= from && x.kind === 'frames');
      if (i < 0 || i === this.q.length - 1) break; // never drop the newest batch
      const b = this.q[i] as Extract<Item, { kind: 'frames' }>;
      this.q.splice(i, 1);
      over -= b.samples.length;
      this.dropped += b.samples.length;
      const g = this.gaps[this.gaps.length - 1];
      const t0 = b.samples[0].t, t1 = b.samples[b.samples.length - 1].t;
      if (g && t0 - g.to < 10_000) { g.to = t1; g.samples += b.samples.length; } else this.gaps.push({ from: t0, to: t1, samples: b.samples.length });
    }
  }

  private async pump() {
    if (this.inFlight || this.timer) return;
    this.inFlight = true;
    try {
      while (this.q.length) {
        const it = this.q[0];
        try {
          if (it.kind === 'frames') await this.st.appendSamples(this.tripId, it.samples, it.seq);
          else await it.run();
        } catch (e) {
          this.failures++;
          this.lastError = msg(e);
          this.timer = setTimeout(() => { this.timer = null; this.pump(); }, this.backoff(this.failures));
          (this.timer as { unref?: () => void }).unref?.();
          return;
        }
        this.q.shift();
        if (it.kind === 'op') it.done(true);
        if (this.failures) { this.failures = 0; this.lastError = null; }
        this.onChange();
      }
      const w = this.waiters; this.waiters = [];
      w.forEach((f) => f());
      this.onIdle?.();
    } finally {
      this.inFlight = false;
      this.onChange();
    }
  }
}

export class TripRecorder {
  status: RecStatus = { ...REC_IDLE };
  private active: TripWriter | null = null;
  private buffer: Sample[] = [];
  private lastSampleAt = -Infinity;
  /** trips this process still owns after they stopped recording: flushing, or finalization failed and is retried */
  private owned = new Map<number, { w: TripWriter; meta: FinalizeMeta; run: Promise<TripSummary | null> | null; endedAt: number }>();
  private starting: Promise<number | null> | null = null;
  private lastStop: Promise<TripSummary | null> | null = null;

  constructor(
    private st: Store,
    private hooks: {
      onStatus?: (s: RecStatus) => void;
      /** runs once the trip is durably finalized (diagnostics slice, Drive hand-off, UI summary) */
      onFinalized?: (id: number, summary: TripSummary | null, meta: FinalizeMeta, endedAt: number) => Promise<void> | void;
      /** runs right before the summary is computed (diagnostics flush) */
      beforeSummary?: (id: number, meta: FinalizeMeta, endedAt: number) => Promise<void> | void;
      now?: () => number;
      drainMs?: number;
      finalizeRetryMs?: number;
      max?: number;
      backoff?: (n: number) => number;
    } = {},
  ) {}

  private now() { return this.hooks.now?.() ?? Date.now(); }
  get tripId() { return this.active?.tripId ?? null; }
  /** trip ids crash recovery must leave alone (this process will finish them) */
  ownedTrips() { return [...(this.active ? [this.active.tripId] : []), ...this.owned.keys()]; }

  private emit(p: Partial<RecStatus> = {}) {
    const ws = [...(this.active ? [this.active] : []), ...[...this.owned.values()].map((o) => o.w)];
    const a = this.active;
    this.status = {
      ...this.status, ...p,
      pending: ws.reduce((n, w) => n + w.pendingSamples, 0) + this.buffer.length,
      saving: a && a.failures > 0 ? 'retrying' : 'ok',
      dropped: a?.dropped ?? (p.dropped ?? this.status.dropped),
      unfinished: [...this.owned.entries()].filter(([, o]) => o.run == null).map(([id]) => id),
    };
    if (a && !a.failures && !this.status.unfinished.length && this.status.error?.startsWith('Trip not saving:')) this.status.error = null;
    if (a && a.failures > 0 && a.lastError) this.status.error = `Trip not saving: ${a.lastError}. Retrying; samples are held in memory.`;
    this.hooks.onStatus?.(this.status);
  }

  /**
   * Create the trip row first; only then is the recording active. On failure: phase startFailed with the error, no
   * trip, and start() can simply be called again. Concurrent calls share one attempt.
   */
  start(mode: string, reason: string, preRoll: Sample[] = []): Promise<number | null> {
    if (this.active) return Promise.resolve(this.active.tripId);
    if (this.starting) return this.starting;
    const t = this.now();
    this.emit({ phase: 'starting', tripId: null, error: null, dropped: 0 });
    this.starting = (async () => {
      try {
        const id = await this.st.createTrip(t, mode);
        const w = new TripWriter(id, this.st, () => this.emit(), this.hooks.max, this.hooks.backoff);
        this.active = w;
        this.buffer = [...preRoll];
        this.lastSampleAt = preRoll.at(-1)?.t ?? -Infinity;
        void w.pushOp(() => this.st.setTripReason(id, 'start', reason));
        this.emit({ phase: 'recording', tripId: id, error: null });
        return id;
      } catch (e) {
        this.emit({ phase: 'startFailed', tripId: null, error: `Couldn't start a trip: ${msg(e)}` });
        return null;
      } finally {
        this.starting = null;
      }
    })();
    return this.starting;
  }

  /** A live sample for the active trip (ignored when nothing is recording). */
  add(s: Sample) { if (this.active && s.t > this.lastSampleAt) { this.buffer.push(s); this.lastSampleAt = s.t; } }
  /** Hand the buffered samples to the trip's writer as one batch (the engine calls this every ~2 s). */
  cut() {
    if (!this.active || !this.buffer.length) return;
    const b = this.buffer; this.buffer = [];
    this.active.pushSamples(b);
    this.emit();
  }

  /** Bookmark / event for the active trip, in order with its samples. Resolves when written; null = no trip. */
  bookmark(t: number): Promise<void> | null {
    const w = this.active; if (!w) return null;
    this.cut();
    return w.pushOp(() => this.st.addBookmark(w.tripId, t));
  }
  event(t: number, kind: string, ms: number | null = null, score: number | null = null): Promise<void> | null {
    const w = this.active; if (!w) return null;
    return w.pushOp(() => this.st.addWatchEvent(w.tripId, t, kind, ms, score));
  }

  /**
   * Stop recording and finalize. Safe to call from several triggers at once (manual stop + engine off + disconnect):
   * they all get the same result. The trip is only reported finalized (and handed to reports / Drive) once its
   * samples are flushed and the summary is stored.
   */
  stop(meta: FinalizeMeta): Promise<TripSummary | null> {
    const w = this.active;
    if (!w) return this.starting ? this.starting.then(() => this.stop(meta)) : (this.lastStop ?? Promise.resolve(null));
    this.cut();
    this.active = null;
    const endedAt = this.now();
    const o = { w, meta, run: null as Promise<TripSummary | null> | null, endedAt };
    this.owned.set(w.tripId, o);
    w.onIdle = () => { if (o.run == null && this.owned.get(w.tripId) === o) this.finalize(w.tripId); };
    this.lastStop = this.finalize(w.tripId);
    return this.lastStop;
  }

  /** Retry anything that failed (finalization and pending writes), e.g. from a "Retry" button. */
  retry() {
    for (const [id, o] of this.owned) { o.w.retryNow(); if (o.run == null) this.finalize(id); }
    this.active?.retryNow();
  }

  private finalize(id: number): Promise<TripSummary | null> {
    const o = this.owned.get(id);
    if (!o) return Promise.resolve(null);
    if (o.run) return o.run;
    this.emit({ phase: this.active ? 'recording' : 'finalizing', tripId: this.active?.tripId ?? id });
    o.run = (async () => {
      const flushed = await o.w.drain(this.hooks.drainMs ?? 8000);
      if (!flushed) throw new Error(`samples not saved yet (${o.w.lastError ?? 'storage busy'})`);
      await this.st.setTripReason(id, 'end', o.meta.reason);
      await this.hooks.beforeSummary?.(id, o.meta, o.endedAt);
      return this.st.finishTrip(id, o.endedAt, o.meta.mode(), o.meta.source, { restingV: o.meta.restingV, saveGaps: o.w.gaps });
    })();
    return o.run.then(async (summary) => {
      this.owned.delete(id);
      o.w.dispose();
      this.emit({ phase: this.active ? 'recording' : 'idle', tripId: this.active?.tripId ?? null, error: this.status.phase === 'finalizeFailed' && this.owned.size ? this.status.error : null });
      try { await this.hooks.onFinalized?.(id, summary, o.meta, o.endedAt); } catch { /* reporting must not undo a finalized trip */ }
      return summary;
    }, (e) => {
      o.run = null; // retried when its writer drains, on a timer, by retry(), or by crash recovery at next start
      const t = setTimeout(() => { if (this.owned.get(id) === o && o.run == null) this.finalize(id); }, this.hooks.finalizeRetryMs ?? 30_000);
      (t as { unref?: () => void }).unref?.();
      this.emit({ phase: this.active ? 'recording' : 'finalizeFailed', tripId: this.active?.tripId ?? id, error: `Trip ${id} not finished: ${msg(e)}. It is kept and will be retried.` });
      return null;
    });
  }
}

/** What the save-status banner says (pure, shared by the app banner and the tests). null = nothing to report. */
export type RecNotice = { level: 'crit' | 'warn'; title: string; text: string; action: 'retryStart' | 'retrySave' | null };
export function recordingNotice(r: RecStatus): RecNotice | null {
  if (r.phase === 'startFailed') return { level: 'crit', title: 'NOT RECORDING', text: `${r.error ?? 'The trip could not be created.'} Live data is fine; nothing is being saved.`, action: 'retryStart' };
  if (r.saving === 'retrying') {
    const lost = r.dropped ? ` ${r.dropped} samples could not be kept and are marked as a gap.` : '';
    return { level: 'crit', title: 'TRIP NOT SAVING', text: `Storage is failing; ${r.pending} samples are waiting in memory and are being retried.${lost}`, action: 'retrySave' };
  }
  if (r.phase === 'finalizeFailed' || r.unfinished.length) return { level: 'warn', title: 'TRIP NOT FINISHED', text: `${r.error ?? 'The last trip could not be finished.'}`, action: 'retrySave' };
  if (r.dropped) return { level: 'warn', title: 'SAVE GAP', text: `${r.dropped} samples were dropped while storage was failing; the trip shows a gap there.`, action: null };
  return null;
}
