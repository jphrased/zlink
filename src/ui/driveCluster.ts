/** Pure Drive cluster geometry and cosmetic effects. Never changes the engine, cue timing or saved telemetry. */
import { REDLINE } from '../../packages/telemetry-core/src/gearRatio';
import type { ShiftStage } from '../../packages/telemetry-core/src/shiftLight';

export const DRIVE_RPM_MAX = REDLINE;
export const DRIVE_SEGMENTS = 36;
export const ARC = { x: 241, y: 222, radius: 196, aspect: 0.85, start: 180, sweep: 90 } as const;
export const clamp01 = (x: number) => Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0;
export const finiteReading = (v: number | null | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

export function rpmFraction(rpm: number | null | undefined) {
  return rpm == null ? 0 : clamp01(rpm / DRIVE_RPM_MAX);
}
export function pointOnArc(f: number, radius: number = ARC.radius) {
  const a = (ARC.start + ARC.sweep * clamp01(f)) * Math.PI / 180;
  return { x: ARC.x + radius * Math.cos(a), y: ARC.y + radius * ARC.aspect * Math.sin(a) };
}
export function arcPath(from: number, to: number, radius: number = ARC.radius) {
  const a = pointOnArc(from, radius), b = pointOnArc(to, radius);
  return `M ${a.x.toFixed(3)} ${a.y.toFixed(3)} A ${radius.toFixed(3)} ${(radius * ARC.aspect).toFixed(3)} 0 0 1 ${b.x.toFixed(3)} ${b.y.toFixed(3)}`;
}
/** Partial final segment, no rounding up a reading. Unavailable/NaN never lights a segment. */
export function segmentFill(value: number, index: number, count: number) {
  return clamp01(clamp01(value) * count - index);
}
export function thermalFill(c: number | null, hotC: number) {
  return c == null || !Number.isFinite(hotC) || hotC <= 0 ? 0 : clamp01(c / hotC);
}
export function rpmRemaining(rpm: number | null, target: number | null) {
  return finiteReading(rpm) == null || finiteReading(target) == null ? null : Math.max(0, Math.round(target! - rpm!));
}
/** Appearance only: no performance scoring. Stale/missing values and warnings suppress decorative effects. */
export function drivePowerEffects(i: {
  enabled: boolean; reduced: boolean; speedKmh: number | null; rpm: number | null;
  throttle: number | null; gLon: number | null; stage: ShiftStage; warning: boolean;
}) {
  const off = { heat: 0, rattle: false };
  if (!i.enabled || i.reduced || i.warning || i.stage === 'ready' || i.stage === 'shift' || i.stage === 'overRev' || i.stage === 'post') return off;
  if ([i.speedKmh, i.rpm, i.throttle, i.gLon].some((v) => finiteReading(v) == null)) return off;
  if (i.speedKmh! < 5 || i.rpm! < 2000 || i.throttle! < 70 || i.gLon! < 0.12) return off;
  return { heat: Math.max(.025, clamp01((i.throttle! - 70) / 30)), rattle: i.throttle! >= 85 && i.gLon! >= 0.22 };
}
/** Shift LEDs follow the existing shift-light state (not an extra invented coach). */
export function shiftLedCount(stage: ShiftStage, fill: number, rpm: number | null, count = 10) {
  if (rpm == null || !Number.isFinite(rpm) || stage === 'off' || stage === 'post') return 0;
  if (stage === 'ready' || stage === 'shift' || stage === 'overRev') return count;
  return Math.min(count, Math.floor(clamp01(fill) * count));
}

/** Polar G-reticle uses measured axes only; an unavailable sensor never draws a fake centered dot. */
export function gBallPoint(lat: number | null, lon: number | null, radius = 18) {
  if (finiteReading(lat) == null || finiteReading(lon) == null) return null;
  const mag = Math.hypot(lat!, lon!);
  const scale = radius / Math.max(1, mag);
  return { x: lat! * scale, y: -lon! * scale };
}

/** WOT heat ramps cyan → amber → hot-orange; unarmed meter remains ice-cyan. */
export function throttleHeatColor(heat: number) {
  const f = clamp01(heat);
  const stops = [[67, 218, 246], [255, 184, 75], [255, 102, 33], [255, 231, 188]];
  const at = f * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(at)), t = at - i;
  return '#' + stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * t).toString(16).padStart(2, '0')).join('');
}

/** Instrument scale tint, separate from the measured fill and actual shift target. */
export function tachZone(fraction: number) {
  const f = clamp01(fraction);
  const stops = [[0, 45, 139, 209], [.37, 70, 194, 235], [.57, 121, 218, 221], [.74, 237, 184, 87], [.88, 247, 134, 55], [.92, 236, 80, 75], [1, 250, 63, 93]];
  const i = Math.max(0, stops.findIndex((v, i) => i < stops.length - 1 && f <= stops[i + 1][0]));
  const a = stops[i], b = stops[i + 1], t = (f - a[0]) / (b[0] - a[0]);
  return '#' + a.slice(1).map((v, k) => Math.round(v + (b[k + 1] - v) * t).toString(16).padStart(2,'0')).join('');
}
