import type { AirSource, IatLocation } from '../../packages/telemetry-core/src/chargeAir';
import type { RevMatchBy } from '../../packages/telemetry-core/src/domain/driver/shifts';
import type { UnifiedDebrief } from '../ai/debriefMerger';
import type { RunResult } from './runs';
import type { Corner } from './corners';
import type { PullAB } from './abtest';
import type { TripBaseline } from './baseline';
import type { BoostRetention, Pull, SpoolRamp } from './virtualDyno';

export type ShiftLog = { idx: number; from: number; to: number; quality: 'smooth' | 'ok' | 'rough'; mismatchPct: number; slip: boolean; ms?: number; /** clutch-in time from the pedal switch, only when the car reports it */ clutchMs?: number; assist?: 'smode' | 'manual' | 'unknown' };
export type Health = { /** the car answered a knock code; without it the two knock numbers say nothing */ knockMeasured?: boolean; knockEvents: number; maxKnock: number; minIcEff: number | null; heatSoakSec: number; maxWgdc: number | null; maxSlip: number | null };

export type TripEvent = { kind: 'topSpeed' | 'peakBoost' | 'hardBrake' | 'peakLateral' | 'hardPull'; label: string; idx: number; t: number; value: number };

export type SaveGap = { from: number; to: number; samples: number };
export type TripSummary = {
  /** who matched the revs, from Driver DNA. Filled in for the AI texts only (telemetry/driverDna withRevMatch), never saved. */
  revMatchBy?: RevMatchBy;
  saveGaps?: SaveGap[];
  id: number;
  startedAt: number;
  endedAt: number | null;
  mode: string;
  distanceKm: number;
  maxSpeed: number;
  avgSpeed: number;
  maxRpm: number;
  maxBoost: number; // kPa
  maxG: number;
  maxLatG: number;
  maxBrakeG: number;
  maxAccelG: number;
  elevGainM: number;
  elevLossM: number;
  pctBoost: number; // % of time in positive boost
  pctWot: number; // % of time above 75% throttle
  maxOil: number | null;
  maxCoolant: number | null;
  maxCat: number | null; // peak charge air, or peak intake air when the car has no charge-air sensor (see airSource)
  airSource?: AirSource | null; // which one maxCat is (older trips don't have it)
  iatLocation?: IatLocation; // where PID 0F sat when this trip was recorded
  hardScore: number; // 0..100
  shape?: [number, number][]; // ~48 lat/lon points for the list silhouette
  short: boolean; // errand: < 0.5 mi or < 2 min
  samples: number;
  events: TripEvent[];
  runs: RunResult[];
  // added in v0.3 (older trips don't have them)
  shifts?: ShiftLog[];
  corners?: Corner[];
  health?: Health;
  // added in v0.5
  pulls?: Pull[]; // clean 3rd/4th-gear WOT pulls with WHP/torque curves
  boostRetention?: BoostRetention[]; // 2→3 and 3→4 upshifts
  spool?: SpoolRamp | null; // 1,800–2,800 rpm boost ramp (wastegate drift baseline)
  crankMinV?: number | null; // lowest battery voltage while cranking
  ambientC?: number | null;
  densityAltFt?: number | null;
  hrMax?: number | null; hrAvg?: number | null; // from the watch
  merged?: UnifiedDebrief; // TripDebriefMerger: OBD + phone + watch + bookmarks in one payload
  // added in v0.6
  moments?: Moment[]; // verifiable, time-stamped moments the race engineer can cite
  weather?: Weather | null; // Open-Meteo at trip start
  grip?: GripContext;
  // added in v0.7
  numbersV?: number; // which version of the rules worked the numbers out (db/trips NUMBERS_VERSION)
  source?: 'obd' | 'phone' | 'sim' | 'watch'; // what recorded it (sim = demo drive)
  pullAB?: PullAB[]; // per-pull metrics for Setup A/B tests
  baseline?: TripBaseline; // per-trip inputs for My Z Baseline
  // added in v0.8
  startReason?: string | null; // manual_rec, engine_start, speed_threshold, car_bt_connect, watch_solo
  endReason?: string | null; // manual_stop, engine_off, park_timeout, bt_disconnect, disconnect, crash_recovery
  restingV?: number | null; // key-on, engine-off port voltage (parked check)
  chargeV?: number | null; // median engine-running voltage
};

export type FocusChannel = 'rpm' | 'boost' | 'speed' | 'throttle' | 'gLat' | 'cat' | 'oil';
/** A time window in the trip worth looking at. Insights cite moments by id; times come from here, never from the model. */
export type Moment = {
  id: string; // 'shift-3', 'br-1', 'corner-5', 'knock-1', 'soak-1', 'pull-2', 'ev-hardBrake'
  category: 'shift' | 'corner' | 'thermal' | 'boost' | 'knock' | 'bookmark';
  label: string; // factual, metric
  startTimeMs: number; endTimeMs: number; // epoch ms
  startIdx: number; endIdx: number;
  distKm: number; // distance into the trip
  focusChannels: FocusChannel[];
  value?: number;
};
/** Race-engineer insight (v0.6 schema). Rendered as a card with a "Show me this moment" pill. */
export interface EngineerInsight {
  id: string;
  category: 'shift' | 'corner' | 'thermal' | 'boost' | 'knock' | 'bookmark';
  summary: string;
  startTimeMs: number;
  endTimeMs: number;
  focusChannels: FocusChannel[];
  momentId?: string;
}
export type Weather = {
  fetchedAt: number; source: 'open-meteo';
  tempC: number; humidityPct: number; pressureHpa: number; // surface pressure
  windKmh: number; windDirDeg: number;
  precipMm: number; precip3hMm: number; weatherCode: number;
  surface: 'dry' | 'damp' | 'wet';
  dewC: number; densityAltFt: number;
  /** ground height at the start (Open-Meteo); left out of Drive uploads unless the GPS route is shared */
  elevationM?: number;
};
export type GripContext = { lowGrip: boolean; reason: string | null };

