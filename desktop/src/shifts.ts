/**
 * Shifts for Studio Replay, from the SAME telemetry-core helpers the phone's landscape replay uses
 * (packages/telemetry-core/src/cockpit/replayModel.ts), so gear state, rev match, boost recovery and the
 * derived event score read the same on both.
 *
 * Source order: the phone's own shift log (summary.shifts: lock sample index, quality, rev-match %, slip,
 * duration) when the bundle carries it; otherwise the bundle's `shift` events (lock time, from → to only).
 * Event-only shifts have no measured duration, so their window uses the default and their score says so.
 */
import { boostRecovery, revMatch, shiftScore, shiftWindows, type BoostRecovery, type RevMatch, type ShiftLike, type ShiftWindow } from '@core/cockpit/replayModel';
import type { Trip } from './analysis';
import { idxAt } from './analysis';

export type StudioShift = ShiftWindow & {
  /** 'log' = the phone's shift log (quality, rev-match %, duration measured); 'event' = lock time + gears only */
  from_: 'log' | 'event';
  rev: RevMatch;
  boost: BoostRecovery;
  /** derived 0–100, null when there is nothing to score (event-only shift without a rev-match) */
  score: number | null;
};

type LogShift = { idx: number; from: number; to: number; quality?: string; mismatchPct?: number; slip?: boolean; ms?: number };

function fromLog(tr: Trip): ShiftLike[] | null {
  const raw = (tr.b.summary as { shifts?: unknown })?.shifts;
  if (!Array.isArray(raw) || !raw.length) return null;
  const ok = raw.filter((x): x is LogShift => !!x && typeof x === 'object' && Number.isInteger((x as LogShift).idx) && (x as LogShift).idx >= 0 && (x as LogShift).idx < tr.s.length && Number.isFinite((x as LogShift).from) && Number.isFinite((x as LogShift).to));
  return ok.length ? ok : null;
}

function fromEvents(tr: Trip): ShiftLike[] {
  return tr.b.events
    .filter((e) => e.kind === 'shift' && e.value != null && e.to != null && Number.isFinite(e.t))
    .map((e) => {
      const q = /\b(smooth|ok|rough)\b/.exec(e.label ?? '')?.[1];
      return { idx: idxAt(tr, e.t), from: e.value as number, to: e.to as number, ...(q ? { quality: q } : {}) };
    });
}

const cache = new WeakMap<Trip, StudioShift[]>();
export function studioShifts(tr: Trip): StudioShift[] {
  const hit = cache.get(tr);
  if (hit) return hit;
  const log = fromLog(tr);
  const list = log ?? fromEvents(tr);
  const tire = tr.b.car?.tireCircM || 2.12;
  const out = shiftWindows(tr.s, list).map((w): StudioShift => {
    const rev = revMatch(tr.s, w, tire);
    const mismatchPct = w.mismatchPct ?? rev?.pct;
    return {
      ...w, from_: log ? 'log' : 'event', rev, boost: boostRecovery(tr.s, w),
      score: log || rev ? shiftScore({ mismatchPct, slip: w.slip, ms: w.ms }) : null,
    };
  });
  cache.set(tr, out);
  return out;
}

/** Does this trip carry a usable gear signal? Phone- or watch-only trips don't (no OBD speed/rpm ratio). */
export function gearKnown(tr: Trip): boolean {
  const src = tr.b.trip.source;
  if (src === 'phone' || src === 'watch') return false;
  return !!tr.b.columns.gear?.some((v) => v != null);
}

export const boostText = (b: BoostRecovery) =>
  b.state === 'ok' ? `${(b.ms / 1000).toFixed(2)} s to 90 %` : b.state === 'notReached' ? 'Target not reached (5 s)' : b.state === 'noBoost' ? 'Not in boost before the shift' : 'Recording gap in window';
