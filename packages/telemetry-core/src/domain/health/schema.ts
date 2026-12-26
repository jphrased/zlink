/**
 * Engine Health log: the per-sample record.
 *
 * Every channel the VR30DDTT can report has a fixed place in one of five domains. A channel this car or adapter
 * doesn't answer is `null`, never 0 and never an estimate. Nothing extra is written per sample: the trip already
 * stores each raw reading, and healthRecord() projects a stored sample into this shape.
 *
 * Where a reading comes from:
 *  - std:  a standard Mode 01 PID (obd/pids.ts), polled only if the car advertises it
 *  - slot: a Nissan Mode 22 / CAN channel, filled once its code is saved under this key (Data > scanner)
 * Units are the ones the log is read in (°F, psi, bar, AFR...); the app's own samples stay metric.
 */
import { chargeAirTemp, intakeAirTemp, type IatLocation } from '../../chargeAir';
import type { Sample } from '../../types';

export const DOMAINS = ['air', 'fuel', 'ignition', 'fluids', 'chassis'] as const;
export type HealthDomain = (typeof DOMAINS)[number];
export const DOMAIN_LABEL: Record<HealthDomain, string> = {
  air: 'Air, boost & charge cooling', fuel: 'Fueling, exhaust & valvetrain', ignition: 'Ignition, load & knock',
  fluids: 'Fluids & electrical', chassis: 'Driver & chassis context',
};
export type HealthUnit = '°F' | '°C' | 'psi' | 'bar' | 'rpm' | 'mm' | 'V' | 'g/s' | 'Hz' | 'AFR' | '%' | '°' | '°CA' | 'mph' | 'g' | 's' | 'min' | '';

export type ChannelDef = {
  domain: HealthDomain; label: string; unit: HealthUnit;
  /** sample keys it can come from, best first */
  src: readonly string[];
  /** from the stored (metric) value to `unit` */
  conv?: (x: number) => number;
  std?: string;
  slot?: string;
};

export const cToF = (c: number) => c * 1.8 + 32;
export const STOICH_AFR = 14.7; // gasoline; AFR here is lambda × 14.7
const bar = (kpa: number) => kpa / 100;
const psi = (kpa: number) => kpa * 0.1450377;
const mph = (kmh: number) => kmh * 0.6213712;
const afr = (lambda: number) => lambda * STOICH_AFR;
const pedalV = (pct: number) => pct * 0.05; // PID 49/4A are % of the 5 V sensor reference

const ch = <D extends HealthDomain>(domain: D, label: string, unit: HealthUnit, src: string | string[], o: { conv?: (x: number) => number; std?: string; slot?: true } = {}): ChannelDef & { domain: D } => {
  const s = Array.isArray(src) ? src : [src];
  return { domain, label, unit, src: s, ...(o.conv ? { conv: o.conv } : {}), ...(o.std ? { std: o.std } : {}), ...(o.slot ? { slot: s[0] } : {}) };
};

export const CHANNELS = {
  // ---- air, boost & charge cooling
  intake_air_temp_f: ch('air', 'Intake air temp (pre-IC)', '°F', ['iatSensor', 'iat'], { conv: cToF, std: '68 / 0F' }),
  charge_air_temp_f: ch('air', 'Charge air temp (post-IC)', '°F', ['cact', 'iat'], { conv: cToF, std: '77', slot: true }),
  charge_coolant_temp_f: ch('air', 'Charge-air coolant temp', '°F', 'hxTemp', { conv: cToF, slot: true }),
  map_bar: ch('air', 'Manifold pressure', 'bar', 'map', { conv: bar, std: '0B' }),
  boost_sensor_1_bar: ch('air', 'Boost sensor 1', 'bar', 'boostS1', { conv: bar, std: '70', slot: true }),
  boost_sensor_2_bar: ch('air', 'Boost sensor 2', 'bar', 'boostS2', { conv: bar, std: '70', slot: true }),
  turbo_speed_b1_rpm: ch('air', 'Turbo speed B1', 'rpm', ['turboRpm', 'turboSpd'], { std: '74' }),
  turbo_speed_b2_rpm: ch('air', 'Turbo speed B2', 'rpm', 'turboRpm2', { std: '74', slot: true }),
  wg_position_b1_mm: ch('air', 'Wastegate position B1', 'mm', 'wgPos1', { slot: true }),
  wg_position_b2_mm: ch('air', 'Wastegate position B2', 'mm', 'wgPos2', { slot: true }),
  wg_target_mm: ch('air', 'Wastegate target', 'mm', 'wgTgt', { slot: true }),
  wg_sensor_b1_v: ch('air', 'Wastegate sensor B1', 'V', 'wgV1', { slot: true }),
  wg_sensor_b2_v: ch('air', 'Wastegate sensor B2', 'V', 'wgV2', { slot: true }),
  maf_gs: ch('air', 'Mass air flow', 'g/s', ['maf', 'mafSum'], { std: '10 / 66' }),
  maf_freq_b1_hz: ch('air', 'MAF frequency B1', 'Hz', 'mafHz1', { slot: true }),
  maf_freq_b2_hz: ch('air', 'MAF frequency B2', 'Hz', 'mafHz2', { slot: true }),
  // ---- fueling, exhaust & valvetrain
  af_b1_afr: ch('fuel', 'AF sensor B1', 'AFR', ['afr1', 'lambda1'], { conv: afr, std: '34 / 24' }),
  af_b2_afr: ch('fuel', 'AF sensor B2', 'AFR', ['afr2', 'lambda5'], { conv: afr, std: '38 / 28', slot: true }),
  af_b1_v: ch('fuel', 'AF sensor B1 voltage', 'V', 'afV1', { std: '24' }),
  af_b2_v: ch('fuel', 'AF sensor B2 voltage', 'V', 'afV2', { std: '28', slot: true }),
  stft_b1_pct: ch('fuel', 'Short fuel trim B1', '%', 'stft1', { std: '06' }),
  stft_b2_pct: ch('fuel', 'Short fuel trim B2', '%', 'stft2', { std: '08' }),
  ltft_b1_pct: ch('fuel', 'Long fuel trim B1', '%', 'ltft1', { std: '07' }),
  ltft_b2_pct: ch('fuel', 'Long fuel trim B2', '%', 'ltft2', { std: '09' }),
  egt_b1_c: ch('fuel', 'Exhaust gas temp B1', '°C', 'egt1', { std: '78', slot: true }),
  egt_b2_c: ch('fuel', 'Exhaust gas temp B2', '°C', 'egt2', { std: '79', slot: true }),
  egt_b1_v: ch('fuel', 'EGT sensor B1 voltage', 'V', 'egtV1', { slot: true }),
  egt_b2_v: ch('fuel', 'EGT sensor B2 voltage', 'V', 'egtV2', { slot: true }),
  /** not asked for by name, but it is the exhaust-side bank pair this car does answer */
  cat_temp_b1_c: ch('fuel', 'Catalyst temp B1', '°C', 'catTemp1', { std: '3C' }),
  cat_temp_b2_c: ch('fuel', 'Catalyst temp B2', '°C', 'catTemp2', { std: '3D' }),
  vvt_intake_b1_ca: ch('fuel', 'VVT intake angle B1', '°CA', 'vvtIn1', { slot: true }),
  vvt_intake_b2_ca: ch('fuel', 'VVT intake angle B2', '°CA', 'vvtIn2', { slot: true }),
  vvt_exhaust_b1_ca: ch('fuel', 'VVT exhaust angle B1', '°CA', 'vvtEx1', { slot: true }),
  vvt_exhaust_b2_ca: ch('fuel', 'VVT exhaust angle B2', '°CA', 'vvtEx2', { slot: true }),
  vtc_exhaust_duty_b1_pct: ch('fuel', 'VTC exhaust duty B1', '%', 'vtcEx1', { slot: true }),
  vtc_exhaust_duty_b2_pct: ch('fuel', 'VTC exhaust duty B2', '%', 'vtcEx2', { slot: true }),
  // ---- ignition, load & knock
  timing_deg: ch('ignition', 'Timing advance', '°', 'timing', { std: '0E' }),
  load_pct: ch('ignition', 'Calculated load', '%', 'load', { std: '04' }),
  abs_load_pct: ch('ignition', 'Absolute load', '%', 'absLoad', { std: '43' }),
  knock_worst_deg: ch('ignition', 'Knock pull, worst cylinder', '°', 'knock', { slot: true }),
  knock_cyl1_deg: ch('ignition', 'Knock pull cyl 1', '°', 'knk1', { slot: true }),
  knock_cyl2_deg: ch('ignition', 'Knock pull cyl 2', '°', 'knk2', { slot: true }),
  knock_cyl3_deg: ch('ignition', 'Knock pull cyl 3', '°', 'knk3', { slot: true }),
  knock_cyl4_deg: ch('ignition', 'Knock pull cyl 4', '°', 'knk4', { slot: true }),
  knock_cyl5_deg: ch('ignition', 'Knock pull cyl 5', '°', 'knk5', { slot: true }),
  knock_cyl6_deg: ch('ignition', 'Knock pull cyl 6', '°', 'knk6', { slot: true }),
  // ---- fluids & electrical (DTCs are added by healthRecord)
  coolant_f: ch('fluids', 'Coolant temp', '°F', 'coolant', { conv: cToF, std: '05' }),
  oil_temp_f: ch('fluids', 'Oil temp', '°F', 'oil', { conv: cToF, std: '5C' }),
  oil_press_psi: ch('fluids', 'Oil pressure', 'psi', 'oilPress', { conv: psi, slot: true }),
  trans_temp_f: ch('fluids', 'Transmission oil temp', '°F', 'transTemp', { conv: cToF, slot: true }),
  trans_press_psi: ch('fluids', 'Transmission oil pressure', 'psi', 'transPress', { conv: psi, slot: true }),
  diff_temp_f: ch('fluids', 'Differential oil temp', '°F', 'diffTemp', { conv: cToF, slot: true }),
  battery_v: ch('fluids', 'Control module voltage', 'V', 'voltage', { std: '42' }),
  // ---- driver & chassis context
  rpm: ch('chassis', 'Engine speed', 'rpm', 'rpm', { std: '0C' }),
  speed_mph: ch('chassis', 'Vehicle speed', 'mph', 'speed', { conv: mph, std: '0D' }),
  accel_1_v: ch('chassis', 'Accelerator sensor 1', 'V', ['app1V', 'pedal'], { std: '49' }),
  accel_2_v: ch('chassis', 'Accelerator sensor 2', 'V', ['app2V', 'pedalE'], { std: '4A' }),
  throttle_airflow_qh0_pct: ch('chassis', 'Requested airflow QH0', '%', 'qh0', { slot: true }),
  brake_press_psi: ch('chassis', 'Brake pressure', 'psi', 'brakePress', { conv: psi, slot: true }),
  steering_deg: ch('chassis', 'Steering angle', '°', 'steer', { slot: true }),
  g_long: ch('chassis', 'Longitudinal G', 'g', '_gLon'),
  g_lat: ch('chassis', 'Lateral G', 'g', '_gLat'),
  ambient_f: ch('chassis', 'Ambient air temp', '°F', 'ambient', { conv: cToF, std: '46' }),
  ac_on: ch('chassis', 'A/C load on', '', 'acOn', { slot: true }),
  fuel_level_pct: ch('chassis', 'Fuel level', '%', 'fuel', { std: '2F' }),
  drive_mode: ch('chassis', 'Drive mode', '', 'driveMode', { slot: true }),
  tc_state: ch('chassis', 'Traction control state', '', 'tcState', { slot: true }),
} satisfies Record<string, ChannelDef>;

export type ChannelId = keyof typeof CHANNELS;
export const CHANNEL_IDS = Object.keys(CHANNELS) as ChannelId[];
export const channelDef = (id: ChannelId): ChannelDef => CHANNELS[id];
export type FlatHealth = Record<ChannelId, number | null>;

type In<D extends HealthDomain> = { [K in ChannelId as (typeof CHANNELS)[K]['domain'] extends D ? K : never]: number | null };
export type Dtcs = { active: string[]; pending: string[] };
/** One sample of the Engine Health log. null = not reported by this car / adapter at this moment. */
export type HealthRecord = {
  t: number;
  air: In<'air'>; fuel: In<'fuel'>; ignition: In<'ignition'>;
  /** codes are null until a scan succeeded */
  fluids: In<'fluids'> & { dtc_active: string[] | null; dtc_pending: string[] | null };
  chassis: In<'chassis'>;
};

type Read = (s: Sample) => number | null;
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Reader for one channel (air temperatures follow the recorded sensor location, see chargeAir.ts). */
export function channelReader(id: ChannelId, loc?: IatLocation): Read {
  const d: ChannelDef = CHANNELS[id];
  if (id === 'intake_air_temp_f') return (s) => { const x = num(intakeAirTemp(s.v, loc)); return x == null ? null : cToF(x); };
  if (id === 'charge_air_temp_f') return (s) => { const x = num(chargeAirTemp(s.v, loc)); return x == null ? null : cToF(x); };
  if (id === 'g_long') return (s) => num(s.gLon);
  if (id === 'g_lat') return (s) => num(s.gLat);
  if (id === 'accel_1_v') return (s) => num(s.v.app1V) ?? (num(s.v.pedal) == null ? null : pedalV(s.v.pedal));
  if (id === 'accel_2_v') return (s) => num(s.v.app2V) ?? (num(s.v.pedalE) == null ? null : pedalV(s.v.pedalE));
  return (s) => {
    for (const k of d.src) { const x = num(s.v[k]); if (x != null) return d.conv ? d.conv(x) : x; }
    return null;
  };
}

const NONE = Object.fromEntries(CHANNEL_IDS.map((id) => [id, null])) as FlatHealth;
/** Sample → all channels. `ids` limits the work to the channels a trip really has; the rest stay null. */
export function flatReader(loc?: IatLocation, ids: ChannelId[] = CHANNEL_IDS): (s: Sample) => FlatHealth {
  const r = ids.map((id) => [id, channelReader(id, loc)] as [ChannelId, Read]);
  return (s) => { const out = { ...NONE }; for (const [id, f] of r) out[id] = f(s); return out; };
}
export const flatHealth = (s: Sample, loc?: IatLocation): FlatHealth => flatReader(loc)(s);

/** The full five-domain record for one stored sample. Never throws on a missing channel. */
export function healthRecord(s: Sample, o: { iatLocation?: IatLocation; dtc?: Dtcs | null } = {}): HealthRecord {
  const f = flatHealth(s, o.iatLocation);
  const out = { t: s.t, air: {}, fuel: {}, ignition: {}, fluids: { dtc_active: o.dtc?.active ?? null, dtc_pending: o.dtc?.pending ?? null }, chassis: {} } as unknown as Record<HealthDomain, Record<string, unknown>>;
  for (const id of CHANNEL_IDS) out[CHANNELS[id].domain][id] = f[id];
  return out as unknown as HealthRecord;
}

/** Nissan-only channels for the scanner's "save as" list that no other ZLink feature already owns. */
export const HEALTH_SLOTS: { key: string; name: string; unit: string }[] = [
  ...CHANNEL_IDS.map((id) => ({ id, d: CHANNELS[id] as ChannelDef })).filter((x) => x.d.slot).map(({ d }) => ({
    key: d.slot!, name: d.label,
    unit: d.unit === '°F' ? '°C' : d.unit === 'psi' || d.unit === 'bar' ? 'kPa' : d.unit === 'AFR' ? 'λ' : d.unit, // what the formula must return
  })),
  { key: 'app1V', name: 'Accelerator sensor 1', unit: 'V' }, { key: 'app2V', name: 'Accelerator sensor 2', unit: 'V' },
];

/** Display text for a value in a log unit; `delta` = a difference (no 32° offset). Metric users see °C, kPa stays bar. */
export function healthText(v: number | null | undefined, unit: HealthUnit, imperial: boolean, delta = false, signed = false): string {
  if (v == null || !Number.isFinite(v)) return '--';
  let x = v, u: string = unit;
  if (!imperial && unit === '°F') { x = delta ? v / 1.8 : (v - 32) / 1.8; u = '°C'; }
  if (!imperial && unit === 'psi') { x = v / 14.50377; u = 'bar'; }
  if (!imperial && unit === 'mph') { x = v / 0.6213712; u = 'km/h'; }
  const d = u === 'rpm' || u === 'Hz' ? 0 : u === 'V' || u === 'AFR' || u === 'bar' || u === 'mm' || u === 'g' || (u === 's' && Math.abs(x) < 3) ? 2 : delta || u === '%' || u === '°' || u === '°CA' || u === 'psi' || u === 'g/s' || u === 'min' ? 1 : 0;
  const n = u === 'rpm' ? Math.round(x).toLocaleString('en-US') : x.toFixed(d);
  const clean = /^-0(\.0+)?$/.test(n) ? n.slice(1) : n;
  return `${signed && x > 0 && !/^0(\.0+)?$/.test(clean) ? '+' : ''}${clean}${u ? (u.startsWith('°') || u === '%' ? u : ` ${u}`) : ''}`;
}
