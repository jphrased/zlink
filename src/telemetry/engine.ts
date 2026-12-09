import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Elm327 } from '../obd/elm327';
import { PidDef } from '../obd/pids';
import { connectBle } from '../obd/ble';
import { connectClassic } from '../obd/classic';
import { simTransport } from '../obd/sim';
import { Transport } from '../obd/transport';
import { SimModel } from './simModel';
import { PhoneGps, PhoneImu } from './sensors';
import { Sample, intensityOf } from './types';
import { gearFrom, settings } from './settings';
import { RunResult, RunTracker } from './runs';
import { customChannels, evalFormula } from './custom';
import { appendSamples, createTrip, finishTrip, recoverOpenTrips } from '../db/trips';

export type Status = 'idle' | 'connecting' | 'live' | 'error';
export type Peaks = Record<string, number>;
export type ConnectKind = 'sim' | { ble: string } | { classic: string };

export type EngineState = {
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
  peaks: Peaks;
  hz: number; // fast-channel update rate
  runs: RunResult[]; // this session
  drag: { status: 'idle' | 'armed' | 'running'; elapsed: number; distM: number };
  imuLearned: number;
  adapter: string; // e.g. "STN, 6-PID batching"
};

const initial: EngineState = {
  status: 'idle', source: '', message: '', sample: null, supported: [], recording: false, tripId: null, tripStartedAt: null,
  history: [], dtcs: null, peaks: {}, hz: 0, runs: [], drag: { status: 'idle', elapsed: 0, distM: 0 }, imuLearned: 0, adapter: '',
};

const PEAK_KEYS = ['rpm', 'speed', 'boost', 'throttle', 'gTot', 'gLat', 'gLon', 'oil', 'coolant', 'iat'] as const;

class TelemetryEngine {
  state: EngineState = initial;
  private listeners = new Set<() => void>();
  elm: Elm327 | null = null;
  private sim: SimModel | null = null;
  private simTimer: ReturnType<typeof setInterval> | null = null;
  private imu = new PhoneImu();
  private gps = new PhoneGps();
  private fix: { lat: number; lon: number; alt: number | null; heading: number | null } | null = null;
  private running = false;
  private paused = false; // scanner borrows the adapter
  private values: Record<string, number> = {};
  private buffer: Sample[] = [];
  private lastFlush = 0;
  private lastSpeed: { t: number; v: number } | null = null;
  private gLonObd = 0;
  private zeroRpmSince: number | null = null;
  private manualStop = false;
  private runs = new RunTracker();
  private lastNotify = 0;
  private hist: Sample[] = [];

  subscribe = (l: () => void) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  getSnapshot = () => this.state;
  private set(p: Partial<EngineState>, force = true) {
    this.state = { ...this.state, ...p };
    const now = Date.now();
    if (force || now - this.lastNotify > 33) { // ~30 fps UI
      this.lastNotify = now;
      this.listeners.forEach((l) => l());
    }
  }

  setSimDrag(on: boolean) { if (this.sim) this.sim.dragDemo = on; }

  async connect(kind: ConnectKind) {
    await this.disconnect();
    await recoverOpenTrips().catch(() => undefined);
    this.set({ ...initial, status: 'connecting', message: 'Connecting to adapter…' });
    try {
      let transport: Transport;
      if (kind === 'sim') {
        this.sim = new SimModel();
        this.sim.dragDemo = settings().driveMode === 'drag';
        this.simTimer = setInterval(() => this.sim!.step(0.02), 20);
        transport = simTransport(this.sim);
      } else {
        transport = 'ble' in kind ? await connectBle(kind.ble) : await connectClassic(kind.classic);
        await this.imu.start().catch(() => undefined);
        await this.gps.start((f) => (this.fix = f)).catch(() => undefined);
      }
      this.elm = new Elm327(transport);
      this.set({ message: 'Talking to the car…' });
      await this.elm.init();
      const supported = this.elm.supportedDefs();
      if (!supported.length) throw new Error('Adapter connected, but the car did not answer. Is the ignition on?');
      this.set({
        status: 'live', source: transport.name, supported, message: `Protocol ${this.elm.protocol}`,
        adapter: `${this.elm.isStn ? 'STN' : 'ELM327'}${this.elm.batch > 1 ? `, ${this.elm.batch}-PID batching` : ''}`,
      });
      activateKeepAwakeAsync('zlink').catch(() => undefined);
      this.running = true;
      this.loop();
    } catch (e: any) {
      await this.disconnect(false);
      this.set({ status: 'error', message: e?.message ?? String(e) });
    }
  }

  async disconnect(reset = true) {
    this.running = false;
    if (this.state.recording) await this.stopTrip();
    if (this.simTimer) clearInterval(this.simTimer);
    this.simTimer = null;
    this.sim = null;
    this.imu.stop();
    this.gps.stop();
    await this.elm?.close().catch(() => undefined);
    this.elm = null;
    this.values = {};
    this.hist = [];
    this.manualStop = false;
    this.runs = new RunTracker();
    deactivateKeepAwake('zlink');
    if (reset) this.set({ ...initial });
  }

  /** Let the scanner use the adapter exclusively. */
  async pause<T>(fn: (elm: Elm327) => Promise<T>): Promise<T> {
    if (!this.elm) throw new Error('Not connected');
    this.paused = true;
    await new Promise((r) => setTimeout(r, 300));
    try { return await fn(this.elm); } finally { await this.elm?.engineHeader().catch(() => undefined); this.paused = false; }
  }

  private async loop() {
    // Fast: RPM, speed, throttle, MAP, load... every cycle. Slow: one temp/etc per cycle.
    // Custom Mode 22 channels: about once a second.
    const fast = this.state.supported.filter((p) => p.rate === 'fast');
    const slow = this.state.supported.filter((p) => p.rate === 'slow');
    let slowIdx = 0, customIdx = 0, failures = 0, lastCustom = 0;
    let cycles = 0, cycleT0 = Date.now();
    while (this.running && this.elm) {
      if (this.paused) { await new Promise((r) => setTimeout(r, 100)); continue; }
      try {
        Object.assign(this.values, await this.elm.readMany(fast));
        if (slow.length) {
          const p = slow[slowIdx++ % slow.length];
          const v = await this.elm.read(p);
          if (v != null) this.values[p.key] = v;
        }
        const cc = customChannels();
        if (cc.length && Date.now() - lastCustom > 1000 / cc.length) {
          lastCustom = Date.now();
          const ch = cc[customIdx++ % cc.length];
          const b = await this.elm.query22(ch.did, ch.header);
          await this.elm.engineHeader();
          const v = b ? evalFormula(ch.formula, b) : null;
          if (v != null) this.values[ch.key] = v;
        }
        failures = 0;
      } catch {
        if (++failures > 8) {
          await this.disconnect(false);
          this.set({ status: 'error', message: 'Lost connection to the car.' });
          return;
        }
      }
      cycles++;
      const now = Date.now();
      if (now - cycleT0 > 2000) { this.set({ hz: (cycles * 1000) / (now - cycleT0) }, false); cycles = 0; cycleT0 = now; }
      this.emit(now);
      if (this.sim) await new Promise((r) => setTimeout(r, 15));
    }
  }

  private emit(t: number) {
    const v = this.values;
    const speed = v.speed ?? 0, rpm = v.rpm ?? 0;
    const throttle = v.pedal ?? v.throttle ?? 0;
    const boost = v.map != null ? v.map - (v.baro ?? 101.3) : 0;
    if (this.lastSpeed && t > this.lastSpeed.t) {
      const a = ((speed - this.lastSpeed.v) / 3.6) / ((t - this.lastSpeed.t) / 1000) / 9.81;
      this.gLonObd += (a - this.gLonObd) * 0.3;
    }
    this.lastSpeed = { t, v: speed };
    let gLat: number, gLon: number, lat: number | null = null, lon: number | null = null, alt: number | null = null, heading: number | null = null;
    if (this.sim) {
      ({ gLat, gLon, lat, lon, alt, heading } = this.sim.st);
    } else {
      this.imu.teach(this.gLonObd, speed);
      if (this.imu.learned > 0.5) { gLat = this.imu.gLat; gLon = this.imu.gLon; }
      else { gLon = this.gLonObd; gLat = ((speed / 3.6) * this.imu.yawRate) / 9.81; }
      if (settings().flipLateral) gLat = -gLat;
      if (this.fix) ({ lat, lon, alt, heading } = this.fix);
    }
    const gTot = Math.hypot(gLat, gLon);
    const s: Sample = { t, lat, lon, alt, heading, speed, rpm, throttle, boost, gear: gearFrom(rpm, speed), gLat, gLon, gTot, intensity: 0, v: { ...v } };
    s.intensity = intensityOf(s);

    // peaks
    const peaks = { ...this.state.peaks };
    for (const k of PEAK_KEYS) {
      const val = k in s ? Math.abs((s as any)[k]) : v[k];
      if (val != null && (peaks[k] == null || val > peaks[k])) peaks[k] = val;
    }
    const newRuns = this.runs.feed(s);
    this.hist.push(s);
    while (this.hist.length && t - this.hist[0].t > 60000) this.hist.shift();
    this.set({
      sample: s, history: this.hist, peaks, imuLearned: this.sim ? 1 : this.imu.learned,
      drag: { status: this.runs.status, elapsed: this.runs.elapsed, distM: this.runs.distM },
      ...(newRuns.length ? { runs: [...this.state.runs, ...newRuns] } : {}),
    }, newRuns.length > 0);
    this.record(s);
  }

  private async record(s: Sample) {
    const set = settings();
    if (!this.state.recording && set.autoRecord && !this.manualStop && s.rpm > 400) await this.startTrip();
    if (!this.state.recording || this.state.tripId == null) return;
    this.buffer.push(s);
    if (s.t - this.lastFlush > 2000) {
      this.lastFlush = s.t;
      const batch = this.buffer;
      this.buffer = [];
      appendSamples(this.state.tripId, batch).catch(() => undefined);
    }
    if (s.rpm < 1) this.zeroRpmSince ??= s.t;
    else this.zeroRpmSince = null;
    if (this.zeroRpmSince && s.t - this.zeroRpmSince > 15000) await this.stopTrip();
  }

  async startTrip() {
    if (this.state.recording) return;
    const t = Date.now();
    this.manualStop = false;
    this.set({ recording: true, tripStartedAt: t });
    const id = await createTrip(t, settings().driveMode);
    this.buffer = [];
    this.lastFlush = t;
    this.zeroRpmSince = null;
    this.set({ tripId: id });
  }

  /** manual = user pressed stop: no auto-restart until reconnect */
  async stopTrip(manual = false) {
    const id = this.state.tripId;
    this.set({ recording: false, tripId: null, tripStartedAt: null });
    if (manual) this.manualStop = true;
    if (id == null) return;
    await appendSamples(id, this.buffer).catch(() => undefined);
    this.buffer = [];
    await finishTrip(id, Date.now(), settings().driveMode).catch(() => undefined);
    this.zeroRpmSince = null;
  }

  resetPeaks() { this.set({ peaks: {} }); }
  clearRuns() { this.runs.results = []; this.set({ runs: [] }); }
  calibrateImu() { return this.imu.calibrate(); }

  async readDtcs() {
    if (!this.elm) return;
    this.set({ dtcs: await this.pause((e) => e.readDtcs()).catch(() => []) });
  }
}

export const engine = new TelemetryEngine();
