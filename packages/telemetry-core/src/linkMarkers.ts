/**
 * OBD link markers for trip replay (chart bands + map pins): adapter drop / back / lost / connect
 * events from watch_events, plus any recording gap over 2 s that no event explains.
 * Each marker keeps the event's own timestamp; idx is the nearest sample at or after it.
 */
import type { Sample } from './types';
import { RECORDING_GAP_MS } from './domain/trips/replay';

export type LinkEvent = { t: number; kind: string; ms: number | null };
export type LinkMarker = { idx: number; toIdx?: number; color: string; label: string; t: number; kind: 'obdDrop' | 'obdBack' | 'obdLost' | 'obdConnect' | 'gap'; gapMs?: number };
export const GAP_MS = RECORDING_GAP_MS;

export function linkMarkers(samples: Pick<Sample, 't'>[], events: LinkEvent[]): LinkMarker[] {
  if (!samples.length) return [];
  const at = (t: number) => { let lo = 0, hi = samples.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (samples[m].t < t) lo = m + 1; else hi = m; } return lo; };
  const out: LinkMarker[] = [];
  for (const e of events) {
    if (e.kind === 'obdDrop') out.push({ kind: 'obdDrop', idx: at(e.t), color: '#FF2A3C', label: 'OBD link lost', t: e.t });
    else if (e.kind === 'obdBack') out.push({ kind: 'obdBack', idx: at(e.t), color: '#00E676', label: `OBD back (${((e.ms ?? 0) / 1000).toFixed(1)} s gap)`, t: e.t, gapMs: e.ms ?? undefined });
    else if (e.kind === 'obdLost') out.push({ kind: 'obdLost', idx: at(e.t), color: '#FF2A3C', label: 'OBD link ended', t: e.t, gapMs: e.ms ?? undefined });
    else if (e.kind === 'obdConnect') out.push({ kind: 'obdConnect', idx: at(e.t), color: '#00E5FF', label: 'OBD connected', t: e.t });
  }
  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].t - samples[i - 1].t;
    if (dt > GAP_MS && !out.some((o) => Math.abs(o.t - samples[i].t) < dt + 3000)) out.push({ kind: 'gap', idx: i - 1, toIdx: i, color: '#FF8A3D', label: `${(dt / 1000).toFixed(1)} s gap`, t: samples[i - 1].t, gapMs: dt });
  }
  return out.sort((a, b) => a.t - b.t);
}
