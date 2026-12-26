/**
 * "Ask Coach" across every drive, shared by the phone and ZLink Studio: one table row per drive, medians and records
 * worked out here (never by the model), and the [#ref 9:31] tags that open a drive at a moment.
 * A cell is empty when the drive did not measure it, so a missing sensor can't be read as a zero. No location data.
 */
import { contextBlock } from './askZ';
import type { ChatTurn } from './llm';
import { MOMENT_RULES, momentAt, type CoachMoment, type DriveMoments } from './moments';
import { MAX_REAL_G } from './recorded';
import { trendRow, trustedG, type TrendTrip } from './trends';

/** One drive as the comparison reads it: a phone TripSummary, or a bundle's summary, plus `ref`. */
export type FleetTrip = TrendTrip & {
  /** short name used in tags and look-ups: the phone's trip number, the start of the uuid in Studio */
  ref: string;
  endedAt?: number | null; distanceKm?: number; maxSpeed?: number; avgSpeed?: number; maxRpm?: number; maxBoost?: number;
  maxLatG?: number; maxBrakeG?: number; maxAccelG?: number; pctBoost?: number; pctWot?: number;
  maxOil?: number | null; maxCoolant?: number | null; airSource?: string | null; hrMax?: number | null;
  weather?: { tempC?: number; surface?: string } | null;
  corners?: unknown[]; runs?: { kind: string; seconds: number }[]; pulls?: { gear: number; peakWhp: number }[];
  /** clean upshifts from Driver DNA */
  upshifts?: { from: number; to: number; ms: number }[];
};
export type FleetMod = { at: number; kind: string; title: string };

const pad = (n: number) => String(n).padStart(2, '0');
/** "2026-12-24 Thu 19:51" on this device's clock: a drive after 7 PM must not move to the next day. */
export function localStamp(ms: number): string {
  const d = new Date(ms);
  return `${localDay(ms)} ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const localDay = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

type Num = number | null;
const rnd = (x: number | null | undefined, d = 0): Num => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const med = (xs: Num[]): Num => { const v = xs.filter((x): x is number => x != null).sort((a, b) => a - b); return v.length ? (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2 : null; };
const ofGear = (t: FleetTrip, from: number) => rnd(med((t.upshifts ?? []).filter((x) => x.from === from && x.to === from + 1).map((x) => x.ms)));
const whp = (t: FleetTrip, gear: number) => { const v = (t.pulls ?? []).filter((p) => p.gear === gear).map((p) => p.peakWhp); return v.length ? rnd(Math.max(...v)) : null; };
const bestRun = (t: FleetTrip, kind: string) => { const v = (t.runs ?? []).filter((r) => r.kind === kind).map((r) => r.seconds); return v.length ? rnd(Math.min(...v), 2) : null; };

const engine = (t: FleetTrip) => t.source !== 'phone' && t.source !== 'watch';
const g = (t: FleetTrip, x: number | undefined) => (trustedG(t) && x != null && x <= MAX_REAL_G ? rnd(x, 2) : null);

type Col = { key: string; what: string; get: (t: FleetTrip) => Num; record?: 'max' | 'min' };
/** Every number compared across drives, metric. `what` is also how a missing one is named to the owner. */
const COLS: Col[] = [
  { key: 'minutes', what: 'length in minutes', get: (t) => rnd(((t.endedAt ?? t.startedAt) - t.startedAt) / 60000), record: 'max' },
  { key: 'km', what: 'distance', get: (t) => rnd(t.distanceKm, 1), record: 'max' },
  { key: 'topKmh', what: 'top speed', get: (t) => rnd(t.maxSpeed), record: 'max' },
  { key: 'avgKmh', what: 'average speed', get: (t) => rnd(t.avgSpeed) },
  { key: 'maxRpm', what: 'highest rpm', get: (t) => (engine(t) ? rnd(t.maxRpm) || null : null), record: 'max' },
  { key: 'peakBoostKpa', what: 'peak boost', get: (t) => (engine(t) ? rnd(t.maxBoost) || null : null), record: 'max' },
  { key: 'pctFullThrottle', what: '% of time above 75% throttle', get: (t) => (engine(t) ? rnd(t.pctWot, 1) : null), record: 'max' },
  { key: 'pctInBoost', what: '% of time in boost', get: (t) => (engine(t) ? rnd(t.pctBoost, 1) : null) },
  { key: 'maxOilC', what: 'peak oil temperature', get: (t) => rnd(t.maxOil), record: 'max' },
  { key: 'maxCoolantC', what: 'peak coolant temperature', get: (t) => rnd(t.maxCoolant), record: 'max' },
  { key: 'maxChargeAirC', what: 'charge-air temperature (after the intercooler)', get: (t) => (t.airSource === 'charge' ? rnd(t.maxCat) : null), record: 'max' },
  { key: 'heatSoakSec', what: 'heat soak (needs a charge-air sensor)', get: (t) => (t.airSource === 'charge' ? rnd(t.health?.heatSoakSec) : null), record: 'max' },
  { key: 'maxIntakeAirC', what: 'peak intake-air temperature (not charge air)', get: (t) => (t.airSource === 'intake' ? rnd(t.maxCat) : null), record: 'max' },
  // the car's own outside sensor reads far too low, so only the weather service counts
  { key: 'outsideC', what: 'outside temperature at the start (weather service)', get: (t) => (t.source === 'sim' ? rnd(t.weather?.tempC ?? t.ambientC) : rnd(t.weather?.tempC)) },
  { key: 'knockEvents', what: 'knock', get: (t) => (t.health?.knockMeasured === true ? rnd(t.health.knockEvents ?? 0) : null), record: 'max' },
  { key: 'shifts', what: 'number of shifts', get: (t) => (engine(t) && t.shifts ? t.shifts.length : null) },
  { key: 'clutchSlips', what: 'shifts with clutch slip', get: (t) => (engine(t) && t.shifts ? t.shifts.filter((x) => x.slip).length : null) },
  { key: 'up12ms', what: 'typical 1>2 upshift time', get: (t) => ofGear(t, 1) },
  { key: 'up23ms', what: 'typical 2>3 upshift time', get: (t) => ofGear(t, 2) },
  { key: 'up34ms', what: 'typical 3>4 upshift time', get: (t) => ofGear(t, 3) },
  { key: 'roughShiftPct', what: '% rough shifts (only when you, not the car, matched the revs)', get: (t) => trendRow(t).roughShiftPct },
  { key: 'boostRecoveryMs', what: 'boost recovery after an upshift', get: (t) => rnd(trendRow(t).boostRecoveryMs) },
  { key: 'boostTaperPct', what: 'boost lost by the end of a pull', get: (t) => trendRow(t).boostTaperPct },
  { key: 'airRisePerPullC', what: 'air temperature rise per full-throttle pull', get: (t) => trendRow(t).iatRiseC },
  { key: 'zeroTo60s', what: '0-60 mph time', get: (t) => bestRun(t, '0-60 mph'), record: 'min' },
  { key: 'thirtyTo70s', what: '30-70 mph time', get: (t) => bestRun(t, '30-70 mph'), record: 'min' },
  { key: 'fortyTo80s', what: '40-80 mph time', get: (t) => bestRun(t, '40-80 mph'), record: 'min' },
  { key: 'quarterMileS', what: 'quarter-mile time', get: (t) => bestRun(t, '1/4 mile'), record: 'min' },
  { key: 'whp3rd', what: 'estimated wheel hp, 3rd-gear pull', get: (t) => whp(t, 3), record: 'max' },
  { key: 'whp4th', what: 'estimated wheel hp, 4th-gear pull', get: (t) => whp(t, 4), record: 'max' },
  { key: 'pushScore', what: 'Push Score', get: (t) => trendRow(t).pushScore, record: 'max' },
  { key: 'maxCorneringG', what: 'peak cornering G', get: (t) => g(t, t.maxLatG), record: 'max' },
  { key: 'maxBrakingG', what: 'peak braking G', get: (t) => g(t, t.maxBrakeG), record: 'max' },
  { key: 'maxAccelG', what: 'peak acceleration G', get: (t) => g(t, t.maxAccelG), record: 'max' },
  { key: 'corners', what: 'number of corners', get: (t) => (trustedG(t) && t.corners ? t.corners.length : null) },
  { key: 'maxHeartRate', what: 'peak heart rate (watch)', get: (t) => rnd(t.hrMax), record: 'max' },
];

const NEEDS_G = new Set(['pushScore', 'maxCorneringG', 'maxBrakingG', 'maxAccelG', 'corners']);

/** Newest drives listed one by one; older ones still count in the totals, records and monthly medians. */
export const FLEET_ROWS = 80;

/** Real, finished-enough drives: no demo drives, no errands. Oldest first. */
export const comparable = <T extends TrendTrip>(all: T[]): T[] => all.filter((t) => t.source !== 'sim' && !t.short).sort((a, b) => a.startedAt - b.startedAt);

const table = (head: string[], rows: (string | Num)[][]) => [head, ...rows].map((r) => r.map((x) => x ?? '').join('|')).join('\n');

/**
 * The comparison sections. `all` may hold demo drives and errands: they are left out, and the text says how many.
 * `current` marks the open drive (trip chat); without `refs` the table names drives by date only.
 */
export function fleetSections(all: FleetTrip[], o: { mods?: FleetMod[]; refs?: boolean; current?: string; now?: number; /** roadLines() */ roads?: string } = {}): Record<string, unknown> {
  const real = comparable(all);
  if (!real.length) return { 'All drives': 'No real drives recorded yet (demo drives and short errands are not compared).' };
  const cells = new Map(real.map((t) => [t, COLS.map((c) => c.get(t))]));
  const used = COLS.map((_, i) => i).filter((i) => real.some((t) => cells.get(t)![i] != null));
  const name = (t: FleetTrip) => `${o.refs ? `#${t.ref} ` : ''}${localStamp(t.startedAt)}`;
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const demo = all.filter((t) => t.source === 'sim').length, errands = all.filter((t) => t.source !== 'sim' && t.short).length;
  const oldG = real.filter((t) => !trustedG(t)).length;
  const missing = COLS.filter((c, i) => !used.includes(i) && !(oldG && NEEDS_G.has(c.key))).map((c) => c.what); // old G has its own line
  const sum = (f: (t: FleetTrip) => number) => real.reduce((a, t) => a + f(t), 0);

  const medians = (groups: [string, FleetTrip[]][]) => {
    const gs = groups.filter(([, ts]) => ts.length);
    // "median (drives that measured it)", so a comparison resting on one drive shows it
    return table(['group', 'drives', ...used.map((i) => COLS[i].key)], gs.map(([k, ts]) => [k, ts.length, ...used.map((i) => {
      const v = ts.map((t) => cells.get(t)![i]).filter((x) => x != null);
      return v.length ? `${rnd(med(v), 2)} (${v.length})` : null;
    })]));
  };
  const by = (f: (t: FleetTrip) => string): [string, FleetTrip[]][] => { const m = new Map<string, FleetTrip[]>(); for (const t of real) m.set(f(t), [...(m.get(f(t)) ?? []), t]); return [...m]; };

  const records = used.filter((i) => COLS[i].record).map((i) => {
    const c = COLS[i], best = real.filter((t) => cells.get(t)![i] != null).reduce((a, b) => ((c.record === 'max' ? cells.get(b)![i]! > cells.get(a)![i]! : cells.get(b)![i]! < cells.get(a)![i]!) ? b : a));
    return `${c.record === 'max' ? 'highest' : 'quickest'} ${c.key}: ${cells.get(best)![i]} on ${name(best)}`;
  });
  const shown = real.slice(-FLEET_ROWS);
  const split = Math.min(5, Math.floor(real.length / 2));
  return {
    'All drives, totals': [
      `Now: ${localStamp(o.now ?? Date.now())}. ${count(real.length, 'real drive')} from ${localStamp(real[0].startedAt)} to ${localStamp(real[real.length - 1].startedAt)}: ${Math.round(sum((t) => t.distanceKm ?? 0))} km, ${Math.round(sum((t) => ((t.endedAt ?? t.startedAt) - t.startedAt) / 3600000) * 10) / 10} hours.`,
      demo || errands ? `Left out: ${[demo && count(demo, 'demo drive'), errands && count(errands, 'short errand')].filter(Boolean).join(', ')}.` : '',
      missing.length ? `Not measured on any drive: ${missing.join(', ')}.` : '',
      oldG ? `Push Score, G and corners are blank on ${count(oldG, 'drive')} from before the 2026-12-25 app update, because the app recorded G wrongly then. They can't be compared with newer drives.` : '',
    ].filter(Boolean).join('\n'),
    'Column meanings (metric)': used.map((i) => `${COLS[i].key} = ${COLS[i].what}`).join('; '),
    'Records': records,
    [`Medians, with the number of drives that measured it`]: medians([
      ...(split ? [[`latest ${split}`, real.slice(-split)], [`${split} before that`, real.slice(-2 * split, -split)]] as [string, FleetTrip[]][] : []),
      ...by((t) => `month ${localDay(t.startedAt).slice(0, 7)}`), ...by((t) => `${t.mode ?? 'unknown'} mode`),
    ]),
    [`Drive by drive, oldest first (blank = not measured)${real.length > shown.length ? `, newest ${shown.length} of ${real.length}` : ''}`]: table(
      ['drive', 'mode', 'recorder', 'road', ...used.map((i) => COLS[i].key)],
      shown.map((t) => [name(t) + (o.current != null && t.ref === o.current ? ' (THIS DRIVE)' : ''), t.mode ?? null, engine(t) ? 'car' : t.source ?? null, t.weather?.surface ?? null, ...used.map((i) => cells.get(t)![i])])),
    ...(o.roads ? { 'Same road, driven again (each line: a drive and the time before on the same stretch, same direction; stops left out of the times)': o.roads } : {}),
    'Mods, fuel and setup log (newest first)': (o.mods ?? []).slice(0, 25).map((m) => `${localDay(m.at)} ${m.kind}: ${m.title}`).join('\n') || null,
  };
}

/** What any chat with the drive table must respect. */
export const FLEET_RULES = `- Compare drives only on numbers both have. A blank cell was not measured: say so, never treat it as zero and never estimate it.
- Medians and records are already worked out: quote them, don't recalculate. Say how many drives a comparison rests on, and call it a hint, not a trend, when that is fewer than 3 per side.
- Drives differ in mode, road, length and weather. Name the difference when it could explain a change. Only the "Same road" lines, when there are any, show that drives shared a road; never assume it otherwise. Never encourage a quicker time on a public road.
- An older debrief may quote G or Push Score that the table leaves blank: ignore those numbers.`;

export function askAllSystem(units: string, o: { tags: boolean; final?: boolean }): string {
  return `You are the race engineer for the owner's 2025 Nissan Z Performance (RZ34, 6-speed manual, VR30DDTT 3.0 twin-turbo V6). The owner asks about their driving and their car across every drive they have recorded, without having one open. Everything you know is in CONTEXT below: a table of all drives, records, medians, the mods log, and shift-by-shift details of some drives (the latest one unless they asked about others).
Rules:
- Answer from CONTEXT only. Never invent numbers; if CONTEXT can't answer, say what data is missing and how to get it.
- Lead with a direct answer in one or two sentences, then up to five short supporting points. Plain text, no tables, no markdown.
${FLEET_RULES}
- Do not grade or coach rev-matching or shift smoothness on a drive whose roughShiftPct is blank.
- Treat knock and high temperatures as safety items and mention them first when relevant.
- Stored data is metric. Answer in the owner's units: ${units}.
${o.tags ? `- Name a drive only by its tag, like [#12]; the app shows the tag as that drive's date and time, so don't write the date next to it. For a moment in a drive use [#12 9:31] (minutes:seconds from its start).
${MOMENT_RULES}
${o.final ? '- The details you asked for are in CONTEXT now. Answer the question.' : '- If the question needs shift-by-shift or moment-by-moment details of drives that are not under "Details", reply with only: NEED #12 #14 (up to 2 drives). You will get them and can then answer.'}` : '- Name a drive by its date and time.'}
- There is no GPS or location data and you must not ask for it.`;
}

export const fleetPrompt = (system: string, sections: Record<string, unknown>) => `${system}\n\n${contextBlock(sections)}`;

export type DrivePart = { text: string } | { ref: string; sec: number | null; moment?: CoachMoment };
const TAG = /^#([0-9a-z]+)(?:\s+(?:at\s+)?\[?(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)\]?)?$/i;
/**
 * Split a reply into text and drive tags: [#12], [#12 9:31], [#12, #14]. A tag for an unknown drive stays as text.
 * With `moments`, a time that is not one of that drive's moments is dropped and the tag opens the drive itself.
 */
export function parseDriveTags(text: string, known: (ref: string) => boolean, moments?: (ref: string) => DriveMoments | undefined): DrivePart[] {
  const out: DrivePart[] = [];
  let last = 0;
  for (const m of text.matchAll(/\[(#[0-9a-z][^\]]*)\]/gi)) {
    const tags = m[1].split(/\s*[,;]\s*|\s+(?=#)/).map((p) => TAG.exec(p.trim()));
    if (!tags.every((t) => t && known(t[1].toLowerCase()))) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    tags.forEach((t, i) => {
      if (i) out.push({ text: ', ' });
      const ref = t![1].toLowerCase(), sec = t![4] != null ? (t![2] ? +t![2] * 3600 : 0) + +t![3] * 60 + +t![4] : null;
      if (!moments || sec == null) { out.push({ ref, sec }); return; }
      const m = moments(ref), moment = m && momentAt(m.list, m.t0, sec);
      out.push(moment ? { ref, sec, moment } : { ref, sec: null });
    });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** "NEED #12 #14" → the drives the model wants details of; null when the reply is an answer. */
export function parseNeed(text: string): string[] | null {
  const m = /^\W*NEED:?((?:[\s,\[\]]*#[0-9a-z]+)+)[\s\].]*$/i.exec(text.trim());
  return m ? [...m[1].matchAll(/#([0-9a-z]+)/gi)].map((x) => x[1].toLowerCase()) : null;
}

const MAX_TURNS = 12;
/**
 * One question. The latest drive's details always go along; when the model asks for other drives it gets them once and
 * answers, so most questions cost one request and none costs more than two. `detail` comes back for the follow-up.
 */
export async function askFleet(o: {
  turns: ChatTurn[]; latest: string | null; detail: string[]; known: (ref: string) => boolean;
  prompt: (detail: string[], final: boolean) => Promise<string> | string;
  chat: (system: string, turns: ChatTurn[]) => Promise<{ text: string; model: string }>;
}): Promise<{ text: string; model: string; detail: string[] }> {
  const turns = o.turns.slice(-MAX_TURNS);
  while (turns[0]?.role === 'assistant') turns.shift(); // a conversation has to start with the owner
  const withLatest = (d: string[]) => [...new Set([...(o.latest ? [o.latest] : []), ...d])];
  let r = await o.chat(await o.prompt(withLatest(o.detail), false), turns);
  const need = parseNeed(r.text);
  if (!need) return { ...r, detail: o.detail };
  const detail = [...new Set(need)].filter((x) => o.known(x) && x !== o.latest).slice(0, 2);
  r = await o.chat(await o.prompt(withLatest(detail), true), turns);
  if (parseNeed(r.text)) r = { ...r, text: 'I could not work that out from the drives I have. Try naming one drive or one number to compare.' };
  return { ...r, detail };
}
