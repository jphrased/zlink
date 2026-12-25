/**
 * Powertrain analysis for the RZ34 6MT (VR30DDTT):
 *  - Virtual dyno: wheel horsepower + torque from clean 3rd/4th-gear full-throttle pulls
 *  - Upshift boost retention (2→3, 3→4)
 *  - Low-rpm spool ramp (wastegate actuator drift baseline)
 *  - OPC (oil pressure control) solenoid watchdog
 *  - Density altitude + SAE J1349 correction
 *
 * Everything here is an ESTIMATE from road data. A road "dyno" is good for before/after
 * comparisons on the same road, same gear, similar weather. It is not a chassis dyno:
 * expect ±5–8% absolute error, mostly from mass, drag area and road slope.
 */
import { Sample } from './types';
import { FS6R31A } from './gearRatio';

const MT_RATIOS = FS6R31A.ratios;
const MT_FINAL = FS6R31A.final;

/** The vehicle setup the dyno and watchdog need (the phone's settings object satisfies this). */
export type DynoParams = { transmission: 'MT' | 'AT'; curbKg: number; driverKg: number; cdA: number };
export type OpcParams = { oilWarmC: number; opcDelete: boolean; opcRpm: number };

const G = 9.81;
const KW_TO_HP = 1.34102;
const NM_TO_LBFT = 0.737562;

// ---------------------------------------------------------------- atmosphere

/** Air density, kg/m³, from barometric pressure (kPa) and air temp (°C). Dry air. */
export const airDensity = (baroKpa: number, tempC: number) => (baroKpa * 1000) / (287.05 * (tempC + 273.15));

/**
 * Density altitude in feet, from the car's own baro (PID 33) and ambient temp (PID 46).
 * Dry-air formula; humidity adds a few hundred feet on hot humid days (optional dew point).
 */
export function densityAltitudeFt(baroKpa: number, tempC: number, dewC?: number | null): number {
  let rho = airDensity(baroKpa, tempC);
  if (dewC != null) {
    const pv = 0.61078 * Math.exp((17.27 * dewC) / (dewC + 237.3)); // kPa
    rho = ((baroKpa - pv) * 1000) / (287.05 * (tempC + 273.15)) + (pv * 1000) / (461.5 * (tempC + 273.15));
  }
  const rho0 = 1.225;
  return 145442.16 * (1 - Math.pow(rho / rho0, 0.234969));
}

/** SAE J1349 correction factor (multiply measured power). Dry-air pressure = baro − water vapour pressure (from dew point, if known). */
export function saeCorrection(baroKpa: number, tempC: number, dewC?: number | null): number {
  const pv = dewC != null ? 0.61078 * Math.exp((17.27 * dewC) / (dewC + 237.3)) : 0;
  return 1.18 * (99 / (baroKpa - pv)) * Math.sqrt((tempC + 273.15) / 298) - 0.18;
}

// ---------------------------------------------------------------- virtual dyno

export type Pull = {
  t: number; gear: number; startIdx: number; endIdx: number;
  rpmFrom: number; rpmTo: number; seconds: number;
  /** pulls are found from roll-ons (from ~2,500 rpm) and through-the-gears runs (3rd from ~4,500 rpm) */
  peakWhp: number; peakWhpRpm: number; peakTq: number; peakTqRpm: number; // tq = lb-ft at the crank-equivalent rpm (WHP×5252/rpm)
  corrected: boolean; // SAE-corrected
  quality: number; // 0..1: how clean (steady throttle, flat road, no clutch slip)
  curve: { rpm: number; whp: number; tq: number }[]; // 250-rpm bins
};

/** Rotating-mass factor: engine, flywheel, driveline and wheels add effective mass, more in low gears. */
const rotFactor = (overallRatio: number) => 1.04 + 0.0025 * overallRatio * overallRatio;

/**
 * Find clean pulls and compute WHP/torque.
 * Tractive force = m_eff·a + rolling + aero + m·g·sin(slope); power = force × speed.
 * a comes from OBD speed (smoothed over ±3 samples), cross-checked with phone longitudinal G.
 */
export function findPulls(s: Sample[], set: DynoParams, baroKpa: number | null, ambientC: number | null, dewC: number | null = null): Pull[] {
  if (set.transmission !== 'MT' || s.length < 20) return [];
  const out: Pull[] = [];
  let i = 0;
  while (i < s.length) {
    const g = s[i].gear;
    if ((g === 3 || g === 4) && s[i].throttle > 90 && s[i].rpm < 5000) {
      let j = i;
      while (j + 1 < s.length && s[j + 1].gear === g && s[j + 1].throttle > 85 && s[j + 1].rpm >= s[j].rpm - 50 && s[j + 1].t - s[j].t < 600) j++;
      const secs = (s[j].t - s[i].t) / 1000;
      if (secs >= 1.5 && s[j].rpm - s[i].rpm >= 1500) {
        const p = analyzePull(s, i, j, g, set, baroKpa, ambientC, dewC);
        if (p) out.push(p);
      }
      i = j + 1;
    } else i++;
  }
  return out;
}

function analyzePull(s: Sample[], a: number, b: number, gear: number, set: DynoParams, baroKpa: number | null, ambientC: number | null, dewC: number | null): Pull | null {
  const mass = set.curbKg + set.driverKg;
  const overall = MT_RATIOS[gear - 1] * MT_FINAL;
  const mEff = mass * rotFactor(overall);
  const rho = airDensity(baroKpa ?? 101.3, ambientC ?? 20);
  const crr = 0.012;
  const bins = new Map<number, { p: number; n: number }>();
  let throttleDev = 0, slopeAbs = 0, n = 0;
  for (let k = a + 3; k <= b - 3; k++) {
    const p0 = s[k - 3], p1 = s[k + 3];
    const dt = (p1.t - p0.t) / 1000;
    if (dt <= 0) continue;
    const v = s[k].speed / 3.6;
    // from the car's speed alone: G comes from that same speed now, and on drives before 2026-12-25 it was often wrong
    const acc = (p1.speed - p0.speed) / 3.6 / dt;
    let slope = 0;
    // the barometer is far steadier than GPS height over a few metres
    const h0 = p0.v?.baroAlt ?? p0.alt, h1 = p1.v?.baroAlt ?? p1.alt;
    if (h0 != null && h1 != null) {
      const dist = ((p0.speed + p1.speed) / 2 / 3.6) * dt;
      if (dist > 5) slope = Math.max(-0.12, Math.min(0.12, (h1 - h0) / dist));
    }
    const force = mEff * acc + crr * mass * G + 0.5 * rho * set.cdA * v * v + mass * G * slope;
    const kw = (force * v) / 1000;
    if (kw <= 0) continue;
    const bin = Math.round(s[k].rpm / 250) * 250;
    const e = bins.get(bin) ?? { p: 0, n: 0 };
    e.p += kw; e.n++;
    bins.set(bin, e);
    throttleDev += Math.abs(100 - s[k].throttle);
    slopeAbs += Math.abs(slope);
    n++;
  }
  if (n < 6) return null;
  const cf = baroKpa != null && ambientC != null ? saeCorrection(baroKpa, ambientC, dewC) : 1;
  const raw = [...bins.entries()].sort((x, y) => x[0] - y[0]).map(([rpm, e]) => ({ rpm, kw: (e.p / e.n) * cf }));
  // 3-point smoothing
  const curve = raw.map((r, idx) => {
    const w = raw.slice(Math.max(0, idx - 1), idx + 2);
    const kw = w.reduce((q, x) => q + x.kw, 0) / w.length;
    const whp = kw * KW_TO_HP;
    return { rpm: r.rpm, whp: Math.round(whp), tq: Math.round((whp * 5252) / r.rpm) };
  });
  const pk = curve.reduce((m, c) => (c.whp > m.whp ? c : m), curve[0]);
  const pt = curve.reduce((m, c) => (c.tq > m.tq ? c : m), curve[0]);
  const quality = Math.max(0, Math.min(1, 1 - throttleDev / n / 20 - (slopeAbs / n) * 8));
  return {
    t: s[a].t, gear, startIdx: a, endIdx: b, rpmFrom: Math.round(s[a].rpm), rpmTo: Math.round(s[b].rpm), seconds: (s[b].t - s[a].t) / 1000,
    peakWhp: pk.whp, peakWhpRpm: pk.rpm, peakTq: pt.tq, peakTqRpm: pt.rpm, corrected: cf !== 1, quality: Math.round(quality * 100) / 100, curve,
  };
}

/** Overlay helper: % difference of curve b vs a at each shared rpm bin (for "Before vs After mod"). */
export function compareCurves(a: Pull['curve'], b: Pull['curve']) {
  const m = new Map(a.map((x) => [x.rpm, x]));
  return b.filter((x) => m.has(x.rpm)).map((x) => {
    const y = m.get(x.rpm)!;
    return { rpm: x.rpm, dWhp: x.whp - y.whp, pct: y.whp ? ((x.whp - y.whp) / y.whp) * 100 : 0 };
  });
}

// ---------------------------------------------------------------- upshift boost retention

export type BoostRetention = { idx: number; t: number; from: number; to: number; ms: number; preBoost: number; dipKpa: number };

/**
 * Time from throttle lift (going into a 2→3 or 3→4 upshift under boost) until boost is
 * back to 90% of what it was before the lift. Shorter = turbos kept spinning.
 */
export function boostRetention(s: Sample[]): BoostRetention[] {
  const out: BoostRetention[] = [];
  for (let i = 1; i < s.length; i++) {
    const prev = s[i - 1], x = s[i];
    // shift starts at the throttle lift, or at the clutch (gear unlock) for flat-foot shifts
    if (!(prev.throttle > 80 && prev.boost > 60 && prev.gear != null && (x.throttle < 30 || x.gear == null))) continue;
    const from = prev.gear;
    if (from !== 2 && from !== 3) continue;
    const pre = prev.boost, liftT = x.t;
    let min = pre, to: number | null = null;
    for (let k = i; k < s.length && s[k].t - liftT < 5000; k++) {
      min = Math.min(min, s[k].boost);
      if (s[k].gear != null && s[k].gear !== from) to = s[k].gear;
      if (to === from + 1 && s[k].throttle > 80 && s[k].boost >= pre * 0.9) {
        out.push({ idx: i, t: liftT, from, to, ms: s[k].t - liftT, preBoost: pre, dipKpa: pre - min });
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- spool ramp (wastegate drift)

export type SpoolRamp = { kpaPer1000: number; spoolRpm: number | null; samples: number; ambientC: number | null };

/**
 * Low-rpm boost build in 3rd/4th at full throttle, 1,800 → 2,800 rpm: kPa of boost gained per
 * 1,000 rpm, and the rpm where boost first reaches 100 kPa. Compared across trips at similar
 * ambient temperature, a slow decline can be an early sign of wastegate actuator slack.
 */
export function spoolRamp(s: Sample[]): SpoolRamp | null {
  const slopes: number[] = [], spools: number[] = [];
  let i = 0;
  while (i < s.length) {
    if ((s[i].gear === 3 || s[i].gear === 4) && s[i].throttle > 90 && s[i].rpm >= 1700 && s[i].rpm <= 1950) {
      let j = i;
      while (j + 1 < s.length && s[j + 1].throttle > 85 && s[j + 1].gear === s[i].gear && s[j + 1].rpm <= 3800) j++;
      if (s[j].rpm >= 2800) {
        const a = s.slice(i, j + 1);
        const at = (r: number) => a.find((x) => x.rpm >= r);
        const lo = at(1800), hi = at(2800);
        if (lo && hi) slopes.push(hi.boost - lo.boost);
        const sp = a.find((x) => x.boost >= 100);
        if (sp) spools.push(sp.rpm);
      }
      i = j + 1;
    } else i++;
  }
  if (!slopes.length) return null;
  const avg = (v: number[]) => v.reduce((p, q) => p + q, 0) / v.length;
  const amb = s.map((x) => x.v.ambient).filter((x): x is number => x != null);
  return { kpaPer1000: Math.round(avg(slopes)), spoolRpm: spools.length ? Math.round(avg(spools)) : null, samples: slopes.length, ambientC: amb.length ? Math.round(avg(amb)) : null };
}

/** Compare this ramp to past ramps within ±8 °C ambient. Returns % slower (positive = worse), or null without a baseline. */
export function spoolDrift(now: SpoolRamp, past: SpoolRamp[]): { pctSlower: number; spoolRpmDelta: number | null; baselineN: number } | null {
  const near = past.filter((p) => p.ambientC == null || now.ambientC == null || Math.abs(p.ambientC - now.ambientC) <= 8);
  if (near.length < 3) return null;
  const base = near.reduce((a, p) => a + p.kpaPer1000, 0) / near.length;
  const sp = near.filter((p) => p.spoolRpm != null);
  const baseSpool = sp.length ? sp.reduce((a, p) => a + (p.spoolRpm as number), 0) / sp.length : null;
  return {
    pctSlower: Math.round(((base - now.kpaPer1000) / Math.max(1, base)) * 100),
    spoolRpmDelta: baseSpool != null && now.spoolRpm != null ? Math.round(now.spoolRpm - baseSpool) : null,
    baselineN: near.length,
  };
}

// ---------------------------------------------------------------- OPC watchdog

export type OpcEvent = { t: number; kind: 'lag' | 'noStep' | 'low'; ms?: number; kPa: number; rpm: number };

/**
 * The VR30DDTT oil pump runs a low-pressure stage at light load and switches to high pressure
 * (via the OPC solenoid) as rpm/load rise, reported around 3,500 rpm. When rpm crosses the
 * switch point under load we expect oil pressure to step up within ~400 ms. Late or missing
 * steps, and pressure below ~10 psi per 1,000 rpm, are flagged. Needs the `oilPress` slot.
 * With `opcDelete` set the pump is always in high stage, so only the low-pressure rule runs.
 */
export class OpcWatchdog {
  private armed: { t: number; base: number } | null = null;
  private prevRpm = 0;
  private lastLowT = 0;
  events: OpcEvent[] = [];
  feed(s: Sample, set: OpcParams): OpcEvent | null {
    const p = s.v.oilPress;
    const rpm = s.rpm;
    let ev: OpcEvent | null = null;
    if (p == null) { this.prevRpm = rpm; return null; }
    const oilWarm = (s.v.oil ?? 90) >= set.oilWarmC;
    // Hard floor: ~69 kPa (10 psi) per 1,000 rpm, warm oil, above idle
    if (oilWarm && rpm > 1500 && p < (rpm / 1000) * 69 && s.t - this.lastLowT > 5000) {
      this.lastLowT = s.t;
      ev = { t: s.t, kind: 'low', kPa: p, rpm };
    }
    if (!set.opcDelete) {
      const load = s.v.load ?? s.throttle;
      if (this.prevRpm < set.opcRpm && rpm >= set.opcRpm && load > 50) this.armed = { t: s.t, base: p };
      if (this.armed) {
        const dt = s.t - this.armed.t;
        const stepped = p - this.armed.base >= 80 || s.v.opcSol === 1 && p - this.armed.base >= 40;
        if (stepped) {
          if (dt > 400) ev = ev ?? { t: s.t, kind: 'lag', ms: dt, kPa: p, rpm };
          this.armed = null;
        } else if (dt > 1500 || rpm < set.opcRpm - 300) {
          if (dt > 1500) ev = ev ?? { t: s.t, kind: 'noStep', ms: dt, kPa: p, rpm };
          this.armed = null;
        }
      }
    }
    this.prevRpm = rpm;
    if (ev) this.events.push(ev);
    return ev;
  }
}

/** DTC filter: hide P06DA (oil pressure control solenoid circuit) when the car runs an OPC delete. */
export const filterDtcs = (codes: string[], set: Pick<OpcParams, 'opcDelete'>) => (set.opcDelete ? codes.filter((c) => c !== 'P06DA') : codes);
