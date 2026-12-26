/**
 * What gets averaged, learned and compared: every engine channel, plus the normalised versions (over ambient,
 * dry-air corrected, bank 1 minus bank 2). A raw channel with a normalised twin is still learned and charted, but
 * only the twin may raise an alert.
 */
import { dryAirCorrectedLoad, type TripConditions } from './environment';
import type { Regime } from './regime';
import { CHANNELS, type ChannelId, type FlatHealth, type HealthUnit } from './schema';

/** Conditions a metric is matched on before a difference counts. */
export type Cov = 'ambient' | 'dryAir' | 'boost' | 'rpm' | 'speed' | 'grade' | 'ac' | 'startTemp';
export const COV_LABEL: Record<Cov, string> = { ambient: 'outside temp', dryAir: 'air pressure', boost: 'boost used', rpm: 'engine speed', speed: 'road speed', grade: 'road grade', ac: 'A/C use', startTemp: 'starting temp' };
/** how much each condition normally varies between trips: sets how cautious the fit is before it has data */
export const COV_SCALE: Record<Cov, number> = { ambient: 10, dryAir: 1, boost: 0.1, rpm: 300, speed: 8, grade: 1, ac: 0.3, startTemp: 30 };

export type MetricDef = {
  id: string; label: string; unit: HealthUnit;
  get: (r: FlatHealth, ambientF: number | null, c: TripConditions) => number | null;
  /** channels that must have a new reading for a sample to count */
  from: ChannelId[];
  /** smallest σ ever used: sensor resolution and normal wobble, so a very steady baseline can't cry wolf */
  floor: number;
  /** where a difference may raise an alert; averages are learned in all four regimes */
  regimes: Regime[];
  /** which direction is a fault; null = logged and learned, never alerted on (a normalised twin does that) */
  alert: 'both' | 'high' | 'low' | null;
  cov: Cov[];
  kind: 'raw' | 'delta' | 'imbalance';
  /** throttle cuts and wheelspin change these, so wet and dry roads get separate baselines (boost regime only) */
  traction?: boolean;
  /** measured against the outside air: learned and judged only when that temperature came from the weather service */
  overAir?: boolean;
  /** a bad tank of fuel can move these */
  fuel?: boolean;
  /** skip readings taken right after a long standstill (stagnant hot bay air) */
  soak?: boolean;
  cause: { high?: string; low?: string };
};

const WARM: Regime[] = ['IDLE', 'CRUISE', 'WOT_BOOST'];
const ALL: Regime[] = ['COLD_START', ...WARM];
const RUN: Regime[] = ['CRUISE', 'WOT_BOOST'];
const TRIM: Regime[] = ['IDLE', 'CRUISE']; // the ECU runs open-loop under boost: trims mean little there
const AIR: Cov[] = ['ambient', 'dryAir', 'boost', 'rpm'];
const TEMP: Cov[] = ['ambient', 'speed', 'boost', 'ac'];
const LOADY: Cov[] = ['dryAir', 'boost', 'rpm', 'grade'];

type Opt = Partial<Omit<MetricDef, 'id' | 'label' | 'unit' | 'get' | 'from' | 'floor' | 'kind'>>;
const raw = (id: ChannelId, floor: number, o: Opt = {}): MetricDef => ({
  id, label: CHANNELS[id].label, unit: CHANNELS[id].unit, get: (r) => r[id], from: [id], floor, regimes: WARM, alert: 'both', cov: LOADY, kind: 'raw', cause: {}, ...o,
});
const overAmbient = (id: string, label: string, from: ChannelId, floor: number, o: Opt = {}): MetricDef => ({
  id, label, unit: '°F', get: (r, amb) => (r[from] == null || amb == null ? null : r[from]! - amb), from: [from], floor, regimes: WARM, alert: 'both', cov: TEMP, kind: 'delta', overAir: true, cause: {}, ...o,
});
const banks = (id: string, label: string, b1: ChannelId, b2: ChannelId, floor: number, cause: string, o: Opt = {}): MetricDef => ({
  id: `${id}_b1_vs_b2`, label: `${label} B1 − B2`, unit: CHANNELS[b1].unit, get: (r) => (r[b1] == null || r[b2] == null ? null : r[b1]! - r[b2]!),
  from: [b1, b2], floor, regimes: WARM, alert: 'both', cov: ['boost', 'rpm'], kind: 'imbalance', cause: { high: cause, low: cause }, ...o,
});

const LEAK = 'Vacuum or charge-pipe leak, a dirty MAF sensor, or fuel delivery. If an intake or catch can was fitted, recheck its clamps first.';
const RICH = 'Leaking injector, purge valve stuck open, or fuel-diluted oil.';
const WG_HI = 'Wastegate actuator linkage wear or a wastegate not closing fully, the known VR30 turbo weak spot. Compare with the target position.';

export const BOOST_BUILD_ID = 'boost_build_s';
export const OIL_WARMUP_ID = 'oil_warmup_min', PULL_COOLDOWN_ID = 'pull_cooldown_s';

export const METRICS: MetricDef[] = [
  // air, boost & charge cooling
  raw('intake_air_temp_f', 3, { alert: null, cov: TEMP }),
  overAmbient('intake_air_delta', 'Intake air over ambient', 'intake_air_temp_f', 4, { alert: 'high', soak: true, regimes: RUN, cause: { high: 'Hot bay air reaching the intake: a loose airbox, missing heat shield or intake duct.' } }),
  raw('charge_air_temp_f', 3, { alert: null, cov: TEMP }),
  overAmbient('charge_air_delta', 'Charge air over ambient', 'charge_air_temp_f', 4, { alert: 'high', soak: true, regimes: RUN, cause: { high: 'Intercooler not shedding heat: low or aerated charge-cooler coolant, a weak intercooler pump, or a blocked heat exchanger.' } }),
  overAmbient('charge_coolant_delta', 'Charge-air coolant over ambient', 'charge_coolant_temp_f', 4, { alert: 'high', soak: true, cause: { high: 'Weak intercooler water pump, trapped air in the loop, or a blocked front heat exchanger.' } }),
  raw('charge_coolant_temp_f', 3, { alert: null, cov: TEMP }),
  raw('map_bar', 0.03, { traction: true, cov: ['dryAir', 'rpm', 'grade'], cause: { high: 'Overboost: wastegate stuck closed or a boost sensor drifting.', low: 'Boost leak at a charge pipe or intercooler clamp, or a wastegate not closing.' }, alert: null }),
  raw('boost_sensor_1_bar', 0.03, { alert: null, traction: true }), raw('boost_sensor_2_bar', 0.03, { alert: null, traction: true }),
  raw('turbo_speed_b1_rpm', 3000, { cov: AIR, regimes: RUN, traction: true, cause: { high: 'Turbo working harder for the same boost: a boost leak, restricted intake or worn wastegate.', low: 'Wastegate opening early or a turbo slow to spool.' } }),
  raw('turbo_speed_b2_rpm', 3000, { cov: AIR, regimes: RUN, traction: true, cause: { high: 'Turbo working harder for the same boost: a boost leak, restricted intake or worn wastegate.', low: 'Wastegate opening early or a turbo slow to spool.' } }),
  // timed over whole pulls by boostBuild.ts, not read from single samples; one or two pulls a drive is normal
  { id: BOOST_BUILD_ID, label: 'Boost build time', unit: 's', from: ['map_bar'], get: () => null, floor: 0.1, regimes: ['WOT_BOOST'], alert: 'high', cov: ['ambient', 'dryAir'], kind: 'raw',
    cause: { high: 'Turbos slow to spool: a boost leak at a charge pipe or clamp, a wastegate not closing fully, or a worn turbo.' } },
  raw('wg_position_b1_mm', 0.25, { cause: { high: WG_HI, low: WG_HI } }), raw('wg_position_b2_mm', 0.25, { cause: { high: WG_HI, low: WG_HI } }),
  raw('wg_target_mm', 0.25, { alert: null }),
  raw('wg_sensor_b1_v', 0.05, { cause: { high: WG_HI, low: WG_HI } }), raw('wg_sensor_b2_v', 0.05, { cause: { high: WG_HI, low: WG_HI } }),
  raw('maf_gs', 2, { cov: LOADY, alert: null }), raw('maf_freq_b1_hz', 60, { alert: null }), raw('maf_freq_b2_hz', 60, { alert: null }),
  // fueling, exhaust & valvetrain
  raw('af_b1_afr', 0.12, { fuel: true, cause: { high: LEAK, low: RICH } }), raw('af_b2_afr', 0.12, { fuel: true, cause: { high: LEAK, low: RICH } }),
  raw('af_b1_v', 0.03, { alert: null }), raw('af_b2_v', 0.03, { alert: null }),
  raw('stft_b1_pct', 1.5, { alert: null, regimes: TRIM }), raw('stft_b2_pct', 1.5, { alert: null, regimes: TRIM }),
  raw('ltft_b1_pct', 1.2, { regimes: TRIM, fuel: true, cov: ['ambient', 'dryAir', 'rpm'], cause: { high: LEAK, low: RICH } }),
  raw('ltft_b2_pct', 1.2, { regimes: TRIM, fuel: true, cov: ['ambient', 'dryAir', 'rpm'], cause: { high: LEAK, low: RICH } }),
  raw('egt_b1_c', 15, { cov: LOADY, cause: { high: 'Lean mixture, retarded timing or an exhaust restriction on bank 1.' }, alert: 'high' }),
  raw('egt_b2_c', 15, { cov: LOADY, cause: { high: 'Lean mixture, retarded timing or an exhaust restriction on bank 2.' }, alert: 'high' }),
  raw('egt_b1_v', 0.03, { alert: null }), raw('egt_b2_v', 0.03, { alert: null }),
  raw('cat_temp_b1_c', 25, { cov: LOADY, alert: 'high', cause: { high: 'Misfire or rich running heating the bank 1 catalyst.' } }),
  raw('cat_temp_b2_c', 25, { cov: LOADY, alert: 'high', cause: { high: 'Misfire or rich running heating the bank 2 catalyst.' } }),
  ...(['vvt_intake_b1_ca', 'vvt_intake_b2_ca', 'vvt_exhaust_b1_ca', 'vvt_exhaust_b2_ca'] as const).map((id) => raw(id, 1, { cause: { high: 'Cam phaser or oil control valve slow to follow: check oil level and condition first.', low: 'Cam phaser or oil control valve slow to follow: check oil level and condition first.' } })),
  raw('vtc_exhaust_duty_b1_pct', 2.5, { cause: { high: 'Exhaust phaser needing more duty for the same angle: oil condition or a sticking control valve.' }, alert: 'high' }),
  raw('vtc_exhaust_duty_b2_pct', 2.5, { cause: { high: 'Exhaust phaser needing more duty for the same angle: oil condition or a sticking control valve.' }, alert: 'high' }),
  // ignition, load & knock
  raw('timing_deg', 1, { traction: true, fuel: true, cov: AIR, cause: { low: 'ECU pulling timing: lower-octane fuel, hot charge air or carbon and oil mist in the intake.', high: 'More advance than usual, normally better fuel or cooler air.' }, alert: 'low' }),
  raw('load_pct', 2.5, { alert: null, traction: true }), raw('abs_load_pct', 3, { alert: null, traction: true }),
  { id: 'dry_air_corrected_load', label: 'Load, dry-air corrected', unit: '%', from: ['abs_load_pct'], floor: 3, regimes: WARM, alert: 'both', cov: ['ambient', 'dryAir', 'boost', 'rpm', 'grade'], kind: 'delta', traction: true, // the correction is approximate (boost is torque-controlled), so what is left of the weather is learned
    get: (r, amb, c) => (r.abs_load_pct == null || amb == null || c.dry_air_kpa == null ? null : dryAirCorrectedLoad(r.abs_load_pct, c.dry_air_kpa, amb)),
    cause: { high: 'Engine needing more air for the same work: dragging brakes, low tires or an accessory load.', low: 'Less air per stroke than usual: boost leak, clogged filter or MAF drift.' } },
  ...(['knock_worst_deg', 'knock_cyl1_deg', 'knock_cyl2_deg', 'knock_cyl3_deg', 'knock_cyl4_deg', 'knock_cyl5_deg', 'knock_cyl6_deg'] as const).map((id) =>
    raw(id, 0.4, { regimes: RUN, fuel: true, cov: AIR, alert: 'high', cause: { high: 'Lower-octane fuel, hot charge air, or oil mist reaching the cylinders (check the catch can). One cylinder alone points to its plug or injector.' } })),
  // fluids & electrical
  raw('coolant_f', 2, { alert: null, cov: TEMP }),
  overAmbient('coolant_vs_ambient', 'Coolant over ambient', 'coolant_f', 3, { cause: { high: 'Low coolant, a slow radiator fan, sticking thermostat or debris in front of the radiator.', low: 'Thermostat stuck partly open.' } }),
  // timed over whole events by heatTimes.ts; how you drive moves both, so they are tracked and never alerted on
  { id: OIL_WARMUP_ID, label: 'Oil warm-up time', unit: 'min', from: ['oil_temp_f'], get: () => null, floor: 1, regimes: ['COLD_START'], alert: null, cov: ['ambient', 'startTemp'], kind: 'raw', cause: {} },
  { id: PULL_COOLDOWN_ID, label: 'Coolant recovery after a pull', unit: 's', from: ['coolant_f'], get: () => null, floor: 5, regimes: ['WOT_BOOST'], alert: null, cov: ['ambient'], kind: 'raw', cause: {} },
  raw('oil_temp_f', 3, { alert: null, cov: TEMP }),
  overAmbient('oil_vs_ambient', 'Oil temp over ambient', 'oil_temp_f', 5, { alert: 'high', regimes: RUN, cause: { high: 'Low or tired oil, or a blocked oil cooler.' } }),
  raw('oil_press_psi', 1.5, { cov: ['ambient', 'rpm', 'boost'], regimes: ALL, alert: 'low', cause: { low: 'Low or thinned oil, a clogged filter, or the pressure control solenoid. Check the dipstick before driving hard.' } }),
  raw('trans_temp_f', 3, { alert: null, cov: TEMP }),
  overAmbient('trans_vs_ambient', 'Transmission oil over ambient', 'trans_temp_f', 5, { alert: 'high', regimes: RUN, cause: { high: 'Low or aged gearbox oil.' } }),
  raw('trans_press_psi', 1.5, { alert: 'low', cause: { low: 'Low gearbox oil.' } }),
  raw('diff_temp_f', 3, { alert: null, cov: TEMP }),
  overAmbient('diff_vs_ambient', 'Diff oil over ambient', 'diff_temp_f', 5, { alert: 'high', regimes: RUN, cause: { high: 'Low or aged differential oil.' } }),
  raw('battery_v', 0.12, { cov: ['ambient', 'rpm', 'ac'], alert: 'low', cause: { low: 'Alternator, belt or battery ageing, or a heavy electrical load.' } }),
  // bank 1 vs bank 2
  banks('ltft', 'Long fuel trim', 'ltft_b1_pct', 'ltft_b2_pct', 0.8, 'One bank is being corrected more than the other: a leak after that MAF, or an injector or AF sensor on that bank.', { regimes: TRIM, fuel: false }),
  banks('stft', 'Short fuel trim', 'stft_b1_pct', 'stft_b2_pct', 1.2, 'One bank is being corrected more than the other: a small leak, injector or AF sensor on that bank.', { regimes: TRIM }),
  banks('afr', 'AFR', 'af_b1_afr', 'af_b2_afr', 0.12, 'AF sensor ageing or an injector on one bank.'),
  banks('maf_freq', 'MAF frequency', 'maf_freq_b1_hz', 'maf_freq_b2_hz', 60, 'One dirty MAF sensor or an intake leak on one side.'),
  banks('turbo_speed', 'Turbo speed', 'turbo_speed_b1_rpm', 'turbo_speed_b2_rpm', 2500, 'One turbo doing more work: a leak, wastegate or wheel wear on one side.', { regimes: RUN }),
  banks('wg_position', 'Wastegate position', 'wg_position_b1_mm', 'wg_position_b2_mm', 0.2, WG_HI),
  banks('egt', 'EGT', 'egt_b1_c', 'egt_b2_c', 12, 'Fueling, plug or exhaust difference on one bank.'),
  banks('cat_temp', 'Catalyst temp', 'cat_temp_b1_c', 'cat_temp_b2_c', 15, 'A misfire or fueling difference on one bank.'),
  banks('vvt_intake', 'VVT intake angle', 'vvt_intake_b1_ca', 'vvt_intake_b2_ca', 0.8, 'Cam phaser or oil control valve on one bank.'),
  banks('vvt_exhaust', 'VVT exhaust angle', 'vvt_exhaust_b1_ca', 'vvt_exhaust_b2_ca', 0.8, 'Cam phaser or oil control valve on one bank.'),
];
export const METRIC_BY_ID = new Map(METRICS.map((m) => [m.id, m]));
/** Conditions to match on. A cold start is about how cold it began, not how it was driven. */
export const covsFor = (m: MetricDef, reg: Regime): Cov[] => (reg === 'COLD_START' ? ['ambient', 'startTemp', 'rpm'] : m.cov);
