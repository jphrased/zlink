/**
 * What Studio's "Ask about this trip" chat knows: the phone's summary + debrief, time-stamped moments, short
 * sample windows around shifts / boost recovery / pulls, IAT rise per pull, setup A/B against trip B, the virtual
 * dyno, Mode 22 findings and trends against earlier trips in the library. Built from columns and events only:
 * lat/lon/alt/heading are never read, and stripGps runs over every section on top of that.
 * Times are seconds since trip start, written [m:ss] so the AI cites them and Studio can jump to them.
 */
import { askSystem, clock, contextBlock, stripGps } from '@core/askZ';
import { compareSetups, guessKind } from '@core/abtest';
import { canCoachRevMatch, scrubDebrief, ungradedLabel, withoutShiftGrades } from '@core/domain/driver/revMatch';
import { analyzeDriveDna } from '@core/domain/driver/shifts';
import { correlateHex } from '@core/mode22';
import { computeTrends, type TrendTrip } from '@core/trends';
import type { TripBundle } from '@core/bundle';
import { idxAt, type Trip } from './analysis';

const r = (x: number | null | undefined, d = 0) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

export const STUDIO_UNITS = { us: 'US (mph, °F, psi, lb-ft)', metric: 'metric (km/h, °C, kPa, Nm)' } as const;
export type StudioUnits = keyof typeof STUDIO_UNITS;

export function trendTrip(b: TripBundle): TrendTrip {
  const s = (b.summary ?? {}) as Partial<TrendTrip>;
  // summaries from before 2026-12-25 counted a guess from ignition timing as knock
  const health = s.health && s.health.knockMeasured == null ? { ...s.health, knockMeasured: !!b.columns['v.knock']?.some((x) => x != null) } : s.health;
  return { ...s, health, id: b.tripUuid, startedAt: b.trip.startedAt, mode: b.trip.mode, source: b.trip.source };
}

/** One compact line per sample, 1 s apart, from `from` to `to` seconds around time t. */
function window(tr: Trip, t: number, from = -2, to = 2): string {
  const out: string[] = [];
  for (let d = from; d <= to; d++) {
    const x = tr.s[idxAt(tr, t + d * 1000)];
    if (!x) continue;
    const iat = x.v.iat ?? x.v.iatSensor;
    out.push(`${clock((x.t - tr.t0) / 1000)} rpm ${Math.round(x.rpm)} boost ${r(x.boost)}kPa thr ${r(x.throttle)}% ${x.gear ? 'g' + x.gear : 'g-'} ${r(x.speed)}km/h${iat != null ? ` intake ${r(iat)}C` : ''}`);
  }
  return out.join(' | ');
}

const DROP = new Set(['pulls', 'curve', 'samples', 'startIdx', 'endIdx', 'idx']);
/** Summary made readable for the model: epoch times → [m:ss] from trip start, floats rounded, bulky arrays dropped. */
function tidy(x: unknown, t0: number): unknown {
  if (Array.isArray(x)) return x.map((v) => tidy(v, t0));
  if (typeof x === 'number') return Math.abs(x) > 1e12 ? `[${clock((x - t0) / 1000)}]` : Number.isInteger(x) ? x : Math.round(x * 100) / 100;
  if (x && typeof x === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) if (!DROP.has(k)) o[k] = tidy(v, t0);
    return o;
  }
  return x;
}

export type AskInputs = { A: Trip; B: Trip | null; library: TripBundle[] };

export function studioSections({ A, B, library }: AskInputs): Record<string, unknown> {
  const b = A.b;
  const at = (t: number) => clock((t - A.t0) / 1000);
  const ev = b.events;
  const by = analyzeDriveDna(A.s).revMatchBy, canGrade = canCoachRevMatch(by);
  const label = (e: { kind: string; label?: string }) => (e.kind === 'shift' && !canGrade ? ungradedLabel(e.label ?? '') : e.label ?? '');
  const moments = ev.slice(0, 80)
    .map((e) => `[${at(e.t)}] ${e.kind}${e.label ? ': ' + label(e) : ''}${e.value != null && e.kind !== 'shift' ? ` (${e.value})` : ''}`);
  const graded = ev.filter((e) => e.kind === 'shiftLight');
  const shiftEv = (graded.length ? graded : ev.filter((e) => e.kind === 'shift')).slice(0, 16);
  const recov = ev.filter((e) => e.kind === 'boostRecovery').slice(0, 8);
  const pulls = A.pullsRaw.map((p, i) => {
    const m = A.pullAB[i];
    return {
      at: at(p.t), gear: p.gear, rpm: `${p.rpmFrom}-${p.rpmTo}`, seconds: r(p.seconds, 2), peakWhp: Math.round(p.peakWhp), peakTqLbft: Math.round(p.peakTq),
      iatStartC: r(m?.catStart, 1), iatRiseC: r(m?.catRise, 1), iatRecoverSec: r(m?.catRecoverSec), boostTaperPct: r(m?.taperPct, 1), spoolRpm: m?.spoolRpm ?? null,
      t3065: r(m?.w3065, 2), slopePct: r(m?.slopePct, 1), quality: r(p.quality, 2),
      samples: window(A, p.t, 0, Math.min(8, Math.ceil(p.seconds))),
    };
  });
  let ab: unknown = null;
  if (B) {
    const kind = guessKind(`${B.b.trip.title ?? ''} ${B.b.trip.setupTags.join(' ')}`);
    const res = compareSetups(A.pullAB, B.pullAB, kind);
    ab = {
      A: A.b.trip.title, B: B.b.trip.title, kind, gear: res.gear, note: res.note,
      rows: res.rows.map((x) => ({ metric: `${x.label} (${x.unit}, ${x.better} is better)`, A: x.a && { median: r(x.a.median, 2), n: x.a.n }, B: x.b && { median: r(x.b.median, 2), n: x.b.n } })),
    };
  }
  const dyno = A.pullsAdj.length ? {
    saeFactor: r(A.sae, 3), weatherFrom: A.atmos.from,
    pulls: A.pullsAdj.map((p) => ({ at: at(p.t), gear: p.gear, peakWhp: Math.round(p.peakWhp), atRpm: p.peakWhpRpm, peakTqLbft: Math.round(p.peakTq), atTqRpm: p.peakTqRpm })),
  } : null;
  const mode22 = b.mode22.map((c) => ({
    header: c.header, did: '0x' + c.did.toString(16).toUpperCase(), frames: c.frames.length,
    candidates: correlateHex(c).filter((x) => x.changing).slice(0, 4).map((x) => ({ bytes: x.bytes, formula: x.formula, tracks: x.matches, r: r(x.r, 3) })),
  }));
  const others = library.filter((x) => x.tripUuid !== b.tripUuid);
  const trends = computeTrends({ ...trendTrip(b), revMatchBy: by }, others.map(trendTrip));
  const summary = (b.summary ?? {}) as Parameters<typeof withoutShiftGrades>[0];
  const { shifts, ...rest } = (canGrade ? summary : withoutShiftGrades(summary)) as Record<string, unknown>;
  const debrief = b.ai?.debrief ?? null;

  return {
    'This drive (metric JSON)': { title: b.trip.title, mode: b.trip.mode, source: b.trip.source, setupTags: b.trip.setupTags, notes: b.trip.notes, durationSec: Math.round(A.sec[A.sec.length - 1] ?? 0), recordingGaps: A.gaps.length, ...(tidy(stripGps(rest), A.t0) as object) },
    'Shifts in order': tidy(shifts, A.t0),
    'Post-drive debrief': canGrade ? debrief : scrubDebrief(debrief),
    'Moments (time from trip start)': moments.join('\n'),
    'Sample windows around shifts (2 s either side)': shiftEv.map((e) => `[${at(e.t)}] ${e.label ? label(e) : e.kind}${e.kind === 'shiftLight' && e.value != null ? ` cue→lock ${e.value} ms` : ''}: ${window(A, e.t)}`).join('\n'),
    'Boost recovery after shifts': [
      ...A.boost.slice(0, 12).map((x) => `[${at(x.t)}] ${x.from}→${x.to}: ${x.ms} ms back to 90 % (dip ${r(x.dipKpa)} kPa from ${r(x.preBoost)} kPa)`),
      ...recov.map((e) => `[${at(e.t)}] ${e.label ?? ''}: ${window(A, e.t, -1, 2)}`),
    ].join('\n'),
    'Full-throttle pulls (IAT rise, boost taper, 1 s samples)': pulls,
    'Virtual dyno (SAE corrected)': dyno,
    'Setup A/B against trip B': ab,
    'Mode 22 findings': mode22,
    'Trend vs recent drives': trends.trips ? trends.lines.join('\n') : 'No earlier comparable trips in the Studio library.',
    'Recent drives (oldest first)': trends.rows,
  };
}

export function studioPrompt(inp: AskInputs, units: StudioUnits) {
  const context = contextBlock(studioSections(inp));
  return { system: askSystem(STUDIO_UNITS[units], 'studio', analyzeDriveDna(inp.A.s).revMatchBy) + '\n\n' + context, context };
}

/**
 * What the driver was looking at when they asked: the selected time range, or the playhead moment, captured
 * at submit (playback never changes a question already sent). 1 s sample lines from columns only (no GPS),
 * at most 40 lines across a range. Prepended to the question the model receives; the chat shows the question.
 */
export type CoachMoment = { cursorMs: number; range: [number, number] | null };
export function momentContext(A: Trip, m: CoachMoment): { label: string; text: string } {
  const sec = (ms: number) => ms / 1000;
  if (m.range) {
    const [a, b] = m.range[0] <= m.range[1] ? m.range : [m.range[1], m.range[0]];
    const spanS = Math.max(1, Math.round(sec(b - a)));
    const step = Math.max(1, Math.ceil(spanS / 40));
    const lines: string[] = [];
    for (let s = 0; s <= spanS; s += step) lines.push(window(A, A.t0 + a + s * 1000, 0, 0));
    const label = `[${clock(sec(a))}]–[${clock(sec(b))}]`;
    return { label, text: `The driver has selected ${label} (${spanS} s) on the replay timeline and is asking about that span. Samples every ${step} s:\n${lines.join('\n')}` };
  }
  const label = `[${clock(sec(m.cursorMs))}]`;
  return { label, text: `The replay playhead was at ${label} when the driver asked; the question is about this moment (use the trip summary for anything wider). Samples 3 s either side:\n${window(A, A.t0 + m.cursorMs, -3, 3)}` };
}
