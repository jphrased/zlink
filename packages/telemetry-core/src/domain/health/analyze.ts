/** One finished trip → a compact health record (a few KB): regime averages, conditions, guardrails, coverage. */
import type { IatLocation } from '../../chargeAir';
import type { Sample } from '../../types';
import { CriticalMonitor, type CriticalEvent } from './critical';
import { ambientStamp, GradeMeter, type TripConditions, type WeatherIn } from './environment';
import { boostBuilds } from './boostBuild';
import { oilWarmupMin, pullCooldownSec } from './heatTimes';
import { BOOST_BUILD_ID, METRICS, OIL_WARMUP_ID, PULL_COOLDOWN_ID, type Cov } from './metrics';
import { RegimeClassifier, REGIMES, type Regime } from './regime';
import { CHANNEL_IDS, CHANNELS, channelReader, cToF, flatReader, type ChannelDef, type ChannelId, type Dtcs } from './schema';
import { push, sd, welford, type Welford } from './welford';

/** 2: boost build time. 3: oil warm-up and coolant recovery times */
export const HEALTH_VERSION = 3;
export const GUARDRAIL = {
  hotIdlePsi: 15, idleHoldMs: 5000,
  cruiseCoolantF: 220, cruiseHoldMs: 30_000,
  /** a pull counts as heat-soaked for this long after a standstill of at least soakIdleSec */
  soakWindowMs: 60_000, soakIdleSec: 30,
  /** warm driving a trip needs before it can teach the baseline */
  minWarmSec: 120,
  /** readings a PID + regime needs in one trip */
  minReadings: { COLD_START: 5, IDLE: 5, CRUISE: 5, WOT_BOOST: 3 } as Record<Regime, number>,
};

/** what was stamped on the trip while it was being recorded */
export type TripStamp = {
  mod_tag?: string | null; fuel_station_tag?: string | null; phone_baro_hpa?: number | null;
  /** null / missing = no successful scan during this trip */
  dtc?: Dtcs | null;
};
export type GuardrailState = 'ok' | 'breach' | 'not_measured' | 'unverified' | 'not_seen';
export type Guardrail = { id: 'oil_pressure_hot_idle' | 'coolant_cruise'; state: GuardrailState; value: number | null; limit: number; sec: number; t: number | null };
export type RegimeStat = { n: number; mean: number; sd: number | null; min: number; max: number };
export type TripHealth = {
  v: number; trip_id: string | number; at: number; end_at: number;
  mod_tag: string; valid: boolean; invalid_reason: string | null;
  conditions: TripConditions;
  regime_sec: Record<Regime, number>; untagged_sec: number;
  /** per regime: the driving behind the averages (boost, rpm, speed, grade) */
  effort: Partial<Record<Regime, { boost: number; rpm: number; speed: number; grade: number | null }>>;
  start_temp_f: number | null;
  stats: Record<string, Partial<Record<Regime, RegimeStat>>>;
  guardrails: Guardrail[]; critical: CriticalEvent[]; dtc: Dtcs | null;
  /** channels that were read at least once; every other channel in the schema was null all trip */
  measured: ChannelId[];
};
export type HealthInput = {
  trip_id: string | number; source: string | null | undefined; short: boolean;
  weather?: WeatherIn | null; stamp?: TripStamp | null; mod_tag: string;
  iatLocation?: IatLocation; coolantLimitF: number;
  /** oil pressure comes from a guessed Mode 22 code until it is checked against a gauge */
  oilPressureVerified: boolean;
};

const r = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;
const median = (xs: number[]) => { if (!xs.length) return null; const v = [...xs].sort((a, b) => a - b); return v[v.length >> 1]; };

export function analyzeTripHealth(s: Sample[], o: HealthInput): TripHealth {
  const keys = new Set<string>();
  for (const x of s) for (const k in x.v) keys.add(k);
  const measured = CHANNEL_IDS.filter((id) => {
    if (id === 'g_long' || id === 'g_lat') return s.length > 0;
    if (!(CHANNELS[id] as ChannelDef).src.some((k) => keys.has(k))) return false;
    const f = channelReader(id, o.iatLocation); return s.some((x) => f(x) != null);
  });
  const read = flatReader(o.iatLocation, measured);
  const has = new Set(measured);
  const live = METRICS.filter((m) => m.from.every((id) => has.has(id))).map((m) => ({ m, src: m.from.flatMap((id) => (CHANNELS[id] as ChannelDef).src), stat: {} as Partial<Record<Regime, Welford>> }));
  const recorded = s.some((x) => x.fresh != null);

  // the car's own ambient sensor reads hot in traffic and after a stop: only trust it with air moving over it
  const moving = s.filter((x) => x.v.ambient != null && x.speed > 32).map((x) => x.v.ambient);
  const carAmbC = median(moving.length ? moving : s.filter((x) => x.v.ambient != null).map((x) => x.v.ambient));
  const stamp = ambientStamp({
    weather: o.weather ?? null, phoneBaroHpa: o.stamp?.phone_baro_hpa ?? null, carAmbientF: carAmbC == null ? null : cToF(carAmbC),
    carBaroKpa: median(s.filter((x) => x.v.baro != null).map((x) => x.v.baro)), gpsAltM: median(s.filter((x) => x.alt != null).map((x) => x.alt!)),
  });
  const cond: TripConditions = { ...stamp, ac_on_ratio: null, pre_pull_idle_sec: null, fuel_level_pct: null, fuel_end_pct: null, fuel_station_tag: o.stamp?.fuel_station_tag?.trim() || null, road_grade_pct: null };

  // one outside temperature per trip: on the real car PID 46 wandered up to 15 °C below the weather within a drive
  const amb = cond.ambient_f;
  const cls = new RegimeClassifier(), grade = new GradeMeter(), crit = new CriticalMonitor();
  const effort = new Map<Regime, { boost: Welford; rpm: Welford; speed: Welford; grade: Welford }>();
  const sec: Record<Regime, number> = { COLD_START: 0, IDLE: 0, CRUISE: 0, WOT_BOOST: 0 };
  const gradeAll = welford();
  const critical: CriticalEvent[] = [];
  let untagged = 0, acSec = 0, runSec = 0, startTemp: number | null = null;
  let stopAt: number | null = null, stopSec = 0, stopEnd = -Infinity, inPull = false;
  const oil: Guardrail = { id: 'oil_pressure_hot_idle', state: !has.has('oil_press_psi') ? 'not_measured' : !o.oilPressureVerified ? 'unverified' : 'not_seen', value: null, limit: GUARDRAIL.hotIdlePsi, sec: 0, t: null };
  const cool: Guardrail = { id: 'coolant_cruise', state: !has.has('coolant_f') ? 'not_measured' : 'not_seen', value: null, limit: GUARDRAIL.cruiseCoolantF, sec: 0, t: null };
  let oilRun: { t: number; worst: number } | null = null, coolRun: { t: number; worst: number; cruise: number } | null = null;

  for (let i = 0; i < s.length; i++) {
    const x = s[i];
    const f = read(x);
    const dt = i ? (x.t - s[i - 1].t) / 1000 : 0;
    const step = dt > 0 && dt <= 2 ? dt : 0;
    const gap = i > 0 && step === 0;
    const mph = x.speed * 0.6213712, rpm = x.rpm, boost = x.v.map != null ? x.boost / 100 : 0;
    // the first sample can still hold the last drive's readings: wait until every slow PID has been polled once
    if (x.t - s[0].t >= 8000 || i === s.length - 1) startTemp ??= f.coolant_f;
    const reg = cls.feed(x.t, { coolantF: f.coolant_f, speedMph: mph, rpm, boostBar: boost, throttlePct: x.throttle });
    const g = grade.feed(x.t, mph, x.alt);
    if (rpm >= 400) {
      runSec += step;
      if ((f.ac_on ?? 0) >= 0.5) acSec += step;
      if (reg) sec[reg] += step; else untagged += step;
    }
    if (g != null && mph > 5) push(gradeAll, g);
    if (f.fuel_level_pct != null && rpm >= 400) { cond.fuel_level_pct ??= r(f.fuel_level_pct, 1); cond.fuel_end_pct = r(f.fuel_level_pct, 1); }

    // standstill, then a pull: hot stagnant bay air, not a weak intercooler
    if (gap) { stopAt = null; inPull = false; }
    if (mph < 0.5 && rpm >= 400) stopAt ??= x.t;
    else if (stopAt != null) { stopSec = (x.t - stopAt) / 1000; stopEnd = x.t; stopAt = null; }
    const sinceStop = x.t - stopEnd;
    const soaked = stopSec >= GUARDRAIL.soakIdleSec && sinceStop < GUARDRAIL.soakWindowMs;
    const pull = x.throttle > 75 && boost > 0.05;
    if (pull && !inPull && sinceStop < GUARDRAIL.soakWindowMs) cond.pre_pull_idle_sec = Math.max(cond.pre_pull_idle_sec ?? 0, Math.round(stopSec));
    else if (pull && !inPull) cond.pre_pull_idle_sec ??= 0;
    inPull = pull;

    if (reg) {
      let e = effort.get(reg);
      if (!e) effort.set(reg, (e = { boost: welford(), rpm: welford(), speed: welford(), grade: welford() }));
      push(e.boost, boost); push(e.rpm, rpm); push(e.speed, mph); if (g != null) push(e.grade, g);
      for (const { m, src, stat } of live) {
        if (m.soak && soaked) continue;
        // slow PIDs repeat their last reading between polls: only a new reading counts
        if (recorded && x.fresh && !src.some((k) => x.fresh!.includes(k))) continue;
        const y = m.get(f, amb, cond);
        if (y == null || !Number.isFinite(y)) continue;
        push((stat[reg] ??= welford()), y);
      }
    }

    // guardrails: a stretch that holds, not one odd reading
    if (o.oilPressureVerified && f.oil_press_psi != null && reg === 'IDLE' && (f.oil_temp_f == null || f.oil_temp_f >= 180)) {
      if (oil.state === 'not_seen') oil.state = 'ok';
      if (oil.state === 'ok') oil.value = Math.min(oil.value ?? Infinity, f.oil_press_psi);
      if (f.oil_press_psi < GUARDRAIL.hotIdlePsi && !gap) {
        oilRun ??= { t: x.t, worst: f.oil_press_psi }; oilRun.worst = Math.min(oilRun.worst, f.oil_press_psi);
        const held = x.t - oilRun.t;
        if (held >= GUARDRAIL.idleHoldMs) { oil.t ??= oilRun.t; oil.value = oil.state === 'breach' ? Math.min(oil.value!, oilRun.worst) : oilRun.worst; oil.state = 'breach'; oil.sec = Math.max(oil.sec, r(held / 1000, 0)); }
      } else oilRun = null;
    } else oilRun = null;
    if (f.coolant_f != null) {
      if (reg === 'CRUISE' && cool.state === 'not_seen') cool.state = 'ok';
      if (reg === 'CRUISE' && cool.state === 'ok') cool.value = Math.max(cool.value ?? -Infinity, f.coolant_f);
      if (f.coolant_f > GUARDRAIL.cruiseCoolantF && reg !== 'IDLE' && rpm >= 400 && !gap) {
        coolRun ??= { t: x.t, worst: f.coolant_f, cruise: 0 }; coolRun.worst = Math.max(coolRun.worst, f.coolant_f); if (reg === 'CRUISE') coolRun.cruise += step * 1000;
        if (coolRun.cruise >= GUARDRAIL.cruiseHoldMs) { cool.t ??= coolRun.t; cool.value = cool.state === 'breach' ? Math.max(cool.value!, coolRun.worst) : coolRun.worst; cool.state = 'breach'; cool.sec = Math.max(cool.sec, r(coolRun.cruise / 1000, 0)); }
      } else coolRun = null;
    }
    critical.push(...crit.feed({ t: x.t, rpm, coolantF: f.coolant_f, oilTempF: f.oil_temp_f, voltage: f.battery_v, oilPsi: o.oilPressureVerified ? f.oil_press_psi : null, coolantLimitF: o.coolantLimitF }));
  }

  if (has.has('ac_on') && runSec > 0) cond.ac_on_ratio = r(acSec / runSec, 2);
  if (gradeAll.n >= 20) cond.road_grade_pct = r(gradeAll.mean, 2);
  const warm = sec.IDLE + sec.CRUISE + sec.WOT_BOOST;
  const invalid = o.source !== 'obd' ? 'not recorded through the adapter' : o.short ? 'too short' : !has.has('coolant_f') ? 'no coolant reading' : warm < GUARDRAIL.minWarmSec ? 'engine never warmed up long enough' : null;
  const out: TripHealth['stats'] = {};
  for (const { m, stat } of live) for (const reg of REGIMES) {
    const w = stat[reg];
    if (!w || w.n < GUARDRAIL.minReadings[reg]) continue;
    const q = sd(w);
    (out[m.id] ??= {})[reg] = { n: w.n, mean: r(w.mean), sd: q == null ? null : r(q), min: r(w.min), max: r(w.max) };
  }
  // timed over whole events, so one a drive is enough
  const timed = (id: string, reg: Regime, xs: number[]) => {
    const w = welford();
    for (const x of xs) push(w, x);
    if (w.n) { const q = sd(w); out[id] = { [reg]: { n: w.n, mean: r(w.mean), sd: q == null ? null : r(q), min: r(w.min), max: r(w.max) } }; }
  };
  timed(BOOST_BUILD_ID, 'WOT_BOOST', boostBuilds(s));
  const warmup = oilWarmupMin(s);
  timed(OIL_WARMUP_ID, 'COLD_START', warmup == null ? [] : [warmup]);
  timed(PULL_COOLDOWN_ID, 'WOT_BOOST', pullCooldownSec(s));
  const eff: TripHealth['effort'] = {};
  for (const reg of REGIMES) { const e = effort.get(reg); if (e) eff[reg] = { boost: r(e.boost.mean), rpm: r(e.rpm.mean, 0), speed: r(e.speed.mean, 1), grade: e.grade.n >= 20 ? r(e.grade.mean, 2) : null }; }
  for (const reg of REGIMES) sec[reg] = Math.round(sec[reg]);
  return {
    v: HEALTH_VERSION, trip_id: o.trip_id, at: s[0]?.t ?? 0, end_at: s[s.length - 1]?.t ?? 0, mod_tag: o.mod_tag, valid: invalid == null, invalid_reason: invalid,
    conditions: cond, regime_sec: sec, untagged_sec: Math.round(untagged), effort: eff, start_temp_f: startTemp == null ? null : r(startTemp, 1),
    stats: out, guardrails: [oil, cool], critical, dtc: o.stamp?.dtc ?? null, measured,
  };
}

/** The trip's value of one matching condition in one regime. */
export function covValue(t: TripHealth, reg: Regime, c: Cov): number | null {
  const e = t.effort[reg];
  switch (c) {
    case 'ambient': return t.conditions.ambient_from === 'weather' ? t.conditions.ambient_f : null;
    // offline trips still know the barometer: take off 1 kPa, a typical vapour pressure, for matching only
    case 'dryAir': return t.conditions.dry_air_kpa ?? (t.conditions.baro_mbar != null ? t.conditions.baro_mbar / 10 - 1 : null);
    case 'ac': return t.conditions.ac_on_ratio;
    case 'startTemp': return t.start_temp_f;
    case 'boost': return e?.boost ?? null;
    case 'rpm': return e?.rpm ?? null;
    case 'speed': return e?.speed ?? null;
    case 'grade': return e?.grade ?? null;
  }
}
