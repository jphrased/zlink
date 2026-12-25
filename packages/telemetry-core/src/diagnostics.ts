/**
 * Drive black box: a quiet diagnostic log of everything that went wrong (or looked wrong) during a drive,
 * so an AI (Claude, Gemini) or a person can diagnose real-car issues after parking.
 *
 *  - DiagRecorder runs on the phone for the whole session: every ELM327/STN command and reply goes through
 *    `wire()` into a 200-line ring buffer; failures (NO DATA, '?', timeouts, CAN/bus errors) are counted per
 *    command and freeze a copy of the ring ("hex snapshot") so the raw conversation around the fault is kept.
 *    Link events (OBD drop/reconnect, watch drop, Drive sync retries), caught exceptions and the driver's
 *    "Mark issue" presses are timestamped.
 *  - analyzeChannels() works on recorded samples alone (phone at trip end, ZLink Studio for any bundle):
 *    effective polling rate per channel, data gaps, stalled values and one-sample spikes.
 *  - diagnosticsMarkdown() / tripReportMarkdown() turn it into the "Diagnostics & Data Gaps" text that is
 *    copied to an AI chat and uploaded as <trip>-report.md. Never any GPS: no lat/lon/alt/heading anywhere.
 *
 * Pure TypeScript (no React Native, DOM or Node): the phone and Studio run the same code.
 */
import type { Sample } from './types';

export const DIAG_SCHEMA = 1;
export const HEX_RING = 200;
const MAX_EVENTS = 400;
const MAX_SNAPSHOTS = 8;
const MAX_EXCEPTIONS = 20;

export type DiagEventKind =
  | 'obdError' | 'obdTimeout' | 'obdConnect' | 'obdDrop' | 'obdBack' | 'obdLost'
  | 'watchDrop' | 'watchBack' | 'watchSendFail' | 'shiftCueMissed' | 'watchLife' | 'gearCheck'
  | 'syncRetry' | 'syncError' | 'exception' | 'mark' | 'note';
export type DiagEvent = { t: number; kind: DiagEventKind; detail: string; ms?: number | null };
export type DiagMark = { t: number; source: 'cockpit' | 'watch' | 'phone'; rpm: number | null; gear: number | null; boostKpa: number | null; speedKmh: number | null; throttle: number | null; hz: number | null; note?: string | null };
export type ReplyKind = 'ok' | 'noData' | 'unknown' | 'timeout' | 'canError' | 'busError' | 'bufferFull' | 'stopped' | 'unableToConnect' | 'error';
export type CmdStat = { cmd: string; ok: number; noData: number; unknown: number; timeout: number; error: number; lastError: string | null; lastAt: number | null };
export type HexSnapshot = { t: number; reason: string; lines: string[] };
export type DiagException = { t: number; where: string; message: string; stack: string | null; fatal?: boolean };
export type ChannelHealth = {
  key: string; label: string;
  hz: number | null; // fresh readings per active second
  readings: number;
  longestGapS: number | null;
  gaps: { t: number; s: number }[]; // missing-reading stretches (start, seconds)
  stalls: { t: number; s: number; value: number; why: string }[];
  spikes: { t: number; value: number; prev: number; next: number }[];
  frozen: boolean; // same value for the whole trip on a channel that should move
};
export type RecordingGap = { t: number; s: number };
export type AdapterInfo = { source: string; chip: string; protocol: string; batch: number; supported: number; notSupported: string[]; /** every code the car says it answers (hex), ZLink reads it or not */ supportedPids?: string[] };

export type DiagnosticsLog = {
  schema: number;
  startedAt: number;
  endedAt: number | null;
  adapter: AdapterInfo | null;
  /** app that recorded the trip, e.g. "0.11.0 (build 148)". Absent on trips recorded before it existed. */
  app?: string;
  pollHz: number | null; // the engine's measured fast-loop rate (last reading)
  commands: CmdStat[];
  unsupported: string[]; // commands the car never answered + standard PIDs it doesn't advertise
  events: DiagEvent[];
  marks: DiagMark[];
  exceptions: DiagException[];
  hex: HexSnapshot[];
  channels: ChannelHealth[];
  recordingGaps: RecordingGap[];
  dropped: number; // events not kept (MAX_EVENTS)
};

// ---------------------------------------------------------------- reply classification

/** What an adapter reply means. Text is the cleaned reply (no prompt). */
export function classifyReply(reply: string | null, timedOut = false): ReplyKind {
  if (timedOut || reply == null) return 'timeout';
  const r = reply.toUpperCase();
  if (/NO DATA/.test(r)) return 'noData';
  if (/CAN ERROR/.test(r)) return 'canError';
  if (/BUS (INIT|BUSY|ERROR)|ERR\d\d|FB ERROR|DATA ERROR|LV RESET|ACT ALERT/.test(r)) return 'busError';
  if (/BUFFER FULL/.test(r)) return 'bufferFull';
  if (/STOPPED/.test(r)) return 'stopped';
  if (/UNABLE TO CONNECT/.test(r)) return 'unableToConnect';
  if (/^\s*\?\s*$/m.test(r)) return 'unknown';
  if (/ERROR/.test(r)) return 'error';
  return 'ok';
}
const FAIL_LABEL: Record<ReplyKind, string> = { ok: 'ok', noData: 'NO DATA', unknown: '? (command not understood)', timeout: 'timeout', canError: 'CAN ERROR', busError: 'bus error', bufferFull: 'BUFFER FULL', stopped: 'STOPPED', unableToConnect: 'UNABLE TO CONNECT', error: 'ERROR' };

/** "010C0D11" stays as is; Mode 22 gets its module header ("7E0:221234") so two ECUs don't merge. */
function cmdKey(cmd: string, header: string | null) { return /^22/.test(cmd) && header ? `${header}:${cmd}` : cmd; }

// ---------------------------------------------------------------- recorder

export class DiagRecorder {
  private ring: { t: number; dir: '>' | '<' | '!'; text: string }[] = [];
  private cmds = new Map<string, CmdStat>();
  private header: string | null = '7E0';
  private lastSnap = -Infinity;
  events: DiagEvent[] = [];
  marks: DiagMark[] = [];
  exceptions: DiagException[] = [];
  hex: HexSnapshot[] = [];
  adapter: AdapterInfo | null = null;
  /** app version + build that is recording (set by the engine) */
  app: string | null = null;
  pollHz: number | null = null;
  /** set by the engine while rpm is 0: the ECU answering NO DATA then is the car going to sleep, not a fault */
  engineOff = false;
  dropped = 0;
  /** the recorder's start: events before a trip's start still belong to it if they came after the last trip ended */
  since: number;
  constructor(private now: () => number = Date.now) { this.since = now(); }

  /** One line of the raw adapter conversation. '>' request, '<' reply, '!' error. */
  wire(dir: '>' | '<' | '!', text: string, t = this.now()) {
    const clean = text.replace(/\r/g, ' ').replace(/\n+/g, ' | ').replace(/>/g, '').trim();
    this.ring.push({ t, dir, text: clean.slice(0, 160) });
    if (this.ring.length > HEX_RING) this.ring.splice(0, this.ring.length - HEX_RING);
  }

  /** A command finished: count it, and on a failure log it and keep the raw lines around it. */
  command(cmd: string, reply: string | null, timedOut: boolean, t = this.now()) {
    if (/^ATSH/i.test(cmd)) this.header = cmd.slice(4).trim().toUpperCase();
    this.wire('>', cmd, t);
    this.wire(timedOut ? '!' : '<', timedOut ? 'TIMEOUT' : reply ?? '', t);
    const kind = classifyReply(reply, timedOut);
    // AT/ST setup commands answering '?' (an ELM clone not knowing STI) aren't faults
    if (/^(AT|ST)/i.test(cmd) && (kind === 'unknown' || kind === 'ok')) return kind;
    // engine switched off: the ECU goes quiet and the adapter sleeps (Bluetooth closes). Expected, so neither counted
    // nor logged (first drive: 69 "failures"; Dec 17: the key-off socket close was filed as an adapter error)
    if (this.engineOff && (kind === 'noData' || kind === 'timeout' || kind === 'error' || kind === 'unableToConnect')) return kind;
    const key = cmdKey(cmd.toUpperCase(), this.header);
    const st = this.cmds.get(key) ?? { cmd: key, ok: 0, noData: 0, unknown: 0, timeout: 0, error: 0, lastError: null, lastAt: null };
    this.cmds.set(key, st);
    if (kind === 'ok') { st.ok++; return kind; }
    if (kind === 'noData') st.noData++; else if (kind === 'unknown') st.unknown++; else if (kind === 'timeout') st.timeout++; else st.error++;
    st.lastError = FAIL_LABEL[kind]; st.lastAt = t;
    const fails = st.noData + st.unknown + st.timeout + st.error;
    // NO DATA on a PID the car never answers is "unsupported", not an incident: log only the first one.
    // Other failures: the first 3 per command, then every 25th, so a flaky PID can't flood the timeline.
    const log = kind === 'noData' ? st.ok > 0 && (fails <= 3 || fails % 25 === 0) || fails === 1 : fails <= 3 || fails % 25 === 0;
    if (log) this.event(kind === 'timeout' ? 'obdTimeout' : 'obdError', `${key} → ${FAIL_LABEL[kind]}${fails > 1 ? ` (×${fails})` : ''}`, t);
    if (kind !== 'noData' || st.ok > 0) this.snapshot(`${key} ${FAIL_LABEL[kind]}`, t);
    return kind;
  }

  event(kind: DiagEventKind, detail: string, t = this.now(), ms: number | null = null) {
    if (this.events.length >= MAX_EVENTS) { this.dropped++; return; }
    this.events.push(ms == null ? { t, kind, detail } : { t, kind, detail, ms });
  }

  /** Freeze the last 200 raw lines (at most one per 10 s, 8 per trip; reconnects and marks always get one while room is left). */
  snapshot(reason: string, t = this.now(), force = false) {
    if (!this.ring.length || this.hex.length >= MAX_SNAPSHOTS) return;
    if (!force && t - this.lastSnap < 10_000) return;
    this.lastSnap = t;
    this.hex.push({ t, reason, lines: this.ring.map((l) => `${clock(l.t)} ${l.dir} ${l.text}`) });
  }

  mark(m: Omit<DiagMark, 't'> & { t?: number }) {
    const t = m.t ?? this.now();
    this.marks.push({ ...m, t });
    this.event('mark', `Driver marked an issue (${m.source})${m.rpm != null ? ` at ${Math.round(m.rpm)} rpm` : ''}${m.gear != null ? `, gear ${m.gear}` : ''}`, t);
    this.snapshot('driver mark', t, true);
  }

  exception(where: string, e: unknown, t = this.now(), fatal = false) {
    if (this.exceptions.length >= MAX_EXCEPTIONS) { this.dropped++; return; }
    const err = e && typeof e === 'object' && 'message' in e ? (e as { name?: string; message: unknown; stack?: unknown }) : null;
    let message: string;
    if (err) message = `${err.name ?? 'Error'}: ${String(err.message)}`;
    else if (typeof e === 'string') message = e;
    else { try { message = JSON.stringify(e) ?? String(e); } catch { message = String(e); } }
    const stack = err?.stack ? String(err.stack).split('\n').slice(0, 12).join('\n') : null;
    this.exceptions.push({ t, where, message: message.slice(0, 300), stack: stack ? String(stack).slice(0, 2000) : null, ...(fatal ? { fatal } : {}) });
    this.event('exception', `${where}: ${message.slice(0, 120)}`, t);
  }

  setAdapter(a: AdapterInfo) { this.adapter = a; }
  rawLines() { return this.ring.map((l) => `${clock(l.t)} ${l.dir} ${l.text}`); }

  /** Everything from `from` (usually the end of the last trip) to `to`. Channels come from analyzeChannels(). */
  slice(startedAt: number, endedAt: number | null, from = this.since): Omit<DiagnosticsLog, 'channels' | 'recordingGaps'> {
    const inWin = (t: number) => t >= from && (endedAt == null || t <= endedAt);
    const commands = [...this.cmds.values()].map((c) => ({ ...c }));
    const never = commands.filter((c) => c.ok === 0 && c.noData + c.unknown > 0).map((c) => c.cmd);
    return {
      schema: DIAG_SCHEMA, startedAt, endedAt, adapter: this.adapter, ...(this.app ? { app: this.app } : {}), pollHz: this.pollHz,
      commands: commands.filter((c) => c.noData + c.unknown + c.timeout + c.error > 0 || c.ok > 0).sort((a, b) => fails(b) - fails(a) || a.cmd.localeCompare(b.cmd)),
      unsupported: [...new Set([...never, ...(this.adapter?.notSupported ?? [])])],
      events: this.events.filter((e) => inWin(e.t)), marks: this.marks.filter((m) => inWin(m.t)),
      exceptions: this.exceptions.filter((e) => inWin(e.t)), hex: this.hex.filter((h) => inWin(h.t)), dropped: this.dropped,
    };
  }

  /** After a trip is saved: start the next trip's log fresh (the raw ring and adapter facts stay). */
  rollover(t = this.now()) {
    this.since = t;
    this.cmds.clear(); this.events = []; this.marks = []; this.exceptions = []; this.hex = []; this.dropped = 0; this.lastSnap = -Infinity;
  }
}
const fails = (c: CmdStat) => c.noData + c.unknown + c.timeout + c.error;

// ---------------------------------------------------------------- channel analysis (samples only)

const NEVER = new Set(['lat', 'lon', 'alt', 'heading', 'baroAlt']); // GPS never enters diagnostics
/** computed by the app, not read from the car: no polling rate, never "never read" */
const DERIVED = new Set(['hr', 'slip', 'knockRet', 'knockEst', 'icEff', 'turnG', 'spd', 'spdGps', 'gpsSpd', 'gpsAcc', 'gpsAltAcc', 'gpsAge', 'phoneBaro', 'baroRef', 'grade', 'mAx', 'mAy', 'mAz', 'mGx', 'mGy', 'mGz', 'mYaw']);
const FAST = new Set(['rpm', 'speed', 'map', 'throttle', 'pedal', 'load', 'maf']);
/**
 * One-reading jump that comes straight back = sensor/bus glitch. Not for throttle, pedal, load or timing: the
 * ECU really does blip the throttle for a rev-match and heel-toe blips are real (first drive: both "spikes" were),
 * and at ~5 Hz a real blip is one reading wide.
 */
const SPIKE: Record<string, number> = { rpm: 1500, speed: 30, map: 60, coolant: 15, oil: 15, iat: 15, iatSensor: 15, cact: 15, voltage: 2, maf: 80 };
const LABEL: Record<string, string> = { rpm: 'Engine RPM', speed: 'Speed', map: 'Manifold pressure', throttle: 'Throttle', pedal: 'Accelerator pedal', load: 'Engine load', maf: 'Mass air flow', coolant: 'Coolant temp', oil: 'Oil temp', iat: 'Intake air temp', cact: 'Charge-air temp', voltage: 'Battery voltage', timing: 'Timing advance', baro: 'Barometric', fuel: 'Fuel level', ambient: 'Ambient temp' };

/** value of channel k at a sample (top-level rpm/speed, else v[k]) */
function val(s: Sample, k: string): number | null {
  if (k === 'rpm') return s.v.rpm ?? s.rpm;
  if (k === 'speed') return s.v.speed ?? s.speed;
  const x = s.v[k];
  return typeof x === 'number' && Number.isFinite(x) ? x : null;
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };

/** Recording gaps (no samples at all for > 2 s): the loop stalled, the app was paused, or the link was down. */
export function recordingGaps(s: Sample[], minS = 2): RecordingGap[] {
  const out: RecordingGap[] = [];
  for (let i = 1; i < s.length; i++) { const d = (s[i].t - s[i - 1].t) / 1000; if (d > minS) out.push({ t: s[i - 1].t, s: Math.round(d * 10) / 10 }); }
  return out;
}

/**
 * Per-channel health from the samples. Uses the recorded fresh-reading marks when the trip has them
 * (v0.9+); older trips count a reading whenever the value changed (so a steady value can look like a gap:
 * those trips report rates only, no gaps or stalls).
 */
export function analyzeChannels(s: Sample[]): ChannelHealth[] {
  if (s.length < 2) return [];
  const recorded = s.some((p) => p.fresh != null);
  let activeS = 0;
  for (let i = 1; i < s.length; i++) { const d = s[i].t - s[i - 1].t; if (d > 0 && d <= 2000) activeS += d / 1000; }
  const keys = new Set<string>();
  for (const p of s) {
    for (const k of Object.keys(p.v)) if (!k.startsWith('_') && !NEVER.has(k) && !DERIVED.has(k)) keys.add(k);
    for (const k of p.fresh ?? []) if (!k.startsWith('_') && !NEVER.has(k) && !DERIVED.has(k)) keys.add(k);
  }
  const out: ChannelHealth[] = [];
  const running = (p: Sample) => (val(p, 'rpm') ?? 0) > 400;
  for (const k of [...keys].sort()) {
    // readings: indexes with a fresh reading
    const idx: number[] = [];
    for (let i = 0; i < s.length; i++) {
      const v = val(s[i], k); if (v == null) continue;
      if (recorded ? (s[i].fresh ?? []).includes(k) : i === 0 || v !== val(s[i - 1], k)) idx.push(i);
    }
    if (!idx.length && !recorded) continue;
    const h: ChannelHealth = { key: k, label: LABEL[k] ?? k, hz: activeS > 0 ? Math.round((idx.length / activeS) * 10) / 10 : null, readings: idx.length, longestGapS: null, gaps: [], stalls: [], spikes: [], frozen: false };
    if (!idx.length) { if (s.some((p) => val(p, k) != null)) out.push(h); continue; }
    if (recorded) {
      // gaps: interval between readings much longer than usual, while the engine ran and samples kept coming
      const iv: number[] = [];
      for (let j = 1; j < idx.length; j++) iv.push(s[idx[j]].t - s[idx[j - 1]].t);
      const typ = median(iv);
      const limit = Math.max(FAST.has(k) ? 2000 : 15000, (typ || 0) * 6);
      let longest = 0;
      for (let j = 1; j < idx.length; j++) {
        const a = s[idx[j - 1]], b = s[idx[j]], d = b.t - a.t;
        if (d > limit && running(a)) { longest = Math.max(longest, d); if (h.gaps.length < 20) h.gaps.push({ t: a.t, s: Math.round(d / 100) / 10 }); }
      }
      // tail: channel went quiet before the trip ended
      const last = s[idx[idx.length - 1]], end = s[s.length - 1];
      if (end.t - last.t > limit && running(end)) { longest = Math.max(longest, end.t - last.t); if (h.gaps.length < 20) h.gaps.push({ t: last.t, s: Math.round((end.t - last.t) / 100) / 10 }); }
      h.longestGapS = longest ? Math.round(longest / 100) / 10 : 0;
    }
    // spikes: one reading far from both neighbours, which agree with each other
    const thr = SPIKE[k];
    if (thr != null) for (let j = 1; j + 1 < idx.length && h.spikes.length < 20; j++) {
      const p = val(s[idx[j - 1]], k)!, x = val(s[idx[j]], k)!, n = val(s[idx[j + 1]], k)!;
      if (Math.abs(x - p) > thr && Math.abs(x - n) > thr && Math.abs(p - n) < thr / 2 && s[idx[j + 1]].t - s[idx[j - 1]].t < 3000) h.spikes.push({ t: s[idx[j]].t, value: round(x), prev: round(p), next: round(n) });
    }
    if (recorded) stalls(s, idx, k, h);
    // frozen: a fast channel that read the same value the whole (running, > 60 s) trip
    if (FAST.has(k) && k !== 'pedal' && k !== 'throttle' && idx.length >= 20 && activeS > 60 && s.some(running)) {
      const v0 = val(s[idx[0]], k); h.frozen = idx.every((i) => val(s[i], k) === v0);
    }
    out.push(h);
  }
  return out;
}

/** Stalled values: a channel keeps "answering" but the number stops moving while physics says it must. */
function stalls(s: Sample[], idx: number[], k: string, h: ChannelHealth) {
  if (k !== 'rpm' && k !== 'speed') return;
  let a = 0;
  for (let j = 1; j <= idx.length; j++) {
    const same = j < idx.length && val(s[idx[j]], k) === val(s[idx[a]], k);
    if (same) continue;
    const i0 = idx[a], i1 = idx[j - 1], dur = s[i1].t - s[i0].t, n = j - a;
    if (n >= 5 && dur >= 3000 && h.stalls.length < 20) {
      const win = s.slice(i0, i1 + 1);
      const v = val(s[i0], k)!;
      if (k === 'rpm' && v > 0) {
        const sp = win.map((p) => val(p, 'speed') ?? 0);
        const dv = Math.max(...sp) - Math.min(...sp);
        if (dv >= 10) h.stalls.push({ t: s[i0].t, s: Math.round(dur / 100) / 10, value: round(v), why: `rpm stuck while speed changed ${Math.round(dv)} km/h` });
      } else if (k === 'speed' && v > 5) {
        const gl = win.reduce((x, p) => x + p.gLon, 0) / win.length;
        if (Math.abs(gl) >= 0.12) h.stalls.push({ t: s[i0].t, s: Math.round(dur / 100) / 10, value: round(v), why: `speed stuck while the car ${gl > 0 ? 'accelerated' : 'braked'} at ${Math.abs(gl).toFixed(2)} g` });
      }
    }
    a = j;
  }
}
const round = (x: number) => Math.round(x * 10) / 10;

/** Full log: recorder slice + channel analysis of the trip's samples. */
export function buildDiagnostics(part: Omit<DiagnosticsLog, 'channels' | 'recordingGaps'>, samples: Sample[]): DiagnosticsLog {
  return { ...part, channels: analyzeChannels(samples), recordingGaps: recordingGaps(samples) };
}

/** Studio / older trips: what can be learned from the samples alone. */
export function samplesOnlyDiagnostics(samples: Sample[], startedAt: number, endedAt: number | null): DiagnosticsLog {
  return buildDiagnostics({ schema: DIAG_SCHEMA, startedAt, endedAt, adapter: null, pollHz: null, commands: [], unsupported: [], events: [], marks: [], exceptions: [], hex: [], dropped: 0 }, samples);
}

// ---------------------------------------------------------------- timeline + report

/** mm:ss from trip start ("-00:04" for the pre-roll / connect-time events before it). */
export function mmss(t: number, t0: number): string {
  const d = Math.round((t - t0) / 1000), a = Math.abs(d);
  const m = Math.floor(a / 60), s = a % 60;
  return `${d < 0 ? '-' : ''}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
/** wall-clock hh:mm:ss.mmm for raw adapter lines (local time) */
function clock(t: number) {
  const d = new Date(t); const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

export type TimelineRow = { t: number; at: string; kind: DiagEventKind | 'gap' | 'stall' | 'spike'; text: string; severity: 'info' | 'warn' | 'bad' };
const SEV: Partial<Record<TimelineRow['kind'], TimelineRow['severity']>> = { obdLost: 'bad', exception: 'bad', obdDrop: 'warn', obdTimeout: 'warn', obdError: 'warn', watchDrop: 'warn', watchSendFail: 'warn', shiftCueMissed: 'warn', syncError: 'warn', syncRetry: 'info', gap: 'warn', stall: 'bad', spike: 'warn', mark: 'bad' };

/** Everything on one time axis: events, marks, channel gaps/stalls/spikes and recording gaps. */
export function diagTimeline(d: DiagnosticsLog): TimelineRow[] {
  const t0 = d.startedAt;
  const rows: TimelineRow[] = [];
  const add = (t: number, kind: TimelineRow['kind'], text: string) => rows.push({ t, at: mmss(t, t0), kind, text, severity: SEV[kind] ?? 'info' });
  for (const e of d.events) {
    if (e.kind === 'mark') continue; // the mark row below carries the numbers
    add(e.t, e.kind, e.detail + (e.ms != null && e.kind !== 'exception' ? ` (${e.ms < 2000 ? `${Math.round(e.ms)} ms` : `${(e.ms / 1000).toFixed(1)} s`})` : ''));
  }
  for (const m of d.marks) add(m.t, 'mark', `MARK (${m.source}): ${markText(m)}`);
  for (const g of d.recordingGaps) add(g.t, 'gap', `No samples for ${g.s} s (recording gap)`);
  for (const c of d.channels) {
    for (const g of c.gaps) add(g.t, 'gap', `${c.label}: no new reading for ${g.s} s`);
    for (const x of c.stalls) add(x.t, 'stall', `${c.label} stalled at ${x.value} for ${x.s} s (${x.why})`);
    for (const x of c.spikes) add(x.t, 'spike', `${c.label} spike: ${x.prev} → ${x.value} → ${x.next}`);
  }
  return rows.sort((a, b) => a.t - b.t);
}

function markText(m: DiagMark) {
  const psi = m.boostKpa != null ? m.boostKpa * 0.145038 : null;
  return [
    m.rpm != null ? `${Math.round(m.rpm)} rpm` : 'rpm --',
    `gear ${m.gear ?? 'N'}`,
    psi != null ? `boost ${psi >= 0 ? '+' : ''}${psi.toFixed(1)} psi` : 'boost --',
    m.speedKmh != null ? `${Math.round(m.speedKmh * 0.621371)} mph` : null,
    m.throttle != null ? `throttle ${Math.round(m.throttle)}%` : null,
    m.hz != null ? `poll ${m.hz.toFixed(1)} Hz` : null,
    m.note ? `"${m.note}"` : null,
  ].filter(Boolean).join(', ');
}

/** One-line counts for lists and the Studio header. */
export function diagCounts(d: DiagnosticsLog) {
  const ev = (k: DiagEventKind) => d.events.filter((e) => e.kind === k).length;
  const cmdFails = d.commands.reduce((a, c) => a + fails(c), 0);
  return {
    marks: d.marks.length, cmdFails, drops: ev('obdDrop') + ev('obdLost'), watchDrops: ev('watchDrop'), cueMissed: ev('shiftCueMissed'),
    sync: ev('syncRetry') + ev('syncError'), exceptions: d.exceptions.length,
    gaps: d.recordingGaps.length + d.channels.reduce((a, c) => a + c.gaps.length, 0),
    stalls: d.channels.reduce((a, c) => a + c.stalls.length, 0), spikes: d.channels.reduce((a, c) => a + c.spikes.length, 0),
    frozen: d.channels.filter((c) => c.frozen).map((c) => c.label),
  };
}

export type ReportOptions = { hexSnapshots?: number; title?: string };

/** The "Diagnostics & Data Gaps" section (markdown). No GPS, ever. */
export function diagnosticsMarkdown(d: DiagnosticsLog, o: ReportOptions = {}): string {
  const L: string[] = [];
  const c = diagCounts(d);
  L.push('## Diagnostics & Data Gaps', '');
  const bits = [
    `${c.marks} driver mark${c.marks === 1 ? '' : 's'}`, `${c.cmdFails} OBD command failure${c.cmdFails === 1 ? '' : 's'}`, `${c.drops} adapter dropout${c.drops === 1 ? '' : 's'}`,
    `${c.watchDrops} watch drop${c.watchDrops === 1 ? '' : 's'}`, `${c.cueMissed} missed shift cue${c.cueMissed === 1 ? '' : 's'}`, `${c.gaps} data gap${c.gaps === 1 ? '' : 's'}`,
    `${c.stalls} stalled value${c.stalls === 1 ? '' : 's'}`, `${c.spikes} spike${c.spikes === 1 ? '' : 's'}`, `${c.exceptions} app error${c.exceptions === 1 ? '' : 's'}`,
  ];
  L.push(`**Summary:** ${bits.join(' · ')}.`);
  if (c.frozen.length) L.push(`**Frozen channels** (same value all trip): ${c.frozen.join(', ')}.`);
  L.push('');
  if (d.adapter) L.push(`**Adapter:** ${d.adapter.chip || 'unknown chip'} via ${d.adapter.source}, protocol ${d.adapter.protocol || '?'}, ${d.adapter.batch > 1 ? `${d.adapter.batch}-PID batching` : 'no batching'}, ${d.adapter.supported} standard PIDs advertised.`);
  else L.push('**Adapter:** no adapter log for this trip (recorded before the black box existed, or phone-only / watch-only).');
  // the trip's real rate is the rpm channel's; the engine's last measurement can be from after key-off
  const rpmHz = d.channels.find((x) => x.key === 'rpm')?.hz ?? null;
  if (rpmHz != null) L.push(`**Fast loop rate:** ${rpmHz.toFixed(1)} Hz average over the trip${d.pollHz != null ? ` (last measured ${d.pollHz.toFixed(1)} Hz)` : ''}.`);
  else if (d.pollHz != null) L.push(`**Fast loop rate:** ${d.pollHz.toFixed(1)} Hz (last measured).`);
  L.push('');

  if (d.marks.length) {
    L.push('### Driver marks', '', '| Time | Source | RPM | Gear | Boost (psi) | Speed (mph) | Throttle |', '|---|---|---|---|---|---|---|');
    for (const m of d.marks) L.push(`| ${mmss(m.t, d.startedAt)} | ${m.source} | ${m.rpm != null ? Math.round(m.rpm) : '--'} | ${m.gear ?? 'N'} | ${m.boostKpa != null ? (m.boostKpa * 0.145038).toFixed(1) : '--'} | ${m.speedKmh != null ? Math.round(m.speedKmh * 0.621371) : '--'} | ${m.throttle != null ? Math.round(m.throttle) + '%' : '--'} |`);
    L.push('');
  }

  const tl = diagTimeline(d).filter((r) => r.kind !== 'mark');
  L.push('### Timeline (mm:ss from trip start)', '');
  if (!tl.length) L.push('Nothing went wrong that ZLink could see.');
  for (const r of tl.slice(0, 150)) L.push(`- \`${r.at}\` ${r.severity === 'bad' ? '**' : ''}${r.kind}${r.severity === 'bad' ? '**' : ''}: ${r.text}`);
  if (tl.length > 150) L.push(`- … ${tl.length - 150} more rows (full list in diagnostics.json)`);
  if (d.dropped) L.push(`- (${d.dropped} further events were not kept: log cap reached)`);
  L.push('');

  const ch = d.channels.filter((x) => x.readings > 0 || x.frozen);
  if (ch.length) {
    L.push('### Effective polling rate per channel', '', '| Channel | Hz | Readings | Longest gap (s) | Gaps | Stalls | Spikes |', '|---|---|---|---|---|---|---|');
    for (const x of [...ch].sort((a, b) => (b.hz ?? 0) - (a.hz ?? 0))) L.push(`| ${x.label}${x.frozen ? ' (frozen)' : ''} | ${x.hz ?? '--'} | ${x.readings} | ${x.longestGapS ?? '--'} | ${x.gaps.length} | ${x.stalls.length} | ${x.spikes.length} |`);
    L.push('');
  }
  const silent = d.channels.filter((x) => x.readings === 0);
  if (silent.length) L.push(`**Never read this trip:** ${silent.map((x) => x.label).join(', ')}.`, '');

  const bad = d.commands.filter((x) => fails(x) > 0);
  if (bad.length) {
    L.push('### OBD-II command failures', '', '| Command | OK | NO DATA | ? | Timeout | Error | Last failure |', '|---|---|---|---|---|---|---|');
    for (const x of bad.slice(0, 40)) L.push(`| \`${x.cmd}\` | ${x.ok} | ${x.noData} | ${x.unknown} | ${x.timeout} | ${x.error} | ${x.lastError ?? ''}${x.lastAt ? ` @ ${mmss(x.lastAt, d.startedAt)}` : ''} |`);
    L.push('');
  }
  if (d.unsupported.length) L.push(`**Unsupported / never answered:** ${d.unsupported.map((u) => `\`${u}\``).join(', ')}.`, '');

  if (d.exceptions.length) {
    L.push('### App errors caught during the trip', '');
    for (const e of d.exceptions) {
      L.push(`- \`${mmss(e.t, d.startedAt)}\` ${e.fatal ? '**FATAL** ' : ''}${e.where}: ${e.message}`);
      if (e.stack) L.push('```', e.stack, '```');
    }
    L.push('');
  }

  const n = o.hexSnapshots ?? 2;
  if (d.hex.length && n > 0) {
    L.push(`### Raw adapter log (last ${Math.min(n, d.hex.length)} of ${d.hex.length} snapshot${d.hex.length === 1 ? '' : 's'}, up to ${HEX_RING} lines each)`, '');
    for (const h of d.hex.slice(-n)) L.push(`At \`${mmss(h.t, d.startedAt)}\`, ${h.reason}:`, '```', ...h.lines, '```', '');
  }
  return L.join('\n');
}

export type ReportTrip = { id: string | number; startedAt: number; endedAt: number | null; mode: string; source: string | null; distanceKm?: number | null; maxRpm?: number | null; maxBoostKpa?: number | null; maxOilC?: number | null; maxCoolantC?: number | null; pushScore?: number | null; appVersion?: string; car?: string };

/** `<trip>-report.md`: a short trip header, an ask for the AI, and the diagnostics section. No GPS. */
export function tripReportMarkdown(t: ReportTrip, d: DiagnosticsLog, o: ReportOptions = {}): string {
  const dur = t.endedAt ? Math.round((t.endedAt - t.startedAt) / 1000) : null;
  const L = [
    `# ${o.title ?? 'ZLink drive report'}: trip ${t.id}`, '',
    `- Car: ${t.car ?? '2025 Nissan Z (RZ34), VR30DDTT'}`,
    `- Started: ${new Date(t.startedAt).toLocaleString()}${dur != null ? ` · duration ${mmss(t.startedAt + dur * 1000, t.startedAt)}` : ''} · mode ${t.mode}${t.source ? ` · source ${t.source}` : ''}`,
  ];
  const facts = [
    t.distanceKm != null ? `${(t.distanceKm * 0.621371).toFixed(1)} mi` : null,
    t.maxRpm != null ? `max ${Math.round(t.maxRpm)} rpm` : null,
    t.maxBoostKpa != null ? `max boost ${(t.maxBoostKpa * 0.145038).toFixed(1)} psi` : null,
    t.maxOilC != null ? `max oil ${Math.round(t.maxOilC * 9 / 5 + 32)} °F` : null,
    t.maxCoolantC != null ? `max coolant ${Math.round(t.maxCoolantC * 9 / 5 + 32)} °F` : null,
    t.pushScore != null ? `push score ${t.pushScore}` : null,
  ].filter(Boolean);
  if (facts.length) L.push(`- ${facts.join(' · ')}`);
  if (t.appVersion) L.push(`- ZLink ${t.appVersion}`);
  L.push('', '> For the AI reading this: this is the black-box log of one drive. Times are mm:ss from the trip start. Please say what most likely went wrong (car, OBD adapter, Bluetooth, watch, or the app), what the driver marks line up with, and what to check or change first. Location data is deliberately not included.', '');
  L.push(diagnosticsMarkdown(d, o));
  return L.join('\n');
}
