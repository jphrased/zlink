/**
 * What Studio's "Ask about this trip" chat knows: the phone's summary + debrief, time-stamped moments, short
 * sample windows around shifts / boost recovery / pulls, IAT rise per pull, setup A/B against trip B, the virtual
 * dyno, Mode 22 findings and trends against earlier trips in the library. Built from columns and events only:
 * lat/lon/alt/heading are never read, and stripGps runs over every section on top of that.
 * Times are seconds since trip start, written [m:ss] so the AI cites them and Studio can jump to them.
 */
import { askSystem, clock, contextBlock, stripGps } from '@core/askZ';
import { compareSetups, guessKind } from '@core/abtest';
import { canCoachRevMatch, revMatchRule, scrubDebrief, ungradedLabel, withoutShiftGrades } from '@core/domain/driver/revMatch';
import { analyzeDriveDna, type DriveDna } from '@core/domain/driver/shifts';
import { correlateHex } from '@core/mode22';
import { computeTrends, measuredOnly, trustedG, trustedMoments, type TrendTrip } from '@core/trends';
import { askAllSystem, fleetPrompt, fleetSections, localStamp, type FleetMod, type FleetTrip } from '@core/askAll';
import { coachMoments, momentLines, type CoachMoment as ReplayMoment, type DriveMoments } from '@core/moments';
import { cleanRecorded } from '@core/recorded';
import { bundleSamples, type TripBundle } from '@core/bundle';
import { analyze, idxAt, type Trip } from './analysis';

const r = (x: number | null | undefined, d = 0) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

export const STUDIO_UNITS = { us: 'US (mph, °F, psi, lb-ft)', metric: 'metric (km/h, °C, kPa, Nm)' } as const;
export type StudioUnits = keyof typeof STUDIO_UNITS;

export function trendTrip(b: TripBundle): TrendTrip {
  const s = (b.summary ?? {}) as Partial<TrendTrip>;
  // summaries from before 2026-12-25 counted a guess from ignition timing as knock
  const health = s.health && s.health.knockMeasured == null ? { ...s.health, knockMeasured: !!b.columns['v.knock']?.some((x) => x != null) } : s.health;
  return { ...s, health, id: b.tripUuid, startedAt: b.trip.startedAt, mode: b.trip.mode, source: b.trip.source };
}

const dna = new WeakMap<TripBundle, DriveDna>();
/** Reads the clean shifts of every real drive once, giving the window air between drives. Call before building a prompt. */
export async function readShifts(library: TripBundle[]) {
  for (const b of library) {
    if (dna.has(b) || b.trip.source === 'sim') continue;
    dna.set(b, analyzeDriveDna(cleanRecorded(bundleSamples(b))));
    await new Promise((done) => setTimeout(done, 0));
  }
}

/** A drive's name in the all-drives chat. */
export const driveRef = (b: TripBundle) => b.tripUuid.replace(/-/g, '').slice(0, 8).toLowerCase();

export function fleetTrips(library: TripBundle[]): FleetTrip[] {
  return library.map((b) => {
    const t = trendTrip(b) as FleetTrip, d = dna.get(b), w = b.weather as FleetTrip['weather'];
    return { ...t, ref: driveRef(b), endedAt: t.endedAt ?? b.trip.endedAt, weather: t.weather ?? w, revMatchBy: d?.revMatchBy, upshifts: d?.shifts.filter((x) => x.to === x.from + 1) };
  });
}

/** Studio has no mods log, but every drive carries its setup: the first drive with each entry stands in for its date. */
function setupChanges(library: TripBundle[]): FleetMod[] {
  const first = new Map<string, number>();
  for (const b of library) if (b.trip.source !== 'sim') for (const t of b.trip.setupTags) first.set(t, Math.min(first.get(t) ?? Infinity, b.trip.startedAt));
  return [...first].map(([title, at]) => ({ at, kind: 'first drive with', title })).sort((a, b) => b.at - a.at);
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

/** The moments of one drive Coach may point at. */
export function driveMoments(A: Trip, units: StudioUnits): DriveMoments {
  const b = A.b, from = { startedAt: b.trip.startedAt, source: b.trip.source };
  const s = (b.summary ?? {}) as Parameters<typeof withoutShiftGrades>[0] & { events?: { kind: string; t: number; value: number }[] };
  const moments = ((canCoachRevMatch(analyzeDriveDna(A.s).revMatchBy) ? s : withoutShiftGrades(s)).moments ?? []) as { category: string; label: string; startTimeMs: number; endTimeMs: number }[];
  return { t0: A.t0, list: coachMoments({ samples: A.s, moments: trustedMoments(moments, from), peaks: s.events, events: b.events, imperial: units === 'us' }) };
}

/** For the chat inside a trip: Coach's list, every shift it was shown samples of, and where the driver was when they asked. */
export function tripChatMoments(A: Trip, units: StudioUnits, asked: [number, number][]): DriveMoments {
  const m = driveMoments(A, units);
  const shown = A.b.events.filter((e) => e.kind === 'shift' || e.kind === 'shiftLight').map((e): ReplayMoment => ({ kind: 'shift', at: e.t, from: e.t - 2000, to: e.t + 2000, label: `Shift ${/^\d→\d/.exec(e.label ?? '')?.[0] ?? ''}`.trim() }));
  const here = asked.map(([a, b]): ReplayMoment => ({ kind: 'other', at: A.t0 + a, from: A.t0 + a - (a === b ? 3000 : 0), to: A.t0 + b + (a === b ? 3000 : 0), label: 'Where you were when you asked' }));
  return { t0: m.t0, list: [...m.list, ...shown, ...here] };
}

export type AskInputs = { A: Trip; B: Trip | null; library: TripBundle[] };

export function studioSections({ A, B, library }: AskInputs, units: StudioUnits = 'metric'): Record<string, unknown> {
  const b = A.b, by = analyzeDriveDna(A.s).revMatchBy;
  const trends = computeTrends({ ...trendTrip(b), revMatchBy: by }, library.filter((x) => x.tripUuid !== b.tripUuid).map(trendTrip));
  return {
    ...driveSections(A, B, driveMoments(A, units)),
    'Trend vs recent drives': trends.trips ? trends.lines.join('\n') : 'No earlier comparable trips in the Studio library.',
    ...fleetSections(fleetTrips(library), { mods: setupChanges(library), current: driveRef(b) }),
  };
}

/** One drive in detail. */
function driveSections(A: Trip, B: Trip | null, listed: DriveMoments, ref?: string): Record<string, unknown> {
  const b = A.b;
  const at = (t: number) => clock((t - A.t0) / 1000);
  const ev = b.events;
  const by = analyzeDriveDna(A.s).revMatchBy, canGrade = canCoachRevMatch(by);
  const label = (e: { kind: string; label?: string }) => (e.kind === 'shift' && !canGrade ? ungradedLabel(e.label ?? '') : e.label ?? '');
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
  const summary = (b.summary ?? {}) as Parameters<typeof withoutShiftGrades>[0];
  const honest = { startedAt: b.trip.startedAt, source: b.trip.source, airSource: (summary as FleetTrip).airSource };
  const { shifts, ...rest } = measuredOnly(canGrade ? summary : withoutShiftGrades(summary), honest) as Record<string, unknown>;
  if (Array.isArray(rest.moments)) rest.moments = trustedMoments(rest.moments as { category: string; label: string }[], honest);
  if (!trustedG(honest) && Array.isArray(rest.events)) rest.events = (rest.events as { kind: string }[]).filter((e) => e.kind === 'topSpeed' || e.kind === 'peakBoost');
  const debrief = b.ai?.debrief ?? null;

  return {
    'This drive (metric JSON)': { title: b.trip.title, mode: b.trip.mode, source: b.trip.source, setupTags: b.trip.setupTags, notes: b.trip.notes, durationSec: Math.round(A.sec[A.sec.length - 1] ?? 0), recordingGaps: A.gaps.length, ...(tidy(stripGps(rest), A.t0) as object) },
    'Shifts in order': tidy(shifts, A.t0),
    'Post-drive debrief': canGrade ? debrief : scrubDebrief(debrief),
    'Moments (time from trip start)': momentLines(listed.list, listed.t0, ref),
    'Sample windows around shifts (2 s either side)': shiftEv.map((e) => `[${at(e.t)}] ${e.label ? label(e) : e.kind}${e.kind === 'shiftLight' && e.value != null ? ` cue→lock ${e.value} ms` : ''}: ${window(A, e.t)}`).join('\n'),
    'Boost recovery after shifts': [
      ...A.boost.slice(0, 12).map((x) => `[${at(x.t)}] ${x.from}→${x.to}: ${x.ms} ms back to 90 % (dip ${r(x.dipKpa)} kPa from ${r(x.preBoost)} kPa)`),
      ...recov.map((e) => `[${at(e.t)}] ${e.label ?? ''}: ${window(A, e.t, -1, 2)}`),
    ].join('\n'),
    'Full-throttle pulls (IAT rise, boost taper, 1 s samples)': pulls,
    'Virtual dyno (SAE corrected)': dyno,
    'Setup A/B against trip B': ab,
    'Mode 22 findings': mode22,
  };
}

export function studioPrompt(inp: AskInputs, units: StudioUnits) {
  const context = contextBlock(studioSections(inp, units));
  return { system: askSystem(STUDIO_UNITS[units], 'studio', analyzeDriveDna(inp.A.s).revMatchBy) + '\n\n' + context, context };
}

/** Ask Coach without a trip: every drive in the library, and the named ones in detail. */
export function studioFleetPrompt(library: TripBundle[], units: StudioUnits, detail: string[], o: { tags: boolean; final?: boolean }, moments: Record<string, DriveMoments> = {}): string {
  const sections = fleetSections(fleetTrips(library), { mods: setupChanges(library), refs: o.tags });
  for (const ref of detail) {
    const b = library.find((x) => driveRef(x) === ref);
    if (!b) continue;
    const A = analyze(b), name = `Details of ${o.tags ? `#${ref}` : localStamp(b.trip.startedAt)}: `;
    for (const [k, v] of Object.entries(driveSections(A, null, moments[ref] = driveMoments(A, units), o.tags ? ref : undefined))) if (k !== 'Mode 22 findings') sections[name + k] = v;
    const rule = revMatchRule(analyzeDriveDna(A.s).revMatchBy);
    if (rule) sections[`${name}rule`] = rule;
  }
  return fleetPrompt(askAllSystem(STUDIO_UNITS[units], o), sections);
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
