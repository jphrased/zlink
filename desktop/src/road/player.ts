/**
 * Plays a drive on its rebuilt road. Follows Studio's one replay clock (so scrubbing, speed and Highlights all just
 * work), asks the worker for the scenery around the car, and moves the car, the ghost and the camera.
 */
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { roadSpeed } from '@core/types';
import { createMotion, damp } from '../../../shared/showroom/motion.mjs';
import type { Trip } from '../analysis';
import type { Ghost } from '../ghost';
import { carAt, driveInput } from './drive';
import { clamp, interp, lastAt, turn } from './geo';
import { groundAt } from './heights';
import { airFrom, lightAt, sunAt } from './sky';
import { RoadScene } from './scene';
import type { Answer, Ask } from './worker';
import { REBUILD_M, type World } from './world';

export type CamMode = 'chase' | 'low' | 'hood' | 'side' | 'sky' | 'free';
export type RoadStatus = { kind: 'loading' | 'ready' | 'failed' | 'nowhere'; text: string; /** the ground has its real heights */ hills: boolean };
type Run = { i0: number; i1: number; s: Float64Array; lane: Float32Array; len: number; /** direction of travel at every metre */ dir: Float64Array };

const CAR_URL = './viewer/zlink_nissan_z.glb';
/** the ghost keeps to the next lane while it is this close, so the two cars never share a place */
const SIDE_BY_SIDE_M = 11;

export class RoadPlayer {
  private scene: RoadScene;
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private orbit: OrbitControls;
  private trip: Trip | null = null;
  private times: number[] = [];
  private kmh: number[] = [];
  private runs: Run[] = [];
  private place = { lat: 0, lon: 0 };
  private world: World | null = null;
  private height: (x: number, y: number) => number = () => 0;
  private id = 0;
  private job = 0;
  private asked: { job: number; run: number; at: number } | null = null;
  private carReady = false;
  private hills = true;
  private motion = createMotion();
  private lastRead = -1;
  private clock = 0;
  private cam: CamMode = 'chase';
  private snap = true;
  private heading = 0;
  private side = 0;
  private lean = [0, 0];
  private fov = 55;
  private before = new T.Vector3();
  private frame = 0;
  private lastFrame = 0;
  /** the moment last drawn; -1 = the car is somewhere new, so nothing carries over */
  private lastMs = -1;
  private lastSeen = -1;
  private liveUntil = 0;
  private lit = -Infinity;
  private said = '';
  private low = false;
  private size = [0, 0];
  ghost: Ghost | null = null;

  constructor(private canvas: HTMLCanvasElement, private now: () => number, private onStatus: (s: RoadStatus) => void) {
    this.scene = new RoadScene(canvas);
    this.orbit = new OrbitControls(this.scene.camera, canvas);
    Object.assign(this.orbit, { enableDamping: true, enabled: false, minDistance: 3, maxDistance: 260, maxPolarAngle: 1.52, enablePan: false });
    this.orbit.addEventListener('change', () => this.wake());
    this.worker.onmessage = (e: MessageEvent<Answer>) => this.hear(e.data);
    this.worker.onerror = (e) => this.say({ kind: 'failed', text: `The road could not be built: ${e.message || 'the worker stopped'}` });
    canvas.addEventListener('webglcontextlost', () => this.say({ kind: 'failed', text: 'The graphics card restarted.' }));
    this.scene.loadCar(CAR_URL).then(() => { this.carReady = true; this.settled(); }, () => this.say({ kind: 'failed', text: 'The car model could not load.' }));
  }

  /** Opens a trip; nothing is downloaded before this. */
  open(trip: Trip) {
    this.trip = trip; this.runs = []; this.asked = null; this.id++; this.world = null; this.lastMs = -1; this.lit = -Infinity;
    this.times = trip.s.map((s) => s.t - trip.t0); this.kmh = trip.s.map(roadSpeed);
    const drive = driveInput(trip.s, this.kmh, trip.t0);
    if (drive.gps.length < 3) { this.say({ kind: 'failed', text: 'No GPS recorded on this trip, so its road is unknown.' }); return; }
    this.say({ kind: 'loading', text: 'Loading the map' });
    this.ask({ type: 'open', id: this.id, drive });
  }
  setCam(c: CamMode) {
    this.cam = c; this.snap = true; this.orbit.enabled = c === 'free';
    if (c === 'free') { const p = this.scene.car.position; this.scene.camera.position.set(p.x - 7, p.y + 3, p.z + 6); this.before.copy(p); }
    this.wake();
  }
  setLow(on: boolean) { this.low = on; this.scene.setLow(on); this.size = [0, 0]; this.wake(); }
  /** Draws only while someone is looking, and only while something moves. */
  run(on: boolean) {
    cancelAnimationFrame(this.frame); this.frame = 0;
    if (!on) return;
    this.snap = true; this.lastFrame = performance.now(); this.wake();
    const loop = (t: number) => { this.frame = requestAnimationFrame(loop); this.tick(t); };
    this.frame = requestAnimationFrame(loop);
  }
  wake() { this.liveUntil = performance.now() + 1500; }
  dispose() { cancelAnimationFrame(this.frame); this.id = -1; this.worker.terminate(); this.orbit.dispose(); this.scene.dispose(); }

  private ask(m: Ask) { this.worker.postMessage(m); }
  private say(s: Omit<RoadStatus, 'hills'>) {
    if (this.id < 0) return; // closed: letting go of the graphics card reports a lost context too
    const key = s.kind + s.text + this.hills;
    if (key !== this.said) { this.said = key; this.onStatus({ ...s, hills: this.hills }); }
  }
  private settled() { if (this.carReady && this.world && this.runs.length && this.world.run >= 0) { this.say({ kind: 'ready', text: '' }); this.wake(); } }

  private hear(a: Answer) {
    if (a.id !== this.id) return;
    if (a.type === 'step') this.say({ kind: 'loading', text: a.text });
    else if (a.type === 'failed') { this.asked = null; this.say({ kind: 'failed', text: /fetch|network|service|load/i.test(a.reason) ? 'The map could not load. Check the internet connection.' : `The road could not be built: ${a.reason}` }); }
    else if (a.type === 'opened') {
      this.place = { lat: a.lat, lon: a.lon };
      this.runs = a.runs.map((r) => ({ i0: r.i0, i1: r.i1, s: r.s, lane: r.lane, len: r.lane.length / 2 - 1, dir: directions(r.lane) }));
      this.world = null;
      if (!this.runs.length) { this.say({ kind: 'failed', text: 'The GPS on this trip does not follow any road on the map.' }); return; }
      const c = carAt(this.runs, this.times, this.now()) ?? { run: 0, s: 0 };
      this.request(c.run, c.s);
      this.say({ kind: 'loading', text: 'Building the road' });
    } else if (a.job === this.job) {
      this.asked = null; this.world = a.world; this.hills = a.hills; this.height = groundAt(a.world.dem);
      this.scene.setWorld(a.world); this.settled(); this.wake();
    }
  }
  private request(run: number, at: number) {
    if (this.asked && this.asked.run === run && Math.abs(this.asked.at - at) < 400) return;
    this.asked = { job: ++this.job, run, at };
    this.ask({ type: 'build', id: this.id, job: this.job, run, at });
  }

  // ---- places along the car's line
  private spot(r: Run, s: number): [number, number] {
    const f = clamp(s, 0, r.len - 0.001), i = f | 0, k = f - i, L = r.lane;
    return [L[i * 2] + (L[i * 2 + 2] - L[i * 2]) * k, L[i * 2 + 1] + (L[i * 2 + 3] - L[i * 2 + 1]) * k];
  }
  private way(r: Run, s: number) { const f = clamp(s, 0, r.len - 0.001), i = f | 0; return r.dir[i] + (r.dir[i + 1] - r.dir[i]) * (f - i); }
  private roadH(w: World, s: number) { const f = clamp(s - Math.floor(w.from), 0, w.laneH.length - 1.001), i = f | 0; return w.laneH[i] + (w.laneH[i + 1] - w.laneH[i]) * (f - i); }
  /** the ghost's lead, evened out: it comes in 25 m steps */
  private lead(ms: number): number | null {
    const g = this.ghost, here = g?.at(ms);
    if (!g || !here || here.done) return null;
    let sum = 0, w = 0;
    for (let k = -5; k <= 5; k++) { const x = g.at(ms + k * 200), q = Math.exp((-k * k) / 10); if (x) { sum += q * x.aheadM; w += q; } }
    return sum / w;
  }

  private tick(t: number) {
    const dt = Math.min(0.1, (t - this.lastFrame) / 1000), w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.lastFrame = t;
    if (!w || !h || !this.trip) return;
    if (w !== this.size[0] || h !== this.size[1]) { this.size = [w, h]; this.scene.setSize(w, h); this.wake(); }
    const ms = this.now();
    if (ms !== this.lastSeen) { this.lastSeen = ms; this.wake(); }
    if (t > this.liveUntil && !this.snap) return;
    this.draw(ms, dt);
  }

  private draw(ms: number, dt: number) {
    if (!this.runs.length) return;
    const c = carAt(this.runs, this.times, ms), i = lastAt(this.times, ms);
    if (!c) { this.lastMs = -1; this.say({ kind: 'nowhere', text: 'No road here: GPS or the map has a hole.' }); return; }
    const r = this.runs[c.run], w = this.world, inside = w && w.run === c.run && c.s >= w.from && c.s <= w.to;
    if (!inside) { this.request(c.run, c.s); this.say({ kind: 'loading', text: 'Building the road' }); this.lastMs = -1; return; }
    // the next stretch is built while there is still road left
    if (w.to < r.len - 1 && w.to - c.s < REBUILD_M) this.request(c.run, Math.min(r.len, c.s + 900));
    else if (w.from > 0 && c.s - w.from < 200) this.request(c.run, c.s);
    this.settled();

    // a jump: settle everything at the new place at once
    const jump = this.lastMs < 0 || ms < this.lastMs || ms - this.lastMs > 2500;
    if (jump) { this.motion = createMotion(); this.lastRead = -1; this.snap = true; for (let k = 20; k >= 0; k--) { this.read(Math.max(0, ms - k * 50)); this.motion.step(0.05, this.clock); this.clock += 50; } }
    this.lastMs = ms;
    if (Math.abs(ms - this.lit) > 120_000) {
      const air = airFrom(this.trip!.b.weather);
      this.lit = ms;
      this.scene.setLight(lightAt(sunAt(this.trip!.t0 + ms, this.place.lat, this.place.lon), air), air.cloud, air.wet);
    }

    // ---- the car
    const p = this.spot(r, c.s), dir = this.way(r, c.s), y = this.roadH(w, c.s) + 0.065, bend = turn(this.way(r, c.s - 6), this.way(r, c.s + 6)) / 12, mps = interp(this.times, this.kmh, ms) / 3.6;
    this.clock += dt * 1000;
    if (i !== this.lastRead) { this.lastRead = i; this.read(this.times[i], (-bend * mps * mps) / 9.81); }
    const m = this.motion.step(Math.min(0.05, dt), this.clock), { car, body, spin, steer, camera } = this.scene, fx = Math.cos(dir), fz = -Math.sin(dir);
    car.position.set(p[0], y, -p[1]);
    car.rotation.set(-Math.atan2(this.roadH(w, c.s + 1.3) - this.roadH(w, c.s - 1.3), 2.6), Math.atan2(fx, fz), 0, 'YXZ');
    this.lean = [damp(this.lean[0], -0.026 * Math.tanh(m.accelG / 0.45), 7, dt), damp(this.lean[1], -0.034 * Math.tanh(m.turnG / 0.5), 6, dt)];
    if (body) { body.rotation.x = this.lean[0]; body.rotation.z = this.lean[1]; }
    for (const x of spin) x.rotation.x = (c.s / 0.343) % (Math.PI * 2);
    for (const x of steer) x.rotation.y = clamp(Math.atan(2.55 * bend) * 1.15, -0.55, 0.55);
    this.scene.setBrake(m.brake);

    // ---- the ghost
    const lead = this.lead(ms), gs = c.s + (lead ?? 0), ghost = this.scene.ghost;
    ghost.visible = lead != null && gs >= w.from && gs <= w.to;
    if (ghost.visible) {
      const close = Math.max(0, 1 - Math.abs(lead!) / SIDE_BY_SIDE_M), want = close > 0 ? 3.3 * Math.min(1, close * 2.2) : 0;
      this.side = jump ? want : damp(this.side, want, 3, dt);
      const g = this.spot(r, gs), gd = this.way(r, gs);
      ghost.position.set(g[0] - Math.sin(gd) * this.side, this.roadH(w, gs) + 0.065, -(g[1] + Math.cos(gd) * this.side));
      ghost.rotation.y = Math.atan2(Math.cos(gd), -Math.sin(gd));
      this.scene.setGhostFar(Math.abs(lead!) + 7);
    }
    this.aim(p[0], y, -p[1], dir, fx, fz, mps, m.accelG, dt);
    this.scene.render(fx, fz);
  }

  private aim(X: number, y: number, Z: number, dir: number, fx: number, fz: number, mps: number, accelG: number, dt: number) {
    const cam = this.scene.camera, v = Math.min(1, mps / 38);
    this.heading = this.snap ? dir : this.heading + turn(this.heading, dir) * (1 - Math.exp(-dt * (2.6 + mps * 0.05)));
    const hx = Math.cos(this.heading), hz = -Math.sin(this.heading);
    let fov = 52 + 13 * v;
    if (this.cam === 'free') {
      // orbit round the car, carried along with it
      if (!this.before.equals(this.scene.car.position)) cam.position.add(this.scene.car.position).sub(this.before);
      this.orbit.target.set(X, y + 0.6, Z); this.orbit.update(); fov = 50;
    } else {
      const at = cam.position, look = (x: number, h: number, z: number) => { const floor = this.height(at.x, -at.z) + 0.4; if (at.y < floor) at.y = floor; cam.lookAt(x, h, z); };
      if (this.cam === 'chase') { const d = 6.5 + 0.9 * v + accelG * 0.8; at.set(X - hx * d, y + 2, Z - hz * d); look(X + fx * 4 + hx * 2, y + 0.8, Z + fz * 4 + hz * 2); }
      else if (this.cam === 'low') { at.set(X - hx * 5.2 + hz * 1.3, y + 0.62, Z - hz * 5.2 - hx * 1.3); look(X + fx * 6, y + 0.85, Z + fz * 6); fov = 58 + 12 * v; }
      else if (this.cam === 'hood') { at.set(X + fx * 0.35, y + 1.17, Z + fz * 0.35); look(X + fx * 20, y + 0.72, Z + fz * 20); fov = 62; }
      else if (this.cam === 'side') { at.set(X + hx * 2.6 - hz * 5.4, y + 1.05, Z + hz * 2.6 + hx * 5.4); look(X - fx * 0.3, y + 0.62, Z - fz * 0.3); fov = 46; }
      else { at.set(X - hx * 34, y + 27, Z - hz * 34); look(X + hx * 22, y, Z + hz * 22); fov = 50; }
    }
    this.before.copy(this.scene.car.position);
    this.fov = this.snap ? fov : damp(this.fov, fov, 2, dt);
    cam.fov = cam.aspect < 1 ? Math.min(88, this.fov * 1.32) : this.fov;
    cam.updateProjectionMatrix();
    this.snap = false;
  }

  private read(ms: number, turnG = 0) {
    const s = this.trip!.s[lastAt(this.times, ms)];
    this.motion.read({ t: ms, speedMph: interp(this.times, this.kmh, ms) / 1.609344, rpm: s.rpm, throttle: s.v.pedal ?? s.throttle, gear: s.gear, turnG }, this.clock);
  }
}

/** The lane's direction at every metre, evened out so the car never twitches; it keeps counting past a full turn. */
function directions(lane: Float32Array): Float64Array {
  const n = lane.length / 2, d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1) * 2, b = Math.min(n - 1, i + 1) * 2, x = Math.atan2(lane[b + 1] - lane[a + 1], lane[b] - lane[a]);
    d[i] = i ? d[i - 1] + turn(d[i - 1], x) : x;
  }
  return d.map((_, i) => { let s = 0, w = 0; for (let k = -7; k <= 7; k++) { const u = Math.exp((-k * k) / 12); s += d[clamp(i + k, 0, n - 1)] * u; w += u; } return s / w; });
}
