/**
 * One unit system for the whole Studio: the cursor readouts, chart lanes, Workbench, Setup A/B, axis labels and tooltips all
 * read the same preference (prefs 'units', shared with Ask about this trip). US = mph / psi / °F, Metric =
 * km/h / kPa / °C. Charts get converted copies of the columns ('u.<col>') with the original channel's
 * capture rate and reading bitset, so slow sensors still draw as held steps and gaps still break the trace.
 */
import type { Trip } from './analysis';

export type Units = 'us' | 'metric';
type Kind = 'speed' | 'pressure' | 'temp';
const CONV: Record<Units, Record<Kind, { unit: string; f: (v: number) => number; digits: number }>> = {
  us: {
    speed: { unit: 'mph', f: (v) => v * 0.621371, digits: 0 },
    pressure: { unit: 'psi', f: (v) => v * 0.145038, digits: 1 },
    temp: { unit: '°F', f: (v) => (v * 9) / 5 + 32, digits: 0 },
  },
  metric: {
    speed: { unit: 'km/h', f: (v) => v, digits: 0 },
    pressure: { unit: 'kPa', f: (v) => v, digits: 0 },
    temp: { unit: '°C', f: (v) => v, digits: 0 },
  },
};

/** Which recorded columns carry which physical quantity (recorded in km/h, kPa, °C). */
export function kindOf(col: string): Kind | null {
  if (col === 'speed' || col === 'v.speed') return 'speed';
  if (col === 'boost' || col === 'v.map' || col === 'v.baro') return 'pressure';
  if (/^v\.(oil|coolant|iat|iatSensor2?|cact|catTemp\d|ambient)$/.test(col)) return 'temp';
  return null;
}

export const unitOf = (u: Units, k: Kind) => CONV[u][k].unit;
export const conv = (u: Units, k: Kind, v: number) => CONV[u][k].f(v);
/** A temperature difference recorded in °C (a 10 °C rise is an 18 °F rise). */
export const convRise = (u: Units, dC: number) => (u === 'us' ? dC * 1.8 : dC);
/** Distance recorded in km. */
export const distUnit = (u: Units) => (u === 'us' ? 'mi' : 'km');
export const convKm = (u: Units, km: number) => (u === 'us' ? km * 0.621371 : km);
/** Format a recorded value in the chosen units: fmt('us', 'boost', 101) → "14.6 psi". */
export function fmtU(u: Units, col: string, v: number | null | undefined, withUnit = true): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const k = kindOf(col);
  if (!k) return String(Math.round(v));
  const c = CONV[u][k];
  const x = c.f(v);
  return `${k === 'pressure' && u === 'us' ? x.toFixed(1) : Math.round(x)}${withUnit ? (k === 'temp' ? c.unit : ` ${c.unit}`) : ''}`;
}

/** Column name the charts should read for `col` in units `u` (converted copy, or the column itself). */
export const ucol = (u: Units, col: string) => (u === 'us' && kindOf(col) ? `u.${col}` : col);

const cache = new WeakMap<Trip, Trip>();
/** The trip with US-unit copies of every speed / pressure / temperature column (metric trips need none). */
export function withUnits(tr: Trip, u: Units): Trip {
  if (u === 'metric') return tr;
  const hit = cache.get(tr);
  if (hit) return hit;
  const columns = { ...tr.b.columns };
  const fresh = { ...tr.fresh };
  const channels = [...tr.b.channels];
  for (const [col, arr] of Object.entries(tr.b.columns)) {
    const k = kindOf(col);
    if (!k) continue;
    const f = CONV.us[k].f;
    columns[`u.${col}`] = arr.map((v) => (v == null ? null : f(v)));
    if (tr.fresh[col]) fresh[`u.${col}`] = tr.fresh[col];
    const info = tr.b.channels.find((c) => c.key === col);
    if (info) channels.push({ ...info, key: `u.${col}`, unit: CONV.us[k].unit });
  }
  const out: Trip = { ...tr, b: { ...tr.b, columns, channels }, fresh };
  cache.set(tr, out);
  return out;
}
