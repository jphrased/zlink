/** Pure trip analysis. All settings and the empty-trip clock fallback are explicit inputs. */
import { roadSpeed } from './types';
import type { Sample } from './types';
import { airSourceOf, airTemp, chargeAirTemp, type IatLocation } from '../../packages/telemetry-core/src/chargeAir';
import type { VehicleSetupSnapshot } from '../../packages/telemetry-core/src/domain/vehicle/setup';
import type { ShiftLog, Health, TripEvent, TripSummary, FocusChannel, Moment, Weather, GripContext } from './tripModels';
import { pushScore } from '../../packages/telemetry-core/src/summary';
import { bestRuns, findRuns } from './runs';
import { findCorners } from './corners';
import { ShiftTracker } from './derived';
import { cleanRecorded, knockMeasured } from '../../packages/telemetry-core/src/recorded';
import { withoutParkedG } from './gForce';
import { buildPedalTrack, clutchInPerShift } from '../../packages/telemetry-core/src/pedals';
import { boostRetention, densityAltitudeFt, findPulls, spoolRamp } from './virtualDyno';

/**
 * Crank minimum: lowest battery voltage from the samples before the engine first runs (rpm > 500)
 * until 3 s after. Blank when the trip's first sample already shows the engine running (the adapter
 * connected after start, so the crank was never seen) or the engine never started.
 */
export function crankMinimum(s: Sample[]): number | null {
  if (!s.length || s[0].rpm > 500) return null;
  const run = s.findIndex((x) => x.rpm > 500);
  if (run < 0) return null;
  let m: number | null = null;
  for (const x of s) {
    if (x.t > s[run].t + 3000) break;
    const v = x.v.voltage ?? x.v.battery;
    if (v != null) m = Math.min(m ?? 99, v);
  }
  return m;
}

/** Wet, damp or cold pavement: lower G is the road, not timid driving. */
export function gripContext(w: Weather | null | undefined, ambientC: number | null): GripContext {
  const t = w?.tempC ?? ambientC;
  if (w?.surface === 'wet') return { lowGrip: true, reason: 'wet road' };
  if (w?.surface === 'damp') return { lowGrip: true, reason: 'damp road' };
  if (t != null && t < 10) return { lowGrip: true, reason: `cold pavement (${Math.round(t)}°C)` };
  return { lowGrip: false, reason: null };
}

/** Bookmarks become trip moments ("Show me this moment" and the AI debrief can cite them). */
export function bookmarkMoments(s: Sample[], times: number[]): Moment[] {
  if (!s.length) return [];
  let km = 0; const cum: number[] = [0];
  for (let i = 1; i < s.length; i++) { const dt = (s[i].t - s[i - 1].t) / 1000; km += dt > 0 && dt < 5 ? (((s[i].speed + s[i - 1].speed) / 2) * dt) / 3600 : 0; cum.push(km); }
  return times.map((t, n) => {
    let i = 0; while (i < s.length - 1 && s[i].t < t) i++;
    let a = i; while (a > 0 && t - s[a].t < 8000) a--;
    let b = i; while (b < s.length - 1 && s[b].t - t < 4000) b++;
    const x = s[i];
    return {
      id: `bm-${n + 1}`, category: 'bookmark' as const,
      label: `Driver bookmark: ${Math.round(x.speed)} km/h, ${Math.round(x.rpm)} rpm, gear ${x.gear ?? 'N'}, ${x.gTot.toFixed(2)} g`,
      startIdx: a, endIdx: b, startTimeMs: s[a].t, endTimeMs: s[b].t, distKm: Math.round(cum[i] * 100) / 100,
      focusChannels: ['speed', 'rpm', 'gLat', 'throttle'],
    };
  });
}

export function analyzeTrip(id: number, recorded: Sample[], mode: string, set: VehicleSetupSnapshot, fallbackAt: number): TripSummary {
  const s = withoutParkedG(cleanRecorded(recorded));
  let dist = 0, boostT = 0, wotT = 0, totalT = 0, gain = 0, loss = 0;
  let altRef: number | null = null;
  const loc = set.iatLocation, airSource = airSourceOf(s, loc);
  let maxOil: number | null = null, maxCool: number | null = null, maxCat: number | null = null;
  const best = { speed: -1, boost: -1e9, brake: -1, lat: -1, pull: -1 };
  const at = { speed: 0, boost: 0, brake: 0, lat: 0, pull: 0 };
  let maxRpm = 0, maxG = 0;
  for (let i = 0; i < s.length; i++) {
    const x = s[i];
    if (i > 0) {
      const dt = (x.t - s[i - 1].t) / 1000;
      if (dt > 0 && dt < 5) {
        dist += (((roadSpeed(x) + roadSpeed(s[i - 1])) / 2) * dt) / 3600;
        totalT += dt;
        if (x.boost > 3) boostT += dt;
        if (x.throttle > 75) wotT += dt;
      }
    }
    if (x.alt != null) {
      // 3 m hysteresis so GPS altitude noise doesn't count as climbing
      if (altRef == null) altRef = x.alt;
      else if (x.alt - altRef > 3) { gain += x.alt - altRef; altRef = x.alt; }
      else if (altRef - x.alt > 3) { loss += altRef - x.alt; altRef = x.alt; }
    }
    if (x.v.oil != null) maxOil = Math.max(maxOil ?? -99, x.v.oil);
    if (x.v.coolant != null) maxCool = Math.max(maxCool ?? -99, x.v.coolant);
    // charge air if the car has it, else intake air (the RZ34 answers PID 68, not 0F); airSource says which
    const it = airSource ? airTemp(x.v, airSource, loc) : null;
    if (it != null) maxCat = Math.max(maxCat ?? -99, it);
    maxRpm = Math.max(maxRpm, x.rpm);
    maxG = Math.max(maxG, x.gTot);
    if (roadSpeed(x) > best.speed) { best.speed = roadSpeed(x); at.speed = i; }
    if (x.boost > best.boost) { best.boost = x.boost; at.boost = i; }
    if (-x.gLon > best.brake) { best.brake = -x.gLon; at.brake = i; }
    if (Math.abs(x.gLat) > best.lat) { best.lat = Math.abs(x.gLat); at.lat = i; }
    if (x.gLon > best.pull) { best.pull = x.gLon; at.pull = i; }
  }
  const start = s[0]?.t ?? fallbackAt, end = s[s.length - 1]?.t ?? start;
  const hours = Math.max(1e-6, (end - start) / 3600000);
  // v0.5 extras
  const med = (k: string) => { const a = s.map((x) => x.v[k]).filter((x): x is number => x != null).sort((p, q) => p - q); return a.length ? a[a.length >> 1] : null; };
  const ambientC = med('ambient'), baro = med('baroRef') ?? med('baro');
  const crankMinV = crankMinimum(s);
  const ev = (kind: TripEvent['kind'], label: string, idx: number, value: number): TripEvent => ({ kind, label, idx, t: s[idx]?.t ?? start, value });
  const events = s.length ? [
    ev('topSpeed', 'Top speed', at.speed, best.speed),
    ev('peakBoost', 'Peak boost', at.boost, best.boost),
    ev('hardBrake', 'Hardest braking', at.brake, best.brake),
    ev('peakLateral', 'Peak cornering', at.lat, best.lat),
    ev('hardPull', 'Hardest pull', at.pull, best.pull),
  ].sort((a, b) => a.idx - b.idx) : [];
  const out: TripSummary = {
    id, startedAt: start, endedAt: end, mode, distanceKm: dist, maxSpeed: Math.max(0, best.speed), avgSpeed: dist / hours, maxRpm,
    maxBoost: Math.max(0, best.boost), maxG, maxLatG: Math.max(0, best.lat), maxBrakeG: Math.max(0, best.brake), maxAccelG: Math.max(0, best.pull),
    elevGainM: gain, elevLossM: loss, pctBoost: totalT ? (boostT / totalT) * 100 : 0, pctWot: totalT ? (wotT / totalT) * 100 : 0,
    maxOil, maxCoolant: maxCool, maxCat, airSource, ...(loc ? { iatLocation: loc } : {}),
    hardScore: pushScore(s),
    shape: routeShape(s),
    shifts: shiftLog(s, mode, set), corners: findCorners(s), health: health(s, set.catHotC, loc),
    pulls: findPulls(s, set, baro, ambientC), boostRetention: boostRetention(s), spool: spoolRamp(s), crankMinV, ambientC,
    densityAltFt: baro != null && ambientC != null ? Math.round(densityAltitudeFt(baro, ambientC)) : null,
    grip: gripContext(null, ambientC),
    short: dist < 0.8047 || end - start < 120000, samples: s.length, events, runs: bestRuns(findRuns(s)),
  };
  out.moments = buildMoments(s, out, set.catHotC);
  return out;
}

/** Time-stamped moments from the trip's own analysis (shifts, boost recovery, corners, knock, heat soak, pulls, peaks). */
export function buildMoments(s: Sample[], t: TripSummary, catHotC: number): Moment[] {
  if (!s.length) return [];
  const cum: number[] = [0];
  for (let i = 1; i < s.length; i++) {
    const dt = (s[i].t - s[i - 1].t) / 1000;
    cum.push(cum[i - 1] + (dt > 0 && dt < 5 ? (((s[i].speed + s[i - 1].speed) / 2) * dt) / 3600 : 0));
  }
  const clamp = (i: number) => Math.max(0, Math.min(s.length - 1, i));
  const byTime = (i: number, ms: number) => { let j = i; const t0 = s[i].t; if (ms >= 0) { while (j < s.length - 1 && s[j].t - t0 < ms) j++; } else { while (j > 0 && t0 - s[j].t < -ms) j--; } return j; };
  const mk = (id: string, category: Moment['category'], label: string, a: number, b: number, focusChannels: FocusChannel[], value?: number): Moment => {
    a = clamp(a); b = clamp(Math.max(a, b));
    return { id, category, label, startIdx: a, endIdx: b, startTimeMs: s[a].t, endTimeMs: s[b].t, distKm: Math.round(cum[a] * 100) / 100, focusChannels, value };
  };
  const m: Moment[] = [];
  (t.shifts ?? []).forEach((x, k) => {
    if (x.quality === 'smooth') return;
    m.push(mk(`shift-${k}`, 'shift', `${x.from}→${x.to} ${x.quality}${x.slip ? ' (clutch slip)' : ''}, ${x.mismatchPct}% off rev-match`, byTime(x.idx, -1500), byTime(x.idx, 800), ['rpm', 'throttle', 'speed'], x.mismatchPct));
  });
  (t.boostRetention ?? []).forEach((x, k) => m.push(mk(`br-${k}`, 'boost', `${x.from}→${x.to} upshift: ${x.ms} ms to recover 90% boost, dipped ${Math.round(x.dipKpa)} kPa`, byTime(x.idx, -500), byTime(x.idx, x.ms + 500), ['boost', 'rpm', 'throttle'], x.ms)));
  (t.corners ?? []).forEach((c) => m.push(mk(`corner-${c.n}`, 'corner', `Bend ${c.n} (${c.dir}): entry ${Math.round(c.entryKmh)}, apex ${Math.round(c.apexKmh)}, exit ${Math.round(c.exitKmh)} km/h, ${c.apexG.toFixed(2)} g`, c.startIdx, c.endIdx, ['gLat', 'speed', 'throttle'], c.apexG)));
  // knock segments
  let k0 = -1, kn = 0, kmax = 0;
  for (let i = 0; i <= s.length; i++) {
    const on = i < s.length && (s[i].v.knockRet ?? 0) >= 2;
    if (on) { if (k0 < 0) { k0 = i; kmax = 0; } kmax = Math.max(kmax, s[i].v.knockRet); }
    else if (k0 >= 0) { m.push(mk(`knock-${kn++}`, 'knock', `Timing pulled ${kmax.toFixed(1)}° at ${Math.round(s[k0].rpm)} rpm, ${Math.round(s[k0].boost)} kPa boost`, byTime(k0, -2000), byTime(i - 1, 1500), ['rpm', 'boost', 'cat'], kmax)); k0 = -1; }
  }
  // longest heat-soak excursion
  const ex = longestRun(s, (x) => (chargeAirTemp(x.v, t.iatLocation) ?? -99) > catHotC);
  if (ex && ex.ms > 5000) m.push(mk('soak-1', 'thermal', `Charge air above ${catHotC}°C for ${Math.round(ex.ms / 1000)} s (peak ${Math.round(Math.max(...s.slice(ex.a, ex.b + 1).map((x) => chargeAirTemp(x.v, t.iatLocation) ?? -99)))}°C)`, ex.a, ex.b, ['cat', 'boost', 'throttle'], ex.ms));
  (t.pulls ?? []).forEach((p, k) => m.push(mk(`pull-${k}`, 'boost', `${p.gear === 3 ? '3rd' : '4th'}-gear pull ${p.rpmFrom}–${p.rpmTo} rpm: ~${p.peakWhp} whp`, p.startIdx, p.endIdx, ['rpm', 'boost', 'throttle'], p.peakWhp)));
  t.events.filter((e) => e.kind === 'hardBrake' || e.kind === 'peakLateral').forEach((e) => m.push(mk(`ev-${e.kind}`, 'corner', `${e.label}: ${e.value.toFixed(2)} g`, byTime(e.idx, -2000), byTime(e.idx, 1500), e.kind === 'hardBrake' ? ['speed', 'throttle', 'rpm'] : ['gLat', 'speed', 'throttle'], e.value)));
  return m.slice(0, 60);
}

/** Longest gap-safe run where pred holds (intervals over 500 ms break the run). */
function longestRun(s: Sample[], pred: (x: Sample) => boolean): { a: number; b: number; ms: number } | null {
  let best: { a: number; b: number; ms: number } | null = null, a = -1, ms = 0;
  for (let i = 0; i < s.length; i++) {
    const dt = i ? s[i].t - s[i - 1].t : 0;
    if (pred(s[i]) && a >= 0 && dt <= 500) { ms += dt; }
    else if (pred(s[i])) { a = i; ms = 0; }
    else a = -1;
    if (a >= 0 && (!best || ms > best.ms)) best = { a, b: i, ms };
  }
  return best;
}

/** Push score 0..100: blends average intensity with the 90th percentile so short bursts still count. */
function routeShape(s: Sample[], n = 48): [number, number][] {
  const pts = s.filter((x) => x.lat != null && x.lon != null && (x.lat !== 0 || x.lon !== 0));
  if (pts.length < 2) return [];
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) { const x = pts[Math.floor((i / (n - 1)) * (pts.length - 1))]; out.push([+(x.lat ?? 0).toFixed(5), +(x.lon ?? 0).toFixed(5)]); }
  return out;
}

function shiftLog(s: Sample[], mode: string, config: VehicleSetupSnapshot): ShiftLog[] {
  // replay never uses the live manual S-Mode override: only the car's own code labels a shift
  const tr = new ShiftTracker(), set = { ...config, smodeOverride: 'auto' as const }, out: ShiftLog[] = [];
  s.forEach((x, i) => {
    const e = tr.feed(x, set, mode);
    // a shift made off the gas is confirmed a moment later: file it where the gear changed
    let idx = i;
    if (e) while (idx > 0 && s[idx].t > e.t) idx--;
    if (e) out.push({ idx, from: e.from, to: e.to, quality: e.quality, mismatchPct: Math.round(e.mismatchPct * 10) / 10, slip: e.slip, ms: e.durationMs, assist: e.assist });
  });
  if (out.length && s.some((x) => x.v.clutchSw != null)) {
    clutchInPerShift(buildPedalTrack(s, out, config.tireCircM), out).forEach((ms, k) => { if (ms != null) out[k].clutchMs = ms; });
  }
  return out;
}

function health(s: Sample[], hot: number, loc?: IatLocation): Health {
  let knockEvents = 0, maxKnock = 0, minIc: number | null = null, soak = 0, maxW: number | null = null, maxSlip: number | null = null, inKnock = false;
  for (let i = 0; i < s.length; i++) {
    const v = s[i].v, dt = i ? (s[i].t - s[i - 1].t) / 1000 : 0;
    const k = v.knockRet ?? 0;
    if (k >= 2 && !inKnock) knockEvents++;
    inKnock = k >= 2;
    maxKnock = Math.max(maxKnock, k);
    if (v.icEff != null && s[i].boost > 40) minIc = Math.min(minIc ?? 100, v.icEff);
    const cat = chargeAirTemp(v, loc);
    if (cat != null && cat > hot && dt < 5) soak += dt;
    if (v.wgdc != null) maxW = Math.max(maxW ?? 0, v.wgdc);
    if (v.slip != null && s[i].speed < 60) maxSlip = Math.max(maxSlip ?? 0, v.slip);
  }
  return { knockMeasured: s.some((x) => knockMeasured(x.v)), knockEvents, maxKnock, minIcEff: minIc, heatSoakSec: Math.round(soak), maxWgdc: maxW, maxSlip };
}

