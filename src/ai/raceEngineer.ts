/**
 * AI Race Engineer.
 *
 *  1. Post-drive debrief: structured TripSummary → 3–4 sentence coaching note, cached in trips.ai_debrief.
 *  2. Longitudinal drift: 30-day rolling baselines across trips + the mods/fuel log.
 *  3. "Ask Your Z": natural-language questions answered with local, read-only tools.
 *  4. Mode 22 hex decoder: correlate raw DID bytes with known PIDs on the phone, then (optionally)
 *     ask the model to name the signals and pick feature slots.
 *  5. Short spoken recap text for the voice engineer.
 *
 * Every feature works on-device first (rules / statistics). The cloud model (Gemini with a free
 * AI Studio key, or Claude with an Anthropic key, see llm.ts) is used only when Settings.ai === 'cloud'
 * and the chosen provider has a key, and only trip statistics are sent: no GPS route, no coordinates.
 * "Ask Your Z" works with any provider: the trip, its debrief, moments and trends go in the context;
 * Claude additionally gets read-only database tools.
 */
import { ToolImpl } from './claude';
import { cloudReady, llmChat, llmComplete, llmCompleteJson, PROVIDER_LABEL, provider } from './llm';
import { computeTrends, measuredOnly, Trends, trustedG, trustedMoments } from '../../packages/telemetry-core/src/trends';
import { askAllSystem, askFleet, comparable, fleetPrompt, fleetSections, type FleetTrip, localStamp } from '../../packages/telemetry-core/src/askAll';
import { coachMoments, momentLines, type DriveMoments } from '../../packages/telemetry-core/src/moments';
import { roadLines } from '../../packages/telemetry-core/src/roads';
import { askSystem, contextBlock, promptForChatApp, stripGps } from '../../packages/telemetry-core/src/askZ';
import { canCoachRevMatch, revMatchRule, scrubRevMatch, withoutShiftGrades } from '../../packages/telemetry-core/src/domain/driver/revMatch';
import type { RevMatchBy } from '../../packages/telemetry-core/src/domain/driver/shifts';
import type { ChatTurn } from '../../packages/telemetry-core/src/llm';
import { EngineerInsight, getDebrief, getInsights, getSamples, getTripEvents, listDynoRuns, listMods, ModEntry, Moment, selectRows, setDebrief, setInsights, TripSummary } from '../db/trips';
import { upshiftsByTrip, withRevMatch } from '../telemetry/driverDna';
import { roadsOf } from '../telemetry/sameRoad';
import { settings } from '../telemetry/settings';
import { LOG_SLOTS, SLOTS } from '../telemetry/derived';
import { spoolDrift, SpoolRamp } from '../telemetry/virtualDyno';

const r1 = (x: number | null | undefined) => (x == null ? null : Math.round(x * 10) / 10);
const DAY = 86400000;

// =================================================================== 1. debrief

/** What the model sees for one trip. Metric units, no location data. */
export type DebriefInput = {
  /** TripDebriefMerger payload: session type, engine metrics, wrist/phone shift kinematics, HR vs G/boost, bookmark snapshots */
  unified?: import('./debriefMerger').UnifiedDebrief | null;
  mode: string; minutes: number; km: number; pushScore: number;
  shiftScores: { total: number; clutchSlips: number;
    /** only when the driver, not the car, matched the revs (Driver DNA) */
    grades?: { smooth: number; ok: number; rough: number; worst: { from: number; to: number; mismatchPct: number }[] } };
  corners: { count: number; best: { n: number; dir: string; apexKmh: number; apexG: number }[]; slowestExitKmh: number | null };
  /** null = the car answers no knock code, so nothing was measured */
  knockEvents: number | null; maxKnockDeg: number | null;
  pulls: { gear: number; peakWhp: number; peakTq: number; rpmFrom: number; rpmTo: number; quality: number }[];
  boostRetentionMs: { shift: string; ms: number }[];
  thermal: { maxOilC: number | null; maxCoolantC: number | null; maxCatC: number | null; airSource: 'charge' | 'intake' | 'unknown'; heatSoakSec: number; minIcEffPct: number | null; ambientC: number | null };
  smoothness: { pctWot: number; pctBoost: number; maxBrakeG: number; maxLatG: number };
  runs: { kind: string; seconds: number }[];
  densityAltFt: number | null;
  hr: { max: number; avg: number } | null;
  weather: { tempC: number; humidityPct: number; surface: string; windKmh: number; densityAltFt: number } | null;
  grip: { lowGrip: boolean; reason: string | null } | null;
  vsRecent?: { avgPushScore: number; avgRoughShifts?: number; trips: number };
  /** v0.10: this drive vs the median of up to 10 recent comparable drives (telemetry-core/trends) */
  trends?: { trips: number; changes: string[]; metrics: { key: string; current: number | null; typical: number | null; verdict: string }[] };
};

/** Measured knock events; null when the car answers no knock code (a guess from ignition timing is not knock). */
const knockCount = (t: TripSummary) => (t.health?.knockMeasured === false ? null : t.health?.knockEvents ?? 0);

export function buildDebriefInput(t: TripSummary, recent: TripSummary[] = []): DebriefInput {
  const sh = t.shifts ?? [];
  const peer = recent.filter((x) => x.id !== t.id && !x.short).slice(0, 10);
  const graded = canCoachRevMatch(t.revMatchBy), gradedPeers = graded ? peer.filter((x) => canCoachRevMatch(x.revMatchBy)) : [];
  return {
    mode: t.mode, minutes: Math.round(((t.endedAt ?? t.startedAt) - t.startedAt) / 60000), km: r1(t.distanceKm)!, pushScore: t.hardScore,
    shiftScores: {
      total: sh.length, clutchSlips: sh.filter((s) => s.slip).length,
      ...(graded ? { grades: {
        smooth: sh.filter((s) => s.quality === 'smooth').length, ok: sh.filter((s) => s.quality === 'ok').length, rough: sh.filter((s) => s.quality === 'rough').length,
        worst: [...sh].sort((a, b) => b.mismatchPct - a.mismatchPct).slice(0, 3).map((s) => ({ from: s.from, to: s.to, mismatchPct: s.mismatchPct })),
      } } : {}),
    },
    corners: {
      count: t.corners?.length ?? 0,
      best: [...(t.corners ?? [])].sort((a, b) => b.apexG - a.apexG).slice(0, 3).map((c) => ({ n: c.n, dir: c.dir, apexKmh: Math.round(c.apexKmh), apexG: r1(c.apexG)! })),
      slowestExitKmh: t.corners?.length ? Math.round(Math.min(...t.corners.map((c) => c.exitKmh))) : null,
    },
    knockEvents: knockCount(t), maxKnockDeg: knockCount(t) == null ? null : r1(t.health?.maxKnock) ?? 0,
    pulls: (t.pulls ?? []).map((p) => ({ gear: p.gear, peakWhp: p.peakWhp, peakTq: p.peakTq, rpmFrom: p.rpmFrom, rpmTo: p.rpmTo, quality: p.quality })),
    boostRetentionMs: (t.boostRetention ?? []).map((b) => ({ shift: `${b.from}→${b.to}`, ms: b.ms })),
    thermal: {
      maxOilC: r1(t.maxOil), maxCoolantC: r1(t.maxCoolant), maxCatC: r1(t.maxCat), airSource: t.airSource ?? 'unknown', heatSoakSec: t.health?.heatSoakSec ?? 0,
      minIcEffPct: t.health?.minIcEff != null ? Math.round(t.health.minIcEff) : null, ambientC: r1(t.ambientC),
    },
    smoothness: { pctWot: Math.round(t.pctWot), pctBoost: Math.round(t.pctBoost), maxBrakeG: r1(t.maxBrakeG)!, maxLatG: r1(t.maxLatG)! },
    runs: t.runs.map((r) => ({ kind: r.kind, seconds: Math.round(r.seconds * 100) / 100 })),
    densityAltFt: t.densityAltFt ?? null,
    hr: t.hrMax != null && t.hrAvg != null ? { max: t.hrMax, avg: t.hrAvg } : null,
    weather: t.weather ? { tempC: r1(t.weather.tempC)!, humidityPct: Math.round(t.weather.humidityPct), surface: t.weather.surface, windKmh: Math.round(t.weather.windKmh), densityAltFt: Math.round(t.weather.densityAltFt) } : null,
    grip: t.grip ?? null,
    unified: t.merged ?? null,
    vsRecent: peer.length ? {
      trips: peer.length,
      avgPushScore: Math.round(peer.reduce((a, x) => a + x.hardScore, 0) / peer.length),
      ...(gradedPeers.length ? { avgRoughShifts: r1(gradedPeers.reduce((a, x) => a + (x.shifts?.filter((s) => s.quality === 'rough').length ?? 0), 0) / gradedPeers.length)! } : {}),
    } : undefined,
    trends: trendsFor(t, recent),
  };
}

function trendsFor(t: TripSummary, recent: TripSummary[]): DebriefInput['trends'] {
  const tr = computeTrends(t, recent);
  if (!tr.trips) return undefined;
  return { trips: tr.trips, changes: tr.lines, metrics: tr.metrics.filter((m) => m.current != null).map((m) => ({ key: m.key, current: m.current, typical: m.baseline, verdict: m.verdict })) };
}

export const DEBRIEF_SYSTEM = `You are the race engineer for a 2025 Nissan Z Performance (RZ34, 6-speed manual, VR30DDTT 3.0 twin-turbo V6). After each drive you get a JSON summary from the car's telemetry app.
Write a debrief of 3 to 5 sentences, plain text, no lists, no headings. Cover, in order of what matters most on this drive: shifts (clutch slip and boost recovery; smoothness and rev-match only when shiftScores.grades is present), cornering (apex speed, exit), and thermal management (oil, charge-air heat soak, knock). Give one concrete thing to do differently next time.
Use the driver's units: ${'{UNITS}'}. Speak to the driver as "you". Don't invent numbers that are not in the JSON. If a section has no data, skip it. Treat knock events and heat soak as safety items and mention them first when present. "unified" merges every source: if sessionType is STANDALONE_SENSOR or WATCH_SOLO there is no engine data, so talk about G, shifts (estimated), launches and heart rate instead; mention wrist shift smoothness, shifter-rest warnings, right-hand time on the shifter vs the wheel (handTime) and heart-rate peaks against peak G or boost when present.
Use the weather: on a hot or humid day charge-air temperature climbs faster, so judge heat soak against ambient; thermal.maxCatC is charge air only when thermal.airSource is "charge", otherwise call it intake air and don't draw heat-soak conclusions from it; if grip.lowGrip is true (wet, damp or cold pavement), lower cornering G is the road, not timid driving, so do not criticise it.
"trends" compares this drive with the median of the owner's recent drives (post-shift boost recovery, charge-air rise per pull, heat soak, boost taper, knock, rough shifts, Push Score). Spend one sentence on it: name the clearest improvement and any regression (a knock or heat-soak regression first). If trends is missing, this is one of the first drives: skip it.`;

export function buildDebriefPrompt(input: DebriefInput, by?: RevMatchBy) {
  const units = settings().units === 'imperial' ? 'mph, °F, lb-ft, psi (convert from the metric JSON)' : 'km/h, °C, Nm, kPa';
  return { system: [DEBRIEF_SYSTEM.replace('{UNITS}', units), revMatchRule(by)].filter(Boolean).join('\n'), user: `Trip summary JSON:\n${JSON.stringify(input)}` };
}

/** On-device debrief: deterministic, always available. */
export function rulesDebrief(i: DebriefInput): string {
  const imp = settings().units === 'imperial';
  const T = (c: number) => (imp ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`);
  const out: string[] = [];
  if (i.knockEvents) out.push(`Knock Guard caught ${i.knockEvents} timing pull${i.knockEvents > 1 ? 's' : ''} (worst ${i.maxKnockDeg}°), so check your fuel and give the car a cool-down before pushing again.`);
  else if (i.thermal.heatSoakSec > 30) out.push(`Charge air sat above the heat-soak line for ${Math.round(i.thermal.heatSoakSec)} s${i.thermal.maxCatC != null ? `, peaking at ${T(i.thermal.maxCatC)}` : ''}; space your pulls out with a minute of cruising.`);
  const s = i.shiftScores;
  if (s.total && !s.grades) {
    if (s.clutchSlips) out.push(`${s.clutchSlips} of your ${s.total} shifts showed clutch slip.`);
  } else if (s.total && s.grades) {
    const pct = Math.round((s.grades.smooth / s.total) * 100);
    const w = s.grades.worst[0];
    out.push(`${pct}% of your ${s.total} shifts were smooth${s.grades.rough ? `, with ${s.grades.rough} rough` : ''}${w && w.mismatchPct > 8 ? `; the ${w.from}→${w.to} was ${Math.round(w.mismatchPct)}% off the rev-match target` : ''}${s.clutchSlips ? ` and ${s.clutchSlips} showed clutch slip` : ''}.`);
  }
  if (i.corners.count) {
    const b = i.corners.best[0];
    out.push(`You took ${i.corners.count} corners, best grip at bend ${b.n} (${b.apexG.toFixed(2)} g at ${imp ? Math.round(b.apexKmh / 1.609) + ' mph' : b.apexKmh + ' km/h'}).`);
  }
  if (i.pulls.length) {
    const p = i.pulls.reduce((a, b) => (b.peakWhp > a.peakWhp ? b : a));
    out.push(`Best clean pull was in ${p.gear}rd/${p.gear}th gear at about ${p.peakWhp} whp.`.replace(`${p.gear}rd/${p.gear}th`, p.gear === 3 ? '3rd' : '4th'));
  }
  const ch = i.trends?.changes ?? [];
  const trendLine = ch.find((c) => /worse/.test(c)) ?? ch.find((c) => /improved/.test(c));
  if (trendLine) out.push(`Compared with your recent drives: ${trendLine.charAt(0).toLowerCase()}${trendLine.slice(1)}`);
  if (i.grip?.lowGrip && out.length < 4) out.push(`Grip was limited (${i.grip.reason}), so lower cornering G on this drive is expected.`);
  if (out.length < 4) {
    const tip = (s.grades?.rough ?? 0) > 1 ? 'Next time, blip a little earlier on downshifts so the revs are up before the clutch bites.'
      : i.corners.count && i.corners.slowestExitKmh != null ? 'Next time, focus on getting back to throttle earlier on corner exit.'
      : i.thermal.maxOilC != null && i.thermal.maxOilC < 80 ? 'The oil never fully warmed up, so keep the revs moderate on short drives like this.'
      : 'Nice, steady drive.';
    out.push(tip);
  }
  return out.slice(0, 5).join(' ');
}

// ------------------------------------------------------------------- insights ("Show me this moment")

const CAT_ORDER: EngineerInsight['category'][] = ['bookmark', 'knock', 'thermal', 'shift', 'boost', 'corner'];

function atDist(m: Moment) {
  const imp = settings().units === 'imperial';
  return imp ? `mile ${(m.distKm / 1.609).toFixed(1)}` : `km ${m.distKm.toFixed(1)}`;
}
const toInsight = (m: Moment, summary: string): EngineerInsight => ({
  id: `ins-${m.id}`, category: m.category, summary, startTimeMs: m.startTimeMs, endTimeMs: m.endTimeMs, focusChannels: m.focusChannels, momentId: m.id,
});

/** The trip's moments as an AI text may use them: no rev-match grades unless the driver did the matching. */
const aiMoments = (t: TripSummary): Moment[] => (canCoachRevMatch(t.revMatchBy) ? t : withoutShiftGrades(t)).moments ?? [];

/** On-device insights: the most telling moment in each category, phrased with where it happened. */
export function rulesInsights(t: TripSummary): EngineerInsight[] {
  const graded = canCoachRevMatch(t.revMatchBy);
  const ms = aiMoments(t);
  const imp = settings().units === 'imperial';
  const sp = (kmh: number) => (imp ? `${Math.round(kmh / 1.609)} mph` : `${Math.round(kmh)} km/h`);
  const out: EngineerInsight[] = [];
  for (const bm of ms.filter((m) => m.category === 'bookmark').slice(0, 2)) {
    out.push(toInsight(bm, `You flagged this at ${atDist(bm)}: ${bm.label.replace('Driver bookmark: ', '')}.`));
  }
  const knock = ms.filter((m) => m.category === 'knock').sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0];
  if (knock) out.push(toInsight(knock, `Knock Guard saw ${knock.value?.toFixed(1)}° of timing pulled at ${atDist(knock)}. Look at charge-air temp and boost here.`));
  const soak = ms.find((m) => m.id === 'soak-1');
  if (soak) out.push(toInsight(soak, `Longest heat-soak stretch: ${Math.round((soak.value ?? 0) / 1000)} s above the line, starting at ${atDist(soak)}.`));
  const shift = ms.filter((m) => m.category === 'shift').sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0];
  if (shift) {
    const sh = t.shifts?.[Number(shift.id.split('-')[1])];
    out.push(toInsight(shift, sh && !graded ? `Your ${sh.from}→${sh.to} at ${atDist(shift)} showed clutch slip.` : sh ? `Your ${sh.from}→${sh.to} at ${atDist(shift)} was ${Math.round(sh.mismatchPct)}% off the rev-match target${sh.slip ? ', with clutch slip' : ''}.` : shift.label));
  }
  const br = ms.filter((m) => m.id.startsWith('br-')).sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0];
  if (br) { const b = t.boostRetention?.[Number(br.id.split('-')[1])]; if (b) out.push(toInsight(br, `Your ${b.from}→${b.to} upshift at ${atDist(br)} took ${b.ms} ms to recover full boost.`)); }
  const corners = ms.filter((m) => m.id.startsWith('corner-'));
  if (corners.length) {
    const best = corners.reduce((a, b) => ((b.value ?? 0) > (a.value ?? 0) ? b : a));
    const c = t.corners?.find((x) => `corner-${x.n}` === best.id);
    if (c) out.push(toInsight(best, `Best grip at bend ${c.n} (${atDist(best)}): ${c.apexG.toFixed(2)} g at ${sp(c.apexKmh)}, out at ${sp(c.exitKmh)}.${t.grip?.lowGrip ? ` (${t.grip.reason})` : ''}`));
  }
  return out.sort((a, b) => CAT_ORDER.indexOf(a.category) - CAT_ORDER.indexOf(b.category)).slice(0, 5);
}

const INSIGHT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['debrief', 'insights'],
  properties: {
    debrief: { type: 'string' },
    insights: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['momentId', 'summary'],
      properties: { momentId: { type: 'string' }, summary: { type: 'string' } } } },
  },
};

const INSIGHT_SYSTEM_EXTRA = `
Also return up to 5 insights. Each insight is one sentence about ONE moment from the moments list, cited by its momentId. Say where it happened using the moment's distance (e.g. "at mile 4.2" or "at km 6.8" in the driver's units). Only use numbers from that moment's label or the trip JSON. Order by importance: knock and heat first. Moments with category "bookmark" are spots the driver flagged from the watch because something felt worth reviewing: always include one insight for each bookmark (up to 2), saying what the data shows there.
Return JSON: { "debrief": "<the 3-4 sentence debrief>", "insights": [{ "momentId": "...", "summary": "..." }] }.`;

/**
 * Get (cached) or generate the debrief paragraph and the insight cards for a trip.
 * Cloud: one Claude call returns both; times always come from the trip's own moments.
 * Fallback: on-device rules.
 */
export async function debriefTrip(trip: TripSummary, trips: TripSummary[] = [], force = false): Promise<{ text: string; insights: EngineerInsight[]; model: string; error?: string }> {
  const [t, recent] = await withRevMatch(trip, trips);
  const graded = canCoachRevMatch(t.revMatchBy);
  // the model was told not to grade rev-matching; this also covers debriefs saved before that rule
  const fair = (text: string) => (graded ? text : scrubRevMatch(text));
  if (!force) {
    const [c, ins] = await Promise.all([getDebrief(t.id), getInsights(t.id)]);
    // on-device debriefs are rebuilt when old wording had to go; a cloud one keeps its other sentences (no new request)
    if (c && fair(c.text) !== c.text && c.model === 'rules') return { ...c, text: rulesDebrief(buildDebriefInput(t, recent)), insights: rulesInsights(t) };
    if (c) return { ...c, text: fair(c.text), insights: ins ? ins.insights.map((x) => ({ ...x, summary: fair(x.summary) })).filter((x) => x.summary) : rulesInsights(t) };
  }
  const input = buildDebriefInput(t, recent);
  let text: string, insights: EngineerInsight[], model = 'rules', error: string | undefined;
  if (await cloudReady()) {
    try {
      const p = buildDebriefPrompt(input, t.revMatchBy);
      const usable = aiMoments(t);
      const moments = usable.map((m) => ({ id: m.id, category: m.category, label: m.label, distKm: m.distKm }));
      const { value: r, model: used } = await llmCompleteJson<{ debrief: string; insights: { momentId: string; summary: string }[] }>(
        p.system + INSIGHT_SYSTEM_EXTRA, `${p.user}\nMoments:\n${JSON.stringify(moments)}`, INSIGHT_SCHEMA, 'low');
      const byId = new Map(usable.map((m) => [m.id, m]));
      text = fair(r.debrief.trim()) || rulesDebrief(input);
      insights = r.insights.filter((x) => byId.has(x.momentId)).slice(0, 5).map((x) => toInsight(byId.get(x.momentId)!, fair(x.summary.trim()))).filter((x) => x.summary);
      model = used;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      text = rulesDebrief(input); insights = rulesInsights(t);
    }
  } else { text = rulesDebrief(input); insights = rulesInsights(t); }
  if (settings().ai !== 'off') { await setDebrief(t.id, text, model); await setInsights(t.id, insights, model); }
  return { text, insights, model, error };
}

/** 10-second spoken recap at the end of a drive (voice engineer). */
export function spokenRecap(i: DebriefInput): string {
  const imp = settings().units === 'imperial';
  const parts = [`Drive done. ${imp ? Math.round(i.km / 1.609) + ' miles' : Math.round(i.km) + ' kilometres'}, push score ${i.pushScore}.`];
  if (i.shiftScores.grades) parts.push(`${i.shiftScores.grades.smooth} of ${i.shiftScores.total} shifts smooth.`);
  if (i.knockEvents) parts.push(`${i.knockEvents} knock events. Check fuel.`);
  else if (i.thermal.heatSoakSec > 30) parts.push('Some heat soak. Idle a minute before shutting down.');
  return parts.join(' ');
}

// =================================================================== 2. longitudinal drift

export type DriftFlag = {
  kind: 'octane' | 'spool' | 'clutch' | 'battery' | 'trims';
  severity: 'info' | 'watch' | 'act';
  title: string;
  detail: string;
};

const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
/** Least-squares slope per day. */
function slopePerDay(pts: [number, number][]) {
  if (pts.length < 4) return 0;
  const xs = pts.map((p) => p[0] / DAY), ys = pts.map((p) => p[1]);
  const mx = avg(xs), my = avg(ys);
  const den = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  return den ? xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / den : 0;
}

/**
 * Compares the last 7 days with a 30-day baseline (and the trend across it).
 * Octane sensitivity groups knock rate by the most recent fuel entry before each trip.
 */
export function analyzeDrift(trips: TripSummary[], mods: ModEntry[], now = Date.now()): DriftFlag[] {
  const flags: DriftFlag[] = [];
  const win = trips.filter((t) => !t.short && t.startedAt > now - 30 * DAY).sort((a, b) => a.startedAt - b.startedAt);
  if (win.length < 4) return flags;
  const recent = win.filter((t) => t.startedAt > now - 7 * DAY);

  // Fuel / octane sensitivity: knock events per boosted minute, by fuel
  const fuels = mods.filter((m) => m.kind === 'fuel' && m.octane).sort((a, b) => a.at - b.at);
  if (fuels.length) {
    const byFuel = new Map<string, { k: number; min: number; n: number }>();
    for (const t of win) {
      const knocks = knockCount(t);
      if (knocks == null) continue; // not measured says nothing about the fuel
      const f = [...fuels].reverse().find((m) => m.at <= t.startedAt);
      if (!f?.octane) continue;
      const boostMin = (((t.endedAt ?? t.startedAt) - t.startedAt) / 60000) * (t.pctBoost / 100);
      const e = byFuel.get(f.octane) ?? { k: 0, min: 0, n: 0 };
      e.k += knocks; e.min += boostMin; e.n++;
      byFuel.set(f.octane, e);
    }
    const rates = [...byFuel.entries()].filter(([, e]) => e.min > 3).map(([fuel, e]) => ({ fuel, rate: e.k / e.min, n: e.n }));
    if (rates.length >= 2) {
      rates.sort((a, b) => b.rate - a.rate);
      const [worst, best] = [rates[0], rates[rates.length - 1]];
      if (worst.rate > 0.2 && worst.rate > best.rate * 2) {
        flags.push({ kind: 'octane', severity: worst.rate > 0.6 ? 'act' : 'watch', title: `More knock on ${worst.fuel}`,
          detail: `${worst.rate.toFixed(2)} knock events per boosted minute on ${worst.fuel} vs ${best.rate.toFixed(2)} on ${best.fuel} (${worst.n} and ${best.n} trips).` });
      }
    }
  }

  // Spool / wastegate drift: this week's ramp vs the 30-day baseline at similar ambient
  const ramps = win.map((t) => t.spool).filter((s): s is SpoolRamp => !!s);
  const recentRamps = recent.map((t) => t.spool).filter((s): s is SpoolRamp => !!s);
  if (recentRamps.length && ramps.length >= 4) {
    const last = recentRamps[recentRamps.length - 1];
    const d = spoolDrift(last, ramps.filter((r) => r !== last));
    if (d && (d.pctSlower >= 12 || (d.spoolRpmDelta ?? 0) >= 250)) {
      flags.push({ kind: 'spool', severity: d.pctSlower >= 20 ? 'act' : 'watch', title: 'Boost is building slower',
        detail: `Low-rpm boost ramp is ${d.pctSlower}% slower than your ${d.baselineN}-trip baseline${d.spoolRpmDelta != null ? `, reaching 100 kPa ${d.spoolRpmDelta} rpm later` : ''}. Worth checking for boost leaks or wastegate actuator play.` });
    }
  }

  // Clutch engagement: average unlocked time on upshifts, trend over 30 days
  const clutch: [number, number][] = win.flatMap((t) => {
    const ups = (t.shifts ?? []).filter((s) => s.to > s.from && s.ms != null && s.ms < 3000);
    return ups.length >= 3 ? [[t.startedAt, avg(ups.map((s) => s.ms as number))] as [number, number]] : [];
  });
  if (clutch.length >= 5) {
    const perDay = slopePerDay(clutch);
    const base = avg(clutch.map((c) => c[1]));
    if (perDay * 30 > base * 0.15) {
      flags.push({ kind: 'clutch', severity: 'watch', title: 'Upshifts are taking longer',
        detail: `Clutch-in to lock-up time is rising about ${Math.round(perDay * 30)} ms per month (average ${Math.round(base)} ms). That can be technique, or the clutch starting to slip.` });
    }
  }

  // Cold-crank battery dip
  const crank: [number, number][] = win.filter((t) => t.crankMinV != null).map((t) => [t.startedAt, t.crankMinV as number]);
  if (crank.length >= 5) {
    const recentMin = avg(crank.slice(-3).map((c) => c[1]));
    const base = avg(crank.map((c) => c[1]));
    if (recentMin < 9.6 || base - recentMin > 0.5) {
      flags.push({ kind: 'battery', severity: recentMin < 9.0 ? 'act' : 'watch', title: 'Battery dips more when cranking',
        detail: `Lowest cranking voltage averaged ${recentMin.toFixed(1)} V on the last 3 starts vs ${base.toFixed(1)} V over 30 days. A load test at the next service is cheap insurance.` });
    }
  }
  return flags;
}

/** Optional cloud wording for drift flags (the numbers come from analyzeDrift, never from the model). */
export async function explainDrift(flags: DriftFlag[]): Promise<string | null> {
  if (!flags.length || !(await cloudReady())) return null;
  return llmComplete(
    'You are the race engineer for a 2025 Nissan Z (VR30DDTT, 6MT). Explain these telemetry trend flags to the owner in 2 to 4 plain sentences, most urgent first, with one practical next step each. Do not add numbers that are not given.',
    JSON.stringify(flags), { effort: 'low', maxTokens: 1200 },
  ).then((r) => r.text).catch(() => null);
}

// =================================================================== 3. Ask Your Z

const tripRow = (t: TripSummary) => ({
  id: t.id, date: localStamp(t.startedAt), mode: t.mode, km: r1(t.distanceKm), minutes: Math.round(((t.endedAt ?? t.startedAt) - t.startedAt) / 60000),
  pushScore: trustedG(t) ? t.hardScore : null, maxKmh: Math.round(t.maxSpeed), maxBoostKpa: Math.round(t.maxBoost), maxLatG: trustedG(t) ? r1(t.maxLatG) : null, maxCatC: r1(t.maxCat), airSource: t.airSource ?? 'unknown', maxOilC: r1(t.maxOil),
  knockEvents: knockCount(t), densityAltFt: t.densityAltFt ?? null, ambientC: t.ambientC ?? null,
});

/** A stored JSON column as data, so the route inside a trip summary is stripped with the rest. */
const unpack = (v: unknown) => { if (typeof v !== 'string' || !/^\s*[{[]/.test(v)) return v; try { return JSON.parse(v) as unknown; } catch { return v; } };

/** Read-only tools over the local database. Results stay small and contain no coordinates. */
export function zTools(getTrips: () => Promise<TripSummary[]>): ToolImpl[] {
  return [
    {
      def: { name: 'list_trips', description: 'List recorded drives (newest first) with headline stats. Optional ISO date range and drive mode filter.',
        input_schema: { type: 'object', properties: { from: { type: 'string', description: 'ISO date, inclusive' }, to: { type: 'string' }, mode: { type: 'string', enum: ['auto', 'daily', 'spirited', 'backroad', 'circuit', 'drag'] }, limit: { type: 'integer' } } } },
      run: async (q: { from?: string; to?: string; mode?: string; limit?: number }) => {
        const f = q.from ? Date.parse(q.from) : -Infinity, to = q.to ? Date.parse(q.to) + DAY : Infinity;
        return (await getTrips()).filter((t) => t.startedAt >= f && t.startedAt < to && (!q.mode || t.mode === q.mode)).slice(0, q.limit ?? 30).map(tripRow);
      },
    },
    {
      def: { name: 'get_runs', description: 'Timed runs (0-60 mph, 60 ft, 1/4 mile, 30-70 etc.) across all trips, with trip id, date, density altitude, launch rpm and slip.',
        input_schema: { type: 'object', properties: { kind: { type: 'string', description: "e.g. '0-60 mph'" } } } },
      run: async (q: { kind?: string }) => (await getTrips()).flatMap((t) => t.runs.filter((r) => !q.kind || r.kind === q.kind).map((r) => ({
        tripId: t.id, date: new Date(r.t).toISOString().slice(0, 10), kind: r.kind, seconds: r.seconds, trapKmh: r.trapKmh ?? null, launchRpm: r.launchRpm ?? null, slipPct: r.slipPct ?? null, densityAltFt: t.densityAltFt ?? null,
      }))),
    },
    {
      def: { name: 'get_pulls', description: 'Full-throttle pulls in 3rd/4th gear with estimated wheel horsepower/torque, rpm range and the peak air temperature of that trip (charge air only when airSource is "charge"; otherwise intake air).',
        input_schema: { type: 'object', properties: { gear: { type: 'integer', enum: [3, 4] } } } },
      run: async (q: { gear?: number }) => (await getTrips()).flatMap((t) => (t.pulls ?? []).filter((p) => !q.gear || p.gear === q.gear).map((p) => ({
        tripId: t.id, date: new Date(p.t).toISOString().slice(0, 10), gear: p.gear, peakWhp: p.peakWhp, peakWhpRpm: p.peakWhpRpm, peakTq: p.peakTq, rpmFrom: p.rpmFrom, rpmTo: p.rpmTo, seconds: p.seconds, quality: p.quality, tripMaxCatC: r1(t.maxCat), airSource: t.airSource ?? 'unknown', ambientC: t.ambientC ?? null,
      }))),
    },
    {
      def: { name: 'get_mods', description: 'The mods / fuel / setup change log, newest first. Use it to split trips into before/after an install.',
        input_schema: { type: 'object', properties: {} } },
      run: async () => (await listMods()).map((m) => ({ ...m, date: new Date(m.at).toISOString().slice(0, 10) })),
    },
    {
      def: { name: 'get_dyno_runs', description: 'Saved virtual-dyno runs with peak WHP/torque and labels like "before HX".', input_schema: { type: 'object', properties: {} } },
      run: async () => (await listDynoRuns()).map(({ curve, ...r }) => ({ ...r, date: new Date(r.at).toISOString().slice(0, 10) })),
    },
    {
      def: { name: 'sql_select', description: 'Advanced: one read-only SELECT on the local SQLite database. Tables: trips(id, started_at ms, ended_at, mode, short, summary JSON, ai_debrief, density_altitude), mods_log(id, at, kind, title, octane, notes), dyno_runs(id, trip_id, at, gear, label, peak_whp, peak_whp_rpm, peak_tq, peak_tq_rpm, density_altitude), biometrics(trip_id, t, hr). Never select lat/lon from telemetry_frames.',
        input_schema: { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] } },
      run: async (q: { sql: string }) => {
        if (/\b(lat|lon|shape|road_tracks)\b/i.test(q.sql)) throw new Error('Location columns are not available to this tool.');
        return (await selectRows(q.sql)).slice(0, 200).map((r) => stripGps(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, unpack(v)]))));
      },
    },
  ];
}

const unitsLabel = () => (settings().units === 'imperial' ? 'mph, °F, psi, lb-ft' : 'km/h, °C, kPa, Nm');

/** The moments of one drive Coach may point at, read from the recording. */
async function momentsOf(t: TripSummary): Promise<DriveMoments> {
  const [samples, events] = await Promise.all([getSamples(t.id), getTripEvents(t.id)]);
  return { t0: samples[0]?.t ?? t.startedAt, list: coachMoments({ samples, moments: trustedMoments(aiMoments(t), t), peaks: t.events, events, imperial: settings().units === 'imperial' }) };
}

/** One drive in detail: stats, debrief, moments with [m:ss] times and every shift. No GPS, and no G the recording got wrong. */
function driveDetail(t: TripSummary, recent: TripSummary[], debrief: string | null, m: DriveMoments, ref?: string): Record<string, unknown> {
  const graded = canCoachRevMatch(t.revMatchBy);
  return {
    'This drive (metric JSON)': { date: localStamp(t.startedAt), source: t.source ?? null, ...measuredOnly(buildDebriefInput(t, recent), t), unified: undefined },
    'Post-drive debrief': debrief && !graded ? scrubRevMatch(debrief) : debrief,
    'Moments (time from trip start)': momentLines(m.list, m.t0, ref),
    'Shifts in order': (t.shifts ?? []).slice(0, 60).map((x) => ({ from: x.from, to: x.to, ...(graded ? { quality: x.quality, mismatchPct: Math.round(x.mismatchPct) } : {}), slip: !!x.slip, ms: x.ms ?? null })),
  };
}

const fleet = (trips: TripSummary[], ups: Awaited<ReturnType<typeof upshiftsByTrip>>): FleetTrip[] => trips.map((t) => ({ ...t, ref: String(t.id), upshifts: ups.get(t.id) }));

/** The newest drives checked for a road driven before, when Coach is asked about all drives. */
const ROAD_DRIVES = 5;

/** Everything the chat knows about one trip, and the table of all drives to compare it with. No GPS. */
export const askContext = async (trip: TripSummary, trips: TripSummary[], debrief: string | null, mods: ModEntry[] = []): Promise<string> => (await tripContext(trip, trips, debrief, mods)).context;

async function tripContext(trip: TripSummary, trips: TripSummary[], debrief: string | null, mods: ModEntry[]): Promise<{ context: string; moments: DriveMoments }> {
  const [t, recent] = await withRevMatch(trip, trips);
  const tr: Trends = computeTrends(t, recent), moments = await momentsOf(t);
  const context = contextBlock({
    ...driveDetail(t, recent, debrief, moments),
    'Trend vs recent drives': tr.trips ? { comparedWith: tr.trips, changes: tr.lines, metrics: tr.metrics.filter((m) => m.key !== 'roughShiftPct' || m.current != null).map((m) => ({ metric: m.label, unit: m.unit, now: m.current, typical: m.baseline, verdict: m.verdict })) } : 'No earlier comparable drives yet.',
    ...fleetSections(fleet(recent, await upshiftsByTrip()), { mods, current: String(t.id), roads: roadLines(await roadsOf([t.id]), (r) => (r.id === t.id ? 'THIS DRIVE' : localStamp(r.at))) }),
  });
  return { context, moments };
}

/**
 * Ask Your Z: multi-turn questions about one trip with whichever provider is set (free Gemini by default).
 * `turns` is the whole conversation so far, ending with the new question.
 */
export async function askYourZ(trip: TripSummary, turns: ChatTurn[], ctx: { recent: TripSummary[]; debrief: string | null; mods?: ModEntry[] }): Promise<{ text: string; model: string; moments: DriveMoments }> {
  if (settings().ai !== 'cloud' || !(await cloudReady())) throw new Error(`Ask Your Z needs Cloud AI with a ${PROVIDER_LABEL[provider()]} key (Garage → Advanced & Privacy → AI Race Engineer). The free Gemini key works.`);
  const [t] = await withRevMatch(trip);
  const { context, moments } = await tripContext(t, ctx.recent, ctx.debrief, ctx.mods ?? []);
  const system = `${askSystem(unitsLabel(), 'phone', t.revMatchBy)}\n\n${context}`;
  return { ...await llmChat(system, turns, provider() === 'claude' ? zTools(async () => ctx.recent) : undefined), moments };
}

/** Same context as Ask Your Z, as one message for the ChatGPT / Gemini / Claude app (Send to AI App). */
export async function chatAppPrompt(trip: TripSummary, recent: TripSummary[], debrief: string | null, mods: ModEntry[] = []): Promise<string> {
  const [t] = await withRevMatch(trip);
  return promptForChatApp(askSystem(unitsLabel(), 'phone', t.revMatchBy), await askContext(t, recent, debrief, mods));
}

const needsKey = () => new Error(`AI Coach needs Cloud AI with a ${PROVIDER_LABEL[provider()]} key (Garage → Advanced & Privacy → AI Race Engineer). The free Gemini key works.`);

/** The all-drives prompt with the named drives in detail. */
async function allDrivesPrompt(trips: TripSummary[], mods: ModEntry[], detail: string[], o: { tags: boolean; final?: boolean }, moments: Record<string, DriveMoments> = {}): Promise<string> {
  const newest = comparable(trips).slice(-ROAD_DRIVES).map((t) => t.id);
  const roads = roadLines(await roadsOf(newest), (r) => (o.tags ? `#${r.id}` : localStamp(r.at)));
  const sections = fleetSections(fleet((await withRevMatch(trips[0], trips))[1], await upshiftsByTrip()), { mods, refs: o.tags, roads });
  for (const ref of detail) {
    const trip = trips.find((x) => String(x.id) === ref);
    if (!trip) continue;
    const [[t, recent], d] = await Promise.all([withRevMatch(trip, trips), getDebrief(trip.id)]);
    for (const [k, v] of Object.entries(driveDetail(t, recent, d?.text ?? null, moments[ref] ??= await momentsOf(t), o.tags ? ref : undefined))) sections[`Details of ${o.tags ? `#${ref}` : localStamp(t.startedAt)}: ${k}`] = v;
    if (revMatchRule(t.revMatchBy)) sections[`Details of ${o.tags ? `#${ref}` : localStamp(t.startedAt)}: rule`] = revMatchRule(t.revMatchBy);
  }
  return fleetPrompt(askAllSystem(unitsLabel(), o), sections);
}

const latestRef = (trips: TripSummary[]) => { const real = comparable(trips); return real.length ? String(real[real.length - 1].id) : null; };

/** AI Coach without a drive open: questions across every drive, with any provider. `trips` = listTrips(), errands and demos included. */
export async function askAllDrives(turns: ChatTurn[], ctx: { trips: TripSummary[]; mods: ModEntry[]; detail: string[] }) {
  if (!(await cloudReady())) throw needsKey();
  const latest = latestRef(ctx.trips), known = new Set(ctx.trips.map((t) => String(t.id)));
  if (!latest) throw new Error('No real drives recorded yet. Record one, then ask me anything about it.');
  const moments: Record<string, DriveMoments> = {};
  const r = await askFleet({ turns, latest, detail: ctx.detail, known: (r) => known.has(r), chat: (system, t) => llmChat(system, t),
    prompt: (detail, final) => allDrivesPrompt(ctx.trips, ctx.mods, detail, { tags: true, final }, moments) });
  return { ...r, moments };
}

/** The same context as one message for the owner's ChatGPT, Gemini or Claude app (no key needed). */
export async function allDrivesChatPrompt(trips: TripSummary[], mods: ModEntry[], question?: string): Promise<string> {
  const latest = latestRef(trips);
  if (!latest) throw new Error('No real drives recorded yet.');
  return `${await allDrivesPrompt(trips, mods, [latest], { tags: false })}\n\n${question?.trim() ? `My question: ${question.trim()}` : 'Start with what stands out across my drives, then ask me what I want to dig into.'}`;
}

// =================================================================== 4. Mode 22 hex decoder

// Capture types and the on-device correlator live in telemetry-core.
import { correlateHex, HexCandidate, HexCapture } from '../../packages/telemetry-core/src/mode22';
export { correlateHex };
export type { HexCandidate, HexCapture };

export type HexSuggestion = { bytes: string; formula: string; name: string; unit: string; slot: string | null; confidence: 'high' | 'medium' | 'low'; why: string };

const HEX_SYSTEM = `You help decode Nissan Mode 22 (UDS ReadDataByIdentifier) replies from a 2025 Nissan Z (VR30DDTT, 6MT). You get a DID, the ECU header, summary statistics for each changing byte/byte-pair, the on-device correlation results against known PIDs, and the list of feature slots the app wants filled.
Propose what each changing field most likely is, its formula in the app's syntax (reply bytes are A..H; arithmetic only, e.g. "(A*256+B)/10-40"), its unit, and which slot key it fills (or null). Prefer on-device correlations when |r| ≥ 0.95. Be conservative: say low confidence when guessing from range alone.`;

const HEX_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['suggestions'],
  properties: { suggestions: { type: 'array', items: { type: 'object', additionalProperties: false,
    required: ['bytes', 'formula', 'name', 'unit', 'slot', 'confidence', 'why'],
    properties: { bytes: { type: 'string' }, formula: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, slot: { type: ['string', 'null'] }, confidence: { type: 'string', enum: ['high', 'medium', 'low'] }, why: { type: 'string' } } } } },
};

export function buildHexPrompt(c: HexCapture, cands: HexCandidate[]) {
  const stats = cands.map((x) => ({ bytes: x.bytes, min: x.min, max: x.max, onDevice: x.matches ? { matches: x.matches, r: x.r, formula: x.formula } : null }));
  const refs = Object.fromEntries(Object.entries(c.refs).map(([k, s]) => [k, { min: Math.min(...s.map((p) => p.v)), max: Math.max(...s.map((p) => p.v)) }]));
  const slots = [...SLOTS, ...LOG_SLOTS].map((s) => ({ key: s.key, name: s.name, unit: s.unit }));
  return `Header ${c.header}, DID 0x${c.did.toString(16).toUpperCase().padStart(4, '0')}, ${c.frames.length} frames over ${((c.frames[c.frames.length - 1]?.t - c.frames[0]?.t) / 1000 || 0).toFixed(1)} s.\nReference ranges: ${JSON.stringify(refs)}\nFields: ${JSON.stringify(stats)}\nSlots: ${JSON.stringify(slots)}`;
}

/** On-device correlation, plus cloud naming when enabled. Formulas are re-validated before being offered. */
export async function decodeHex(c: HexCapture, validate: (formula: string) => boolean): Promise<{ candidates: HexCandidate[]; suggestions: HexSuggestion[] | null; error?: string }> {
  const candidates = correlateHex(c);
  if (!(await cloudReady())) return { candidates, suggestions: null };
  try {
    const { value: r } = await llmCompleteJson<{ suggestions: HexSuggestion[] }>(HEX_SYSTEM, buildHexPrompt(c, candidates), HEX_SCHEMA, 'high');
    const known = new Set([...SLOTS, ...LOG_SLOTS].map((s) => s.key));
    return { candidates, suggestions: r.suggestions.filter((s) => validate(s.formula)).map((s) => ({ ...s, slot: s.slot && known.has(s.slot) ? s.slot : null })) };
  } catch (e) {
    return { candidates, suggestions: null, error: e instanceof Error ? e.message : String(e) };
  }
}
