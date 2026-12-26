/**
 * Workbench lanes. One colour per channel, fixed (the colour follows the channel in every preset; the
 * dark-mode order was checked with the dataviz palette validator: adjacent CVD ΔE ≥ 10, contrast ≥ 3:1).
 * Z-yellow is reserved for the cursor, so no channel uses it.
 */
import { kindOf, ucol, unitOf, type Units } from './units';

export type LaneKey = { col: string; label: string; color: string };
export type Lane = { id: string; label: string; unit: string; keys: LaneKey[]; fixed?: [number, number]; integer?: boolean; digits?: number };

export const COLORS = {
  rpm: '#338ced', throttle: '#00a888', boost: '#e76624', gear: '#9887ef', iat: '#e24d8b', gLon: '#0aac23',
  coolant: '#338ced', oil: '#e76624', speed: '#eb6263', gLat: '#e76624',
};
export const CURSOR = '#F5B800';
export const B_STYLE = '#c9ced6'; // compare: trip B is dashed light grey on every lane

const L = {
  rpm: { id: 'rpm', label: 'RPM', unit: 'rpm', keys: [{ col: 'rpm', label: 'RPM', color: COLORS.rpm }], fixed: [0, 7500] as [number, number], digits: 0 },
  throttle: { id: 'throttle', label: 'Throttle', unit: '%', keys: [{ col: 'throttle', label: 'Throttle', color: COLORS.throttle }], fixed: [0, 100] as [number, number], digits: 0 },
  boost: { id: 'boost', label: 'Boost', unit: 'kPa', keys: [{ col: 'boost', label: 'Boost', color: COLORS.boost }], digits: 0 },
  gear: { id: 'gear', label: 'Gear', unit: '', keys: [{ col: 'gear', label: 'Gear', color: COLORS.gear }], fixed: [0, 6.5] as [number, number], integer: true, digits: 0 },
  iat: { id: 'iat', label: 'Intake / charge air', unit: '°C', keys: [{ col: 'v.iatSensor', label: 'Intake air', color: COLORS.gear }, { col: 'v.iat', label: 'Air (0F)', color: COLORS.iat }, { col: 'v.cact', label: 'Charge air', color: COLORS.rpm }], digits: 1 },
  temps: { id: 'temps', label: 'Coolant / Oil', unit: '°C', keys: [{ col: 'v.coolant', label: 'Coolant', color: COLORS.coolant }, { col: 'v.oil', label: 'Oil', color: COLORS.oil }], digits: 0 },
  gLon: { id: 'gLon', label: 'Longitudinal G', unit: 'g', keys: [{ col: 'gLon', label: 'Long G', color: COLORS.gLon }], digits: 2 },
  gLat: { id: 'gLat', label: 'Lateral G', unit: 'g', keys: [{ col: 'gLat', label: 'Lat G', color: COLORS.gLat }], digits: 2 },
  speed: { id: 'speed', label: 'Speed', unit: 'km/h', keys: [{ col: 'speed', label: 'Speed', color: COLORS.speed }], digits: 0 },
} satisfies Record<string, Lane>;

export type Preset = 'driving' | 'engine' | 'compare';
export const PRESETS: Record<Preset, { label: string; lanes: Lane[]; hint: string }> = {
  driving: { label: 'Driving', lanes: [L.speed, L.rpm, L.throttle, L.gear, L.gLon, L.gLat], hint: 'Speed, inputs and G: where time was won or lost.' },
  engine: { label: 'Engine', lanes: [L.rpm, L.throttle, L.boost, L.gear, L.iat, L.temps, L.gLon], hint: 'Boost, air and temps against rpm and throttle.' },
  compare: { label: 'Compare', lanes: [L.rpm, L.throttle, L.boost, L.gear, L.iat, L.gLon], hint: 'Two trips overlaid. Trip A solid, trip B dashed. X = RPM lines up pulls.' },
};

export type XMode = 'time' | 'distance' | 'rpm';

/** The same lanes reading and labelled in the chosen units (draw them with withUnits() trips). */
export const lanesIn = (lanes: Lane[], u: Units): Lane[] => lanes.map((ln) => {
  const k = kindOf(ln.keys[0].col);
  if (!k) return ln;
  return { ...ln, unit: unitOf(u, k), keys: ln.keys.map((x) => ({ ...x, col: ucol(u, x.col) })), digits: k === 'pressure' && u === 'us' ? 1 : ln.digits };
});
