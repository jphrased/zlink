/**
 * Where every live number comes from, and how much to trust it.
 * Source: OBD (the car), PHONE (GPS / motion / barometer / mic), WATCH (heart rate), SIM (demo).
 * Confidence: MEASURED (read directly), ESTIMATED (calculated or modelled), STALE (no fresh
 * value for a while), UNAVAILABLE (this setup can't provide it).
 */
export type Source = 'OBD' | 'PHONE' | 'WATCH' | 'SIM';
export type Confidence = 'MEASURED' | 'ESTIMATED' | 'STALE' | 'UNAVAILABLE';
export type Setup = 'obd' | 'phone' | 'sim' | 'none';

export type ChannelMeta = {
  key: string;
  label: string;
  source: Source | null;
  confidence: Confidence;
  /** Exact PID / DID / sensor. */
  origin: string;
  /** Measured update rate, Hz (null if unknown). */
  hz: number | null;
  /** One line: measured directly, or how it's estimated. */
  how: string;
  ageMs: number | null;
};

type Def = {
  label: string;
  obd?: { origin: string; how?: string; estimated?: boolean };
  phone?: { origin: string; how: string; estimated?: boolean };
  watch?: { origin: string; how: string };
  /** Seconds after which a value counts as stale (slow-rotating PIDs need longer). */
  staleS?: number;
};

const D: Record<string, Def> = {
  speed: { label: 'Speed', obd: { origin: 'PID 0D (vehicle speed)' }, phone: { origin: 'GPS (fused location)', how: 'Measured by GPS, ~1 Hz, lags about 1 s' } },
  rpm: { label: 'Engine RPM', obd: { origin: 'PID 0C (engine rpm)' } },
  gear: { label: 'Gear', obd: { origin: 'rpm ÷ wheel speed vs FS6R31A ratios', how: 'Calculated from rpm and speed (exact once rpm is known); shows N with the clutch in', estimated: true } },
  throttle: { label: 'Throttle', obd: { origin: 'PID 49 accelerator pedal (or 11 throttle plate)' } },
  boost: { label: 'Boost', obd: { origin: 'PID 0B manifold pressure − PID 33 barometric', how: 'Measured MAP minus measured barometric pressure' } },
  load: { label: 'Engine load', obd: { origin: 'PID 04 calculated load' } },
  oil: { label: 'Oil temp', obd: { origin: 'PID 5C engine oil temperature' }, staleS: 15 },
  coolant: { label: 'Coolant', obd: { origin: 'PID 05 coolant temperature' }, staleS: 15 },
  iat: { label: 'Charge air', obd: { origin: 'PID 0F intake air temperature (or Mode 22 slot cact)' }, staleS: 15 },
  iatSensor: { label: 'Intake air', obd: { origin: 'PID 68 intake air temperature, sensor 1' }, staleS: 15 },
  cact: { label: 'Charge air temperature', obd: { origin: 'Verified Mode 22 charge air temperature slot' }, staleS: 15 },
  timing: { label: 'Ignition timing', obd: { origin: 'PID 0E timing advance' } },
  voltage: { label: 'Battery', obd: { origin: 'PID 42 control module voltage (or adapter ATRV)' }, staleS: 15 },
  gLat: { label: 'Lateral G', obd: { origin: 'Phone accelerometer + gyro, 100 Hz', how: 'Measured by the phone, rotated to the car using learned mount angle' }, phone: { origin: 'Phone accelerometer + gyro, 100 Hz', how: 'Measured by the phone, auto-zeroed when stopped' } },
  gLon: { label: 'Longitudinal G', obd: { origin: 'Phone accelerometer, 100 Hz', how: 'Measured by the phone (falls back to speed change from PID 0D while the mount angle is learned)' }, phone: { origin: 'Phone accelerometer, 100 Hz', how: 'Measured by the phone, auto-zeroed when stopped' } },
  grade: { label: 'Road grade', phone: { origin: 'Phone barometer', how: 'Estimated: altitude change over the last 150 m', estimated: true }, obd: { origin: 'Phone barometer', how: 'Estimated: altitude change over the last 150 m', estimated: true } },
  cabinDb: { label: 'Cabin noise', phone: { origin: 'Microphone level (in memory only)', how: 'Estimated: unweighted, uncalibrated dB; no audio is kept', estimated: true } },
  hr: { label: 'Heart rate', watch: { origin: 'Galaxy Watch heart-rate sensor (Health Services)', how: 'Measured on the wrist, sent every 2–5 s' }, staleS: 15 },
  intensity: { label: 'Push score', obd: { origin: 'Throttle, rpm, boost and G', how: 'Calculated score, 0–100', estimated: true }, phone: { origin: 'G-force only', how: 'Calculated from G only (no throttle or rpm without OBD-II)', estimated: true } },
  icEff: { label: 'Intercooler efficiency', obd: { origin: 'Mode 22 slot compOut, else boost model', how: 'Estimated from boost unless the compressor-outlet temperature DID is assigned', estimated: true } },
  knock: { label: 'Knock retard', obd: { origin: 'Mode 22 slot knock, else timing drop vs load', how: 'Estimated from timing unless the knock DID is assigned', estimated: true } },
};

export function channelMeta(key: string, opts: {
  setup: Setup; hasValue: boolean; ageMs: number | null; hz: number | null; watchLinked: boolean; slotAssigned?: boolean;
}): ChannelMeta {
  const d = D[key] ?? { label: key, obd: { origin: key.startsWith('m22_') || key.includes('_') ? 'Mode 22 custom channel' : 'Standard PID' } };
  const { setup } = opts;
  let source: Source | null = null;
  let entry: { origin: string; how?: string; estimated?: boolean } | undefined;
  if (key === 'hr') { if (d.watch) { source = 'WATCH'; entry = d.watch; } }
  else if (setup === 'sim') { entry = d.obd ?? d.phone; source = 'SIM'; }
  else if (setup === 'obd') { entry = d.obd ?? d.phone; source = entry ? (entry.origin.startsWith('Phone') ? 'PHONE' : 'OBD') : null; }
  else if (setup === 'phone') { entry = d.phone; source = entry ? 'PHONE' : null; }

  // a feature slot found with the scanner turns an estimate into a measurement
  const estimated = !!entry?.estimated && !(opts.slotAssigned && (key === 'icEff' || key === 'knock'));
  let confidence: Confidence;
  if (!entry || !source || (!opts.hasValue && setup !== 'none')) confidence = 'UNAVAILABLE';
  else if (opts.ageMs != null && opts.ageMs > (d.staleS ?? 3) * 1000) confidence = 'STALE';
  else confidence = estimated ? 'ESTIMATED' : 'MEASURED';
  if (setup === 'none') confidence = 'UNAVAILABLE';
  if (key === 'hr' && !opts.watchLinked) confidence = opts.hasValue ? 'STALE' : 'UNAVAILABLE';
  if (key === 'gear' && setup === 'phone') {
    return { key, label: d.label, source: 'PHONE', confidence: 'UNAVAILABLE', origin: 'Needs engine rpm (OBD-II)', hz: null, how: 'Speed alone can\'t tell gears apart (the same speed fits several gears), so ZLink shows -- instead of guessing.', ageMs: null };
  }
  return {
    key, label: d.label, source, confidence,
    origin: entry?.origin ?? 'Not available in this setup',
    hz: confidence === 'UNAVAILABLE' ? null : opts.hz,
    how: !entry ? (setup === 'phone' ? 'Needs an OBD-II adapter.' : 'Not reported by this setup.')
      : entry.how ?? (estimated ? 'Estimated' : 'Measured directly from the car'),
    ageMs: opts.ageMs,
  };
}

export const CONF_COLOR: Record<Confidence, string> = { MEASURED: '#22C55E', ESTIMATED: '#F5B800', STALE: '#FF8A3D', UNAVAILABLE: '#6B7280' };
