import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Elm327 } from '../obd/elm327';
import { PidDef } from '../obd/pids';
import { connectBle } from '../obd/ble';
import { connectClassic } from '../obd/classic';
import { simTransport } from '../obd/sim';
import { Transport } from '../obd/transport';
import { PedalPos, SimModel } from './simModel';
import { PhoneGps, PhoneImu } from './sensors';
import { plausibleCarG, SpeedAcceleration, Standstill, safeFallbackG } from './gForce';
import { FuelLevel, HandledPhone, LoosePhone } from '../../packages/telemetry-core/src/recorded';
import { GPS_MAX_ERROR_M, SourceCheck, type SourceOut, SpeedSteps } from '../../packages/telemetry-core/src/crossCheck';
import { tempLost } from '../../packages/telemetry-core/src/domain/health/alerts';
import { DownCue, DownshiftAdvisor } from '../../packages/telemetry-core/src/downshift';
import { autoStartText, missedStart, bookmarkBelongs, DropWatch, failureAfterPause, failureIsKeyOff, fresh, GPS_RESTART_AFTER_MS, GPS_STALE_MS, IMU_RESTART_AFTER_MS, IMU_STALE_MS, pauseNote, RuntimeState, runtimeText, serviceRunning, shouldCloseForEngineOff, shouldRestartSensor, TAKEOVER_PARK_MS, TAKEOVER_STILL_KMH } from './sessionGuard';
import { Sample, intensityOf, roadSpeed } from './types';
import { concreteMode, setSettings, settings } from './settings';
import { RunResult, RunTracker } from './runs';
import { CustomChannel, customChannels, evalFormula } from './custom';
import { RecordThin } from './recordThin';
import { brakeDue, clutchDue, isPull, periodics, PriorityPlan, pullPids, RARE, tiers } from '../obd/priority';
import type { CanFrame } from '../../packages/telemetry-core/src/canDiff';
import { BoostWatch, HeatSoakPredictor, icEfficiency, isWheelSlot, KnockGuard, PedalScale, ShiftEvent, ShiftHud, ShiftTracker, turboCooldownSec, warmupEta, wheelSlip } from './derived';
import { getSamples, listDtcCases, recordDtcScan } from '../db/trips';
import { notifyCaution } from './phoneNative';
import { parkRead } from './parkBrake';
import { ParkedCheck, parkedVerdict } from './parked';
import { shiftPointFor, type ShiftMode } from '../../packages/telemetry-core/src/shiftPoints';
import { shiftTableId } from './shiftCalib';
import { clutchOf, gasOf, PedalFrame, PedalTracker } from '../../packages/telemetry-core/src/pedals';
import { CooldownTracker } from './cooldown';
import { decodeReadiness, Readiness, readinessWorthLogging } from '../obd/readiness';
import { addReadiness, discardRun, listReadiness, saveLabeledPull } from '../db/garage';
import { TripEndReason, TripStartReason } from '../db/trips';
import { listTrips, loadHabits, recoverOpenTrips, saveHabits, setTripWeather, Weather } from '../db/trips';
import { CoachOut, ShiftCoach } from './shiftCoach';
import { fetchWeather } from './weather';
import { filterDtcs, OpcEvent, OpcWatchdog } from './virtualDyno';
import { cue, CueEdges } from './cues';
import { cooldownPrompt, currentHr, shiftLightCue, getWatchShiftMode, initWatch, initWatchHub, onWatchBookmark, onWatchMessage, sendFrame, setHrTrip, setWatchSession, startHeartRate, watchBuzz } from '../wear/watchBridge';
import { syncDriveMode } from '../wear/driveModeSync';
import { toCoachFrame, WatchAlerts, WatchShiftCues, watchTempLimits, wristAlert } from '../wear/watchCoach';
import { catchUpDrive, onTripFinished } from '../sync/driveSync';
import { SHIFT_LIGHT, ShiftLight, ShiftLightLog, ShiftLightOut } from '../../packages/telemetry-core/src/shiftLight';
import { AutoEff, AutoMode, AutoModeOut } from '../../packages/telemetry-core/src/autoMode';
import { cueKind, CueLead, HeatGuard, type HeatState, ShiftTargetHold } from '../../packages/telemetry-core/src/shiftCues';
import { AutoConnector, AutoConnectState } from './autoConnect';
import { coachLag } from './lagProbe';
import { GearSpeed, GearTracker } from './gearRatio';
import { CRITICAL_LABEL, type CriticalEvent, type CriticalKind, CriticalMonitor } from '../../packages/telemetry-core/src/domain/health/critical';
import { healthText } from '../../packages/telemetry-core/src/domain/health/schema';
import { backfillDna, processDna, setDnaBusy } from './driverDna';
import { setRoadBusy } from './sameRoad';
import { recheckTrips, setRecheckBusy } from './recheckTrips';
import { backfill, processTrip, setHealthBusy, stampHealth } from './healthLog';
import { learnTireCirc, nextTireCirc } from '../../packages/telemetry-core/src/gearRatio';
import { selectGear } from './gearSelect';
import { BaroGrade, StandaloneShiftDetector } from './standalone';
import { askNotifications, backgroundRestricted, batteryUnrestricted, canAutoOpen, carConnected, carDevice, consumeAutoStart, headUnit, screenOn, setCarDevice, soundLevel, startSoundMeter, stopSoundMeter, tripServiceState } from './phoneNative';
import { AppState } from 'react-native';
import { appVersionLabel } from '../update/updater';
import { watchAppBuild } from '../wear/watchBridge';
import { Barometer } from 'expo-sensors';
import { phoneTopology, Topology } from './topology';
import { ChannelMeta, channelMeta, Setup } from './sources';
import { importSoloTrips } from '../wear/soloImport';
import { onCarBt, onGateProfile, onSoloTrip, onWatchEvent, onWatchLog, sendToWatch, sendWake, setPhoneTopology, watchLastHeard } from '../wear/watchBridge';
import * as Haptics from 'expo-haptics';
import { Vibration } from 'react-native';
import { MOVING_KMH, setCarForSounds, sound } from '../audio/sounds';
import { headUnitText, learnCar } from './carLearn';
import { CueGate, rpmFresh, ShiftCue } from '../../packages/telemetry-core/src/coach';
import { WristGearCheck } from '../../packages/telemetry-core/src/wristGear';
import { buildDebriefInput, debriefTrip, spokenRecap } from '../ai/raceEngineer';
import { dwellEvents } from '../ai/debriefMerger';
import { blackBox, finishTripDiagnostics, flushTripDiagnostics, freezeTripDiagnostics, noteEndedTrip, releaseTripDiagnostics } from './blackBox';
import { onWatchDiag, onWatchMarkIssue } from '../wear/watchBridge';
import { PIDS } from '../obd/pids';
import * as Speech from 'expo-speech';

export type Status = 'idle' | 'connecting' | 'live' | 'error';
export type Peaks = Record<string, number>;
export type ConnectKind = 'sim' | 'phone' | { ble: string } | { classic: string };

/** Phone-only (no OBD-II) live numbers. */
export type PhoneState = { gear: number | null; shifts: number; lastShiftMs: number | null; avgShiftMs: number | null; gradePct: number | null; gainM: number; db: number | null; dbPeak: number | null; best060: number | null; last060: number | null; best600: number | null };

import * as tripStore from '../db/trips';
import { REC_IDLE, type RecStatus, TripRecorder } from './tripRecorder';

/** aimShift's answer. label: what Coach is using, as saved with each cue ('cold' = Daily locked to light gas) */
type Aim = { drive: ShiftMode; label: string; target: number | null; leadRpm: number; climb: number; heat: HeatState | null; stale: boolean; rpmAge: number | undefined };

export type EngineState = {
  rec: RecStatus;
  status: Status;
  source: string;
  message: string;
  sample: Sample | null;
  supported: PidDef[];
  recording: boolean;
  tripId: number | null;
  tripStartedAt: number | null;
  history: Sample[]; // last ~60 s
  dtcs: string[] | null;
  dtcPending: string[];
  dtcPermanent: string[];
  peaks: Peaks;
  hz: number; // fast-channel update rate
  runs: RunResult[]; // this session
  drag: { status: 'idle' | 'armed' | 'running'; elapsed: number; distM: number };
  imuLearned: number;
  adapter: string; // e.g. "STN, 6-PID batching"
  reconnecting: boolean;
  dropouts: number; // reconnects this session
  shiftHud: ShiftHud;
  shifts: ShiftEvent[]; // this session, newest last
  knock: { retard: number; estimated: boolean };
  ic: { eff: number; estimated: boolean } | null;
  taper: number; // kPa of boost lost from the pull's peak
  // v0.5
  soak: { delta: number; pullsLeft: number; cruiseSecPerPull: number; limit: number } | null; // heat-soak predictor
  opc: OpcEvent | null; // last OPC watchdog event this session
  warmupSec: number | null; // seconds until oil is warm (null = unknown, 0 = warm)
  cooldownSec: number; // seconds left on the automatic turbo cool-down countdown (0 = none)
  cooldownTotal: number;
  parked: ParkedCheck | null; // v0.8 parked adapter check at connect
  mil: boolean | null; // check-engine light (Mode 01 PID 01), null = not read yet
  readiness: Readiness | null; // emissions monitors from the last Mode 01 PID 01 read
  phone: PhoneState | null; // phone-only session (no OBD-II)
  neutral: boolean; // OBD: ratio matches no gear above 5 mph for > 150 ms (clutch in / neutral)
  hr: number | null; // driver heart rate from the watch
  // v0.6
  /** engine over a Garage temperature limit: Coach shows this instead of any shift advice */
  heat: HeatState | null;
  coach: CoachOut; // shift coach target / state
  weather: Weather | null; // conditions at this trip's start
  // v0.9
  shiftLight: ShiftLightOut & { target: number | null }; // landscape cockpit strip + watch ring (telemetry-core ShiftLight)
  lastShiftLight: ShiftLightLog | null; // last logged shift (quality + cue → lock time)
  /** Coach downshift advice (telemetry-core downshift.ts): lower gear + blip rpm, null = none */
  downshift: DownCue | null;
  /** gas + clutch pedal strip (telemetry-core pedals.ts); null without an adapter */
  pedals: PedalFrame | null;
  /** AUTO drive mode: the effective mode (shift points only) and why; null when an explicit mode is picked */
  auto: { eff: AutoEff; since: number; reason: string } | null;
  /** auto-connect to the saved adapter (autoConnect.ts) */
  autoConnect: AutoConnectState;
  /** the trip that just finished: Push Score, best drag result, AI debrief (landscape cockpit's parked summary) */
  lastTrip: { id: number; pushScore: number; best: { kind: string; seconds: number } | null; debrief: string | null; model: string | null } | null;
};

const initial: EngineState = {
  rec: REC_IDLE,
  status: 'idle', source: '', message: '', sample: null, supported: [], recording: false, tripId: null, tripStartedAt: null,
  history: [], dtcs: null, dtcPending: [], dtcPermanent: [], peaks: {}, hz: 0, runs: [], drag: { status: 'idle', elapsed: 0, distM: 0 }, imuLearned: 0, adapter: '',
  reconnecting: false, dropouts: 0, shiftHud: { upshift: false, revMatch: null, smode: null, last: null }, shifts: [],
  knock: { retard: 0, estimated: true }, ic: null, taper: 0,
  soak: null, opc: null, warmupSec: null, cooldownSec: 0, cooldownTotal: 0, parked: null, mil: null, readiness: null, hr: null, phone: null, neutral: false,
  heat: null, coach: { cue: null, target: null, active: false }, weather: null,
  shiftLight: { stage: 'off', fill: 0, rpmToShift: null, secToShift: null, nextGear: null, event: null, quality: null, log: null, target: null }, lastShiftLight: null, downshift: null, pedals: null, auto: null, autoConnect: { phase: 'off', attempt: 0, nextAt: null, lastError: null }, lastTrip: null,
};

const PEAK_KEYS = ['rpm', 'speed', 'boost', 'throttle', 'oil', 'coolant', 'iat', 'iatSensor', 'cact'] as const;

/** "STN1155 v4.3.2, 6-PID batching" / "ELM327 v1.5": the chip's own answer, not a guess from the Bluetooth name. */
function adapterLabel(e: { isStn: boolean; chip: string; batch: number }) {
  const chip = e.chip && !/^\?$/.test(e.chip) ? e.chip : e.isStn ? 'STN' : 'ELM327';
  return `${chip}${e.batch > 1 ? `, ${e.batch}-PID batching` : ''}`;
}

/** Drive black box: what this adapter + car can and can't do (standard PIDs ZLink knows that the car doesn't advertise). */
function adapterDiag(e: Elm327, source: string) {
  blackBox.setAdapter({ source, chip: e.chip, protocol: e.protocol, batch: e.batch, supported: e.supported.size,
    supportedPids: [...e.supported].sort((a, b) => a - b).map((p) => p.toString(16).toUpperCase().padStart(2, '0')),
    notSupported: PIDS.filter((p) => !e.supported.has(p.pid)).map((p) => `01${p.pid.toString(16).toUpperCase().padStart(2, '0')} ${p.key}`) });
}

/** Compact connection/rate pill for the landscape cockpit: real adapter name + measured fast-channel rate. */
/** Open the adapter, but never wait on Bluetooth forever: a link that turns up after the limit is closed again. */
function openWithin(kind: { ble: string } | { classic: string }, ms = 25_000): Promise<Transport> {
  return new Promise((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => { late = true; reject(new Error('Bluetooth did not answer')); }, ms);
    ('ble' in kind ? connectBle(kind.ble) : connectClassic(kind.classic)).then(
      (t) => { clearTimeout(timer); if (late) t.close().catch(() => undefined); else resolve(t); },
      (e) => { clearTimeout(timer); if (!late) reject(e); },
    );
  });
}

export function connectionPill(st: Pick<EngineState, 'status' | 'source' | 'hz' | 'reconnecting'>, kind: ConnectKind | null): { label: string; tone: 'good' | 'warn' | 'off' } {
  if (st.status !== 'live') return { label: st.status === 'connecting' ? 'CONNECTING' : 'OFFLINE', tone: 'off' };
  if (st.reconnecting) return { label: 'RECONNECTING', tone: 'warn' };
  if (kind === 'phone') return { label: 'PHONE-ONLY', tone: 'warn' };
  const name = kind === 'sim' ? 'DEMO' : (st.source || 'OBD').replace(/\s*\(.*\)$/, '').slice(0, 18);
  const hz = st.hz > 0 ? `${st.hz < 10 ? st.hz.toFixed(1) : Math.round(st.hz)}Hz` : '…Hz';
  return { label: `${name} ${hz}`, tone: st.hz >= 5 || kind === 'sim' ? 'good' : 'warn' };
}

/** how long the adapter streams before a break of about a second for the slow requests (longer while you're on it) */
const STREAM_BREAK_MS = 30000;

class TelemetryEngine {
  state: EngineState = initial;
  private listeners = new Set<() => void>();
  elm: Elm327 | null = null;
  /** Key-on, engine-off port voltage from the parked check (My Z Baseline: resting voltage). */
  restingV: number | null = null;
  private cool = new CooldownTracker();
  /** what opened this session (car Bluetooth auto-start) and why it's closing, for trip start/end reasons */
  sessionOrigin: 'car_bt' | null = null;
  endHint: TripEndReason | null = null;
  private sim: SimModel | null = null;
  private simTimer: ReturnType<typeof setInterval> | null = null;
  private imu = new PhoneImu();
  private gps = new PhoneGps();
  private fix: { lat: number; lon: number; alt: number | null; heading: number | null; speed: number | null; t: number; msl?: boolean; acc?: number | null; altAcc?: number | null } | null = null;
  /** the phone's height is above sea level; false = plain GPS height, which can be tens of metres off */
  get altIsSeaLevel() { return this.sim != null || this.fix?.msl === true; }
  /** when the last GPS fix arrived (phone clock); a fix older than GPS_STALE_MS is not stamped into samples */
  private fixAt: number | null = null;
  private onFix = (f: NonNullable<TelemetryEngine['fix']>) => { this.fix = f; this.fixAt = Date.now(); this.dropWatch?.fix(this.fixAt, f.speed, f.acc ?? null); if (f.speed != null) this.mark({ gpsSpd: f.speed }); };
  private lastImuRestart = 0;
  private lastGpsRestart = 0;
  private kind: ConnectKind | null = null;
  private shiftT = new ShiftTracker();
  private knockG = new KnockGuard();
  private boostW = new BoostWatch();
  private soakP = new HeatSoakPredictor(settings().upgradedHx);
  private opcW = new OpcWatchdog();
  private cues = new CueEdges();
  private coach = new ShiftCoach();
  private wShift = new WatchShiftCues();
  private sl = new ShiftLight();
  private autoMode = new AutoMode();
  private autoOut: AutoModeOut | null = null; // the last sample's
  private targetHold = new ShiftTargetHold();
  private cueLead = new CueLead();
  private heatGuard = new HeatGuard();
  private gearTarget: number | null = null;
  private slStage: ShiftLightOut['stage'] = 'off';
  private wAlerts = new WatchAlerts();
  private peakBoost = 0;
  private gearT = new GearTracker();
  private gearSpeed = new GearSpeed();
  /** driving mode last written to the drive's log */
  private modeNoted: string | null = null;
  private shiftDet = new StandaloneShiftDetector();
  /** wrist throw vs ratio gear (telemetry-core wristGear.ts) */
  readonly wristGear = new WristGearCheck();
  private baro = new BaroGrade();
  private baroSub: { remove(): void } | null = null;
  /** newest phone barometer reading */
  private hpa: { v: number; at: number } | null = null;
  private sources = new SourceCheck();
  private sourceOut: SourceOut | null = null;
  private steps = new SpeedSteps();
  private phoneTimer: ReturnType<typeof setInterval> | null = null;
  private stillSince: number | null = null;
  private launch: { goAt: number; reactionMs: number | null; peakG: number; shift12Ms: number | null; hit60: boolean; until: number } | null = null;
  private weatherFor: number | null = null; // trip id waiting for a GPS fix to fetch weather
  private stopHr: (() => void) | null = null;
  private running = false;
  private paused = false; // scanner borrows the adapter
  private values: Record<string, number> = {};
  /** Per-channel last-update time and update rate (EMA of the interval), for source/confidence badges. */
  private seenAt: Record<string, number> = {};
  /** PID keys with a new reading since the last sample (recorded with the trip: honest capture rates in ZLink Studio) */
  private freshKeys = new Set<string>();
  private interval: Record<string, number> = {};
  private mark(obj: Record<string, number | null | undefined>, t = Date.now()) {
    for (const k in obj) {
      if (obj[k] == null) continue;
      const prev = this.seenAt[k];
      if (prev != null && t > prev) this.interval[k] = this.interval[k] == null ? t - prev : this.interval[k] * 0.8 + (t - prev) * 0.2;
      this.seenAt[k] = t;
      if (!k.startsWith('_')) this.freshKeys.add(k);
    }
  }
  /** Source, confidence, origin and rate for one live channel (Live-screen bottom sheet). */
  channelInfo(key: string): ChannelMeta {
    const setup: Setup = this.state.status !== 'live' ? 'none' : this.kind === 'sim' ? 'sim' : this.kind === 'phone' ? 'phone' : 'obd';
    const alias: Record<string, string> = { throttle: this.values.pedal != null ? 'pedal' : 'throttle', boost: 'map', gear: 'rpm', intensity: 'speed', gLat: '_imu', gLon: '_imu', icEff: 'iat', knock: 'timing' };
    const gpsBackup = setup === 'obd' && key === 'speed' && this.sourceOut?.speedFrom === 'gps';
    const k = gpsBackup ? 'gpsSpd' : alias[key] ?? key;
    const now = Date.now();
    const seen = key === 'hr' ? (this.state.hr != null ? watchLastHeard() : null) : this.seenAt[k] ?? null;
    const iv = this.interval[k];
    const hasValue = key === 'hr' ? this.state.hr != null : key === 'gLat' || key === 'gLon' || key === 'intensity' || gpsBackup ? this.state.sample != null : this.values[k] != null;
    const slots = customChannels().map((c) => c.key);
    const meta = channelMeta(key, {
      setup, hasValue, ageMs: seen != null ? now - seen : null, hz: iv ? Math.round((1000 / iv) * 10) / 10 : null,
      watchLinked: (() => { const h = watchLastHeard(); return h != null && now - h < 30000; })(),
      slotAssigned: key === 'icEff' ? slots.includes('compOut') : key === 'knock' ? slots.includes('knock') : false,
    });
    return gpsBackup ? { ...meta, source: 'PHONE', origin: 'GPS', how: 'The car stopped sending its speed, so this is GPS speed. It lags about 1 s.' } : meta;
  }
  private tripKind: 'obd' | 'phone' | 'sim' = 'obd';
  private startRetryAt = 0;
  readonly rec = new TripRecorder(tripStore, {
    onStatus: rec => {
      if (rec.phase === 'finalizeFailed' && rec.error && rec.error !== this.state.rec.error) for (const id of rec.unfinished) noteEndedTrip(id, rec.error);
      this.set({ rec });
    },
    beforeSummary: async (id, meta, endedAt) => { await finishTripDiagnostics(id, meta.startedAt ?? endedAt, endedAt); },
    onFinalized: (id, summary, meta) => { releaseTripDiagnostics(id); return this.afterTrip(id, summary, meta.source); },
  });
  private lastFlush = 0;
  /** Engine Health, live part: the critical limits, and when to ask the car for trouble codes next */
  private critical = new CriticalMonitor();
  private codeScan = { at: Infinity, fails: 0 };
  private weatherTry = { at: 0, n: 0 };
  private speedAcceleration = new SpeedAcceleration();
  private handled = new HandledPhone();
  private loose = new LoosePhone();
  private tank = new FuelLevel();
  private standstill = new Standstill();
  private gLonObd = 0;
  private zeroRpmSince: number | null = null;
  private ecuSilentSince: number | null = null;
  private pedal = new PedalScale();
  private pedals = new PedalTracker();
  private downAdv = new DownshiftAdvisor();
  private tripModeMs = new Map<string, number>();
  private tripModeAt = 0;
  private manualStop = false;
  private runs = new RunTracker();
  private lastNotify = 0;
  private hist: Sample[] = [];
  private lastSlowTick: number | null = null;

  subscribe = (l: () => void) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  getSnapshot = () => this.state;
  private set(p: Partial<EngineState>, force = true) {
    this.state = { ...this.state, ...p };
    const now = Date.now();
    const frame = settings().stealth ? 250 : 33; // stealth mode: 4 fps, saves battery and heat
    if (force || now - this.lastNotify > frame) { // ~30 fps UI
      this.notify(now);
    } else if (this.trail == null) {
      // never drop the newest state: deliver it at the end of this frame instead (a dropped sample used to wait for
      // the next poll cycle, ~150-250 ms, before Coach saw it)
      this.trail = setTimeout(() => { this.trail = null; this.notify(Date.now()); }, Math.max(1, frame - (now - this.lastNotify)));
    }
  }
  private trail: ReturnType<typeof setTimeout> | null = null;
  /** when the newest rpm reply came back from the adapter (Coach lag probe) */
  private rpmArriveAt: number | null = null;
  /** feedWatch's shift light / downshift patch, merged into the sample's own set so both reach the screens together */
  private pendingPatch: Partial<EngineState> | null = null;
  private pendingForce = false;
  private notify(now: number) {
    if (this.trail != null) { clearTimeout(this.trail); this.trail = null; }
    this.lastNotify = now;
    const smp = this.state.sample;
    if (smp) coachLag.mark('emit', smp.t, now);
    this.listeners.forEach((l) => l());
  }

  /** Demo Drive only: hold / release the simulated clutch pedal */
  toggleSimClutch() { if (this.sim) this.sim.clutchHeld = !this.sim.clutchHeld; }
  /** CAN Diff Finder in Demo Drive: put the simulated pedal somewhere (null = back to the demo's own feet) */
  simPedal(pos: PedalPos | null) { if (this.sim) this.sim.pedalPos = pos; }
  /** Pedal scan in Demo Drive: the simulated brake pedal */
  simBrake(on: boolean) { if (this.sim) this.sim.brakeHeld = on; }
  /** Parking brake scan in Demo Drive: the simulated lever */
  simPark(on: boolean) { if (this.sim) this.sim.parkOn = on; }
  setSimDrag(on: boolean) { if (this.sim) this.sim.dragDemo = on; }

  /** one connection attempt at a time (auto-connect, car Bluetooth and Garage all come through here) */
  private connectBusy = false;
  get connectInFlight() { return this.connectBusy; }
  /**
   * opts.auto = attempt number from auto-connect (autoConnect.ts): a failed attempt leaves Live quietly offline ("--")
   * instead of an error, and only the first failure of a round goes into the black box.
   */
  async connect(kind: ConnectKind, opts: { auto?: number } = {}) {
    if (this.connectBusy) return false;
    this.connectBusy = true;
    try { return await this.connectOnce(kind, opts); } finally { this.connectBusy = false; }
  }

  private async connectOnce(kind: ConnectKind, opts: { auto?: number }) {
    // phone-only session running and an adapter shows up: upgrade in place, same trip
    if (this.kind === 'phone' && this.running && kind !== 'phone' && kind !== 'sim') return this.upgradeFromPhone(kind, opts);
    await this.disconnect();
    if (kind === 'phone') return this.startPhone();
    await this.recover();
    this.cueSid = Date.now().toString(36); this.cueSeq = 0;
    this.set({ ...initial, rec: this.rec.status, autoConnect: this.state.autoConnect, status: 'connecting', message: 'Connecting to adapter…' });
    this.kind = kind;
    try {
      let transport: Transport;
      if (kind === 'sim') {
        this.sim = new SimModel();
        this.sim.dragDemo = settings().driveMode === 'drag';
        this.simTimer = setInterval(() => this.sim!.step(0.02), 20);
        transport = simTransport(this.sim);
      } else {
        transport = 'ble' in kind ? await connectBle(kind.ble) : await connectClassic(kind.classic);
        setSettings({ lastAdapter: kind });
        await this.imu.start().catch(() => undefined);
        await this.gps.start(this.onFix).catch(() => undefined);
        await this.startBaro();
      }
      this.elm = new Elm327(transport);
      // auto-connect also tries while the car is off: silence is expected until the first rpm reading says otherwise
      blackBox.engineOff = opts.auto != null;
      this.set({ message: 'Talking to the car…' });
      await this.elm.init();
      const supported = this.elm.supportedDefs();
      if (!supported.length) throw new Error('Adapter connected, but the car did not answer. Is the ignition on?');
      blackBox.engineOff = false; // the ECU answers
      // Parked adapter check (Garage → Reliability): port voltage before live polling starts
      if (settings().parkedCheck) {
        const volts = await this.elm.readVoltage();
        const rpm = await this.elm.read(supported.find((p) => p.key === 'rpm') ?? supported[0]).catch(() => null);
        const pc = parkedVerdict(volts, supported.some((p) => p.key === 'rpm') ? rpm : null);
        this.set({ parked: pc });
        if (pc.verdict === 'low' && !pc.engineOn && kind !== 'sim') notifyCaution(4101, 'Car battery is low', pc.text);
        if (!pc.engineOn && volts != null) this.restingV = volts;
      }
      await this.readReadiness(this.elm).catch(() => null);
      adapterDiag(this.elm, transport.name);
      blackBox.event('obdConnect', `Connected: ${adapterLabel(this.elm)}, protocol ${this.elm.protocol}, ${supported.length} PIDs`);
      this.set({
        status: 'live', source: transport.name, supported, message: `Protocol ${this.elm.protocol}`,
        adapter: adapterLabel(this.elm),
      });
      this.helloAt = Date.now();
      activateKeepAwakeAsync('zlink').catch(() => undefined);
      this.imu.onLon = (g, t) => this.onImu(g, t);
      this.soakP = new HeatSoakPredictor(settings().upgradedHx);
      this.coach = new ShiftCoach();
      loadHabits().then((h) => { h.cells.forEach((c) => this.coach.habits.cells.set(c.key, c)); this.coach.habits.trips = h.trips; }).catch(() => undefined);
      this.opcW = new OpcWatchdog();
      this.wShift = new WatchShiftCues(); this.wAlerts = new WatchAlerts(); this.peakBoost = 0; this.cool = new CooldownTracker(); this.sl = new ShiftLight(); this.autoMode = new AutoMode(); this.targetHold = new ShiftTargetHold(); this.cueLead = new CueLead(); this.heatGuard = new HeatGuard(); this.autoOut = null; this.gearTarget = null; this.slStage = 'off';
      if (await initWatch()) { this.stopHr?.(); this.stopHr = startHeartRate(); }
      setWatchSession(true);
      this.running = true;
      this.loop();
    } catch (e: any) {
      const quiet = opts.auto != null && opts.auto > 1;
      if (kind !== 'sim' && !quiet) { blackBox.event('obdError', `Connect failed${opts.auto ? ' (auto-connect)' : ''}: ${e?.message ?? e}`); if (opts.auto == null) blackBox.snapshot('connect failed', Date.now(), true); }
      await this.disconnect(false);
      if (opts.auto != null) this.set({ ...initial, rec: this.rec.status, autoConnect: this.state.autoConnect, status: 'idle', message: `Adapter not answering yet: ${e?.message ?? e}` });
      else this.set({ status: 'error', message: e?.message ?? String(e) });
      return false;
    }
    return this.state.status === 'live';
  }

  /** "Connected" sound: once per drive, on the first speed reading, and only if that says parked. */
  private helloAt: number | null = null;
  private helloDone = false;
  private endedParked = false;
  private hello(speed: number | null) {
    const sim = this.kind === 'sim';
    if (speed == null && !sim) { if (Date.now() - this.helloAt! > 10_000) this.helloAt = null; return; }
    this.helloAt = null;
    if (!sim && (this.helloDone || speed! >= MOVING_KMH)) return;
    if (!sim) this.helloDone = true;
    sound('handshake');
  }
  /** what the signature sounds need to know about the car */
  carNow() {
    const real = this.state.status === 'live' && this.kind !== 'sim' && this.kind !== 'phone';
    const s = this.state.sample, now = Date.now();
    if (this.kind === 'phone' && this.state.status === 'live') return { link: 'real' as const, speed: this.fix?.speed ?? null, speedAgeMs: this.fixAt != null ? now - this.fixAt : null, recording: this.state.recording };
    return { link: real ? 'real' as const : this.kind === 'sim' ? 'sim' as const : 'none' as const, speed: s?.speed ?? null, speedAgeMs: this.seenAt.speed != null ? now - this.seenAt.speed : null, recording: this.state.recording };
  }

  setAutoConnect(a: AutoConnectState) { this.set({ autoConnect: a }); }
  /** Disconnect pressed: the session ends and auto-connect stays off until you connect again. */
  async userDisconnect() { autoConnect.hold(); await this.disconnect(); }

  async disconnect(reset = true) {
    this.running = false;
    this.endTakeover();
    if (this.state.recording || this.rec.status.phase === 'starting') await this.stopTrip(false, this.endHint ?? 'disconnect');
    this.endHint = null; this.sessionOrigin = null;
    if (this.simTimer) clearInterval(this.simTimer);
    this.simTimer = null;
    this.sim = null;
    this.imu.stop();
    this.stopHr?.(); this.stopHr = null;
    setWatchSession(false);
    if (this.phoneTimer) clearInterval(this.phoneTimer);
    this.phoneTimer = null;
    this.baroSub?.remove(); this.baroSub = null; this.imu.onPressure = null;
    this.hpa = null; this.baroFedAt = 0; this.sources = new SourceCheck(); this.sourceOut = null; this.steps = new SpeedSteps();
    this.imu.onLon = null;
    stopSoundMeter();
    this.gps.stop();
    this.handled = new HandledPhone(); this.loose = new LoosePhone(); this.tank = new FuelLevel();
    this.fix = null; this.fixAt = null; this.ecuSilentSince = null;
    await this.elm?.close().catch(() => undefined);
    this.elm = null;
    this.values = {};
    this.seenAt = {}; this.interval = {}; this.freshKeys.clear();
    this.speedAcceleration.reset(); this.gLonObd = 0; this.lastWatchRetry = -Infinity;
    this.hist = [];
    this.manualStop = false;
    this.runs = new RunTracker();
    this.shiftT = new ShiftTracker();
    this.knockG = new KnockGuard();
    this.downAdv = new DownshiftAdvisor();
    this.pedals = new PedalTracker();
    this.boostW = new BoostWatch();
    this.gearT = new GearTracker(); this.gearSpeed = new GearSpeed();
    this.wristGear.reset();
    this.shiftDet = new StandaloneShiftDetector();
    this.baro = new BaroGrade();
    deactivateKeepAwake('zlink');
    if (reset) this.set({ ...initial, rec: this.rec.status, autoConnect: this.state.autoConnect });
  }

  /**
   * Let the scanner use the adapter exclusively, one caller at a time. Waits until the poll loop has really stopped: a
   * passive listen changes the adapter's reply format, so a normal request must not slip in between. A cycle that also
   * reads trouble codes can take several seconds; the limit only matters when the loop is stuck reconnecting.
   */
  pause<T>(fn: (elm: Elm327) => Promise<T>): Promise<T> {
    this.pausers++;
    this.paused = true;
    const run = async () => {
      try {
        if (!this.elm) throw new Error('Not connected');
        for (const t0 = Date.now(); !this.parked && this.running && Date.now() - t0 < 10_000;) await new Promise((r) => setTimeout(r, 25));
        return await fn(this.elm);
      } finally {
        await this.elm?.engineHeader().catch(() => undefined);
        if (--this.pausers === 0) this.paused = false;
      }
    };
    const p = this.pauseQ.then(run, run);
    this.pauseQ = p.catch(() => undefined);
    return p;
  }
  private pausers = 0;
  private parked = false;
  private pauseQ: Promise<unknown> = Promise.resolve();

  private async loop() {
    // Fast: RPM, speed, throttle, MAP, load... every cycle. Slow: one temp/etc per cycle.
    // Custom Mode 22 channels: about once a second.
    const fast = this.state.supported.filter((p) => p.rate === 'fast');
    // trip distance, odometer and the like barely move: they get one turn in ten
    const slow = this.state.supported.filter((p) => p.rate === 'slow' && !RARE.has(p.key)), rare = this.state.supported.filter((p) => p.rate === 'slow' && RARE.has(p.key));
    const pullSet = pullPids(this.state.supported);
    let turn = 0, rareIdx = 0;
    // Medium (e.g. actual torque): one every third cycle. A 7th "fast" PID would cost a whole extra request per cycle
    // because the adapter batches at most 6 (first drive: 5.2 Hz with torque every cycle).
    const medium = this.state.supported.filter((p) => p.rate === 'medium');
    let clutchMiss = 0, brakeMiss = 0, brakeAsked = 0, clutchAsked = 0, clutchAt = 0, slowIdx = 0, mediumIdx = 0, customIdx = 0, wheelIdx = 0, failures = 0, lastCustom = 0, lastWheel = 0, cycleN = 0;
    let cycles = 0, cycleT0 = Date.now(), lastCycleEnd: number | null = null;
    this.plan = null; this.canStream = !!this.elm?.isStn;
    while (this.running && this.elm) {
      if (this.paused) { this.parked = true; await new Promise((r) => setTimeout(r, 50)); lastCycleEnd = null; continue; }
      this.parked = false;
      const cStart = Date.now();
      let emitted = false;
      // Black box: the loop itself stalled between cycles (JS thread busy, app paused by Android)
      if (lastCycleEnd != null && cStart - lastCycleEnd > 1000 && this.kind !== 'sim') {
        blackBox.event('note', `Poll loop paused ${((cStart - lastCycleEnd) / 1000).toFixed(1)} s between cycles (app busy or paused by Android, not the adapter)`, lastCycleEnd);
      }
      try {
        // Coach on screen: priority polling. A clutch frame found by the CAN Diff Finder also streams on the other
        // tabs when the adapter can do it, so shifts are timed (and recorded) wherever you are in the app.
        const clutchCh = customChannels().find((c) => c.key === 'clutchSw');
        if (clutchCh?.can && this.canStream && this.ecuSilentSince == null && (!this.sim || this.sim.realCan)) {
          if (await this.streamLoop(clutchCh)) { failures = 0; lastCycleEnd = null; cycles = 0; cycleT0 = Date.now(); continue; }
        }
        const prio = this.coachOpen ? (this.plan ??= new PriorityPlan(tiers(this.state.supported), this.elm.batch)) : null;
        const fr = prio ? await this.readHigh(prio) : await this.elm.readMany(fast);
        if (fr.rpm != null) this.rpmArriveAt = Date.now();
        Object.assign(this.values, fr); this.mark(fr);
        // the ECU stops answering a few seconds after the engine is switched off
        if (fast.length && !Object.keys(fr).length) this.ecuSilentSince ??= cStart; else this.ecuSilentSince = null;
        // engine off a minute and no trip open: close everything so nothing runs (or drains) in the background
        if (this.kind !== 'sim' && shouldCloseForEngineOff(this.ecuSilentSince, cStart, this.state.recording)) { await this.closeAfterKeyOff('engine off for 60 s'); return; }
        // publish right after the fast batch (rpm, speed, pedal, boost): the slower requests below would otherwise hold
        // fresh rpm back by one or two adapter round trips (~60 ms each on the MX+). Their values join the next sample.
        this.emit(Date.now()); emitted = true;
        if (prio) {
          const g = prio.next(Date.now(), this.pulling());
          if (g) { const r = await this.elm.readFast(g); Object.assign(this.values, r); this.mark(r); }
        }
        if (!prio && medium.length && cycleN++ % 3 === 0) {
          const r = await this.elm.readAll(medium[mediumIdx++ % medium.length]);
          Object.assign(this.values, r); this.mark(r);
        }
        // on the gas: mixture, timing and turbo speed in one request, three turns out of four; temperatures keep the fourth
        turn++;
        if (!prio && pullSet.length && turn % 4 !== 0 && this.pulling()) {
          const r = await this.elm.readMany(pullSet);
          Object.assign(this.values, r); this.mark(r);
        } else if (!prio && rare.length && turn % 10 === 5) {
          const r = await this.elm.readAll(rare[rareIdx++ % rare.length]);
          Object.assign(this.values, r); this.mark(r);
        } else if (!prio && slow.length) {
          const r = await this.elm.readAll(slow[slowIdx++ % slow.length]);
          Object.assign(this.values, r); this.mark(r);
        }
        // Polling budget: wheel-speed DIDs (ws_*) run at 10 Hz each, in Drag mode ONLY, so the other
        // modes keep the whole bus for RPM / boost / throttle. Other Mode 22 channels share ~1 query/s.
        const all = customChannels();
        const drag = settings().driveMode === 'drag';
        const wheels = drag ? all.filter((c) => isWheelSlot(c.key) && !c.can) : [];
        const cc = all.filter((c) => !isWheelSlot(c.key) && c.key !== 'clutchSw' && c.key !== 'brakeSw' && c.key !== 'parkBrake' && !c.can);
        const brakeCh = all.find((c) => c.key === 'brakeSw' && !c.can);
        const setBrake = (b: number[] | null) => {
          brakeAsked = Date.now();
          const v = b ? evalFormula(brakeCh!.formula, b) : null;
          if (v != null) { brakeMiss = 0; this.values.brakeSw = v; this.mark({ brakeSw: v }); }
          else if (++brakeMiss >= 3) delete this.values.brakeSw; // N/A, not a pedal frozen on or off
        };
        // the clutch switch (once found on the car) is read every cycle: a shift lasts ~0.3-0.6 s, so the shared
        // 1 query/s would miss most presses. On the gas with the pedal up, rpm needs the time more (clutchDue)
        if (clutchCh?.can) {
          // a broadcast frame can't be asked for: only streaming (above) reads it. Otherwise N/A, never a frozen pedal
          if (!this.sim || this.sim.realCan) delete this.values.clutchSw;
        } else if (clutchCh) {
          if (clutchDue(Date.now() - clutchAsked, this.state.sample?.throttle ?? 0, clutchOf(this.values))) {
            clutchAsked = Date.now();
            const b = await this.elm.query22Fast(clutchCh.did, clutchCh.header);
            await this.elm.engineHeader();
            const v = b ? evalFormula(clutchCh.formula, b) : null, at = Date.now();
            if (brakeCh && brakeCh.did === clutchCh.did && brakeCh.header === clutchCh.header) setBrake(b); // both switches in one answer
            if (v != null) {
              // the switch moved between the previous answer and this one, which can be further apart than two samples
              if (this.values.clutchSw != null && this.values.clutchSw !== v) this.flip = { t: at - (at - clutchAt) / 2, resMs: Math.max(1, at - clutchAt) };
              clutchMiss = 0; clutchAt = at; this.values.clutchSw = v; this.mark({ clutchSw: v });
            } else if (++clutchMiss >= 3) delete this.values.clutchSw; // stopped answering: N/A, not a frozen pedal
          }
        } else if (!this.sim) delete this.values.clutchSw;
        if (!brakeCh) delete this.values.brakeSw;
        else if (brakeDue(Date.now() - brakeAsked, this.state.sample?.throttle ?? 0, brakeCh.header === '7E0')) {
          const b = await this.elm.query22Fast(brakeCh.did, brakeCh.header);
          await this.elm.engineHeader();
          setBrake(b);
        }
        if (!drag) for (const c of all) if (isWheelSlot(c.key)) delete this.values[c.key]; // stale wheel speeds must not feed slip
        if (wheels.length && Date.now() - lastWheel > 100 / wheels.length) {
          lastWheel = Date.now();
          const ch = wheels[wheelIdx++ % wheels.length];
          const b = await this.elm.query22(ch.did, ch.header);
          await this.elm.engineHeader();
          const v = b ? evalFormula(ch.formula, b) : null;
          if (v != null) { this.values[ch.key] = v; this.mark({ [ch.key]: v }); }
        } else if (cc.length && Date.now() - lastCustom > 1000 / cc.length) {
          lastCustom = Date.now();
          const ch = cc[customIdx++ % cc.length];
          const b = await this.elm.query22(ch.did, ch.header);
          await this.elm.engineHeader();
          const v = b ? evalFormula(ch.formula, b) : null;
          if (v != null) { this.values[ch.key] = v; this.mark({ [ch.key]: v }); }
        }
        if (!this.sim) await this.readPark(all.find((c) => c.key === 'parkBrake'), drag, (this.values.clutchSw ?? 0) >= 0.5);
        if (!this.paused) await this.scanCodesQuietly();
        failures = 0;
      } catch (e) {
        // key-off: the adapter sleeps and closes Bluetooth a few seconds after the ECU goes quiet. That ends the
        // session; it is not a dropout to reconnect to (Dec 17: 3 h stuck "reconnecting" in the background).
        if (this.kind !== 'sim' && failureIsKeyOff(this.ecuSilentSince, blackBox.engineOff)) {
          if (this.state.recording) await this.stopTrip(false, 'engine_off');
          await this.closeAfterKeyOff('adapter went to sleep after key-off');
          return;
        }
        // the app was frozen by Android and the adapter is gone now (the car may have been switched off meanwhile):
        // say so instead of filing an app error (Dec 18 9:56 PM drive)
        if (this.kind !== 'sim' && failureAfterPause(this.lastPause, Date.now())) {
          if (!this.pauseFailNoted) { this.pauseFailNoted = true; blackBox.event('note', `Adapter not answering after Android paused ZLink for ${Math.round(this.lastPause!.ms / 1000)} s (the car may have been switched off meanwhile)`); }
        } else if (!/^Timeout on /.test((e as Error)?.message ?? '')) blackBox.exception('OBD poll loop', e); // timeouts/adapter errors are already in via the wire tap; anything else is a bug
        // Two misses in a row usually means the Bluetooth link dropped (bumps, interference).
        // Reconnect in the background; the trip stays open and simply has a short gap.
        if (++failures >= 2 && this.kind !== 'sim') {
          const back = await this.reconnect();
          if (back === 'phone' || !this.running) return; // the phone carries on with this drive, or you pressed Disconnect
          if (back) { failures = 0; lastCycleEnd = null; continue; }
          await this.disconnect(false);
          this.set({ status: 'error', message: 'Lost connection to the car.' });
          setTimeout(() => autoConnect.kick('dropped'), 1000); // the adapter may come back (it's still the saved one)
          return;
        }
      }
      cycles++;
      const now = Date.now();
      // Black box: one cycle took far longer than usual. Keep the raw adapter lines so the slow command shows.
      const paused = this.kind !== 'sim' ? pauseNote(now - cStart, this.runtime()) : null;
      if (paused) {
        // timers stopped: Android froze the app (not the adapter being slow)
        this.lastPause = { endedAt: now, ms: now - cStart }; this.pauseFailNoted = false;
        blackBox.event('note', paused, cStart);
        if (!serviceRunning(tripServiceState())) setWatchSession(true); // retry the foreground service
      } else if (now - cStart > 1500 && this.kind !== 'sim' && !blackBox.engineOff) {
        blackBox.event('note', `Slow poll cycle: ${((now - cStart) / 1000).toFixed(1)} s for one round of requests`, cStart);
        blackBox.snapshot(`slow poll cycle (${((now - cStart) / 1000).toFixed(1)} s)`, now, true);
      }
      lastCycleEnd = now;
      if (now - cycleT0 > 2000) { const hz = (cycles * 1000) / (now - cycleT0); blackBox.pollHz = Math.round(hz * 10) / 10; this.set({ hz }, false); cycles = 0; cycleT0 = now; }
      if (!emitted) this.emit(now); // the fast batch failed: keep the screens ticking (stale rpm shows as stale)
      if (this.sim) await new Promise((r) => setTimeout(r, 15));
    }
  }

  // ---------------------------------------------------------------- Coach priority polling + broadcast clutch frame
  private plan: PriorityPlan | null = null;
  /** the adapter can stream (STN); cleared for the session when it turns out it can't */
  canStream = false;
  private flip: { t: number; resMs: number } | null = null;
  private lastFrameAt: number | null = null;

  private parkAt = 0;
  private parkMiss = 0;
  /** Parking brake, standing still only (rules: parkBrake.ts). */
  private async readPark(ch: CustomChannel | undefined, drag: boolean, clutchIn: boolean) {
    const now = Date.now(), v = this.values;
    const todo = ch && !ch.can ? parkRead({ speed: v.speed, rpm: v.rpm, throttle: this.state.sample?.throttle ?? 0, clutchIn, drag, ecuSilent: this.ecuSilentSince != null }, now - this.parkAt) : 'drop';
    if (todo === 'drop') { delete v.parkBrake; this.parkAt = 0; }
    if (todo !== 'read' || this.paused) return;
    this.parkAt = now;
    const b = await this.elm!.query22(ch!.did, ch!.header);
    await this.elm!.engineHeader();
    const x = b ? evalFormula(ch!.formula, b) : null;
    if (x != null) { this.parkMiss = 0; v.parkBrake = x; this.mark({ parkBrake: x }); }
    else if (++this.parkMiss >= 2) delete v.parkBrake;
  }

  /** foot down with the engine working: the moment mixture, timing and turbo speed matter */
  private pulling() { return isPull(this.state.sample?.throttle ?? 0, this.values.rpm ?? 0); }

  private async readHigh(p: PriorityPlan) {
    const out: Record<string, number> = {};
    for (const g of p.high) Object.assign(out, await this.elm!.readFast(g));
    return out;
  }

  /** One broadcast clutch frame. Returns true when the pedal switch changed. */
  private clutchFrame(ch: CustomChannel, f: CanFrame): boolean {
    const v = evalFormula(ch.formula, f.bytes);
    if (v == null) return false;
    const changed = this.values.clutchSw != null && this.values.clutchSw !== v;
    // the switch moved between the previous frame and this one
    if (changed && this.lastFrameAt != null) { const gap = Math.max(1, f.t - this.lastFrameAt); this.flip = { t: f.t - gap / 2, resMs: gap }; }
    this.lastFrameAt = f.t;
    this.values.clutchSw = v; this.mark({ clutchSw: v }, f.t);
    return changed;
  }

  /**
   * The adapter streams rpm, gas and the clutch frame by itself (Elm327.stream) instead of being asked for each. Ends
   * for the scanner, at disconnect, when replies stop, and for a short break every STREAM_BREAK_MS to read what doesn't
   * fit a stream (long replies, Mode 22 channels). false = this adapter can't do it: the caller polls instead.
   */
  private async streamLoop(ch: CustomChannel): Promise<boolean> {
    const elm = this.elm!, id = parseInt(ch.header, 16);
    const { list, rest } = periodics(tiers(this.state.supported));
    let t0 = 0, lastRpm = 0, lastClutch = 0, n = 0, rateAt = 0, stalled = false;
    this.lastFrameAt = null;
    delete this.values.brakeSw; // can't be asked for while streaming: N/A, never a frozen pedal
    const quiet = () => (this.values.clutchSw ?? 0) < 0.5 && (this.state.sample?.throttle ?? 0) < 40 && (this.values.rpm ?? 0) < 4000;
    const done = () => {
      const now = Date.now();
      if (!t0) t0 = rateAt = now; // first asked once the adapter is set up and listening
      stalled = now - Math.max(lastRpm, t0) > 1500; // replies come every ~40 ms
      if (lastClutch && now - lastClutch > 1000) delete this.values.clutchSw; // frame gone: N/A, not a frozen pedal
      const cur = customChannels().find((c) => c.key === 'clutchSw');
      return stalled || !this.running || this.paused || cur !== ch || (now - t0 > STREAM_BREAK_MS && quiet()) || now - t0 > 2 * STREAM_BREAK_MS;
    };
    const ok = await elm.stream(id, list, done, (v) => {
      Object.assign(this.values, v); this.mark(v);
      if (v.rpm == null) return;
      lastRpm = this.rpmArriveAt = Date.now(); n++;
      if (lastRpm - rateAt > 2000) { const hz = (n * 1000) / (lastRpm - rateAt); blackBox.pollHz = Math.round(hz * 10) / 10; this.set({ hz }, false); n = 0; rateAt = lastRpm; }
      this.emit(lastRpm);
    }, (f) => {
      lastClutch = f.t;
      if (this.clutchFrame(ch, f)) this.emit(f.t); // a press or release shows at once, not with the next rpm
    });
    if (!ok || (stalled && !lastRpm)) {
      this.canStream = false;
      blackBox.event('note', `Clutch: the adapter ${ok ? 'gave no replies while streaming' : 'refused streaming'}, polling instead`);
      return false;
    }
    if (!lastClutch) delete this.values.clutchSw;
    if (!this.running || this.paused) return true;
    // the break: a lost adapter shows here too, because these are normal requests
    const alive = await elm.readFast(tiers(this.state.supported).high.slice(0, 1));
    if (!Object.keys(alive).length) { this.ecuSilentSince = Date.now(); return true; } // engine off: normal polling takes it from here
    const show = (x: Record<string, number>) => { Object.assign(this.values, x); this.mark(x); if (x.rpm != null) { this.rpmArriveAt = Date.now(); this.emit(Date.now()); } };
    show(alive);
    const r = rest.length ? await elm.readMany(rest) : {};
    Object.assign(this.values, r); this.mark(r);
    for (const c of customChannels()) {
      if (c.can || isWheelSlot(c.key) || c.key === 'parkBrake' || c.key === 'brakeSw') continue;
      const b = await elm.query22(c.did, c.header);
      const v = b ? evalFormula(c.formula, b) : null;
      if (v != null) { this.values[c.key] = v; this.mark({ [c.key]: v }); }
    }
    await elm.engineHeader();
    await this.readPark(customChannels().find((c) => c.key === 'parkBrake'), settings().driveMode === 'drag', (this.values.clutchSw ?? 0) >= 0.5);
    if (!this.paused) await this.scanCodesQuietly();
    show(await elm.readFast(tiers(this.state.supported).high.slice(0, 1))); // fresh rpm going into the next setup
    return true;
  }

  /** GPS readings since the adapter dropped out: is the car still being driven? */
  private dropWatch: DropWatch | null = null;
  /** The adapter this drive lost: the phone records on its own and keeps trying to get it back. */
  private takeover: { kind: Exclude<ConnectKind, 'phone' | 'sim'>; timer: ReturnType<typeof setTimeout> | null; stillSince: number | null } | null = null;
  private endTakeover() { if (this.takeover?.timer) clearTimeout(this.takeover.timer); this.takeover = null; this.dropWatch = null; }

  /**
   * The adapter stayed away while the car kept moving: same trip, phone sensors only, until the adapter answers again
   * (upgradeFromPhone) or the car has been parked for 5 minutes. Everything the car sent is dropped, never shown frozen.
   */
  private goOnPhone(kind: Exclude<ConnectKind, 'phone' | 'sim'>) {
    this.elm = null; this.kind = 'phone';
    this.values = {}; this.seenAt = {}; this.interval = {}; this.freshKeys.clear();
    this.speedAcceleration.reset(); this.gLonObd = 0;
    this.ecuSilentSince = null; this.zeroRpmSince = null; this.stillSince = null; this.startCheckAt = Infinity;
    this.shiftT = new ShiftTracker(); this.shiftDet = new StandaloneShiftDetector(); this.gearT = new GearTracker(); this.gearSpeed = new GearSpeed(); this.wristGear.reset();
    this.set({ status: 'live', source: 'Phone sensors', supported: [], reconnecting: false, hz: 0, adapter: '', message: 'Adapter lost: recording with the phone, still looking for it', phone: { gear: null, shifts: 0, lastShiftMs: null, avgShiftMs: null, gradePct: null, gainM: 0, db: null, dbPeak: null, best060: null, last060: null, best600: null } });
    const take: NonNullable<TelemetryEngine['takeover']> = { kind, timer: null, stillSince: null };
    this.takeover = take;
    const retry = () => {
      take.timer = setTimeout(async () => {
        await this.connect(kind, { auto: 2 }).catch(() => undefined);
        if (this.takeover === take) retry();
      }, 20_000);
    };
    retry();
    if (this.phoneTimer) clearInterval(this.phoneTimer);
    this.phoneTimer = setInterval(() => this.phoneTick(), 50);
  }

  /**
   * Re-open the same adapter and resume without re-discovery. Retries with backoff for about a minute; after 30 s on a
   * car that is still moving the phone takes over the trip instead ('phone').
   */
  private async reconnect(): Promise<boolean | 'phone'> {
    const kind = this.kind, prev = this.elm;
    if (!kind || kind === 'sim' || kind === 'phone' || !prev) return false;
    this.set({ reconnecting: true, message: 'Reconnecting…' });
    const t0 = Date.now();
    blackBox.snapshot('adapter dropout (two failed polls in a row)', t0, true);
    this.linkEvent(t0, 'obdDrop');
    this.dropWatch = new DropWatch(t0);
    const usePhone = () => {
      this.linkEvent(Date.now(), 'obdLost', Date.now() - t0);
      blackBox.event('note', 'Car still moving by GPS: this drive goes on with the phone sensors, still looking for the adapter');
      this.dropWatch = null; this.goOnPhone(kind);
      return 'phone' as const;
    };
    await prev.close().catch(() => undefined);
    for (let i = 0; i < 25 && this.running; i++) {
      // wall-clock cap: Android can freeze timers in the background, so 25 tries must never stretch into hours
      if (Date.now() - t0 > 90_000) break;
      try {
        const tr = await openWithin(kind);
        const elm = new Elm327(tr);
        try { await elm.resume(prev); } catch (e) { await elm.close().catch(() => undefined); throw e; }
        if (!this.running) { await elm.close().catch(() => undefined); return false; }
        this.dropWatch = null;
        this.elm = elm;
        this.set({ reconnecting: false, dropouts: this.state.dropouts + 1, message: `Protocol ${elm.protocol}` });
        this.linkEvent(Date.now(), 'obdBack', Date.now() - t0);
        return true;
      } catch (e) {
        if (i === 0 || i % 5 === 4) blackBox.event('obdError', `Reconnect attempt ${i + 1} failed: ${(e as Error)?.message ?? e}`);
        if (this.running && this.state.recording && this.dropWatch?.takeOver(Date.now())) return usePhone();
        await new Promise((r) => setTimeout(r, Math.min(3000, 150 * 2 ** i)));
      }
    }
    // standing at a light right now, but driven since the drop: not a parked car
    if (this.running && this.state.recording && this.dropWatch?.driven) return usePhone();
    this.dropWatch = null;
    this.set({ reconnecting: false });
    this.linkEvent(Date.now(), 'obdLost', Date.now() - t0);
    return false;
  }

  /**
   * Key-off end of session: adapter, GPS, IMU, heart rate, watch session, foreground notification and keep-awake all
   * stop. The black box starts fresh here, so the key-off noise doesn't land in the next drive's report. The next
   * drive starts a clean session (car Bluetooth auto-start, or Connect).
   */
  private async closeAfterKeyOff(why: string) {
    const t = Date.now();
    await this.disconnect(false);
    blackBox.rollover(t);
    blackBox.event('note', `Previous session closed: ${why} (nothing left running in the background)`, t);
    this.set({ ...initial, rec: this.rec.status, autoConnect: this.state.autoConnect, status: 'idle', message: 'Engine off: ZLink stopped to save battery. It starts again with the car.' });
    autoConnect.kick('keyOff'); // still on screen: keep an eye out for the next start
  }

  /** Last time Android froze the app (a poll cycle over APP_PAUSE_MS), for telling a frozen app from a dropout. */
  private lastPause: { endedAt: number; ms: number } | null = null;
  private pauseFailNoted = false;
  /** App on screen? Screen on? Is the "Recording drive" foreground service running? Battery restrictions? */
  runtime(): RuntimeState {
    return { appState: AppState.currentState ?? null, screenOn: screenOn(), service: tripServiceState(), batteryUnrestricted: batteryUnrestricted(), backgroundRestricted: backgroundRestricted() };
  }
  /** AppState change while a session runs: logged, and a foreground service Android refused gets another try. */
  onAppState(next: string) {
    if (!this.running || this.kind === 'sim') return;
    const service = tripServiceState();
    if (next === 'active' && (!serviceRunning(service) || service === 'running (connectedDevice)')) setWatchSession(true); // started behind a locked screen: now with location
    if (this.state.recording) blackBox.event('note', `${next === 'active' ? 'App back on screen' : 'App left the screen'} (${runtimeText({ ...this.runtime(), appState: null })})`);
  }

  /** Fresh GPS / IMU subscriptions (trip start, or a sensor Android paused while recording). */
  private async restartSensors(which: 'gps' | 'imu' | 'both', why: string) {
    if (this.sim || this.kind == null) return;
    const now = Date.now();
    if (which !== 'gps') { this.lastImuRestart = now; this.imu.stop(); await this.imu.start().catch(() => undefined); }
    if (which !== 'imu') { this.lastGpsRestart = now; this.gps.stop(); await this.gps.start(this.onFix).catch(() => undefined); }
    if (why !== 'trip start') blackBox.event('note', `Restarted phone ${which === 'both' ? 'GPS + G-sensor' : which === 'gps' ? 'GPS' : 'G-sensor'}: ${why}`, now);
  }

  /** Watch link at trip start: re-check pairing (a failed send no longer sticks), restart heart rate, wake the watch. */
  private async refreshWatch() {
    if (this.sim || !settings().watch) return;
    if (await initWatch().catch(() => false)) {
      this.stopHr?.(); this.stopHr = startHeartRate();
      setWatchSession(true);
      sendWake();
    }
  }

  /** Adapter link changes, stored with the trip so replay can mark them (obdDrop / obdBack / obdLost / obdConnect). */
  private linkEvent(t: number, kind: 'obdDrop' | 'obdBack' | 'obdLost' | 'obdConnect', ms: number | null = null) {
    const text = { obdDrop: 'Adapter stopped answering: reconnecting', obdBack: 'Adapter back (fast resume)', obdLost: 'Adapter lost: gave up reconnecting', obdConnect: 'Adapter connected mid-trip (phone-only → OBD-II)' }[kind];
    blackBox.event(kind, text, t, ms);
    const id = this.state.tripId;
    if (id != null) this.rec.event(t, kind, ms);
  }

  /** One live sample. A bug here must not freeze the gauges: it's logged to the black box and the loop goes on. */
  private emit(t: number) {
    try { this.emitSample(t); } catch (e) { blackBox.exception('telemetry engine (sample)', e); }
  }
  private emitSample(t: number) {
    const v = this.sim ? Object.assign(this.values, this.sim.extras()) : this.values;
    const rpm = v.rpm ?? 0;
    if (!this.sim) this.baroValues(t);
    const src = this.sim ? null : this.checkSources(t, v);
    // the car's own reading (gear, shift timing and tire learning are matched to it); GPS only while the car sends none
    const speed = src?.speedFrom === 'gps' ? src.speed : v.speed ?? 0;
    // PID 49 isn't 0–100 on every car (RZ34: 12.9% foot off, 91% floored): scale it to the real pedal travel
    const throttle = v.pedal != null ? (this.sim ? v.pedal : this.pedal.feed(v.pedal)) : v.throttle ?? 0;
    if (!this.sim && this.kind !== 'phone') blackBox.engineOff = rpm < 1; // NO DATA with the engine off is expected, not a fault
    const boost = v.map != null ? v.map - (src?.baro ?? v.baro ?? 101.3) : 0;
    if (!this.sim) this.gLonObd = this.speedAcceleration.read(speed, this.seenAt.speed ?? null, t);
    let gLat: number, gLon: number, lat: number | null = null, lon: number | null = null, alt: number | null = null, heading: number | null = null;
    if (this.sim) {
      ({ gLat, gLon, lat, lon, alt, heading } = this.sim.st);
    } else {
      const now = Date.now();
      const imuOk = fresh(this.imu.lastAt, now, IMU_STALE_MS);
      if (imuOk) { this.imu.teach(this.gLonObd, speed); this.imu.autoZero(speed, t); }
      // Front to back from the car's speed, sideways from turn rate x speed. Not from the acceleration sensor: in 9 of
      // 11 drives from Dec 13-24, G fell to about a third of the real thing as soon as that sensor took over. The pattern
      // fits a phone that takes braking or cornering lasting over a second or two for tilt and subtracts it.
      ({ gLat, gLon } = safeFallbackG(imuOk ? ((speed / 3.6) * this.imu.yawRate) / 9.81 : 0, this.gLonObd));
      if (settings().flipLateral) gLat = -gLat;
      if (this.kind !== 'phone' && v.speed != null && this.standstill.feed(t, speed, throttle)) gLat = gLon = 0;
      if (this.fix && fresh(this.fixAt, now, GPS_STALE_MS)) {
        if ((this.fix.acc ?? 0) <= GPS_MAX_ERROR_M) ({ lat, lon, alt, heading } = this.fix);
      }
      if (this.state.recording) {
        if (shouldRestartSensor(this.imu.lastAt, now, IMU_RESTART_AFTER_MS, this.lastImuRestart, speed > 3)) this.restartSensors('imu', `no G-sensor data for 3 s while moving (${runtimeText({ appState: AppState.currentState, screenOn: screenOn() })})`).catch(() => undefined);
        if (shouldRestartSensor(this.fixAt, now, GPS_RESTART_AFTER_MS, this.lastGpsRestart, speed > 10)) this.restartSensors('gps', `no GPS fix for 15 s while moving (${runtimeText({ appState: AppState.currentState, screenOn: screenOn() })})`).catch(() => undefined);
      }
    }
    // the raw reading decides, also when the lines above already refused it. While the phone is handled: speed change only.
    const imuLive = !this.sim && fresh(this.imu.lastAt, Date.now(), IMU_STALE_MS);
    const held = this.handled.feed(t, gLat, gLon, imuLive ? Math.abs(((speed / 3.6) * this.imu.yawRate) / 9.81) : 0, this.loose.feed(t, speed, imuLive ? this.imu.pose() : {}));
    if (held.handled) { gLat = 0; gLon = plausibleCarG(this.gLonObd) ? this.gLonObd : 0; }
    const gTot = Math.hypot(gLat, gLon);
    if (this.sim) this.mark(v, t);
    this.mark({ _imu: 1 }, t);
    const phoneOnly = this.kind === 'phone';
    // speed alone can't tell gears apart: phone-only shows -- rather than guess (gearSelect.ts)
    // the car's speed trails its rpm: without carrying it forward the gear, and the shift cue, went blank on the gas (GearSpeed)
    const gearKmh = this.sim || phoneOnly || src?.speedFrom === 'gps' || v.speed == null ? speed : this.gearSpeed.feed(speed, this.seenAt.speed ?? t, t, settings().speedSteps === true);
    const pick = selectGear(this.gearT, phoneOnly ? 'phone' : this.sim ? 'sim' : 'obd', rpm, speed, t, settings(), gearKmh, clutchOf(v) === true);
    this.wristGear.calibrated = !!settings().gateProfile && this.watchUp === true && !phoneOnly;
    // GPS speed trails by a second: no gear from it
    const gear = src?.speedFrom === 'gps' && !phoneOnly ? null : pick.known ? this.wristGear.filter(pick.gear, t) : pick.gear;
    if (pick.neutral !== this.state.neutral) this.set({ neutral: pick.neutral }, false);
    const s: Sample = { t, lat, lon, alt, heading, speed, rpm, throttle, boost, gear, gLat, gLon, gTot, intensity: 0, v: { ...v }, fresh: [...this.freshKeys] };
    this.freshKeys.clear();
    s.intensity = intensityOf(s);

    // every source is recorded, also the ones that aren't shown (crossCheck.ts)
    if (src) {
      if (v.speed != null || src.speedFrom === 'gps') s.v.spd = src.speed;
      if (this.takeover || (src.speedFrom === 'gps' && !phoneOnly)) { s.v.spdGps = 1; delete s.v.speed; }
      if (v.map != null) s.v.baroRef = Math.round(src.baro * 100) / 100;
      if (this.fix && fresh(this.fixAt, Date.now(), 2000)) {
        if (this.fix.speed != null) s.v.gpsSpd = Math.round(this.fix.speed * 10) / 10;
        if (this.fix.acc != null) s.v.gpsAcc = Math.round(this.fix.acc * 10) / 10;
        if (this.fix.altAcc != null) s.v.gpsAltAcc = Math.round(this.fix.altAcc * 10) / 10;
        s.v.gpsAge = Math.max(0, Date.now() - this.fix.t); // how old the position is by GPS time
      }
      if (this.hpa && t - this.hpa.at < 5000) s.v.phoneBaro = Math.round(this.hpa.v * 100) / 100;
    }

    // Derived channels (recorded with the trip so playback and summaries can use them)
    const gpsSpeed = this.sim ? this.sim.st.speed : this.fix && fresh(this.fixAt, Date.now(), 2000) ? this.fix.speed : null;
    const set = settings();
    if (v.fuel != null) s.v.fuel = this.tank.feed(t, v.fuel);
    const slip = wheelSlip(v, gpsSpeed);
    if (slip != null) s.v.slip = slip;
    // cornering from yaw rate × road speed: needs no learned mount angle (Dec 24: the phone put braking on the side axis)
    if (imuLive && speed > 3 && !held.handled) {
      const turn = ((speed / 3.6) * this.imu.yawRate) / 9.81;
      if (plausibleCarG(turn)) s.v.turnG = turn;
    }
    const hr = currentHr(t);
    if (hr != null) s.v.hr = hr;
    // outside temperature: the weather at the trip's start (the car's own PID 46 read up to 27 °F low on the Dec 17-25 drives)
    const outside = this.sim ? this.sim.st.ambient : this.state.weather?.tempC;
    if (outside != null) s.v.ambient = outside;
    if (this.weatherFor != null && t >= this.weatherTry.at && this.fix && fresh(this.fixAt, Date.now(), GPS_STALE_MS) && !this.sim) this.loadWeather(this.weatherFor, this.fix.lat, this.fix.lon);
    const ic = icEfficiency(v, boost, set.iatLocation);
    if (ic) s.v.icEff = ic.eff;
    const knock = this.knockG.feed(s);
    // measured knock (a Mode 22 knock channel) is recorded as knockRet; the timing-based guess as knockEst, so trip
    // stats never count a guess as a knock event. Only measured knock may warn, sound or buzz the watch.
    const realKnock = this.knockG.estimated ? 0 : knock;
    if (knock >= 0.5) s.v[this.knockG.estimated ? 'knockEst' : 'knockRet'] = knock;
    const taper = this.boostW.feed(s);
    const dm = concreteMode(set.driveMode); // AUTO runs everything as Daily except the shift point (feedWatch)
    const shift = s.v.spdGps ? null : this.shiftT.feed(s, set, dm); // GPS speed is too late to time a shift
    const soak = this.soakP.feed(s, set);
    const opc = this.opcW.feed(s, set);
    if (shift && !this.sim) this.coach.onShift(shift, dm); // a demo shift is not yours
    if (shift?.kind === 'up' && !set.stealth) sound('shift'); // the higher gear locked in (Motorsport sounds only)
    if (this.helloAt != null) this.hello(v.speed ?? null);
    const aim = this.aimShift(s, v, set, shift);
    const coach = this.coach.feed(s, set, aim.drive, this.lightGas(set), aim);
    const hud = { ...this.shiftT.hud, upshift: coach.active };
    this.cues.update({
      shiftDaily: coach.cue === 'shiftDaily', shiftSport: coach.cue === 'shiftSport', shiftRace: coach.cue === 'shiftRace', revMatch: !!hud.revMatch && !hud.revMatch.inWindow, revMatchHit: !!hud.revMatch?.inWindow,
      knock: realKnock >= 2, oilPressure: !!opc && opc.kind !== 'lag' && (this.kind === 'sim' || set.verifiedSensors.includes('oilPress')), heatSoak: !!soak && soak.pullsLeft === 0 && soak.delta > 15,
      reconnect: this.state.reconnecting,
    }, t);
    this.feedWatch(s, v, realKnock, slip, set, aim);
    for (const e of this.critical.feed({
      t, rpm, voltage: v.voltage ?? null, coolantF: v.coolant != null && !tempLost(v.coolant, this.ageOf('coolant', t)) ? v.coolant * 1.8 + 32 : null, oilTempF: v.oil != null && !tempLost(v.oil, this.ageOf('oil', t)) ? v.oil * 1.8 + 32 : null,
      oilPsi: v.oilPress != null && set.verifiedSensors.includes('oilPress') ? v.oilPress * 0.1450377 : null, coolantLimitF: set.coolantHotC * 1.8 + 32,
    })) this.criticalAlert(e, set);
    // pedal strip: same tracker as Trip Replay. The shift point goes into the recording so replay can show the same target.
    const shiftTgt = this.pendingPatch?.shiftLight?.target ?? null;
    if (shiftTgt != null) s.v.shiftTgt = shiftTgt;
    const down = this.pendingPatch && 'downshift' in this.pendingPatch ? this.pendingPatch.downshift ?? null : this.state.downshift;
    const pedals = phoneOnly ? null : this.pedals.feed({
      t, gas: gasOf(s), clutch: clutchOf(v), rpm, gear, kph: speed, gLon, target: shiftTgt, down,
      shift: shift ? { from: shift.from, to: shift.to, quality: shift.quality } : null, flip: this.flip, tireCircM: set.tireCircM,
    });
    this.flip = null;
    if (pedals?.edge && this.state.recording) this.rec.event(Math.round(pedals.edge.t), pedals.edge.kind, pedals.edge.ms, Math.round(pedals.edge.resMs));
    const slowTick = Math.floor(t / 1000) !== Math.floor((this.lastSlowTick ?? 0) / 1000);
    if (slowTick) { this.lastSlowTick = t; this.watchHealth(t, set.watch); }
    const cd = this.cool.feed({ t, kph: speed, rpm, boostKpa: boost, oilC: v.oil ?? null });
    if (cd.started) this.callout(`Turbo cool-down. Idle about ${cd.totalSec} seconds before switching off.`);

    // peaks
    const peaks = { ...this.state.peaks };
    // a G peak counts once nothing impossible followed it: a phone being picked up climbs through believable numbers first
    for (const g of held.settled) for (const [k, x] of [['gLat', Math.abs(g.gLat)], ['gLon', Math.abs(g.gLon)], ['gTot', Math.hypot(g.gLat, g.gLon)]] as const) peaks[k] = Math.max(peaks[k] ?? 0, x);
    for (const k of PEAK_KEYS) {
      const val = k in s ? Math.abs((s as any)[k]) : v[k];
      if (val != null && (peaks[k] == null || val > peaks[k])) peaks[k] = val;
    }
    const newRuns = this.runs.feed(s);
    this.launchTick(s, newRuns);
    for (const r of newRuns) {
      const imp = set.units === 'imperial';
      if (r.kind === '0-60 mph') this.callout(`0 to 60: ${r.seconds.toFixed(1)} seconds`);
      if (r.kind === '60-0 mph') this.callout(`60 to 0: ${imp ? Math.round(r.distM * 3.281) + ' feet' : Math.round(r.distM) + ' metres'}`);
      const p = this.state.phone;
      if (p && r.kind === '0-60 mph') this.set({ phone: { ...p, last060: r.seconds, best060: Math.min(r.seconds, p.best060 ?? r.seconds) } }, false);
      if (p && r.kind === '60-0 mph') this.set({ phone: { ...p, best600: Math.min(r.distM, p.best600 ?? r.distM) } }, false);
    }
    this.hist.push(s);
    while (this.hist.length && t - this.hist[0].t > 60000) this.hist.shift();
    if (this.rpmArriveAt != null) coachLag.mark('arrive', s.t, this.rpmArriveAt);
    this.set({
      sample: s, history: this.hist, peaks, imuLearned: this.sim ? 1 : this.imu.learned,
      drag: { status: this.runs.status, elapsed: this.runs.elapsed, distM: this.runs.distM },
      shiftHud: hud, coach, pedals, knock: { retard: knock, estimated: this.knockG.estimated }, ic, taper, soak, hr,
      ...(opc ? { opc } : {}),
      ...(slowTick || cd.started ? { warmupSec: warmupEta(this.hist, set.oilWarmC), cooldownSec: cd.active ? cd.leftSec : 0, cooldownTotal: cd.totalSec } : {}),
      ...(shift ? { shifts: [...this.state.shifts.slice(-49), shift] } : {}),
      ...(newRuns.length ? { runs: [...this.state.runs, ...newRuns] } : {}),
      ...(this.pendingPatch ?? {}),
    }, newRuns.length > 0 || shift != null || this.pendingForce);
    this.pendingPatch = null; this.pendingForce = false;
    this.record(s);
  }

  /** Which sensor each reading comes from right now; what changes goes in the drive's log. */
  private checkSources(t: number, v: Record<string, number>): SourceOut {
    const phone = this.kind === 'phone', now = Date.now();
    if (!phone && v.speed != null) {
      const k = this.steps.feed(v.speed);
      if (k != null && k !== settings().speedSteps) { setSettings({ speedSteps: k }); if (k) blackBox.event('note', 'This car sends its speed in 2 km/h steps, rounded down: ZLink adds 0.6 mph to match GPS', t); }
    }
    const out = this.sources.feed({
      t, car: v.speed ?? null, carAge: v.speed != null ? this.ageOf('speed', t) : null,
      gps: phone ? null : this.fix?.speed ?? null, gpsAge: this.fixAt != null ? now - this.fixAt : null, gpsAccM: this.fix?.acc ?? null,
      gLon: this.gLonObd, stepped: !phone && settings().speedSteps === true,
      carBaro: v.baro ?? null, carBaroAge: this.ageOf('baro', t), phoneHpa: this.hpa?.v ?? null, phoneAge: this.hpa ? now - this.hpa.at : null,
    });
    // phone-only: GPS is the speed; phoneTick already zeroes it when fixes stop
    if (phone) { out.speed = v.speed ?? 0; out.speedFrom = 'car'; out.notes = []; }
    for (const n of out.notes) blackBox.event('note', n, t);
    return (this.sourceOut = out);
  }
  /** The second opinion on a reading, for the sheet behind a tile: null when nothing else measures it. */
  compare(key: string): { from: string; other: string; value: number | null; unit: 'kmh' | 'kPa'; agree: boolean } | null {
    const o = this.sourceOut;
    if (!o || this.kind === 'phone' || this.sim) return null;
    if (key === 'speed') return { from: o.speedFrom === 'gps' ? 'GPS (car not sending)' : 'Car', other: o.speedFrom === 'gps' ? 'Car' : 'GPS', value: o.speedFrom !== 'gps' && fresh(this.fixAt, Date.now(), 3000) ? this.fix?.speed ?? null : null, unit: 'kmh', agree: !o.mismatch.speed };
    if (key === 'boost') return { from: o.baroFrom === 'phone' ? 'Phone barometer' : o.baroFrom === 'car' ? 'Car air pressure' : 'Standard air pressure', other: o.baroFrom === 'phone' ? 'Car air pressure' : 'Phone barometer', value: o.baroFrom === 'phone' ? this.values.baro ?? null : this.hpa ? this.hpa.v / 10 : null, unit: 'kPa', agree: !o.mismatch.baro };
    return null;
  }

  private loadWeather(tripId: number, lat: number, lon: number) {
    this.weatherFor = null;
    fetchWeather(lat, lon).then(async (w) => {
      if (!w) { // no signal in the garage is common: two more tries, a minute apart
        if (++this.weatherTry.n < 3 && this.state.tripId === tripId) { this.weatherTry.at = Date.now() + 60_000; this.weatherFor = tripId; }
        return;
      }
      await setTripWeather(tripId, w).catch(() => undefined);
      if (this.state.tripId === tripId) this.set({ weather: w });
    }).catch(() => undefined);
  }

  /** The only Engine Health alerts allowed mid-drive. Everything statistical waits for the debrief in Garage. */
  private criticalAlert(e: CriticalEvent, set: ReturnType<typeof settings>) {
    const unit = ({ overheat: '°F', oilPressure: 'psi', voltage: 'V' } as const)[e.kind];
    const now = healthText(e.value, unit, set.units === 'imperial');
    cue(({ overheat: 'overheat', oilPressure: 'oilPressure', voltage: 'lowVoltage' } as const satisfies Record<CriticalKind, string>)[e.kind], e.t);
    if (set.spokenCues !== 'always') this.callout(`${CRITICAL_LABEL[e.kind]}. ${now}.`); // on Always, cue() already says it
    if (this.kind === 'sim') return;
    notifyCaution(4102, CRITICAL_LABEL[e.kind], `${now} (limit ${healthText(e.limit, unit, set.units === 'imperial')}). Ease off and stop when it's safe.`);
    blackBox.event('note', `Critical alert: ${CRITICAL_LABEL[e.kind]} ${now}`, e.t);
  }

  /**
   * Trouble codes in the background: 15 s into the drive, then every 10 minutes, at a moment with little throttle and
   * never in Drag mode. It costs two short requests between poll cycles. No answer is stored as "not scanned", never as "no codes".
   */
  private async scanCodesQuietly() {
    const s = this.state.sample, id = this.state.tripId, startedAt = this.state.tripStartedAt;
    if (this.kind === 'sim' || !this.elm || id == null || startedAt == null || !s || Date.now() < this.codeScan.at) return;
    if (s.rpm < 400 || s.throttle > 30 || settings().driveMode === 'drag') return;
    const elm = this.elm;
    const ask = async (mode: '03' | '07') => { try { return await elm.scanCodes(mode, 1500); } catch { return null; } };
    const a = await ask('03'), p = a ? await ask('07') : null;
    if (!a) { this.codeScan = this.codeScan.fails >= 2 ? { at: Infinity, fails: 0 } : { at: Date.now() + 60_000, fails: this.codeScan.fails + 1 }; return; }
    this.codeScan = { at: Date.now() + 600_000, fails: 0 };
    const active = filterDtcs(a, settings()), pending = filterDtcs(p ?? [], settings()).filter((c) => !active.includes(c));
    const known = new Set((await listDtcCases().catch(() => [])).filter((c) => c.status !== 'cleared').map((c) => c.code));
    const fresh = [...active, ...pending].some((c) => !known.has(c));
    const freeze = fresh ? await elm.readFreezeFrame().catch(() => null) : null;
    void stampHealth(id, startedAt, { dtc: { active, pending } }).catch(() => undefined);
    await recordDtcScan([...active.map((code) => ({ code, status: 'stored' as const })), ...pending.map((code) => ({ code, status: 'pending' as const }))], freeze, id, p ? ['stored', 'pending'] : ['stored']).catch(() => undefined);
  }

  /** Marks the trip as recorded with Engine Health and reads the phone's barometer once (the car's rounds to 1 kPa). */
  private async stampStart(id: number, t: number) {
    await stampHealth(id, t, {}).catch(() => undefined);
    if (!(await Barometer.isAvailableAsync().catch(() => false))) return;
    const hpa = await new Promise<number | null>((done) => {
      const end = (x: number | null) => { clearTimeout(timer); sub.remove(); done(x); };
      const timer = setTimeout(() => end(null), 5000);
      const sub = Barometer.addListener((b) => end(b.pressure));
    });
    if (hpa != null && hpa > 500 && hpa < 1100) await stampHealth(id, t, { phone_baro_hpa: Math.round(hpa * 10) / 10 }).catch(() => undefined);
  }

  private async record(s: Sample) {
    const set = settings();
    const phoneOnly = this.kind === 'phone';
    if (this.takeover) {
      // slower than a jog for 5 minutes: parked. Close everything, so nothing keeps running in your pocket.
      const take = this.takeover;
      if (s.speed < TAKEOVER_STILL_KMH) take.stillSince ??= s.t; else take.stillSince = null;
      if (take.stillSince && s.t - take.stillSince > TAKEOVER_PARK_MS) {
        this.endTakeover();
        await this.stopTrip(false, 'park_timeout');
        await this.closeAfterKeyOff('adapter lost, then parked for 5 minutes');
        return;
      }
    }
    if (!this.state.recording && set.autoRecord && !this.manualStop && s.t >= this.startRetryAt && this.rec.status.phase !== 'starting' && (phoneOnly ? s.speed > 15 : s.rpm > 400)) await this.startTrip(this.sessionOrigin === 'car_bt' ? 'car_bt_connect' : phoneOnly ? 'speed_threshold' : 'engine_start');
    if (!this.state.recording || this.state.tripId == null) return;
    if (this.thin.keep(s)) {
      // mean phone motion since the last stored sample, untouched: what a blend of this sensor with car speed is tested on
      const m = this.sim ? null : this.imu.takeMotion();
      if (m) Object.assign(s.v, m);
      this.rec.add(s);
    }
    // time spent in each drive mode: a trip is filed under the mode it was mostly driven in
    if (this.modeNoted !== set.driveMode) { if (this.modeNoted != null && this.tripModeAt) blackBox.event('note', `Driving mode: ${this.modeNoted} → ${set.driveMode}`, s.t); this.modeNoted = set.driveMode; }
    if (this.tripModeAt && s.t > this.tripModeAt) this.tripModeMs.set(set.driveMode, (this.tripModeMs.get(set.driveMode) ?? 0) + Math.min(5000, s.t - this.tripModeAt));
    this.tripModeAt = s.t;
    if (s.t >= this.startCheckAt && this.state.tripStartedAt != null) {
      this.startCheckAt = Infinity;
      const missed = missedStart(this.values.runTime, (s.t - this.state.tripStartedAt) / 1000, this.values.odometer, set.lastOdoKm);
      if (missed) blackBox.event('note', missed, s.t);
    }
    if (s.t - this.lastFlush > 2000) {
      this.lastFlush = s.t;
      this.rec.cut();
      if (s.t - this.lastDiagFlush > 30000 && this.state.tripStartedAt != null) { this.lastDiagFlush = s.t; flushTripDiagnostics(this.state.tripId, this.state.tripStartedAt); }
    }
    if (phoneOnly) {
      // no engine data: parked 5 minutes ends the trip (car Bluetooth disconnect ends it sooner)
      if (this.takeover) return; // its own parked check is above
      if (s.speed < 1) this.stillSince ??= s.t; else this.stillSince = null;
      if (this.stillSince && s.t - this.stillSince > 300000) await this.stopTrip(false, 'park_timeout');
      return;
    }
    if (s.rpm < 1) this.zeroRpmSince ??= s.t;
    else this.zeroRpmSince = null;
    // Engine off: rpm 0 for 15 s, or sooner once the ECU has gone quiet (it stops answering ~2 s after key-off).
    // While the engine is off the ECU's NO DATA replies are expected, not adapter faults.
    if (this.zeroRpmSince && (s.t - this.zeroRpmSince > 15000 || (this.ecuSilentSince != null && s.t - this.ecuSilentSince > 3000))) await this.stopTrip(false, 'engine_off');
  }

  private lastDiagFlush = 0;
  private startCheckAt = Infinity;
  private thin = new RecordThin();
  private startingTrip: Promise<void> | null = null;
  startTrip(reason: TripStartReason = 'manual_rec'): Promise<void> {
    if (this.startingTrip) return this.startingTrip;
    if (this.state.recording) return Promise.resolve();
    const run = this.startTripOnce(reason);
    this.startingTrip = run;
    void run.finally(() => { if (this.startingTrip === run) this.startingTrip = null; }).catch(() => undefined);
    return run;
  }
  private async startTripOnce(reason: TripStartReason) {
    if (this.recovery) await this.recovery;
    const t = Date.now();
    this.manualStop = false;
    this.tripKind = this.kind === 'sim' ? 'sim' : this.kind === 'phone' ? 'phone' : 'obd';
    const id = await this.rec.start(settings().driveMode, reason);
    if (id == null) { this.startRetryAt = Date.now() + 5000; return; }
    for (const x of this.hist) if (x.t >= t - 5000) this.rec.add(x);
    this.lastDiagFlush = t;
    this.set({ recording: true, tripStartedAt: t, tripId: id });
    setHrTrip(id);
    this.set({ weather: null });
    this.weatherTry = { at: 0, n: 0 };
    if (settings().weather) this.weatherFor = id;
    this.critical = new CriticalMonitor();
    this.codeScan = { at: t + 15_000, fails: 0 };
    if (this.tripKind === 'obd') void this.stampStart(id, t);
    this.lastFlush = t;
    this.zeroRpmSince = null;
    this.tripModeMs = new Map(); this.tripModeAt = 0;
    // every drive gets fresh GPS / G-sensor subscriptions and a re-checked watch link
    if (this.kind !== 'sim') {
      this.restartSensors('both', 'trip start').catch(() => undefined); this.refreshWatch().catch(() => undefined);
      // which build recorded this, and whether Android is set up to let it run in the background
      blackBox.app = appVersionLabel();
      const wb = watchAppBuild(), bt = headUnitText(headUnit(), t);
      blackBox.event('note', `Recording with ZLink ${blackBox.app}${wb != null && wb > 0 ? `, watch app build ${wb}` : ''}: ${runtimeText(this.runtime())}, ${autoStartText(settings().carAutoStart && settings().linkMode === 'auto', carDevice().name != null, canAutoOpen())}${bt ? `, ${bt}` : ''}`, t);
      if (this.tripKind === 'obd') this.learnCar(t);
      this.startCheckAt = this.kind === 'phone' ? Infinity : t + 15_000; // by then the slow readings have come round once
    }
  }
  /** The adapter answers, so this is the Z: the connected head unit becomes the picked car (never over your own pick). */
  private learnCar(now: number) {
    const c = carDevice();
    if (c.name != null || c.address != null) return;
    const car = learnCar(headUnit(), now);
    if (!car) return;
    setCarDevice(car.name, car.address);
    blackBox.event('note', `Picked ${car.name} as the car: ZLink now starts when it connects (Garage → Car Bluetooth to change it)`, now);
  }
  private recovery: Promise<void> | null = null;
  recover(): Promise<void> {
    if (this.recovery) return this.recovery;
    if (this.startingTrip || this.rec.status.phase === 'starting') return Promise.resolve();
    const run = (async () => {
      await recoverOpenTrips(() => this.rec.ownedTrips()).catch(() => undefined);
      await catchUpDrive().catch(() => undefined);
      setTimeout(() => void backfill().then(backfillDna).catch(() => undefined).then(recheckTrips).then((n) => (n ? catchUpDrive() : undefined)).catch(() => undefined), 5000); // earlier drives: Engine Health, Driver DNA, corrected numbers; out of the way of app start
    })();
    this.recovery = run;
    void run.finally(() => { if (this.recovery === run) this.recovery = null; });
    return run;
  }

  /** Exactly one finalization owns the recording and its queue. */
  async stopTrip(manual = false, reason?: TripEndReason) {
    if (this.startingTrip) await this.startingTrip;
    const id = this.state.tripId, startedAt = this.state.tripStartedAt;
    if (manual) this.manualStop = true;
    // where the odometer stood, for the next recording; a drive (or its end) timed by GPS alone leaves it unknown
    if (id != null && this.tripKind !== 'sim') setSettings({ lastOdoKm: this.tripKind === 'obd' && !this.takeover && this.values.odometer > 0 ? this.values.odometer : null });
    if (id == null) {
      return;
    }
    // the drive-finished sound is for a parked car: not when the link dropped or REC was stopped on the move
    this.endedParked = reason === 'engine_off' || reason === 'park_timeout' || this.tripKind === 'sim' || (this.state.sample?.speed ?? 0) < MOVING_KMH;
    this.helloDone = false;
    this.set({ recording: false, tripId: null, tripStartedAt: null });
    setHrTrip(null);
    this.weatherFor = null;
    if (this.tripKind !== 'sim') this.coach.habits.endTrip();
    if (this.tripKind !== 'sim') saveHabits([...this.coach.habits.cells.values()], this.coach.habits.trips).catch(() => undefined);
    const restingV = this.restingV;
    this.restingV = null;
    const mode = [...this.tripModeMs.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? settings().driveMode;
    this.zeroRpmSince = null;
    if (startedAt != null) freezeTripDiagnostics(id, startedAt, Date.now());
    await this.rec.stop({ reason: reason ?? (manual ? 'manual_stop' : 'disconnect'), mode: () => mode, source: this.tripKind, restingV, startedAt });
  }

  private async afterTrip(id: number, summary: import('../db/trips').TripSummary | null, source: 'obd' | 'phone' | 'sim') {
    if (source === 'obd' && settings().transmission === 'MT' && summary && !summary.short) await this.learnTires(id).catch(() => undefined);
    if (summary && !summary.short) {
      const order = ['0-60 mph', '0-100 km/h', '1/4 mile', '1/8 mile', '60 ft', '30-70 mph', '40-80 mph'];
      const runs = [...(summary.runs ?? [])].filter((r) => order.includes(r.kind)).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.seconds - b.seconds);
      this.set({ lastTrip: { id, pushScore: summary.hardScore, best: runs[0] ? { kind: runs[0].kind, seconds: runs[0].seconds } : null, debrief: null, model: null } });
      // Debrief in the background (cloud if enabled, rules otherwise); cached for Trip Detail.
      listTrips(false).then((recent) => debriefTrip(summary, recent)).then((d) => {
        const lt = this.state.lastTrip;
        if (d && lt?.id === id) this.set({ lastTrip: { ...lt, debrief: d.text, model: d.model } });
      }).catch(() => undefined);
      const chimed = this.endedParked && sound('resolution');
      if (settings().spokenCues === 'always') setTimeout(() => Speech.speak(spokenRecap(buildDebriefInput(summary)), { rate: 1.05 }), chimed ? 1900 : 0); // recap after the sound, not over it
      if (source === 'obd') await processTrip(id); // before the upload, so the trip goes up once with its health record
      void onTripFinished(id); // Google Drive inbox: queue the .zlink-trip upload (no-op unless Drive sync is on)
      if (source === 'obd' && settings().driverDna) void processDna(id);
    }
  }

  /** Effective tire circumference from this drive's steady 4th-6th cruising (rpm targets were ~3.5 % low, Dec 20). */
  private async learnTires(id: number) {
    const got = learnTireCirc(await getSamples(id));
    if (!got) return;
    const cur = settings().tireCircM;
    const next = nextTireCirc(cur, got.circM);
    if (next == null) return;
    setSettings({ tireCircM: next, tireCircSource: 'learned' });
    blackBox.event('note', `Tire circumference ${cur.toFixed(3)} m → ${next.toFixed(3)} m (this drive's 4th-6th cruising says ${got.circM.toFixed(3)} m, ${got.samples} samples)`);
  }

  /** AUTO's warm-up lock: Daily's light-gas shift points, whatever the pedal does */
  private lightGas(set: ReturnType<typeof settings>) { return set.driveMode === 'auto' && (this.autoOut?.cold ?? true); }

  /** The shift target for this sample and how early to call it: one answer for the screen, the phone and the watch. */
  private aimShift(s: Sample, v: Record<string, number>, set: ReturnType<typeof settings>, shift: ShiftEvent | null): Aim {
    // AUTO drive mode: picks the Daily, Spirited or Backroad shift points (rules: telemetry-core autoMode). It never switches
    // while a cue is armed. The rpm comes from the driving mode and gear alone (shiftPoints.ts);
    // the watch follows the driving mode, and Stealth silences its shift buzzes.
    const armed = this.slStage === 'ready' || this.slStage === 'shift' || this.slStage === 'overRev'; // Get Ready cue given
    const auto = set.driveMode === 'auto' ? this.autoMode.feed({
      t: s.t, kph: s.speed, throttle: s.throttle, boostKpa: s.boost, coolC: v.coolant ?? null, oilC: v.oil ?? null,
      shift: shift ? (shift.kind === 'up' ? shift.rpmBefore : 'down') : null, armed,
    }) : null;
    this.autoOut = auto;
    if (auto?.changed) blackBox.event('note', `AUTO drive mode → ${auto.eff[0].toUpperCase()}${auto.eff.slice(1)} shift points (${auto.reason})`, s.t);
    if ((auto?.eff ?? null) !== (this.state.auto?.eff ?? null)) this.set({ auto: auto ? { eff: auto.eff, since: auto.since, reason: auto.reason } : null }, false);
    const drive: ShiftMode = auto ? auto.eff : concreteMode(set.driveMode);
    // clutch in: the gear reads blank for a moment, and the light still needs the point of the gear being left
    if (s.gear != null || s.speed < 3) this.gearTarget = shiftPointFor(drive, s.gear, this.lightGas(set) ? 0 : s.throttle);
    const heat = this.heatGuard.feed({ t: s.t, coolC: v.coolant ?? null, oilC: v.oil ?? null, coolAge: this.ageOf('coolant', s.t), oilAge: this.ageOf('oil', s.t), limits: watchTempLimits(set) });
    const was = this.state.heat;
    if (heat?.kind !== was?.kind || (heat && Math.round(heat.tempC) !== Math.round(was!.tempC))) this.set({ heat }, false);
    if (!!heat !== !!was && this.state.tripId != null) this.rec.event(s.t, heat ? `cue:heat:${heat.kind}:${Math.round(heat.tempC)}:${Math.round(heat.limitC)}` : 'cue:heatEnd');
    // stale rpm (adapter stopped answering it): no shift cues until a fresh reading (Coach shows "RPM signal lost")
    const rpmAge = this.seenAt.rpm != null ? s.t - this.seenAt.rpm : undefined;
    const stale = !this.sim && !rpmFresh(rpmAge ?? null);
    const label = this.lightGas(set) ? 'cold' : drive;
    const lead = this.cueLead.feed({ t: s.t, rpm: s.rpm, gear: s.gear, ageMs: rpmAge, handMs: set.shiftLeadMs });
    const raw = this.kind === 'phone' || stale || heat ? null : this.gearTarget;
    return { drive, label, heat, rpmAge, stale, leadRpm: lead.rpm, climb: lead.rpm > 0 ? lead.rate : 0, target: this.targetHold.feed({ t: s.t, target: raw, gear: s.gear, mode: label, armed }) };
  }

  /** Galaxy Watch: shift-mode cues, eyes-free alerts, cool-down prompt and the live cockpit frame. */
  private feedWatch(s: Sample, v: Record<string, number>, knock: number, slip: number | null, set: ReturnType<typeof settings>, aim: Aim) {
    const mode = getWatchShiftMode();
    const { drive, rpmAge, stale } = aim;
    const auto = this.autoOut;
    this.peakBoost = Math.max(this.peakBoost, s.boost);
    const f = toCoachFrame(s, knock, slip);
    // a frozen temperature must not buzz the wrist (or call a hot engine cooled down)
    if (!this.sim && tempLost(f.oilC, this.ageOf('oil', s.t))) f.oilC = null;
    if (!this.sim && tempLost(f.coolC, this.ageOf('coolant', s.t))) f.coolC = null;
    this.wShift.shiftRpm = () => aim.target;
    // 'spirited' here is a buzz pattern, not the Spirited driving mode. Daily keeps the firm Get Ready / Shift Now buzzes: the old Street tick (35 ms) is too faint to feel while driving
    const cueMode = mode === 'stealth' ? mode : drive === 'circuit' || drive === 'drag' ? 'track' : 'spirited';
    const sh = this.wShift.feed(f, cueMode); // the pattern; its own buzzes are replaced by the shift light's
    const lim = watchTempLimits(set); // Garage limits: same numbers for the phone banner, watch buzz and watch face
    const al = this.wAlerts.feed(f, lim);
    if (al.cues.includes('warmup')) this.callout('Oil temp ready');
    // Shift light (shared state machine): phone cockpit strip, watch ring and the shift haptics, all from one place.
    // Off without real rpm (phone-only) and in Stealth.
    const target = mode === 'stealth' ? null : aim.target;
    const sl = this.sl.feed({ t: s.t, rpm: s.rpm, gear: s.gear, throttle: s.throttle, kph: s.speed, target, ageMs: rpmAge, leadRpm: aim.leadRpm, climb: aim.climb });
    this.slStage = sl.stage;
    if (this.sim) { if (target == null) this.sim.shiftRpm = 6600; else if (s.throttle >= 20) this.sim.shiftRpm = target; } // demo drives shift on the light (one in three late)
    // downshift advice: real rpm only, never while the upshift light is armed or the engine is too hot, not in Stealth
    const down = this.kind === 'phone' || stale || aim.heat || mode === 'stealth' || (sl.stage !== 'off' && sl.stage !== 'approach') ? null
      : this.downAdv.feed({ t: s.t, rpm: s.rpm, gear: s.gear, kph: s.speed, pedal: s.throttle, gLon: s.gLon, mode: concreteMode(set.driveMode), tireCircM: set.tireCircM, clutchIn: clutchOf(v) === true });
    const prevDown = this.state.downshift;
    if (down && (!prevDown || prevDown.gear !== down.gear) && set.shiftHaptics !== 'watch' && this.coachOpen && set.haptics) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    const downChanged = (down?.gear ?? null) !== (prevDown?.gear ?? null) || (down != null && Math.abs(down.blipRpm - (prevDown?.blipRpm ?? 0)) >= 50);
    // published together with the sample (emitSample's final set): a separate set here used to notify the screens with
    // the new shift light but the previous sample, and the throttle then dropped the sample itself until the next
    // cycle (measured in the Demo Drive at a real adapter's pace: rpm reached Coach ~270 ms late instead of ~95 ms)
    this.pendingPatch = { shiftLight: { ...sl, target }, ...(sl.log ? { lastShiftLight: sl.log } : {}), ...(downChanged ? { downshift: down } : {}) };
    this.pendingForce = sl.event != null || downChanged;
    // Drive black box: a shift the light should have called but didn't (the rpm reading reached the target, no cue;
    // shifting below the target is the driver's choice, not a missed cue),
    // or a cue fired while the watch was enabled but unreachable
    if (sl.log && target != null && sl.log.cueAt == null && sl.log.peakRpm >= sl.log.target && this.kind !== 'sim') {
      blackBox.event('shiftCueMissed', `${sl.log.from}→${sl.log.to} at ${sl.log.peakRpm} rpm: no SHIFT cue (target ${sl.log.target}; rpm reading ${rpmAge != null ? `${Math.round(rpmAge)} ms old` : 'age unknown'}, loop ${this.state.hz.toFixed(1)} Hz)`, s.t);
    }
    if (sl.event === 'shift' && set.watch && this.watchUp === false && mode !== 'stealth') {
      // the cue is still sent (the watch's background listener often plays it); this only says the watch app is quiet
      const h = watchLastHeard();
      blackBox.event('note', `SHIFT cue at ${Math.round(s.rpm)} rpm sent while the watch app was quiet (${h == null ? 'not heard from this session' : `last heard ${Math.round((s.t - h) / 1000)} s ago`}; watch app probably not open)`, s.t);
    }
    if (sl.log && this.state.tripId != null) {
      // logged into the trip: quality + cue→lock time (boost recovery for the same shift comes from the samples at trip end)
      this.rec.event(sl.log.t, `sl:${sl.log.quality}:${sl.log.from}${sl.log.to}`, sl.log.cueToLockMs, sl.log.overRev ? 1 : 0);
    }
    // what Coach said and the numbers behind it, saved with the trip
    if (this.state.tripId != null) {
      const rec = { mode: aim.label, points: shiftTableId(), rpm: s.rpm };
      if (sl.event && sl.event !== 'post' && target != null && sl.nextGear != null) this.rec.event(s.t, cueKind({ ...rec, stage: sl.event, from: sl.nextGear - 1, to: sl.nextGear, target, lead: aim.leadRpm }));
      if (down && s.gear != null && prevDown?.gear !== down.gear) this.rec.event(s.t, cueKind({ ...rec, stage: 'down', from: s.gear, to: down.gear, target: down.blipRpm, lead: 0 }));
    }
    // one timestamped shift event for every output: Coach colour (state), phone buzz, watch buzz
    let cue: ShiftCue | null = null;
    if (sl.event) {
      cue = { sid: this.cueSid, seq: ++this.cueSeq, t: s.t, stage: sl.event, next: sl.nextGear };
      this.lastCue = cue;
      if (set.shiftHaptics !== 'watch' && this.coachOpen && mode !== 'stealth' && this.phoneGate.admit(cue, Date.now())) phoneShiftBuzz(cue.stage, set.haptics);
    }
    if (!set.watch) return;
    // safety first: a knock/heat buzz goes out before a shift cue in the same frame. The shift cue is still sent
    // (the watch ring updates; the watch's haptic policy decides whether its buzz plays over the alert)
    const danger = wristAlert(al.cues);
    if (danger) watchBuzz(danger);
    if (cue && set.shiftHaptics !== 'phone') shiftLightCue(cue.stage, sh.eff, cue.next, sl.quality, cue);
    if (al.cooldownSec) cooldownPrompt(al.cooldownSec);
    sendFrame({
      rpm: v.rpm ?? null, gear: s.gear, kph: s.v.spd ?? v.speed ?? null, carG: Math.round(s.gTot * 100) / 100, oilC: v.oil ?? null, coolC: v.coolant ?? null, iatC: v.iat ?? v.iatSensor ?? null,
      boostKpa: v.map != null ? s.boost : null, peakBoostKpa: v.map != null ? this.peakBoost : null,
      target, pre: target != null ? target - SHIFT_LIGHT.readyRpm : null, eff: sh.eff, mode, drive: auto ? `auto-${auto.eff}` : set.driveMode, push: Math.round(s.intensity * 100), imp: set.units === 'imperial', topo: this.topology(s.t), sim: this.sim != null,
      // Watch 1.1: RPM STALE vs LINK LOST, and the age of the verified temperature channels (critical face needs a fresh reading)
      rpmStale: stale, coolAge: this.ageOf('coolant', s.t), oilAge: this.ageOf('oil', s.t),
      coolLimC: lim.coolC, oilLimC: lim.oilC,
      sl: sl.stage, slFill: Math.round(sl.fill * 100) / 100, slNext: sl.nextGear, slQ: sl.quality,
    }, s.t, sl.stage !== 'off');
  }

  get connectKind() { return this.kind; }

  // ---- Coach tab ----
  /** Session id + sequence for shift cues (the watch plays each once; see telemetry-core CueGate). */
  private cueSid = Date.now().toString(36);
  private cueSeq = 0;
  private phoneGate = new CueGate();
  lastCue: ShiftCue | null = null;
  /** true while the Coach tab is on screen: phone shift buzz (Phone / Both) */
  coachOpen = false;
  /** ms since the last rpm reading, null = none this session */
  rpmAgeMs(now = Date.now()): number | null {
    if (this.sim) return this.state.sample ? Math.max(0, now - this.state.sample.t) : null;
    return this.seenAt.rpm != null ? Math.max(0, now - this.seenAt.rpm) : null;
  }
  /** Right-wrist shift throw seen by the watch: confirms phone-only shift detection. */
  wristThrow(t: number, gate?: string | null) { this.shiftDet.wristThrow(t); this.wristGear.wristThrow(t, gate); }

  /** Current hardware topology (phone view). */
  topology(now = Date.now()): Topology {
    const heard = watchLastHeard();
    return phoneTopology(this.state.status === 'live', heard != null && now - heard < 30_000);
  }

  /** Bookmark from the watch button: lands in the active trip as a moment for the debrief. */
  bookmark(t: number) {
    const id = this.state.tripId;
    if (id == null) return;
    // a bookmark the watch saved days ago (pending sync) is not a moment of this drive
    if (!bookmarkBelongs(t, this.state.tripStartedAt, Date.now())) { blackBox.event('note', `Ignored an old watch bookmark from ${new Date(t).toLocaleString()}`); return; }
    void this.rec.bookmark(t)?.then(() => {
      if (settings().haptics) Haptics.selectionAsync().catch(() => undefined);
      this.callout('Bookmark saved');
    });
  }

  /**
   * "Mark issue" (cockpit button, watch button / triple-press Back): drops a timestamped black-box mark with
   * rpm, gear, boost, speed and throttle at that moment plus a copy of the raw adapter log. Works without a trip
   * too (it lands in the next trip's log).
   */
  markIssue(source: 'cockpit' | 'watch' | 'phone', t = Date.now()) {
    const s = this.state.sample;
    const fresh = s && Math.abs(t - s.t) < 3000;
    blackBox.mark({
      t, source, rpm: fresh && this.kind !== 'phone' ? s!.rpm : null, gear: fresh ? s!.gear : null,
      boostKpa: fresh && s!.v.map != null ? Math.round(s!.boost * 10) / 10 : null, speedKmh: fresh ? Math.round(s!.speed) : null,
      throttle: fresh && this.kind !== 'phone' ? Math.round(s!.throttle) : null, hz: this.state.status === 'live' && this.kind !== 'phone' ? Math.round(this.state.hz * 10) / 10 : null,
    });
    const id = this.state.tripId;
    if (id != null) {
      this.rec.event(t, 'diagMark'); // shows on the replay timeline
      if (this.state.tripStartedAt != null) flushTripDiagnostics(id, this.state.tripStartedAt);
    }
    if (settings().haptics) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
    this.callout('Issue marked');
  }

  /** Watch link watchdog (once a second): the watch app handshakes every 10 s, so 25 s of silence is a drop. */
  watchUp: boolean | null = null;
  private watchDownAt = 0;
  private lastWatchRetry = -Infinity;
  private watchHealth(now: number, enabled: boolean) {
    if (!enabled || this.kind === 'sim') { this.watchUp = null; return; }
    const h = watchLastHeard();
    const up = h != null && now - h < 25_000;
    if (this.watchUp === true && !up) { this.watchDownAt = h ?? now; blackBox.event('watchDrop', `Galaxy Watch went quiet (no handshake for ${Math.round((now - (h ?? now)) / 1000)} s: ZLinkWearModule / PhoneLink)`, now); }
    if (this.watchUp === false && up && this.watchDownAt) blackBox.event('watchBack', 'Galaxy Watch link back', now, now - this.watchDownAt);
    this.watchUp = up;
    // A sleeping/disconnected watch needs a fresh session wake after the link returns.
    // Retry only during an ongoing recording, never keep an idle watch awake.
    if (!up && this.state.recording && now - this.lastWatchRetry >= 15_000) {
      this.lastWatchRetry = now;
      this.refreshWatch().catch(() => undefined);
    }
  }

  /** Spoken callouts over car Bluetooth / speaker: always, or only while no watch is linked. */
  callout(text: string) {
    const c = settings().spokenCues;
    if (c === 'off') return;
    if (c === 'noWatch') { const h = watchLastHeard(); if (h != null && Date.now() - h < 30000) return; }
    Speech.speak(text, { rate: 1.05 });
  }

  /**
   * The phone's barometer for the whole session, with or without the adapter: height, road grade and the air pressure under
   * boost. ZLink's own listener reads it with the motion sensors (it keeps going behind Maps); expo-sensors is the fallback.
   */
  private async startBaro() {
    this.imu.onPressure = this.onHpa;
    if (this.imu.hasPressure) return;
    try {
      if (!this.baroSub && await Barometer.isAvailableAsync()) {
        Barometer.setUpdateInterval(500);
        this.baroSub = Barometer.addListener((b) => { if (!this.imu.hasPressure) this.onHpa(b.pressure); });
      }
    } catch {}
  }
  private baroFedAt = 0;
  private onHpa = (hPa: number) => {
    if (!(hPa > 500 && hPa < 1100)) return;
    const now = Date.now();
    this.hpa = { v: hPa, at: now };
    if (now - this.baroFedAt < 500) return;
    const s = this.baroFedAt ? Math.min(2, (now - this.baroFedAt) / 1000) : 0;
    this.baroFedAt = now;
    this.baro.feed(hPa, ((this.values.speed ?? 0) / 3.6) * s);
    this.mark({ phoneBaro: hPa }, now);
  };
  /** Height and grade from the barometer, gone when it stops (never a frozen grade). */
  private baroValues(now: number) {
    if (this.hpa && now - this.hpa.at < 5000) {
      if (this.baro.gradePct != null) { this.values.grade = this.baro.gradePct; this.mark({ grade: this.baro.gradePct }, this.baroFedAt); }
      if (this.baro.altM != null) this.values.baroAlt = this.baro.altM;
    } else { delete this.values.grade; delete this.values.baroAlt; }
  }

  /** Phone-only session: GPS + 100 Hz IMU + barometer (+ optional cabin sound level). No adapter needed. */
  private async startPhone() {
    this.kind = 'phone';
    this.set({ ...initial, rec: this.rec.status, autoConnect: this.state.autoConnect, status: 'connecting', message: 'Starting phone sensors…' });
    await this.imu.start().catch(() => undefined);
    await this.gps.start(this.onFix).catch(() => undefined);
    askNotifications();
    this.imu.onLon = (g, t) => this.onImu(g, t);
    await this.startBaro();
    if (settings().cabinDb) await startSoundMeter().catch(() => false);
    this.set({ status: 'live', source: 'Phone sensors', supported: [], message: 'Phone only (no OBD-II)', adapter: '', phone: { gear: null, shifts: 0, lastShiftMs: null, avgShiftMs: null, gradePct: null, gainM: 0, db: null, dbPeak: null, best060: null, last060: null, best600: null } });
    activateKeepAwakeAsync('zlink').catch(() => undefined);
    this.wShift = new WatchShiftCues(); this.wAlerts = new WatchAlerts(); this.peakBoost = 0; this.cool = new CooldownTracker(); this.sl = new ShiftLight(); this.autoMode = new AutoMode(); this.targetHold = new ShiftTargetHold(); this.cueLead = new CueLead(); this.heatGuard = new HeatGuard(); this.autoOut = null; this.gearTarget = null; this.slStage = 'off';
    if (await initWatch()) { this.stopHr?.(); this.stopHr = startHeartRate(); }
    setWatchSession(true);
    sendWake();
    this.running = true;
    this.phoneTimer = setInterval(() => this.phoneTick(), 50);
  }

  /** Every 100 Hz longitudinal-G sample: phone-only shift detector and the launch timer. */
  private onImu(g: number, t: number) {
    if (this.kind === 'phone' && !this.takeover) { // a drive the car timed itself gets no guessed shifts mixed in
      const shift = this.shiftDet.feed(g, t, this.fix?.speed ?? 0, settings().tireCircM);
      if (shift) {
        this.onPhoneShift(shift.ms);
        const id = this.state.tripId;
        if (id != null) {
          this.rec.event(t, 'phoneShift', shift.ms, null);
          if (shift.fromGear === 2 && shift.toGear === 3) this.rec.event(t, 'shift23', shift.ms, null);
        }
        if (this.launch && shift.fromGear === 1 && this.launch.shift12Ms == null) this.launch.shift12Ms = shift.ms;
      }
    }
    const L = this.launch;
    if (L && t >= L.goAt) {
      if (L.reactionMs == null && g > 0.15) L.reactionMs = t - L.goAt;
    }
  }

  /**
   * Launch timer (watch "ARM LAUNCH", Track mode, stopped): buzz… buzz… BUZZ on the wrist, then
   * reaction time to the first > 0.15 g surge (phone IMU, 100 Hz), peak launch G, 1→2 shift time,
   * 0–60 mph, and the 60 mph buzz. Times are on the phone's clock; Bluetooth adds ~30–80 ms
   * of uncertainty to when the GO buzz actually lands on the wrist.
   */
  armLaunch() {
    if ((this.state.sample?.speed ?? 0) > 1 || this.state.status !== 'live') { sendToWatch('/zlink/launch_result', { error: 'Stop the car first (and start a session).' }); return; }
    const now = Date.now();
    watchBuzz('launch1');
    setTimeout(() => watchBuzz('launch2'), 1000);
    setTimeout(() => watchBuzz('launchGo'), 2000);
    this.launch = { goAt: now + 2000, reactionMs: null, peakG: 0, shift12Ms: null, hit60: false, until: now + 20000 };
  }

  private launchTick(s: Sample, newRuns: RunResult[]) {
    const L = this.launch; if (!L) return;
    // from the car's speed: the acceleration sensor loses anything that lasts over a second or two
    if (s.t > L.goAt && !L.hit60) L.peakG = Math.max(L.peakG, s.gLon);
    if (!L.hit60 && roadSpeed(s) >= 96.56 && s.t > L.goAt) { L.hit60 = true; watchBuzz('hit60'); }
    const r060 = newRuns.find((r) => r.kind === '0-60 mph' && r.t >= L.goAt - 3000);
    const shift12 = L.shift12Ms ?? (this.state.shifts.find((x) => x.from === 1 && x.to === 2 && (x.t ?? 0) > L.goAt))?.durationMs ?? null;
    if (r060 || s.t > L.until) {
      const res = { reactionMs: L.reactionMs, peakG: Math.round(L.peakG * 100) / 100, shift12Ms: shift12, t060: r060 ? Math.round(r060.seconds * 100) / 100 : null };
      sendToWatch('/zlink/launch_result', res);
      const id = this.state.tripId;
      if (id != null) {
        if (L.reactionMs != null) this.rec.event(L.goAt, 'launch', L.reactionMs, res.t060);
        this.rec.event(L.goAt, 'launchG', null, res.peakG);
      }
      if (r060) this.callout(`Launch: ${r060.seconds.toFixed(1)} seconds, reaction ${L.reactionMs ?? '--'} milliseconds`);
      this.launch = null;
    }
  }

  private shiftMsSum = 0;
  private onPhoneShift(ms: number) {
    const p = this.state.phone; if (!p) return;
    this.shiftMsSum += ms;
    const n = p.shifts + 1;
    this.set({ phone: { ...p, shifts: n, lastShiftMs: Math.round(ms), avgShiftMs: Math.round(this.shiftMsSum / n), gear: this.shiftDet.gear } }, false);
  }

  private phoneTick() {
    if (!this.running || this.kind !== 'phone') return;
    const now = Date.now();
    const f = this.fix;
    const fresh = f && now - f.t < 3000;
    this.values.speed = fresh && f!.speed != null ? f!.speed : 0;
    if (fresh && f!.speed != null && f!.t !== this.seenAt.speed) this.mark({ speed: f!.speed }, f!.t);
    const db = soundLevel();
    if (db != null) { this.values.cabinDb = Math.round(db); this.mark({ cabinDb: db }); }
    this.emit(now);
    if (Math.floor(now / 1000) !== Math.floor((now - 50) / 1000)) {
      const p = this.state.phone;
      if (p) this.set({ phone: { ...p, gear: this.state.sample?.gear ?? null, gradePct: this.baro.gradePct, gainM: Math.round(this.baro.gainM), db: db != null ? Math.round(db) : null, dbPeak: db != null ? Math.max(p.dbPeak ?? 0, Math.round(db)) : p.dbPeak } }, false);
    }
  }

  /** OBD adapter connected during a phone-only session: switch to full telemetry without ending the trip. */
  private async upgradeFromPhone(kind: Exclude<ConnectKind, 'phone' | 'sim'>, opts: { auto?: number } = {}) {
    let elm: Elm327;
    let transport: Transport | null = null;
    const session = this.phoneTimer;
    try {
      transport = await openWithin(kind);
      elm = new Elm327(transport);
      await elm.init();
      if (!elm.supportedDefs().length) throw new Error('no PIDs');
    } catch (e: any) {
      await transport?.close().catch(() => undefined); // left open, the next try would find the adapter busy
      if (this.phoneTimer !== session) return false;
      if (!(opts.auto != null && opts.auto > 1)) blackBox.event('obdError', `Adapter not reachable from a phone-only session: ${e?.message ?? e}`);
      this.set({ message: `Adapter not reachable, staying phone-only (${e?.message ?? e})` });
      return false;
    }
    // the session ended while the adapter was answering
    if (!this.running || this.kind !== 'phone' || this.phoneTimer !== session) { await transport.close().catch(() => undefined); return false; }
    if (this.takeover) { this.endTakeover(); this.set({ dropouts: this.state.dropouts + 1 }, false); }
    if (this.phoneTimer) clearInterval(this.phoneTimer);
    this.phoneTimer = null;
    // the phone's own channels end here (a frozen cabin noise is worse than none); launches still need the motion sensor
    stopSoundMeter(); delete this.values.cabinDb; delete this.values.speed; delete this.seenAt.speed;
    this.speedAcceleration.reset();
    this.kind = kind;
    this.elm = elm;
    setSettings({ lastAdapter: kind });
    const supported = elm.supportedDefs();
    adapterDiag(elm, transport.name);
    this.linkEvent(Date.now(), 'obdConnect');
    this.tripKind = 'obd';
    this.set({ status: 'live', source: transport.name, supported, phone: null, message: `Protocol ${elm.protocol}`, adapter: adapterLabel(elm) });
    this.helloAt = Date.now();
    this.loop();
    return true;
  }

  resetPeaks() { this.set({ peaks: {} }); }
  clearRuns() { this.runs.results = []; this.set({ runs: [] }); }
  /** Drag → Discard run: gone from this session's results, and left out of the trip summary. */
  discardRun(r: RunResult) {
    this.runs.results = this.runs.results.filter((x) => x !== r);
    this.set({ runs: this.state.runs.filter((x) => x !== r) });
    discardRun(this.state.tripId, r.t, r.kind).catch(() => undefined);
  }
  /** Drag → Save as labeled pull: the run's time window feeds Setup A/B under this label. */
  async saveRunAsPull(r: RunResult, label: string, modId: number | null) {
    if (this.state.tripId == null) return false;
    await saveLabeledPull({ tripId: this.state.tripId, t0: r.t, t1: r.endT, kind: /^\d+-\d+ mph$/.test(r.kind) && !r.kind.startsWith('0-') ? 'rolling' : 'standing', runName: r.kind, label, modId });
    return true;
  }
  /** Road grade (%) from altitude over the last ~150 m, for the Drag pre-flight. */
  get gradePct() { return this.values.grade ?? this.coach.grade; }
  calibrateImu() { return this.imu.calibrate(); }

  /** Mode 01 PID 01: check-engine light + emissions monitors; logged to the readiness timeline when something changed. */
  async readReadiness(elm?: Elm327) {
    const e = elm ?? this.elm;
    if (!e) return null;
    const b = elm ? await e.query(0x01).catch(() => null) : await this.pause((x) => x.query(0x01)).catch(() => null);
    const r = b ? decodeReadiness(b) : null;
    if (!r) return null;
    this.set({ mil: r.mil, readiness: r });
    if (this.kind !== 'sim') {
      const prev = (await listReadiness().catch(() => []))[0] ?? null;
      if (readinessWorthLogging(prev, r)) await addReadiness({ at: r.at, tripId: this.state.tripId, mil: r.mil, dtcCount: r.dtcCount, monitors: r.monitors.map((m) => ({ id: m.id, state: m.state })), note: null }).catch(() => undefined);
    }
    return r;
  }

  /** ms since a channel's last reading (null = none yet), for the watch frame */
  ageOf(key: string, t: number): number | null { const at = this.seenAt[key]; return at == null ? null : Math.max(0, Math.round(t - at)); }

  /** Last value a channel reported and how long ago (for "last good value + age" when it goes quiet). */
  lastGood(key: string): { v: number; ageMs: number } | null {
    const v = this.values[key], t = this.seenAt[key];
    return v == null || t == null ? null : { v, ageMs: Date.now() - t };
  }

  async readDtcs() {
    if (!this.elm) return;
    // stored (03), pending (07), permanent (0A) + freeze frame (02), then into the case history
    const r = await this.pause(async (e) => ({
      stored: await e.scanCodes('03').catch(() => null),
      pending: await e.scanCodes('07').catch(() => null),
      permanent: await e.scanCodes('0A').catch(() => null),
      freeze: await e.readFreezeFrame().catch(() => null),
    })).catch(() => null);
    if (!r) return;
    const f = (c: string[] | null) => filterDtcs(c ?? [], settings());
    const stored = f(r.stored), pending = f(r.pending).filter((c) => !stored.includes(c)), permanent = f(r.permanent).filter((c) => !stored.includes(c) && !pending.includes(c));
    this.set({ dtcs: stored, dtcPending: pending, dtcPermanent: permanent });
    await recordDtcScan([
      ...stored.map((code) => ({ code, status: 'stored' as const })),
      ...pending.map((code) => ({ code, status: 'pending' as const })),
      ...permanent.map((code) => ({ code, status: 'permanent' as const })),
    ], r.freeze, this.state.tripId, (['stored', 'pending', 'permanent'] as const).filter((k) => r[k] != null)).catch(() => undefined);
    const { tripId, tripStartedAt } = this.state;
    if (r.stored && tripId != null && tripStartedAt != null && this.tripKind === 'obd') void stampHealth(tripId, tripStartedAt, { dtc: { active: stored, pending } }).catch(() => undefined);
  }
}

/** Phone buzz for a shift cue (Coach open, Phone / Both): one firm pulse to shift, a separate rapid pattern for over-rev. */
function phoneShiftBuzz(stage: ShiftCue['stage'], enabled: boolean) {
  if (!enabled) return;
  try {
    if (stage === 'shift') Vibration.vibrate(260);
    else if (stage === 'overRev') Vibration.vibrate([0, 70, 50, 70, 50, 70, 50, 70]);
  } catch {}
}

export const engine = new TelemetryEngine();
setCarForSounds(() => engine.carNow());
setHealthBusy(() => engine.state.recording || engine.state.status === 'live' || engine.state.status === 'connecting');

setRecheckBusy(() => engine.state.recording || engine.state.status === 'live' || engine.state.status === 'connecting');
setDnaBusy(() => engine.state.recording || engine.state.status === 'live' || engine.state.status === 'connecting');
setRoadBusy(() => engine.state.recording);

// Watch hub: always listening; opening the watch app turns the watch link on by itself.
initWatchHub();
syncDriveMode();
onWatchBookmark((t) => engine.bookmark(t));
AppState.addEventListener('change', (st) => {
  engine.onAppState(st);
  if (st === 'active') autoConnect.kick('foreground'); else autoConnect.background();
});
// Drive black box: watch MARK ISSUE, watch link failures, adapter wire tap, uncaught JS errors
onWatchMarkIssue((t) => engine.markIssue('watch', t));
onWatchDiag((kind, detail, stack) => {
  blackBox.event(kind, detail);
  if (stack) blackBox.exception('Galaxy Watch link (ZLinkWearModule)', { name: 'WearableException', message: detail, stack });
});
Elm327.tap = (cmd, reply, timedOut) => blackBox.command(cmd, reply, timedOut);
{
  const EU = (globalThis as any).ErrorUtils as { getGlobalHandler?: () => (e: unknown, fatal?: boolean) => void; setGlobalHandler?: (f: (e: unknown, fatal?: boolean) => void) => void } | undefined;
  if (EU?.getGlobalHandler && EU.setGlobalHandler) {
    const prev = EU.getGlobalHandler();
    EU.setGlobalHandler((e, fatal) => {
      try {
        blackBox.exception(fatal ? 'uncaught JS error (app crash)' : 'uncaught JS error', e, Date.now(), !!fatal);
        const id = engine.state.tripId, st = engine.state.tripStartedAt;
        if (id != null && st != null) flushTripDiagnostics(id, st);
      } catch {}
      prev?.(e, fatal);
    });
  }
}
onWatchMessage(() => { if (!settings().watch && settings().linkMode === 'auto') setSettings({ watch: true }); });
// wrist kinematics and launch timer from the watch
onWatchEvent((path, m) => {
  const id = engine.state.tripId;
  const t = typeof m.t === 'number' ? m.t : Date.now();
  if (path === '/zlink/launch_arm') { engine.armLaunch(); return; }
  if (path === '/zlink/wrist_shift') { engine.wristThrow(Date.now(), typeof m.gate === 'string' ? m.gate : null); if (id != null) engine.rec.event(t, 'wristShift', m.ms ?? null, m.smooth ?? null); }
  if (path === '/zlink/habit' && m.kind === 'shifterRest' && id != null) engine.rec.event(t, 'shifterRest');
  if (path === '/zlink/habit' && m.kind === 'dwell' && id != null) for (const e of dwellEvents(t, m)) engine.rec.event(e.t, e.kind, e.ms);
});
// shifter calibration from the watch: kept on the phone so the gear cross-check knows it is calibrated
onGateProfile((g) => setSettings({ gateProfile: Object.keys(g.gates ?? {}).length ? g : null }));
// watch session log (activity/service/link/cue lines) goes into this trip's black box
onWatchLog((lines) => { for (const l of lines.slice(-20)) blackBox.event('watchLife', `[watch ${l.kind}] ${l.text}`, l.t); });
// watch-only trips recorded while the phone was away
onSoloTrip(() => { importSoloTrips().catch(() => undefined); });
// Zero-touch trips: the car's Bluetooth connects → phone-only session (upgrades to OBD-II if the
// last adapter answers); disconnects → the trip is saved 90 s later unless the car comes back.
let carStop: ReturnType<typeof setTimeout> | null = null;
let upgradeTimer: ReturnType<typeof setInterval> | null = null;
async function startForCar() {
  const set = settings();
  if (set.linkMode !== 'auto' || !set.carAutoStart || engine.state.status === 'live' || engine.state.status === 'connecting') return;
  await engine.connect('phone');
  engine.sessionOrigin = 'car_bt';
  const tryAdapter = () => {
    const a = settings().lastAdapter;
    if (!a || engine.connectKind !== 'phone') { if (upgradeTimer) clearInterval(upgradeTimer); upgradeTimer = null; return; }
    engine.connect(a).catch(() => undefined);
  };
  tryAdapter();
  let tries = 0;
  if (upgradeTimer) clearInterval(upgradeTimer);
  upgradeTimer = setInterval(() => { if (++tries > 10) { clearInterval(upgradeTimer!); upgradeTimer = null; return; } tryAdapter(); }, 60000);
}
onCarBt((connected) => {
  if (connected) { if (carStop) clearTimeout(carStop); carStop = null; startForCar().catch(() => undefined); return; }
  if (carStop) clearTimeout(carStop);
  carStop = setTimeout(async () => {
    carStop = null;
    if (carConnected()) return;
    // with the adapter answering, the engine says when the drive is over: a head unit that drops out must not cut it in two
    if (engine.connectKind !== 'phone') return;
    if (engine.state.recording) await engine.stopTrip(false, 'bt_disconnect');
    await engine.disconnect();
  }, 90000);
});
setTimeout(() => { if (consumeAutoStart() === 'car' || carConnected()) startForCar().catch(() => undefined); }, 1500);

// Auto-connect to the saved adapter while ZLink is on screen (autoConnect.ts): open the app first, power the car,
// and it connects. One attempt at a time, bounded backoff, Disconnect honoured.
export const autoConnect = new AutoConnector<ConnectKind>({
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  saved: () => settings().lastAdapter,
  enabled: () => settings().linkMode === 'auto',
  foreground: () => AppState.currentState === 'active',
  engineStatus: () => engine.state.status,
  phoneOnly: () => engine.connectKind === 'phone',
  connect: async (k, n) => { await engine.connect(k, { auto: n }); return engine.state.status === 'live' && engine.connectKind !== 'phone'; },
  onState: (a) => engine.setAutoConnect(a),
});
setTimeout(() => autoConnect.kick('start'), 2500);

// keep the native handshake reply current
setInterval(() => setPhoneTopology(engine.topology()), 2000);
