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
 * Every feature works on-device first (rules / statistics). The cloud model (Claude, with the
 * owner's own key) is used only when Settings.ai === 'cloud' and a key is present, and only
 * trip statistics are sent: no GPS route, no coordinates.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { askWithTools, complete, completeJson, hasApiKey, MODEL, ToolImpl } from './claude';
import { EngineerInsight, getDebrief, getInsights, listDynoRuns, listMods, ModEntry, Moment, selectRows, setDebrief, setInsights, TripSummary } from '../db/trips';
import { settings } from '../telemetry/settings';
import { SLOTS } from '../telemetry/derived';
import { spoolDrift, SpoolRamp } from '../telemetry/virtualDyno';

const r1 = (x: number | null | undefined) => (x == null ? null : Math.round(x * 10) / 10);
const DAY = 86400000;

// =================================================================== 1. debrief

/** What the model sees for one trip. Metric units, no location data. */
export type DebriefInput = {
  /** TripDebriefMerger payload: session type, engine metrics, wrist/phone shift kinematics, HR vs G/boost, bookmark snapshots */
  unified?: import('./debriefMerger').UnifiedDebrief | null;
  mode: string; minutes: number; km: number; pushScore: number;
  shiftScores: { total: number; smooth: number; ok: number; rough: number; clutchSlips: number; worst: { from: number; to: number; mismatchPct: number }[] };
  corners: { count: number; best: { n: number; dir: string; apexKmh: number; apexG: number }[]; slowestExitKmh: number | null };
  knockEvents: number; maxKnockDeg: number;
  pulls: { gear: number; peakWhp: number; peakTq: number; rpmFrom: number; rpmTo: number; quality: number }[];
  boostRetentionMs: { shift: string; ms: number }[];
  thermal: { maxOilC: number | null; maxCoolantC: number | null; maxCatC: number | null; heatSoakSec: number; minIcEffPct: number | null; ambientC: number | null };
  smoothness: { pctWot: number; pctBoost: number; maxBrakeG: number; maxLatG: number };
  runs: { kind: string; seconds: number }[];
  densityAltFt: number | null;
  hr: { max: number; avg: number } | null;
  weather: { tempC: number; humidityPct: number; surface: string; windKmh: number; densityAltFt: number } | null;
  grip: { lowGrip: boolean; reason: string | null } | null;
  vsRecent?: { avgPushScore: number; avgRoughShifts: number; trips: number };
};

export function buildDebriefInput(t: TripSummary, recent: TripSummary[] = []): DebriefInput {
  const sh = t.shifts ?? [];
  const peer = recent.filter((x) => x.id !== t.id && !x.short).slice(0, 10);
  return {
    mode: t.mode, minutes: Math.round(((t.endedAt ?? t.startedAt) - t.startedAt) / 60000), km: r1(t.distanceKm)!, pushScore: t.hardScore,
    shiftScores: {
      total: sh.length, smooth: sh.filter((s) => s.quality === 'smooth').length, ok: sh.filter((s) => s.quality === 'ok').length,
      rough: sh.filter((s) => s.quality === 'rough').length, clutchSlips: sh.filter((s) => s.slip).length,
      worst: [...sh].sort((a, b) => b.mismatchPct - a.mismatchPct).slice(0, 3).map((s) => ({ from: s.from, to: s.to, mismatchPct: s.mismatchPct })),
    },
    corners: {
      count: t.corners?.length ?? 0,
      best: [...(t.corners ?? [])].sort((a, b) => b.apexG - a.apexG).slice(0, 3).map((c) => ({ n: c.n, dir: c.dir, apexKmh: Math.round(c.apexKmh), apexG: r1(c.apexG)! })),
      slowestExitKmh: t.corners?.length ? Math.round(Math.min(...t.corners.map((c) => c.exitKmh))) : null,
    },
    knockEvents: t.health?.knockEvents ?? 0, maxKnockDeg: r1(t.health?.maxKnock) ?? 0,
    pulls: (t.pulls ?? []).map((p) => ({ gear: p.gear, peakWhp: p.peakWhp, peakTq: p.peakTq, rpmFrom: p.rpmFrom, rpmTo: p.rpmTo, quality: p.quality })),
    boostRetentionMs: (t.boostRetention ?? []).map((b) => ({ shift: `${b.from}→${b.to}`, ms: b.ms })),
    thermal: {
      maxOilC: r1(t.maxOil), maxCoolantC: r1(t.maxCoolant), maxCatC: r1(t.maxCat), heatSoakSec: t.health?.heatSoakSec ?? 0,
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
      avgRoughShifts: r1(peer.reduce((a, x) => a + (x.shifts?.filter((s) => s.quality === 'rough').length ?? 0), 0) / peer.length)!,
    } : undefined,
  };
}

export const DEBRIEF_SYSTEM = `You are the race engineer for a 2025 Nissan Z Performance (RZ34, 6-speed manual, VR30DDTT 3.0 twin-turbo V6). After each drive you get a JSON summary from the car's telemetry app.
Write a debrief of 3 to 4 sentences, plain text, no lists, no headings. Cover, in order of what matters most on this drive: shift accuracy (rev-match and clutch), cornering (apex speed, exit), and thermal management (oil, charge-air heat soak, knock). Give one concrete thing to do differently next time.
Use the driver's units: ${'{UNITS}'}. Speak to the driver as "you". Don't invent numbers that are not in the JSON. If a section has no data, skip it. Treat knock events and heat soak as safety items and mention them first when present. "unified" merges every source: if sessionType is STANDALONE_SENSOR or WATCH_SOLO there is no engine data, so talk about G, shifts (estimated), launches and heart rate instead; mention wrist shift smoothness, shifter-rest warnings, right-hand time on the shifter vs the wheel (handTime) and heart-rate peaks against peak G or boost when present.
Use the weather: on a hot or humid day charge-air temperature climbs faster, so judge heat soak against ambient; if grip.lowGrip is true (wet, damp or cold pavement), lower cornering G is the road, not timid driving, so do not criticise it.`;

export function buildDebriefPrompt(input: DebriefInput) {
  const units = settings().units === 'imperial' ? 'mph, °F, lb-ft, psi (convert from the metric JSON)' : 'km/h, °C, Nm, kPa';
  return { system: DEBRIEF_SYSTEM.replace('{UNITS}', units), user: `Trip summary JSON:\n${JSON.stringify(input)}` };
}

/** On-device debrief: deterministic, always available. */
export function rulesDebrief(i: DebriefInput): string {
  const imp = settings().units === 'imperial';
  const T = (c: number) => (imp ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`);
  const out: string[] = [];
  if (i.knockEvents > 0) out.push(`Knock Guard caught ${i.knockEvents} timing pull${i.knockEvents > 1 ? 's' : ''} (worst ${i.maxKnockDeg}°), so check your fuel and give the car a cool-down before pushing again.`);
  else if (i.thermal.heatSoakSec > 30) out.push(`Charge air sat above the heat-soak line for ${Math.round(i.thermal.heatSoakSec)} s${i.thermal.maxCatC != null ? `, peaking at ${T(i.thermal.maxCatC)}` : ''}; space your pulls out with a minute of cruising.`);
  const s = i.shiftScores;
  if (s.total) {
    const pct = Math.round((s.smooth / s.total) * 100);
    const w = s.worst[0];
    out.push(`${pct}% of your ${s.total} shifts were smooth${s.rough ? `, with ${s.rough} rough` : ''}${w && w.mismatchPct > 8 ? `; the ${w.from}→${w.to} was ${Math.round(w.mismatchPct)}% off the rev-match target` : ''}${s.clutchSlips ? ` and ${s.clutchSlips} showed clutch slip` : ''}.`);
  }
  if (i.corners.count) {
    const b = i.corners.best[0];
    out.push(`You took ${i.corners.count} corners, best grip at bend ${b.n} (${b.apexG.toFixed(2)} g at ${imp ? Math.round(b.apexKmh / 1.609) + ' mph' : b.apexKmh + ' km/h'}).`);
  }
  if (i.pulls.length) {
    const p = i.pulls.reduce((a, b) => (b.peakWhp > a.peakWhp ? b : a));
    out.push(`Best clean pull was in ${p.gear}rd/${p.gear}th gear at about ${p.peakWhp} whp.`.replace(`${p.gear}rd/${p.gear}th`, p.gear === 3 ? '3rd' : '4th'));
  }
  if (i.grip?.lowGrip && out.length < 4) out.push(`Grip was limited (${i.grip.reason}), so lower cornering G on this drive is expected.`);
  if (out.length < 4) {
    const tip = s.rough > 1 ? 'Next time, blip a little earlier on downshifts so the revs are up before the clutch bites.'
      : i.corners.count && i.corners.slowestExitKmh != null ? 'Next time, focus on getting back to throttle earlier on corner exit.'
      : i.thermal.maxOilC != null && i.thermal.maxOilC < 80 ? 'The oil never fully warmed up, so keep the revs moderate on short drives like this.'
      : 'Nice, steady drive.';
    out.push(tip);
  }
  return out.slice(0, 4).join(' ');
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

/** On-device insights: the most telling moment in each category, phrased with where it happened. */
export function rulesInsights(t: TripSummary): EngineerInsight[] {
  const ms = t.moments ?? [];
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
    out.push(toInsight(shift, sh ? `Your ${sh.from}→${sh.to} at ${atDist(shift)} was ${Math.round(sh.mismatchPct)}% off the rev-match target${sh.slip ? ', with clutch slip' : ''}.` : shift.label));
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
export async function debriefTrip(t: TripSummary, recent: TripSummary[] = [], force = false): Promise<{ text: string; insights: EngineerInsight[]; model: string; error?: string }> {
  if (!force) {
    const [c, ins] = await Promise.all([getDebrief(t.id), getInsights(t.id)]);
    if (c) return { ...c, insights: ins?.insights ?? rulesInsights(t) };
  }
  const input = buildDebriefInput(t, recent);
  let text: string, insights: EngineerInsight[], model = 'rules', error: string | undefined;
  if (settings().ai === 'cloud' && (await hasApiKey())) {
    try {
      const p = buildDebriefPrompt(input);
      const moments = (t.moments ?? []).map((m) => ({ id: m.id, category: m.category, label: m.label, distKm: m.distKm }));
      const r = await completeJson<{ debrief: string; insights: { momentId: string; summary: string }[] }>(
        p.system + INSIGHT_SYSTEM_EXTRA, `${p.user}\nMoments:\n${JSON.stringify(moments)}`, INSIGHT_SCHEMA, 'low');
      const byId = new Map((t.moments ?? []).map((m) => [m.id, m]));
      text = r.debrief.trim();
      insights = r.insights.filter((x) => byId.has(x.momentId)).slice(0, 5).map((x) => toInsight(byId.get(x.momentId)!, x.summary.trim()));
      model = MODEL;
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
  if (i.shiftScores.total) parts.push(`${i.shiftScores.smooth} of ${i.shiftScores.total} shifts smooth.`);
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
      const f = [...fuels].reverse().find((m) => m.at <= t.startedAt);
      if (!f?.octane) continue;
      const boostMin = (((t.endedAt ?? t.startedAt) - t.startedAt) / 60000) * (t.pctBoost / 100);
      const e = byFuel.get(f.octane) ?? { k: 0, min: 0, n: 0 };
      e.k += t.health?.knockEvents ?? 0; e.min += boostMin; e.n++;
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
  if (!flags.length || settings().ai !== 'cloud' || !(await hasApiKey())) return null;
  return complete(
    'You are the race engineer for a 2025 Nissan Z (VR30DDTT, 6MT). Explain these telemetry trend flags to the owner in 2 to 4 plain sentences, most urgent first, with one practical next step each. Do not add numbers that are not given.',
    JSON.stringify(flags), { effort: 'low', maxTokens: 1200 },
  ).catch(() => null);
}

// =================================================================== 3. Ask Your Z

const tripRow = (t: TripSummary) => ({
  id: t.id, date: new Date(t.startedAt).toISOString().slice(0, 16), mode: t.mode, km: r1(t.distanceKm), minutes: Math.round(((t.endedAt ?? t.startedAt) - t.startedAt) / 60000),
  pushScore: t.hardScore, maxKmh: Math.round(t.maxSpeed), maxBoostKpa: Math.round(t.maxBoost), maxLatG: r1(t.maxLatG), maxCatC: r1(t.maxCat), maxOilC: r1(t.maxOil),
  knockEvents: t.health?.knockEvents ?? 0, densityAltFt: t.densityAltFt ?? null, ambientC: t.ambientC ?? null,
});

/** Read-only tools over the local database. Results stay small and contain no coordinates. */
export function zTools(getTrips: () => Promise<TripSummary[]>): ToolImpl[] {
  return [
    {
      def: { name: 'list_trips', description: 'List recorded drives (newest first) with headline stats. Optional ISO date range and drive mode filter.',
        input_schema: { type: 'object', properties: { from: { type: 'string', description: 'ISO date, inclusive' }, to: { type: 'string' }, mode: { type: 'string', enum: ['daily', 'backroad', 'circuit', 'drag'] }, limit: { type: 'integer' } } } },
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
      def: { name: 'get_pulls', description: 'Full-throttle pulls in 3rd/4th gear with estimated wheel horsepower/torque, rpm range and the charge-air temperature peak of that trip.',
        input_schema: { type: 'object', properties: { gear: { type: 'integer', enum: [3, 4] } } } },
      run: async (q: { gear?: number }) => (await getTrips()).flatMap((t) => (t.pulls ?? []).filter((p) => !q.gear || p.gear === q.gear).map((p) => ({
        tripId: t.id, date: new Date(p.t).toISOString().slice(0, 10), gear: p.gear, peakWhp: p.peakWhp, peakWhpRpm: p.peakWhpRpm, peakTq: p.peakTq, rpmFrom: p.rpmFrom, rpmTo: p.rpmTo, seconds: p.seconds, quality: p.quality, tripMaxCatC: r1(t.maxCat), ambientC: t.ambientC ?? null,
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
        if (/\b(lat|lon)\b/i.test(q.sql)) throw new Error('Location columns are not available to this tool.');
        return (await selectRows(q.sql)).slice(0, 200);
      },
    },
  ];
}

const ASK_SYSTEM = `You answer questions about the owner's 2025 Nissan Z (RZ34, 6MT, VR30DDTT) using their recorded drives. Use the tools to look things up; never guess numbers. Stored data is metric (km/h, °C, kPa, kW-derived whp). Answer in the owner's units: {UNITS}. Keep answers short: a direct answer first, then up to three supporting facts with dates. If the data can't answer the question, say what is missing.`;

export async function askYourZ(question: string, getTrips: () => Promise<TripSummary[]>, history: Anthropic.Beta.BetaMessageParam[] = []) {
  if (settings().ai !== 'cloud' || !(await hasApiKey())) throw new Error('Ask Your Z needs the cloud race engineer and an API key (Garage → AI).');
  const units = settings().units === 'imperial' ? 'mph, °F, psi, lb-ft' : 'km/h, °C, kPa, Nm';
  return askWithTools(ASK_SYSTEM.replace('{UNITS}', units), [...history, { role: 'user', content: question }], zTools(getTrips));
}

// =================================================================== 4. Mode 22 hex decoder

/** A raw capture: one DID polled for ~15 s, alongside reference PIDs sampled at the same times. */
export type HexCapture = {
  header: string; did: number;
  frames: { t: number; bytes: number[] }[];
  refs: Record<'rpm' | 'coolant' | 'speed' | 'throttle' | string, { t: number; v: number }[]>;
};

export type HexCandidate = {
  bytes: string; // 'A' | 'A,B' (big-endian pair) | 'B' …
  formula: string; // ZLink custom-channel formula, e.g. '(A*256+B)/4'
  matches: string | null; // reference PID it tracks
  r: number | null; // Pearson correlation with that reference
  scale: number | null; offset: number | null;
  changing: boolean; min: number; max: number;
  nice?: boolean; // scale snapped to a standard OBD scaling
};

const L = 'ABCDEFGH';
function interp(series: { t: number; v: number }[], t: number): number | null {
  if (!series.length) return null;
  let i = 0;
  while (i + 1 < series.length && series[i + 1].t <= t) i++;
  const a = series[i], b = series[i + 1];
  if (!b || b.t === a.t) return Math.abs(a.t - t) < 1000 ? a.v : null;
  return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
}
function pearson(x: number[], y: number[]) {
  const mx = avg(x), my = avg(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}
/** Snap a fitted scale to the nearest common OBD scaling (within 6%), else keep 4 significant digits. */
const SCALES = [1, 2, 4, 5, 10, 100, 0.5, 0.25, 0.125, 0.1, 0.05, 0.01, 1 / 256, 1 / 1024, 100 / 255, 1 / 3, 0.75];
function snap(v: number): number { const c = SCALES.find((k) => Math.abs(Math.abs(v) / k - 1) < 0.06); return c ? Math.sign(v) * c : v; }
const showScale = (v: number) => { const a = Math.abs(v); const inv = 1 / a; const s = Number.isInteger(a) ? `*${a}` : Number.isInteger(Math.round(inv * 1000) / 1000) ? `/${Math.round(inv)}` : a === 100 / 255 ? '*100/255' : `*${+a.toPrecision(4)}`; return (v < 0 ? '*-1' : '') + (s === '*1' ? '' : s); };

/**
 * On-device decoder: tries every single byte and big-endian byte pair (first 8 data bytes)
 * against each reference PID, fits value = raw × scale + offset, and keeps fits with |r| ≥ 0.95.
 * Bytes that change but match nothing are listed too, as unknown signals.
 */
export function correlateHex(c: HexCapture): HexCandidate[] {
  const n = Math.min(8, Math.max(0, ...c.frames.map((f) => f.bytes.length)));
  const out: HexCandidate[] = [];
  const fields: { bytes: string; raw: (b: number[]) => number; expr: string }[] = [];
  for (let i = 0; i < n; i++) fields.push({ bytes: L[i], raw: (b) => b[i] ?? 0, expr: L[i] });
  for (let i = 0; i + 1 < n; i++) fields.push({ bytes: `${L[i]},${L[i + 1]}`, raw: (b) => (b[i] ?? 0) * 256 + (b[i + 1] ?? 0), expr: `(${L[i]}*256+${L[i + 1]})` });
  const constant = (i: number) => new Set(c.frames.map((fr) => fr.bytes[i] ?? 0)).size === 1;
  for (const f of fields) {
    if (f.bytes.length > 1 && (constant(L.indexOf(f.bytes[0])) || constant(L.indexOf(f.bytes[2])))) continue; // a pair with a fixed byte = the single byte
    const raw = c.frames.map((fr) => f.raw(fr.bytes));
    const min = Math.min(...raw), max = Math.max(...raw);
    const changing = max > min;
    let best: HexCandidate | null = null;
    if (changing) {
      for (const [name, series] of Object.entries(c.refs)) {
        const xs: number[] = [], ys: number[] = [];
        c.frames.forEach((fr, k) => { const y = interp(series, fr.t); if (y != null) { xs.push(raw[k]); ys.push(y); } });
        if (xs.length < 8) continue;
        const r = pearson(xs, ys);
        if (Math.abs(r) < 0.95 || (best && Math.abs(best.r ?? 0) >= Math.abs(r))) continue;
        const mx = avg(xs), my = avg(ys);
        const fit = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
        const scale = snap(fit);
        const offset = my - scale * mx;
        const span = Math.abs(scale) * (Math.max(...xs) - Math.min(...xs));
        // an offset under 1 % of the signal's span is timing noise between the two reads, not part of the scaling
        const off = Math.abs(offset) < 0.01 * span ? 0 : Math.abs(offset - Math.round(offset)) < 0.6 ? Math.round(offset) : Math.round(offset * 10) / 10;
        const formula = `${f.expr}${showScale(scale)}${Math.abs(off) >= 0.5 ? (off > 0 ? `+${off}` : `${off}`) : ''}`;
        best = { bytes: f.bytes, formula, matches: name, r: Math.round(r * 1000) / 1000, scale, offset, changing, min, max, nice: scale !== fit };
      }
    }
    if (best) out.push(best);
    else if (changing && f.bytes.length === 1) out.push({ bytes: f.bytes, formula: f.expr, matches: null, r: null, scale: null, offset: null, changing, min, max });
  }
  // A single byte and a pair containing it can both track the same signal (a 16-bit value's high byte,
  // or an 8-bit value plus a noisy neighbour). Keep the one with a standard scaling, then the better fit.
  const drop = new Set<HexCandidate>();
  for (const x of out.filter((c) => c.bytes.length === 1 && c.matches)) {
    for (const p of out.filter((c) => c.bytes.length > 1 && c.matches === x.matches && c.bytes.includes(x.bytes))) {
      const pairWins = p.nice !== x.nice ? !!p.nice : Math.abs(p.r ?? 0) >= Math.abs(x.r ?? 0) - 0.005;
      drop.add(pairWins ? x : p);
    }
  }
  const kept = out.filter((c) => !drop.has(c));
  const covered = kept.filter((c) => c.bytes.length > 1 && c.matches).flatMap((c) => c.bytes.split(','));
  return kept.filter((c) => c.matches || !covered.includes(c.bytes)).sort((a, b) => Math.abs(b.r ?? 0) - Math.abs(a.r ?? 0));
}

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
  const slots = SLOTS.map((s) => ({ key: s.key, name: s.name, unit: s.unit }));
  return `Header ${c.header}, DID 0x${c.did.toString(16).toUpperCase().padStart(4, '0')}, ${c.frames.length} frames over ${((c.frames[c.frames.length - 1]?.t - c.frames[0]?.t) / 1000 || 0).toFixed(1)} s.\nReference ranges: ${JSON.stringify(refs)}\nFields: ${JSON.stringify(stats)}\nSlots: ${JSON.stringify(slots)}`;
}

/** On-device correlation, plus cloud naming when enabled. Formulas are re-validated before being offered. */
export async function decodeHex(c: HexCapture, validate: (formula: string) => boolean): Promise<{ candidates: HexCandidate[]; suggestions: HexSuggestion[] | null; error?: string }> {
  const candidates = correlateHex(c);
  if (settings().ai !== 'cloud' || !(await hasApiKey())) return { candidates, suggestions: null };
  try {
    const r = await completeJson<{ suggestions: HexSuggestion[] }>(HEX_SYSTEM, buildHexPrompt(c, candidates), HEX_SCHEMA, 'high');
    const known = new Set(SLOTS.map((s) => s.key));
    return { candidates, suggestions: r.suggestions.filter((s) => validate(s.formula)).map((s) => ({ ...s, slot: s.slot && known.has(s.slot) ? s.slot : null })) };
  } catch (e) {
    return { candidates, suggestions: null, error: e instanceof Error ? e.message : String(e) };
  }
}
