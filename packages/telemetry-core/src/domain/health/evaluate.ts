/**
 * "What's normal for my car", one trip at a time.
 *
 * applyTrip(state, trip) judges the trip against the baseline learned so far, then learns from it, and returns the
 * new state. The state is all that has to be kept: no trip history. Each mod_tag has its own baseline.
 *
 * What is learned is the trip average per metric + regime, so σ is the normal trip-to-trip spread (the spread of
 * single readings inside a drive is far wider and would hide every drift). Each average is matched to the trip's
 * conditions first (welford.ts expectAt); z is what is left over, in σ.
 */
import { covValue, type Guardrail, type TripHealth } from './analyze';
import { CRITICAL_LABEL, type CriticalEvent } from './critical';
import { BOOST_BUILD_ID, COV_LABEL, COV_SCALE, covsFor, METRIC_BY_ID, OIL_WARMUP_ID, PULL_COOLDOWN_ID, type Cov, type MetricDef } from './metrics';
import { REGIME_LABEL, REGIMES, type Regime } from './regime';
import { healthText, type HealthUnit } from './schema';
import { expectAt, matched, pushMatched, type MatchedStat } from './welford';

export const LEARN_TRIPS = 15;
export const RULES = {
  watchSigma: 2, watchTrips: 3, inspectSigma: 3,
  /** a bank-to-bank difference this far out is worth amber on its own, without waiting for three trips */
  imbalanceSigma: 2.5,
  /** trips a single PID + regime needs before it may alert (boost isn't used on every drive) */
  minPairTrips: 8,
  /** a jump in fuel level this big between trips = filled up */
  refillPct: 8,
  lowFuelPct: 12,
};

export type HealthLevel = 'ok' | 'watch' | 'inspect';
export type Trend = 'up' | 'down' | 'flat';
export type PairEval = {
  metric: string; regime: Regime; surface: 'WET' | 'DRY' | null;
  value: number;
  /** learned before this trip (σ never below what the sensor can resolve); null while there are fewer than 3 trips */
  mean: number | null; sd: number | null; n: number;
  /** what the baseline predicts under today's conditions, and today's value moved to average conditions */
  expected: number | null; adjusted: number | null; z: number | null; streak: number; trend: Trend;
  /** the condition that explained most of the raw difference */
  because: Cov | null;
};
export type HealthAlert = {
  id: string; level: Exclude<HealthLevel, 'ok'>; kind: 'drift' | 'imbalance' | 'guardrail' | 'dtc' | 'critical';
  title: string; metric: string | null; regime: Regime | null; unit: HealthUnit;
  value: number | null; mean: number | null; sd: number | null; expected: number | null; z: number | null; trend: Trend;
  why: string; cause: string; note: string | null;
  /** other regimes with the same finding: one problem is one alert */
  also: Regime[];
};
export type Verdict = {
  trip_id: string | number; at: number; mod_tag: string; valid: boolean; invalid_reason: string | null;
  level: HealthLevel; learning: { trips: number; of: number }; alerts: HealthAlert[]; evals: PairEval[];
};
type Pair = { s: MatchedStat; streak: number; recent: number[]; okTank: number | null };
export type TagBaseline = { trips: number; first_at: number; last_at: number; pairs: Record<string, Pair> };
export type HealthState = {
  v: number; last_at: number; last_trip: string | number | null; trips_seen: number;
  tags: Record<string, TagBaseline>;
  /** last successful code scan, for telling a new code from a known one */
  dtc: { active: string[]; pending: string[] } | null;
  tank: { id: number; end_pct: number | null };
  latest: Verdict | null;
  /** the newest drive with a timed boost build: most drives have none */
  boost_build?: { at: number; sec: number } | null;
};
export const HEALTH_STATE_VERSION = 1;
export const emptyHealthState = (): HealthState => ({ v: HEALTH_STATE_VERSION, last_at: 0, last_trip: null, trips_seen: 0, tags: {}, dtc: null, tank: { id: 0, end_pct: null }, latest: null });

export const pairKey = (metric: string, regime: Regime, surface: 'WET' | 'DRY' | null) => `${metric}|${regime}${surface ? `|${surface}` : ''}`;
/** Wet and dry are separate baselines for traction-sensitive metrics under boost. undefined = surface unknown: skip it. */
const surfaceOf = (m: MetricDef, reg: Regime, t: TripHealth): 'WET' | 'DRY' | null | undefined =>
  !m.traction || reg !== 'WOT_BOOST' ? null : t.conditions.precip == null ? undefined : t.conditions.precip === 'WET' ? 'WET' : 'DRY';

const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;
/** The car's own outside sensor can be 15 °C out, which would pass for a cooling fault or hide one. */
const airUnsure = (m: MetricDef, t: TripHealth) => !!m.overAir && t.conditions.ambient_from !== 'weather';
const learnedSd = (s: MatchedStat) => (s.n > 1 ? Math.sqrt(Math.max(0, s.m2) / (s.n - 1)) : null);
const badSide = (m: MetricDef, z: number) => m.alert === 'both' || (m.alert === 'high' && z > 0) || (m.alert === 'low' && z < 0);

function evaluatePair(m: MetricDef, reg: Regime, surface: 'WET' | 'DRY' | null, t: TripHealth, p: Pair | undefined): PairEval {
  const value = t.stats[m.id]![reg]!.mean;
  const covs = covsFor(m, reg), x = covs.map((c) => covValue(t, reg, c));
  const e = p ? expectAt(p.s, x, covs.map((c) => COV_SCALE[c]), m.floor) : null;
  const base: PairEval = { metric: m.id, regime: reg, surface, value, mean: null, sd: null, n: p?.s.n ?? 0, expected: null, adjusted: null, z: null, streak: 0, trend: 'flat', because: null };
  if (!p || !e) return base;
  const z = (value - e.expected) / e.sd;
  const side = Math.abs(z) >= RULES.watchSigma ? Math.sign(z) : 0;
  const streak = side === 0 ? 0 : Math.sign(p.streak) === side ? p.streak + side : side;
  const before = p.recent.slice(-3), avg = before.length ? before.reduce((a, b) => a + b, 0) / before.length : 0;
  // which condition moved the expectation most
  let because: Cov | null = null, most = e.sd * 0.5;
  covs.forEach((c, i) => { const d = x[i] == null ? 0 : Math.abs(e.slopes[i] * (x[i]! - p.s.x[i])); if (d > most) { most = d; because = c; } });
  return { ...base, mean: round(p.s.mean), sd: round(Math.max(learnedSd(p.s) ?? 0, m.floor)), expected: round(e.expected), adjusted: round(value - (e.expected - p.s.mean)), z: round(z, 2), streak, trend: z - avg > 0.75 ? 'up' : z - avg < -0.75 ? 'down' : 'flat', because };
}

const guardText: Record<Guardrail['id'], { title: string; unit: HealthUnit; regime: Regime; metric: string; why: (g: Guardrail) => string; cause: string }> = {
  oil_pressure_hot_idle: { title: 'Oil pressure low at hot idle', unit: 'psi', regime: 'IDLE', metric: 'oil_press_psi', why: (g) => `Below ${g.limit} psi for ${g.sec} s with hot oil. 15 to 20 psi is normal at hot idle.`, cause: 'Check the oil level now. Then thin or fuel-diluted oil, a clogged filter, or the pressure control solenoid.' },
  coolant_cruise: { title: 'Coolant too hot while cruising', unit: '°F', regime: 'CRUISE', metric: 'coolant_f', why: (g) => `Above ${g.limit}°F for ${g.sec} s of steady driving. The fans normally hold it near 213°F.`, cause: 'Low coolant, a fan not running, a sticking thermostat or debris in front of the radiator.' },
};
const critText = (c: CriticalEvent): { unit: HealthUnit; metric: string; cause: string } => c.kind === 'overheat' ? { unit: '°F', metric: 'coolant_f', cause: guardText.coolant_cruise.cause }
  : c.kind === 'oilPressure' ? { unit: 'psi', metric: 'oil_press_psi', cause: guardText.oil_pressure_hot_idle.cause }
  : { unit: 'V', metric: 'battery_v', cause: 'Alternator or belt failing, or a loose battery connection.' };

function alertsFor(t: TripHealth, evals: PairEval[], state: HealthState, tag: TagBaseline | undefined, tank: number): HealthAlert[] {
  const out: HealthAlert[] = [];
  const blank = { mean: null, sd: null, expected: null, z: null, trend: 'flat' as Trend, note: null, also: [] };
  for (const g of t.guardrails) if (g.state === 'breach') { const x = guardText[g.id]; out.push({ ...blank, id: `guard:${g.id}`, level: 'inspect', kind: 'guardrail', title: x.title, metric: x.metric, regime: x.regime, unit: x.unit, value: g.value, why: x.why(g), cause: x.cause }); }
  const seen = new Set<string>();
  for (const c of t.critical) {
    if (seen.has(c.kind)) continue; seen.add(c.kind);
    if (c.kind === 'oilPressure' && t.guardrails.some((g) => g.id === 'oil_pressure_hot_idle' && g.state === 'breach')) continue;
    if (c.kind === 'overheat' && t.guardrails.some((g) => g.id === 'coolant_cruise' && g.state === 'breach')) continue;
    const x = critText(c);
    out.push({ ...blank, id: `crit:${c.kind}`, level: 'inspect', kind: 'critical', title: CRITICAL_LABEL[c.kind], metric: x.metric, regime: null, unit: x.unit, value: round(c.value, 1), why: `Warned during the drive (limit ${healthText(c.limit, x.unit, true)}).`, cause: x.cause });
  }
  for (const [list, word] of [[t.dtc?.active ?? [], 'Active'], [t.dtc?.pending ?? [], 'Pending']] as const) for (const code of list) {
    const known = state.dtc != null && (state.dtc.active.includes(code) || state.dtc.pending.includes(code));
    out.push({ ...blank, id: `dtc:${code}`, level: 'inspect', kind: 'dtc', title: `${word} code ${code}`, metric: null, regime: null, unit: '', value: null, why: known ? 'Still present since an earlier trip.' : 'New on this trip.', cause: 'See Data > Trouble codes for the freeze frame, then look the code up in the service manual.' });
  }
  if (!t.valid || !tag || tag.trips < LEARN_TRIPS) return out; // still learning: fixed limits and codes only
  for (const e of evals) {
    const m = METRIC_BY_ID.get(e.metric)!;
    if (!m.alert || !m.regimes.includes(e.regime) || e.z == null || e.n < RULES.minPairTrips || !badSide(m, e.z)) continue;
    const a = Math.abs(e.z);
    const level = a >= RULES.inspectSigma ? 'inspect' : Math.abs(e.streak) >= RULES.watchTrips || (m.kind === 'imbalance' && a >= RULES.imbalanceSigma) ? 'watch' : null;
    if (!level) continue;
    const p = tag.pairs[pairKey(e.metric, e.regime, e.surface)];
    const notes: string[] = [];
    if (m.fuel && p?.okTank != null && p.okTank < tank) notes.push('It started after a fill-up, so it may be this tank of gas. Recheck on the next one.');
    if (m.fuel && t.conditions.fuel_end_pct != null && t.conditions.fuel_end_pct < RULES.lowFuelPct) notes.push('Fuel was low on this trip.');
    if (e.surface === 'WET') notes.push('Compared with your wet-road drives only.');
    out.push({
      id: `drift:${pairKey(e.metric, e.regime, e.surface)}`, level, kind: m.kind === 'imbalance' ? 'imbalance' : 'drift', title: m.label, metric: m.id, regime: e.regime, unit: m.unit,
      value: e.value, mean: e.mean, sd: e.sd, expected: e.expected, z: e.z, trend: e.trend,
      why: `${a.toFixed(1)}σ ${e.z > 0 ? 'above' : 'below'} what your car does in these conditions${Math.abs(e.streak) > 1 ? `, ${Math.abs(e.streak)} trips in a row` : ''}.`,
      cause: (e.z > 0 ? m.cause.high : m.cause.low) ?? 'No typical cause on file. Compare the trips before and after it began.', note: notes.join(' ') || null, also: [],
    });
  }
  const rank = (a: HealthAlert) => (a.level === 'inspect' ? 0 : 10) + (a.kind === 'drift' || a.kind === 'imbalance' ? 5 - Math.min(4, Math.abs(a.z ?? 0) / 3) : 0);
  const seenMetric = new Map<string, HealthAlert>();
  return out.sort((a, b) => rank(a) - rank(b)).filter((a) => {
    if (a.kind !== 'drift' && a.kind !== 'imbalance') return true;
    const first = seenMetric.get(a.metric!);
    if (!first) { seenMetric.set(a.metric!, a); return true; }
    if (!first.also.includes(a.regime!) && first.regime !== a.regime) first.also.push(a.regime!);
    return false;
  });
}

/** Judge one trip, then learn from it. Trips must come in time order (healthStore rebuilds when one doesn't). */
export function applyTrip(state: HealthState, t: TripHealth): { state: HealthState; verdict: Verdict } {
  const tag: TagBaseline | undefined = state.tags[t.mod_tag];
  const refilled = state.tank.end_pct != null && t.conditions.fuel_level_pct != null && t.conditions.fuel_level_pct - state.tank.end_pct >= RULES.refillPct;
  const tank = { id: state.tank.id + (refilled ? 1 : 0), end_pct: t.conditions.fuel_end_pct ?? state.tank.end_pct };
  const evals: PairEval[] = [];
  if (t.valid) for (const id of Object.keys(t.stats)) {
    const m = METRIC_BY_ID.get(id); if (!m) continue;
    for (const reg of REGIMES) {
      if (!t.stats[id]![reg]) continue;
      const surf = surfaceOf(m, reg, t); if (surf === undefined) continue;
      evals.push(evaluatePair(m, reg, surf, t, airUnsure(m, t) ? undefined : tag?.pairs[pairKey(id, reg, surf)]));
    }
  }
  const alerts = alertsFor(t, evals, state, tag, tank.id);
  const level: HealthLevel = alerts.some((a) => a.level === 'inspect') ? 'inspect' : alerts.length ? 'watch' : 'ok';

  const tags = { ...state.tags };
  if (t.valid) {
    const mature = (tag?.trips ?? 0) >= LEARN_TRIPS;
    const broken = new Set(t.guardrails.filter((g) => g.state === 'breach').map((g) => guardText[g.id].metric));
    const pairs: Record<string, Pair> = { ...(tag?.pairs ?? {}) };
    for (const e of evals) {
      const m = METRIC_BY_ID.get(e.metric)!, key = pairKey(e.metric, e.regime, e.surface), covs = covsFor(m, e.regime);
      if (airUnsure(m, t)) continue;
      const p = pairs[key] ?? { s: matched(covs.length), streak: 0, recent: [], okTank: null };
      // once learned, a trip that looks wrong must not teach the baseline that wrong is normal
      const off = e.z != null && e.n >= RULES.minPairTrips && (Math.abs(e.z) >= RULES.inspectSigma || Math.abs(e.streak) >= RULES.watchTrips);
      const skip = (mature && off) || m.from.some((id) => broken.has(id));
      pairs[key] = {
        s: skip ? p.s : pushMatched(p.s, e.value, covs.map((c) => covValue(t, e.regime, c))),
        streak: e.streak, recent: e.z == null ? p.recent : [...p.recent, e.z].slice(-5),
        okTank: e.z == null || Math.abs(e.z) < RULES.watchSigma ? tank.id : p.okTank,
      };
    }
    tags[t.mod_tag] = { trips: (tag?.trips ?? 0) + 1, first_at: tag?.first_at ?? t.at, last_at: t.at, pairs };
  }
  const verdict: Verdict = { trip_id: t.trip_id, at: t.at, mod_tag: t.mod_tag, valid: t.valid, invalid_reason: t.invalid_reason, level, learning: { trips: Math.min(LEARN_TRIPS, tags[t.mod_tag]?.trips ?? 0), of: LEARN_TRIPS }, alerts, evals };
  // a too-short errand says nothing about the engine: it must not turn a standing alert green, unless it found something itself
  const latest = t.valid || alerts.length || !state.latest ? verdict : state.latest;
  const build = t.valid ? t.stats[BOOST_BUILD_ID]?.WOT_BOOST : undefined;
  return { verdict, state: { v: HEALTH_STATE_VERSION, last_at: t.at, last_trip: t.trip_id, trips_seen: state.trips_seen + 1, tags, dtc: t.dtc ?? state.dtc, tank, latest, boost_build: build ? { at: t.at, sec: build.mean } : state.boost_build ?? null } };
}

/** Fold a whole history in time order (Studio, rebuilds, tests). */
export function replayHealth(trips: TripHealth[]): { state: HealthState; verdicts: Verdict[] } {
  let state = emptyHealthState(); const verdicts: Verdict[] = [];
  for (const t of [...trips].sort((a, b) => a.at - b.at)) { const r = applyTrip(state, t); state = r.state; verdicts.push(r.verdict); }
  return { state, verdicts };
}

export type TagDelta = { metric: string; label: string; unit: HealthUnit; regime: Regime; surface: 'WET' | 'DRY' | null; before: number; after: number; delta: number; sigma: number; n: [number, number] };
/** Before vs after a mod, both moved to the same conditions (halfway between the two sets of drives). */
export function compareTags(before: TagBaseline, after: TagBaseline, minTrips = 3): TagDelta[] {
  const out: TagDelta[] = [];
  for (const key of Object.keys(before.pairs)) {
    const a = before.pairs[key].s, b = after.pairs[key]?.s;
    if (!b || a.n < minTrips || b.n < minTrips) continue;
    const [metric, regime, surface] = key.split('|') as [string, Regime, 'WET' | 'DRY' | undefined];
    const m = METRIC_BY_ID.get(metric); if (!m) continue;
    const covs = covsFor(m, regime), scale = covs.map((c) => COV_SCALE[c]);
    const mid = covs.map((_, i) => (a.known[i] && b.known[i] ? (a.x[i] + b.x[i]) / 2 : null));
    const ea = expectAt(a, mid, scale, m.floor)!, eb = expectAt(b, mid, scale, m.floor)!;
    // uncertainty of the two averages, not of single trips
    const se = Math.sqrt(ea.sd ** 2 / a.n + eb.sd ** 2 / b.n);
    out.push({ metric, label: m.label, unit: m.unit, regime, surface: surface ?? null, before: round(ea.expected), after: round(eb.expected), delta: round(eb.expected - ea.expected), sigma: round((eb.expected - ea.expected) / se, 1), n: [a.n, b.n] });
  }
  return out.sort((x, y) => Math.abs(y.sigma) - Math.abs(x.sigma));
}

/** The tag a trip belongs to: the newest of "you typed a tag" and "you logged a mod", else Stock. */
export const STOCK_TAG = 'Stock';
export function resolveModTag(at: number, typed: { tag: string; at: number }[], mods: { at: number; title: string; kind: string }[]): string {
  const c = [...typed.map((x) => ({ at: x.at, tag: x.tag.trim() })), ...mods.filter((m) => m.kind === 'mod').map((m) => ({ at: m.at, tag: `Post-${m.title.trim()}` }))].filter((x) => x.at <= at && x.tag);
  return c.sort((a, b) => b.at - a.at)[0]?.tag ?? STOCK_TAG;
}

/** Wording both apps share. */
export const learningText = (v: { trips: number; of: number }) => (v.trips >= v.of ? 'Baseline learned' : `Learning baseline: ${v.trips} / ${v.of} trips`);
export const pairLabel = (e: { metric: string; regime: Regime; surface: string | null }) => `${METRIC_BY_ID.get(e.metric)?.label ?? e.metric} · ${REGIME_LABEL[e.regime]}${e.surface ? ` · ${e.surface.toLowerCase()}` : ''}`;
export const becauseText = (c: Cov | null) => (c ? `adjusted for ${COV_LABEL[c]}` : null);
/** The lines a debrief shows: oil pressure has none until the car reports it. */
export const shownGuardrails = (g: Guardrail[]) => g.filter((x) => !(x.id === 'oil_pressure_hot_idle' && x.state === 'not_measured'));
export const guardrailName = (id: Guardrail['id']) => (id === 'coolant_cruise' ? 'Coolant under 220°F cruising' : 'Oil pressure 15+ psi at hot idle');
/** The drive's warm-up and cool-down times; a drive that didn't show one has no line for it. */
export function heatLines(t: TripHealth): { id: string; label: string; text: string }[] {
  return ([[OIL_WARMUP_ID, 'COLD_START'], [PULL_COOLDOWN_ID, 'WOT_BOOST']] as const).flatMap(([id, reg]) => {
    const x = t.stats[id]?.[reg], m = METRIC_BY_ID.get(id)!;
    return x ? [{ id, label: m.label, text: healthText(x.mean, m.unit, true) }] : [];
  });
}
/** A metric's value in the user's units: differences get a sign and no 32° offset. */
export function metricText(metric: string | null, unit: HealthUnit, v: number | null | undefined, imperial: boolean): string {
  const kind = metric ? METRIC_BY_ID.get(metric)?.kind : 'raw';
  return healthText(v, unit, imperial, kind === 'imbalance' || (kind === 'delta' && unit !== '%'), kind === 'imbalance' || (kind === 'delta' && unit !== '%'));
}
export const sigmaText = (unit: HealthUnit, sd: number | null | undefined, imperial: boolean) => healthText(sd, unit, imperial, true);
export const LEVEL_LABEL: Record<HealthLevel, string> = { ok: 'Normal', watch: 'Watch', inspect: 'Inspect' };
export const TREND_ARROW: Record<Trend, string> = { up: '↗', down: '↘', flat: '→' };
export const GUARD_STATE: Record<Guardrail['state'], string> = { ok: 'OK', breach: 'Over the limit', not_measured: 'Not measured on this car', unverified: 'Not used until checked against a gauge', not_seen: 'Not reached on this trip' };
export const alertRegimes = (a: HealthAlert) => (a.regime ? [a.regime, ...a.also].map((r) => REGIME_LABEL[r]).join(', ') : '');
/** "2 to inspect, 1 to watch" */
export function levelCounts(alerts: HealthAlert[]): string {
  const n = (l: HealthLevel) => alerts.filter((a) => a.level === l).length, p = [];
  if (n('inspect')) p.push(`${n('inspect')} to inspect`); if (n('watch')) p.push(`${n('watch')} to watch`);
  return p.join(', ') || 'No active alerts';
}
