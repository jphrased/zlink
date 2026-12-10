/**
 * TripDebriefMerger: one structured post-drive payload from every source that took part —
 * OBD-II (if any), the phone's own sensors, the watch's heart rate and right-wrist shift
 * kinematics, and bookmarks — for the AI debrief and the trip screen.
 */
import type { Sample } from '../telemetry/types';

export type WatchEvent = { t: number; kind: string; ms: number | null; score: number | null };

export type UnifiedDebrief = {
  sessionType: 'OBD_FULL' | 'STANDALONE_SENSOR' | 'WATCH_SOLO';
  engineMetrics: { peakBoostPsi: number | null; maxOilF: number | null; maxCoolantF: number | null; maxIatF: number | null; warmUpMin: number | null } | null;
  driverKinematics: {
    totalShifts: number; avgShiftMs: number | null; fastest23Ms: number | null; avgSmoothness: number | null;
    shifterRestWarnings: number; peakLaunchG: number | null;
    /** v0.8: right hand on the shifter vs the wheel while moving (needs a calibrated watch gate incl. WHEEL) */
    handTime: HandTime | null; best060s: number | null; reactionMs: number | null;
    source: 'obd' | 'phone' | 'wrist' | 'mixed' | 'none';
  };
  biometricsAndBookmarks: {
    hr: { min: number; avg: number; peak: number; peakAt: number; atPeakG: number | null; atPeakBoost: number | null } | null;
    bookmarks: { t: number; snapshot: { kmh: number; rpm: number; gear: number | null; g: number; boostPsi: number; hr: number | null } }[];
  };
};

export type HandTime = { shifterSec: number; wheelSec: number; otherSec: number; shifterPct: number; wheelPct: number };

/** A watch dwell message ({shifter, wheel, other} ms since the last one) as watch_events rows. */
export function dwellEvents(t: number, m: { shifter?: unknown; wheel?: unknown; other?: unknown }): { t: number; kind: string; ms: number }[] {
  const n = (x: unknown) => (typeof x === 'number' && isFinite(x) && x >= 0 ? x : 0);
  return ([['dwellShifter', n(m.shifter)], ['dwellWheel', n(m.wheel)], ['dwellOther', n(m.other)]] as const).filter(([, ms]) => ms > 0).map(([kind, ms]) => ({ t, kind, ms }));
}

export function handTime(events: WatchEvent[]): HandTime | null {
  const sum = (k: string) => events.filter((e) => e.kind === k).reduce((a, e) => a + (e.ms ?? 0), 0);
  const s = sum('dwellShifter'), w = sum('dwellWheel'), o = sum('dwellOther');
  const tot = s + w + o;
  if (tot < 30000) return null;
  return { shifterSec: Math.round(s / 1000), wheelSec: Math.round(w / 1000), otherSec: Math.round(o / 1000), shifterPct: Math.round((s / tot) * 100), wheelPct: Math.round((w / tot) * 100) };
}

const cToF = (c: number | null | undefined) => (c == null ? null : Math.round(c * 9 / 5 + 32));
const kpaToPsi = (k: number) => Math.round(k * 0.145038 * 10) / 10;

export function mergeDebrief(
  samples: Sample[], s: { maxBoost: number; maxOil?: number | null; maxCoolant?: number | null; maxCat?: number | null; runs: { kind: string; seconds: number }[]; shifts?: { from: number; to: number; t?: number; ms?: number }[] },
  hr: { t: number; hr: number }[], bookmarks: number[], events: WatchEvent[],
): UnifiedDebrief {
  const obd = samples.some((x) => x.rpm > 0);
  const solo = samples.length > 0 && samples.every((x) => x.v?.watchSolo);
  const sessionType = obd ? 'OBD_FULL' : solo ? 'WATCH_SOLO' : 'STANDALONE_SENSOR';

  // warm-up: first sample with oil >= 79.4 °C (175 °F)
  let warmUpMin: number | null = null;
  const oil0 = samples.find((x) => x.v?.oil != null);
  if (oil0 && oil0.v.oil < 79.4) { const w = samples.find((x) => (x.v?.oil ?? 0) >= 79.4); if (w) warmUpMin = Math.round((w.t - samples[0].t) / 6000) / 10; }

  const wrist = events.filter((e) => e.kind === 'wristShift');
  const phoneShifts = events.filter((e) => e.kind === 'phoneShift');
  const obdShifts = s.shifts ?? [];
  const shiftMs = [...wrist, ...phoneShifts].map((e) => e.ms).filter((x): x is number => x != null);
  const smooth = wrist.map((e) => e.score).filter((x): x is number => x != null);
  const sources = [obdShifts.length && 'obd', phoneShifts.length && 'phone', wrist.length && 'wrist'].filter(Boolean) as string[];
  const launches = events.filter((e) => e.kind === 'launch');
  const peakLaunchG = events.filter((e) => e.kind === 'launchG').reduce<number | null>((m, e) => (e.score != null && (m == null || e.score > m) ? e.score : m), null);
  const best060 = s.runs.filter((r) => r.kind === '0-60 mph').reduce<number | null>((m, r) => (m == null || r.seconds < m ? r.seconds : m), null);
  const fast23 = events.filter((e) => e.kind === 'shift23' && e.ms != null).reduce<number | null>((m, e) => (m == null || e.ms! < m ? e.ms : m), null);

  // heart rate vs peak G / boost
  let hrOut: UnifiedDebrief['biometricsAndBookmarks']['hr'] = null;
  if (hr.length) {
    const vals = hr.map((h) => h.hr);
    const peak = hr.reduce((a, b) => (b.hr > a.hr ? b : a));
    const near = (t: number) => { let best: { t: number; hr: number } | null = null; for (const h of hr) if (Math.abs(h.t - t) < 10000 && (!best || Math.abs(h.t - t) < Math.abs(best.t - t))) best = h; return best?.hr ?? null; };
    const pg = samples.length ? samples.reduce((a, b) => (b.gTot > a.gTot ? b : a)) : null;
    const pb = obd && samples.length ? samples.reduce((a, b) => (b.boost > a.boost ? b : a)) : null;
    hrOut = { min: Math.min(...vals), avg: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length), peak: peak.hr, peakAt: peak.t, atPeakG: pg ? near(pg.t) : null, atPeakBoost: pb ? near(pb.t) : null };
  }

  const snap = (t: number) => {
    const x = samples.reduce<Sample | null>((best, y) => (!best || Math.abs(y.t - t) < Math.abs(best.t - t) ? y : best), null);
    return x ? { kmh: Math.round(x.speed), rpm: Math.round(x.rpm), gear: x.gear, g: Math.round(x.gTot * 100) / 100, boostPsi: kpaToPsi(x.boost), hr: (x.v?.hr as number | undefined) ?? null } : { kmh: 0, rpm: 0, gear: null, g: 0, boostPsi: 0, hr: null };
  };

  return {
    sessionType,
    engineMetrics: obd ? { peakBoostPsi: kpaToPsi(s.maxBoost), maxOilF: cToF(s.maxOil), maxCoolantF: cToF(s.maxCoolant), maxIatF: cToF(s.maxCat), warmUpMin } : null,
    driverKinematics: {
      totalShifts: Math.max(obdShifts.length, phoneShifts.length, wrist.length),
      avgShiftMs: shiftMs.length ? Math.round(shiftMs.reduce((a, b) => a + b, 0) / shiftMs.length) : null,
      fastest23Ms: fast23,
      avgSmoothness: smooth.length ? Math.round(smooth.reduce((a, b) => a + b, 0) / smooth.length) : null,
      shifterRestWarnings: events.filter((e) => e.kind === 'shifterRest').length,
      handTime: handTime(events),
      peakLaunchG: peakLaunchG != null ? Math.round(peakLaunchG * 100) / 100 : null,
      best060s: best060 != null ? Math.round(best060 * 100) / 100 : null,
      reactionMs: launches.length ? Math.min(...launches.map((l) => l.ms ?? Infinity)) : null,
      source: sources.length > 1 ? 'mixed' : (sources[0] as any) ?? 'none',
    },
    biometricsAndBookmarks: { hr: hrOut, bookmarks: bookmarks.map((t) => ({ t, snapshot: snap(t) })) },
  };
}
