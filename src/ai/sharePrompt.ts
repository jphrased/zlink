/**
 * "Send to AI App": a self-contained prompt for the owner's own ChatGPT, Gemini or Claude app (Android share sheet),
 * for a longer back-and-forth than the in-app debrief. Built only from trip statistics and the car setup.
 * Never includes GPS: no route, coordinates, place names or the trip shape.
 */
import type { ModEntry, TripSummary } from '../db/trips';
import { buildDebriefInput } from './raceEngineer';
import type { Settings } from '../telemetry/settings';
import { sizeLabel } from '../telemetry/tires';
import { canCoachRevMatch, revMatchRule, scrubRevMatch, withoutShiftGrades } from '../../packages/telemetry-core/src/domain/driver/revMatch';
import { clock } from '../../packages/telemetry-core/src/askZ';

export function buildSharePrompt(t: TripSummary, s: Settings, opts: { recent?: TripSummary[]; mods?: ModEntry[]; debrief?: string | null } = {}): string {
  const i = buildDebriefInput(t, opts.recent ?? []);
  const graded = canCoachRevMatch(t.revMatchBy);
  const imp = s.units === 'imperial';
  const T = (c: number | null | undefined) => (c == null ? 'n/a' : imp ? `${Math.round(c * 9 / 5 + 32)} °F` : `${Math.round(c)} °C`);
  const dT = (c: number) => (imp ? `${Math.round(c * 9 / 5)} °F` : `${Math.round(c)} °C`);
  const sp = (kmh: number) => (imp ? `${Math.round(kmh / 1.609)} mph` : `${Math.round(kmh)} km/h`);
  const dist = (km: number) => (imp ? `${(km / 1.609).toFixed(1)} mi` : `${km.toFixed(1)} km`);
  const L: string[] = [];

  L.push('You are my race engineer. Below is the telemetry summary of one drive in my 2025 Nissan Z Performance (RZ34, VR30DDTT 3.0 twin-turbo V6), logged by my OBD app ZLink. Give me a debrief: what went well, what to fix first (safety items such as knock and heat soak first), and one concrete drill for next time. Only use the numbers below and tell me when something is missing. Then ask me what I want to dig into. When you mention a moment, use its minutes:seconds time from KEY MOMENTS.');
  L.push('');
  L.push(`DRIVE · ${new Date(t.startedAt).toISOString().slice(0, 10)} · ${t.mode} mode · ${i.minutes} min · ${dist(t.distanceKm)} · source ${t.source ?? 'obd'}`);
  L.push(`Push Score: ${t.hardScore}/100${i.vsRecent ? ` (my last ${i.vsRecent.trips} drives average ${i.vsRecent.avgPushScore})` : ''}. Top speed ${sp(t.maxSpeed)}, max lateral ${t.maxLatG.toFixed(2)} g, max braking ${t.maxBrakeG.toFixed(2)} g, ${i.smoothness.pctWot}% of time at WOT, ${i.smoothness.pctBoost}% in boost.`);

  const sh = i.shiftScores;
  L.push('');
  L.push(sh.grades ? 'SHIFT QUALITY' : 'SHIFTS');
  if (sh.total) {
    const g = sh.grades;
    L.push(`${sh.total} shifts${g ? `: ${g.smooth} smooth, ${g.ok} ok, ${g.rough} rough (${Math.round((g.smooth / sh.total) * 100)}% smooth)` : ''}. Clutch slip on ${sh.clutchSlips}.`);
    if (!g) L.push(revMatchRule(t.revMatchBy));
    if (g?.worst.length) L.push(`Worst rev-match: ${g.worst.map((w) => `${w.from}→${w.to} ${Math.round(w.mismatchPct)}% off target`).join(', ')}.`);
    if (i.vsRecent?.avgRoughShifts != null) L.push(`Recent average: ${i.vsRecent.avgRoughShifts} rough shifts per drive.`);
  } else L.push('No shifts logged.');

  L.push('');
  L.push('BOOST RECOVERY (time to full boost after an upshift)');
  L.push(i.boostRetentionMs.length ? i.boostRetentionMs.map((b) => `${b.shift}: ${b.ms} ms`).join(', ') : 'No measured upshifts.');
  if (i.pulls.length) L.push(`Clean pulls: ${i.pulls.map((p) => `gear ${p.gear} ${p.rpmFrom}–${p.rpmTo} rpm ≈ ${p.peakWhp} whp`).join('; ')} (estimated from OBD, not a dyno).`);

  if (i.trends?.changes.length) {
    L.push('');
    L.push(`TREND VS MY LAST ${i.trends.trips} DRIVES (metric units)`);
    for (const c of i.trends.changes) L.push(`- ${c}`);
  }

  const ms = ((graded ? t : withoutShiftGrades(t)).moments ?? []).slice(0, 12);
  if (ms.length) {
    L.push('');
    L.push('KEY MOMENTS (minutes:seconds from the start)');
    for (const m of ms) L.push(`- ${clock((m.startTimeMs - t.startedAt) / 1000)} ${m.category}: ${m.label}`);
  }

  L.push('');
  L.push(`INTAKE AIR / HEAT (${t.airSource === 'charge' ? 'charge air, measured after the intercooler' : t.airSource === 'intake' ? 'intake air only, no charge-air sensor recorded' : 'sensor location not recorded, may not be charge air'})`);
  const amb = t.weather?.tempC ?? i.thermal.ambientC;
  const rise = amb != null && i.thermal.maxCatC != null ? i.thermal.maxCatC - amb : null;
  L.push(`Ambient ${T(amb)}, peak ${t.airSource === 'charge' ? 'charge' : 'intake'} air ${T(i.thermal.maxCatC)}${rise != null ? `, IAT rise ${dT(rise)} over ambient` : ''}. Heat soak above the line for ${Math.round(i.thermal.heatSoakSec)} s.${i.thermal.minIcEffPct != null ? ` Lowest intercooler efficiency ${i.thermal.minIcEffPct}%.` : ''}`);
  L.push(`Oil max ${T(i.thermal.maxOilC)}, coolant max ${T(i.thermal.maxCoolantC)}. Knock: ${i.knockEvents == null ? 'not measured (the car answers no knock code)' : `${i.knockEvents} timing-pull events${i.knockEvents ? `, worst ${i.maxKnockDeg}°` : ''}`}.`);
  if (t.weather) L.push(`Conditions: ${t.weather.surface} pavement, ${Math.round(t.weather.humidityPct)}% humidity, density altitude ${Math.round(t.weather.densityAltFt)} ft.`);
  else if (i.densityAltFt != null) L.push(`Density altitude ${Math.round(i.densityAltFt)} ft.`);

  if (i.corners.count) {
    L.push('');
    L.push('CORNERS');
    L.push(`${i.corners.count} corners. Best: ${i.corners.best.map((c) => `#${c.n} ${c.dir} ${c.apexG.toFixed(2)} g at ${sp(c.apexKmh)}`).join(', ')}.${i.corners.slowestExitKmh != null ? ` Slowest exit ${sp(i.corners.slowestExitKmh)}.` : ''}`);
  }
  if (i.runs.length) L.push(`Timed runs: ${i.runs.map((r) => `${r.kind} ${r.seconds}s`).join(', ')}.`);
  if (i.hr) L.push(`Heart rate (watch): max ${i.hr.max}, avg ${i.hr.avg} bpm.`);

  L.push('');
  L.push('CAR SETUP');
  L.push(`${s.transmission === 'MT' ? '6-speed manual' : '9-speed automatic'}. Tires ${sizeLabel(s.tires.front)} @ ${s.tires.frontPsi} psi front, ${sizeLabel(s.tires.rear)} @ ${s.tires.rearPsi} psi rear (cold)${s.tires.model ? ` (${s.tires.model})` : ''}${s.wheelSetup && (s.wheelSetup.spacerFrontMm || s.wheelSetup.spacerRearMm) ? `, wheel spacers ${s.wheelSetup.spacerFrontMm} mm front / ${s.wheelSetup.spacerRearMm} mm rear` : ''}. Fuel ${s.lastFuel.aki} AKI${s.lastFuel.ethanolPct ? `, E${s.lastFuel.ethanolPct}` : ''}. Weight ${s.curbKg + s.driverKg} kg with driver.`);
  const flags = [s.upgradedHx && 'upgraded heat exchanger', s.opcDelete && 'OPC solenoid deleted'].filter(Boolean);
  if (flags.length) L.push(`Mods flagged in the app: ${flags.join(', ')}.`);
  const mods = (opts.mods ?? []).filter((m) => m.kind !== 'fuel' && m.at <= (t.endedAt ?? t.startedAt)).slice(0, 8);
  if (mods.length) L.push(`Mod / setup log: ${mods.map((m) => `${m.title} (${m.kind}, ${new Date(m.at).toISOString().slice(0, 10)})`).join('; ')}.`);

  const own = opts.debrief && !graded ? scrubRevMatch(opts.debrief) : opts.debrief;
  if (own) {
    L.push('');
    L.push(`ZLink's own short debrief: ${own}`);
  }
  L.push('');
  L.push(`Units: ${imp ? 'mph, °F, psi' : 'km/h, °C, kPa'}. No GPS or location is included on purpose.`);
  return L.join('\n');
}
