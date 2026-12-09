import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Elm327 } from '../obd/elm327';
import { PidDef } from '../obd/pids';
import { connectBle } from '../obd/ble';
import { simTransport } from '../obd/sim';
import { SimModel } from './simModel';
import { PhoneSensors } from './sensors';
import { Sample, intensityOf } from './types';
import { appendSamples, createTrip, finishTrip, recoverOpenTrips } from '../db/trips';

export type Status = 'idle' | 'connecting' | 'live' | 'error';
export type EngineState = {
  status: Status;
  source: string;
  message: string;
  sample: Sample | null;
  supported: PidDef[];
  recording: boolean;
  tripId: number | null;
  tripStartedAt: number | null;
  history: Sample[]; // last ~60 s, for sparklines
  dtcs: string[] | null;
};

const initial: EngineState = {
  status: 'idle', source: '', message: '', sample: null, supported: [], recording: false,
  tripId: null, tripStartedAt: null, history: [], dtcs: null,
};

class TelemetryEngine {
  state: EngineState = initial;
  flipLateral = false;
  autoRecord = true;
  private listeners = new Set<() => void>();
  private elm: Elm327 | null = null;
  private sim: SimModel | null = null;
  private simTimer: ReturnType<typeof setInterval> | null = null;
  private sensors = new PhoneSensors();
  private running = false;
  private values: Record<string, number> = {};
  private buffer: Sample[] = [];
  private lastFlush = 0;
  private lastSpeed: { t: number; v: number } | null = null;
  private gLonSmooth = 0;
  private stillSince: number | null = null;
  private autoRecordPausedUntil = 0;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getSnapshot = () => this.state;
  private set(p: Partial<EngineState>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((l) => l());
  }

  async connect(kind: 'sim' | { bleId: string }) {
    await this.disconnect();
    await recoverOpenTrips().catch(() => undefined);
    this.set({ ...initial, status: 'connecting', message: 'Connecting to adapter…' });
    try {
      let transport;
      if (kind === 'sim') {
        this.sim = new SimModel();
        this.simTimer = setInterval(() => this.sim!.step(0.05), 50);
        transport = simTransport(this.sim);
      } else {
        transport = await connectBle(kind.bleId);
        await this.sensors.start().catch(() => undefined);
      }
      this.elm = new Elm327(transport);
      this.set({ message: 'Talking to the car…' });
      await this.elm.init();
      const supported = this.elm.supportedDefs();
      if (!supported.length) throw new Error('Adapter connected, but the car did not answer. Is the ignition on?');
      this.set({ status: 'live', source: transport.name, supported, message: `Protocol ${this.elm.protocol}` });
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
    this.sensors.stop();
    await this.elm?.close().catch(() => undefined);
    this.elm = null;
    this.values = {};
    this.autoRecordPausedUntil = 0;
    deactivateKeepAwake('zlink');
    if (reset) this.set({ ...initial });
  }

  private async loop() {
    const fast = this.state.supported.filter((p) => p.rate === 'fast');
    const slow = this.state.supported.filter((p) => p.rate === 'slow');
    let slowIdx = 0, failures = 0, lastEmit = 0;
    while (this.running && this.elm) {
      try {
        for (const p of fast) {
          const v = await this.elm.read(p);
          if (v != null) this.values[p.key] = v;
        }
        if (slow.length) {
          const p = slow[slowIdx++ % slow.length];
          const v = await this.elm.read(p);
          if (v != null) this.values[p.key] = v;
        }
        failures = 0;
      } catch {
        if (++failures > 8) {
          await this.disconnect(false);
          this.set({ status: 'error', message: 'Lost connection to the car.' });
          return;
        }
      }
      const now = Date.now();
      if (now - lastEmit >= 180) {
        lastEmit = now;
        this.emit(now);
      }
      if (this.sim) await new Promise((r) => setTimeout(r, 5));
    }
  }

  private emit(t: number) {
    const v = this.values;
    const speed = v.speed ?? 0, rpm = v.rpm ?? 0;
    const throttle = v.pedal ?? v.throttle ?? 0;
    const boost = v.map != null ? v.map - (v.baro ?? 101.3) : 0;
    let gLat: number, gLon: number, lat: number | null, lon: number | null;
    if (this.sim) {
      gLat = this.sim.st.gLat;
      gLon = this.sim.st.gLon;
      lat = this.sim.st.lat;
      lon = this.sim.st.lon;
    } else {
      if (this.lastSpeed && t > this.lastSpeed.t) {
        const a = ((speed - this.lastSpeed.v) / 3.6) / ((t - this.lastSpeed.t) / 1000) / 9.81;
        this.gLonSmooth += (a - this.gLonSmooth) * 0.35;
      }
      this.lastSpeed = { t, v: speed };
      gLon = this.gLonSmooth;
      gLat = ((speed / 3.6) * this.sensors.yawRate) / 9.81 * (this.flipLateral ? -1 : 1);
      lat = this.sensors.lat;
      lon = this.sensors.lon;
    }
    const gTot = Math.hypot(gLat, gLon);
    const s: Sample = { t, lat, lon, speed, rpm, throttle, boost, gLat, gLon, gTot, intensity: 0, v: { ...v } };
    s.intensity = intensityOf(s);
    const history = [...this.state.history, s].filter((h) => t - h.t < 60000);
    this.set({ sample: s, history });
    this.record(s);
  }

  private async record(s: Sample) {
    if (!this.state.recording && this.autoRecord && s.speed > 3 && Date.now() > this.autoRecordPausedUntil) await this.startTrip();
    if (!this.state.recording || this.state.tripId == null) return;
    this.buffer.push(s);
    if (s.t - this.lastFlush > 2000) {
      this.lastFlush = s.t;
      const batch = this.buffer;
      this.buffer = [];
      appendSamples(this.state.tripId, batch).catch(() => undefined);
    }
    // Engine off (or parked 3 min with engine idling) ends the trip
    if (s.rpm < 100 || s.speed < 1) this.stillSince ??= s.t;
    else this.stillSince = null;
    if (this.stillSince && (s.rpm < 100 ? s.t - this.stillSince > 15000 : s.t - this.stillSince > 180000)) await this.stopTrip();
  }

  async startTrip() {
    if (this.state.recording) return;
    const t = Date.now();
    this.set({ recording: true, tripStartedAt: t });
    const id = await createTrip(t);
    this.buffer = [];
    this.lastFlush = t;
    this.stillSince = null;
    this.set({ tripId: id });
  }

  /** manual = user pressed stop: no auto-restart until reconnect */
  async stopTrip(manual = false) {
    const id = this.state.tripId;
    this.set({ recording: false, tripId: null, tripStartedAt: null });
    if (id == null) return;
    await appendSamples(id, this.buffer).catch(() => undefined);
    this.buffer = [];
    await finishTrip(id, Date.now()).catch(() => undefined);
    this.stillSince = null;
    // Don't instantly auto-restart while still rolling slowly
    this.autoRecordPausedUntil = manual ? Infinity : Date.now() + 30000;
  }

  async readDtcs() {
    if (!this.elm) return;
    this.set({ dtcs: await this.elm.readDtcs().catch(() => []) });
  }
}

export const engine = new TelemetryEngine();
