/**
 * `.zlink-trip` bundle, schema 1: ONE trip, versioned, checksummed, for the phone → Google Drive → ZLink
 * Studio inbox. (Distinct from a full `.zlink` app backup, which is a copy of the whole database.)
 *
 *  - tripUuid is stable for the life of the trip; revision goes up when the phone re-exports it after an
 *    edit (mod tags, notes, a new AI debrief). Studio keeps the highest revision it has seen.
 *  - checksum = SHA-256 of the canonical JSON (sorted keys, no whitespace) of everything except `checksum` and
 *    `exportedAt` (so re-exporting unchanged content gives the same checksum and the phone can skip it).
 *  - columns hold each sample's values exactly as the phone used them (slow PIDs repeat their last reading,
 *    the same inputs the phone's dyno / A-B / shift maths saw), and `readings` marks which samples carried a
 *    NEW reading per channel, so Studio can draw real capture rates, slow-sensor steps and dropouts honestly.
 *  - privacy: precise GPS, heart rate and raw Mode 22 captures are only present when the phone's sync
 *    settings opted in; `privacy` records what was left out.
 */
import { sha256 } from './sha256';
import type { HexCapture } from './mode22';
import type { Sample } from './types';
import type { DiagnosticsLog } from './diagnostics';

export const BUNDLE_FORMAT = 'zlink-trip';
export const BUNDLE_SCHEMA = 1;
export const BUNDLE_EXT = '.zlink-trip';

export type ChannelInfo = {
  key: string; label: string; unit: string;
  /** measured capture rate over the trip: new readings per second of recording (gaps excluded) */
  hz: number | null;
  /** 'recorded' = the phone logged which samples had fresh readings; 'inferred' = older trip, a reading = value changed */
  readings: 'recorded' | 'inferred' | 'every';
};

export type BundleEvent = { t: number; kind: string; label?: string; value?: number | null; to?: number | null };

export type TripBundle = {
  format: typeof BUNDLE_FORMAT;
  schema: number;
  tripUuid: string;
  revision: number;
  exportedAt: number;
  app: { name: 'ZLink'; version: string; platform: string };
  car: { model: string; transmission: 'MT' | 'AT'; tireCircM: number; curbKg: number; driverKg: number; cdA: number; /** absent on older bundles; unknown means numbers are assumptions, not historical measurements */ setupStatus?: 'recorded' | 'unknown' };
  trip: { startedAt: number; endedAt: number | null; mode: string; source: string | null; title: string | null; setupTags: string[]; notes: string | null };
  privacy: { gps: boolean; heartRate: boolean; mode22Raw: boolean };
  channels: ChannelInfo[];
  /** columnar samples; every array has length n; null = no value at that sample */
  columns: Record<string, (number | null)[]>;
  /** per channel: base64 bitset (bit i = sample i carried a new reading) */
  readings: Record<string, string>;
  n: number;
  /** the phone's own trip summary (pulls, shifts, runs, push score…), as computed on the phone */
  summary: Record<string, unknown>;
  events: BundleEvent[];
  ai: { debrief: unknown; insights: unknown[]; model: string | null } | null;
  weather: Record<string, unknown> | null;
  mode22: HexCapture[];
  /** drive black box (diagnostics.json): OBD failures, raw adapter snapshots, link events, driver marks, data gaps.
   *  Absent on trips recorded before it existed (so their checksum doesn't change). Never holds GPS. */
  diagnostics?: DiagnosticsLog;
  checksum: { alg: 'sha256'; value: string };
};

export const CHANNEL_CATALOG: Record<string, { label: string; unit: string }> = {
  rpm: { label: 'Engine RPM', unit: 'rpm' }, speed: { label: 'Speed', unit: 'km/h' }, throttle: { label: 'Throttle', unit: '%' },
  boost: { label: 'Boost', unit: 'kPa' }, gear: { label: 'Gear', unit: '' }, gLat: { label: 'Lateral G', unit: 'g' }, gLon: { label: 'Longitudinal G', unit: 'g' },
  gTot: { label: 'Total G', unit: 'g' }, intensity: { label: 'Push', unit: '0–1' },
  lat: { label: 'Latitude', unit: '°' }, lon: { label: 'Longitude', unit: '°' }, alt: { label: 'Altitude', unit: 'm' }, heading: { label: 'Heading', unit: '°' },
  oil: { label: 'Oil temp', unit: '°C' }, coolant: { label: 'Coolant temp', unit: '°C' }, iat: { label: 'Intake air temp', unit: '°C' }, cact: { label: 'Charge-air temp', unit: '°C' },
  ambient: { label: 'Ambient', unit: '°C' }, voltage: { label: 'Battery', unit: 'V' }, timing: { label: 'Timing advance', unit: '°' }, load: { label: 'Engine load', unit: '%' },
  map: { label: 'Manifold pressure', unit: 'kPa' }, baro: { label: 'Barometric', unit: 'kPa' }, slip: { label: 'Wheel slip', unit: '%' }, hr: { label: 'Heart rate', unit: 'bpm' },
  knockRet: { label: 'Knock retard', unit: '°' }, knockEst: { label: 'Timing drop (estimate)', unit: '°' }, iatSensor: { label: 'Intake air temp (sensor 1)', unit: '°C' }, iatSensor2: { label: 'Intake air temp (sensor 2)', unit: '°C' }, icEff: { label: 'Intercooler efficiency', unit: '%' }, oilPress: { label: 'Oil pressure', unit: 'kPa' }, wgdc: { label: 'Wastegate duty', unit: '%' },
  clutchSw: { label: 'Clutch pedal switch (1 = pressed)', unit: '' }, brakeSw: { label: 'Brake pedal switch (1 = pressed)', unit: '' }, parkBrake: { label: 'Parking brake (1 = on)', unit: '' }, shiftTgt: { label: 'Shift point shown', unit: 'rpm' }, turnG: { label: 'Cornering G (gyro × speed)', unit: 'g' },
  spd: { label: 'Road speed (corrected)', unit: 'km/h' }, spdGps: { label: 'Speed from GPS (car quiet)', unit: '' }, gpsSpd: { label: 'GPS speed', unit: 'km/h' }, gpsAcc: { label: 'GPS accuracy', unit: 'm' }, gpsAltAcc: { label: 'GPS height accuracy', unit: 'm' }, gpsAge: { label: 'GPS delay', unit: 'ms' },
  phoneBaro: { label: 'Phone barometer', unit: 'hPa' }, baroRef: { label: 'Air pressure used for boost', unit: 'kPa' }, grade: { label: 'Road grade', unit: '%' }, baroAlt: { label: 'Height change (barometer)', unit: 'm' },
  mAx: { label: 'Phone motion X', unit: 'm/s²' }, mAy: { label: 'Phone motion Y', unit: 'm/s²' }, mAz: { label: 'Phone motion Z', unit: 'm/s²' },
  mGx: { label: 'Phone gravity X', unit: 'm/s²' }, mGy: { label: 'Phone gravity Y', unit: 'm/s²' }, mGz: { label: 'Phone gravity Z', unit: 'm/s²' }, mYaw: { label: 'Phone turn rate', unit: 'rad/s' },
  pedal: { label: 'Accelerator pedal', unit: '%' }, fuel: { label: 'Fuel level', unit: '%' }, transTemp: { label: 'Transmission temp', unit: '°C' },
};

const BASE = ['speed', 'rpm', 'throttle', 'boost', 'gear', 'gLat', 'gLon', 'gTot', 'intensity'] as const;
const GPS = ['lat', 'lon', 'alt', 'heading'] as const;
/** top-level sample fields → the PID key whose fresh reading they come from */
const FRESH_ALIAS: Record<string, string[]> = { speed: ['speed'], rpm: ['rpm'], throttle: ['pedal', 'throttle'], boost: ['map'], gear: ['rpm'], intensity: ['rpm', 'speed'] };
const GPS_HIDDEN = new Set(['shape']);

// ---------------------------------------------------------------- canonical JSON + checksum

export function canonicalJson(x: unknown): string {
  if (x === null || typeof x !== 'object') return x === undefined ? 'null' : typeof x === 'number' && !Number.isFinite(x) ? 'null' : JSON.stringify(x);
  if (Array.isArray(x)) return `[${x.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const o = x as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}
export function bundleChecksum(b: Omit<TripBundle, 'checksum'> | TripBundle): string {
  const { checksum: _c, exportedAt: _e, ...rest } = b as TripBundle;
  return sha256(canonicalJson(rest));
}

// ---------------------------------------------------------------- bitsets

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function bitsetEncode(bits: boolean[]): string {
  const bytes = new Uint8Array(Math.ceil(bits.length / 8));
  bits.forEach((b, i) => { if (b) bytes[i >> 3] |= 1 << (i & 7); });
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return out;
}
export function bitsetDecode(s: string, n: number): boolean[] {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i += 4) {
    const v = [0, 1, 2, 3].map((k) => (s[i + k] === '=' || s[i + k] == null ? -1 : B64.indexOf(s[i + k])));
    const num = (v[0] << 18) | (v[1] << 12) | ((v[2] < 0 ? 0 : v[2]) << 6) | (v[3] < 0 ? 0 : v[3]);
    bytes.push((num >> 16) & 255); if (v[2] >= 0) bytes.push((num >> 8) & 255); if (v[3] >= 0) bytes.push(num & 255);
  }
  return Array.from({ length: n }, (_, i) => !!((bytes[i >> 3] ?? 0) & (1 << (i & 7))));
}

// ---------------------------------------------------------------- build

export type BuildInput = {
  tripUuid: string; revision: number; exportedAt: number;
  app?: Partial<TripBundle['app']>;
  car: TripBundle['car'];
  trip: TripBundle['trip'];
  samples: Sample[];
  summary: Record<string, unknown>;
  events?: BundleEvent[];
  ai?: TripBundle['ai'];
  weather?: TripBundle['weather'];
  mode22?: HexCapture[];
  diagnostics?: DiagnosticsLog | null;
  /** sync opt-ins; all default off */
  include?: { gps?: boolean; heartRate?: boolean; mode22Raw?: boolean };
};

/** Gap-aware recording time in seconds (sample spacing over 2 s doesn't count). */
function activeSeconds(t: number[]): number {
  let s = 0;
  for (let i = 1; i < t.length; i++) { const d = t[i] - t[i - 1]; if (d > 0 && d <= 2000) s += d; }
  return s / 1000;
}

export function buildTripBundle(x: BuildInput): TripBundle {
  const inc = { gps: !!x.include?.gps, heartRate: !!x.include?.heartRate, mode22Raw: !!x.include?.mode22Raw };
  const s = x.samples;
  const n = s.length;
  const columns: Record<string, (number | null)[]> = { t: s.map((p) => p.t) };
  const readings: Record<string, string> = {};
  const channels: ChannelInfo[] = [];
  const hasFresh = s.some((p) => p.fresh != null);
  const secs = activeSeconds(columns.t as number[]);
  const add = (key: string, vals: (number | null)[], fresh: boolean[], mode: ChannelInfo['readings']) => {
    if (!vals.some((v) => v != null)) return;
    columns[key] = vals;
    readings[key] = bitsetEncode(fresh);
    const cnt = fresh.filter(Boolean).length;
    const cat = CHANNEL_CATALOG[key.replace(/^v\./, '')] ?? { label: key.replace(/^v\./, ''), unit: '' };
    channels.push({ key, label: cat.label, unit: cat.unit, hz: secs > 0 ? Math.round((cnt / secs) * 10) / 10 : null, readings: mode });
  };
  const freshOf = (keys: string[], vals: (number | null)[]): { f: boolean[]; mode: ChannelInfo['readings'] } => {
    if (hasFresh) return { f: s.map((p, i) => vals[i] != null && (p.fresh ?? []).some((k) => keys.includes(k))), mode: 'recorded' };
    return { f: vals.map((v, i) => v != null && (i === 0 || v !== vals[i - 1])), mode: 'inferred' };
  };
  for (const k of BASE) {
    const vals = s.map((p) => (p[k] ?? null) as number | null);
    if (k === 'gLat' || k === 'gLon' || k === 'gTot') add(k, vals, vals.map((v) => v != null), 'every');
    else { const fr = freshOf(FRESH_ALIAS[k] ?? [k], vals); add(k, vals, fr.f, fr.mode); }
  }
  if (inc.gps) for (const k of GPS) { const vals = s.map((p) => p[k]); add(k, vals, vals.map((v, i) => v != null && (i === 0 || v !== vals[i - 1])), 'inferred'); }
  const vKeys = new Set<string>();
  s.forEach((p) => Object.keys(p.v).forEach((k) => vKeys.add(k)));
  for (const k of [...vKeys].sort()) {
    if (k === 'hr' && !inc.heartRate) continue;
    if (k.startsWith('_')) continue;
    const vals = s.map((p) => (typeof p.v[k] === 'number' && Number.isFinite(p.v[k]) ? p.v[k] : null));
    const fr = k === 'hr' ? { f: vals.map((v, i) => v != null && (i === 0 || v !== vals[i - 1])), mode: 'inferred' as const } : freshOf([k], vals);
    add(`v.${k}`, vals, fr.f, fr.mode);
  }
  const summary = { ...x.summary };
  if (!inc.gps) for (const k of GPS_HIDDEN) delete summary[k];
  if (!inc.heartRate) { delete summary.hrMax; delete summary.hrAvg; }
  const body: Omit<TripBundle, 'checksum'> = {
    format: BUNDLE_FORMAT, schema: BUNDLE_SCHEMA, tripUuid: x.tripUuid, revision: x.revision, exportedAt: x.exportedAt,
    app: { name: 'ZLink', version: x.app?.version ?? '0', platform: x.app?.platform ?? 'android' },
    car: x.car, trip: x.trip, privacy: inc, channels, columns, readings, n,
    summary, events: x.events ?? [], ai: x.ai ?? null, weather: x.weather ?? null, mode22: inc.mode22Raw ? x.mode22 ?? [] : [],
    ...(x.diagnostics ? { diagnostics: x.diagnostics } : {}),
  };
  return { ...body, checksum: { alg: 'sha256', value: bundleChecksum(body) } };
}

// ---------------------------------------------------------------- read

export type BundleCheck = { ok: true; bundle: TripBundle } | { ok: false; error: string };

/** Parse + validate: format, schema, shape, column lengths, checksum. */
export function parseTripBundle(text: string): BundleCheck {
  let b: TripBundle;
  try { b = JSON.parse(text); } catch { return { ok: false, error: 'Not JSON' }; }
  return validateTripBundle(b);
}
export function validateTripBundle(b: TripBundle): BundleCheck {
  if (!b || typeof b !== 'object' || b.format !== BUNDLE_FORMAT) return { ok: false, error: 'Not a .zlink-trip bundle' };
  if (typeof b.schema !== 'number' || b.schema > BUNDLE_SCHEMA) return { ok: false, error: `Bundle schema ${b.schema} is newer than this app understands (${BUNDLE_SCHEMA}); update ZLink Studio` };
  if (typeof b.tripUuid !== 'string' || !/^[0-9a-f-]{8,}$/i.test(b.tripUuid)) return { ok: false, error: 'Missing trip id' };
  if (!Number.isInteger(b.revision) || b.revision < 1) return { ok: false, error: 'Bad revision' };
  if (!b.columns || !Array.isArray(b.columns.t)) return { ok: false, error: 'No samples' };
  for (const [k, col] of Object.entries(b.columns)) if (!Array.isArray(col) || col.length !== b.n) return { ok: false, error: `Column ${k} has ${Array.isArray(col) ? col.length : 'no'} values, expected ${b.n}` };
  if (b.checksum?.alg !== 'sha256' || bundleChecksum(b) !== b.checksum.value) return { ok: false, error: 'Checksum mismatch (file damaged or partly synced)' };
  return { ok: true, bundle: b };
}

/** Back to samples, exactly as the phone had them (so core maths give the same numbers). */
export function bundleSamples(b: TripBundle): Sample[] {
  const c = b.columns;
  const vKeys = Object.keys(c).filter((k) => k.startsWith('v.'));
  const fresh = Object.fromEntries(Object.entries(b.readings).map(([k, v]) => [k, bitsetDecode(v, b.n)]));
  const out: Sample[] = [];
  for (let i = 0; i < b.n; i++) {
    const v: Record<string, number> = {};
    for (const k of vKeys) { const x = c[k][i]; if (x != null) v[k.slice(2)] = x; }
    const g = (k: string, d: number) => (c[k]?.[i] ?? d) as number;
    out.push({
      t: c.t[i] as number, lat: c.lat?.[i] ?? null, lon: c.lon?.[i] ?? null, alt: c.alt?.[i] ?? null, heading: c.heading?.[i] ?? null,
      speed: g('speed', 0), rpm: g('rpm', 0), throttle: g('throttle', 0), boost: g('boost', 0), gear: c.gear?.[i] ?? null,
      gLat: g('gLat', 0), gLon: g('gLon', 0), gTot: g('gTot', 0), intensity: g('intensity', 0), v,
      fresh: vKeys.filter((k) => fresh[k]?.[i]).map((k) => k.slice(2)),
    });
  }
  return out;
}

/** Newer revision wins; same revision with a different checksum = conflict (keep both, flag it). */
export function compareRevisions(a: Pick<TripBundle, 'revision' | 'checksum'>, b: Pick<TripBundle, 'revision' | 'checksum'>): 'newer' | 'older' | 'same' | 'conflict' {
  if (b.revision > a.revision) return 'newer';
  if (b.revision < a.revision) return 'older';
  return b.checksum.value === a.checksum.value ? 'same' : 'conflict';
}

/** Cumulative distance in km (gap-safe, from speed), one value per sample. */
export function distanceKm(t: number[], speed: (number | null)[]): number[] {
  const out = [0];
  for (let i = 1; i < t.length; i++) {
    const dt = (t[i] - t[i - 1]) / 1000;
    const v = ((speed[i] ?? 0) + (speed[i - 1] ?? 0)) / 2;
    out.push(out[i - 1] + (dt > 0 && dt < 5 ? (v * dt) / 3600 : 0));
  }
  return out;
}

/** RFC 4122 v4 from any 0..1 random source (Math.random on the phone; a seeded PRNG in fixtures). */
export function uuidV4(rnd: () => number = Math.random): string {
  const h = Array.from({ length: 16 }, () => Math.floor(rnd() * 256));
  h[6] = (h[6] & 0x0f) | 0x40; h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
