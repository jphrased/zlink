/**
 * Imports watch-only (solo) trips into the phone's trip history: GPS speed, route, altitude,
 * heart rate, bookmarks and 0–60 runs recorded by the watch while the phone was out of range.
 * G-forces are estimated from GPS (dv/dt and speed × turn rate); there is no engine data.
 */
import { dwellEvents } from '../ai/debriefMerger';
import type { Sample } from '../telemetry/types';
import { intensityOf } from '../telemetry/types';
import { addBookmark, addWatchEvent, appendBiometrics, appendSamples, createTrip, finishTrip } from '../db/trips';
import { finishSoloTrip, readSoloTrip, soloInbox } from './watchBridge';

type Line = { t: number; lat?: number; lon?: number; alt?: number; kph?: number; brg?: number; hr?: number; bm?: 1; run?: string; sec?: number; end?: number; meta?: 1; ws?: number; sm?: number; rest?: 1; dw?: number[]; rx?: number; rpm?: number };

let busy = false;
export async function importSoloTrips(): Promise<number> {
  if (busy) return 0;
  busy = true;
  let n = 0;
  try {
    for (const id of soloInbox()) {
      const text = readSoloTrip(id);
      if (!text) { finishSoloTrip(id); continue; }
      try { if (await importOne(text)) n++; } catch { /* keep the file for next time */ continue; }
      finishSoloTrip(id); // deletes the inbox file and tells the watch it can delete its copy
    }
  } finally { busy = false; }
  return n;
}

async function importOne(text: string): Promise<boolean> {
  const lines: Line[] = [];
  for (const l of text.split('\n')) { if (!l.trim()) continue; try { lines.push(JSON.parse(l)); } catch {} }
  const pts = lines.filter((x) => x.kph != null && x.t);
  if (pts.length < 10) return false;
  const samples: Sample[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[i - 1];
    const dt = q ? (p.t - q.t) / 1000 : 1;
    const gLon = q && dt > 0 && dt < 5 ? ((p.kph! - q.kph!) / 3.6) / dt / 9.81 : 0;
    let dBrg = q && p.brg != null && q.brg != null ? p.brg - q.brg : 0;
    if (dBrg > 180) dBrg -= 360; if (dBrg < -180) dBrg += 360;
    const yaw = dt > 0 && dt < 5 ? (dBrg * Math.PI) / 180 / dt : 0;
    const gLat = p.kph! > 10 ? ((p.kph! / 3.6) * yaw) / 9.81 : 0;
    const s: Sample = {
      t: p.t, lat: p.lat ?? null, lon: p.lon ?? null, alt: p.alt ?? null, heading: p.brg ?? null,
      speed: p.kph!, rpm: p.rpm ?? 0, throttle: 0, boost: 0, gear: null,
      gLat: clampG(gLat), gLon: clampG(gLon), gTot: Math.hypot(clampG(gLat), clampG(gLon)), intensity: 0,
      v: p.hr != null ? { hr: p.hr, watchSolo: 1 } : { watchSolo: 1 },
    };
    s.intensity = intensityOf(s);
    samples.push(s);
  }
  const id = await createTrip(samples[0].t, 'watch');
  await appendSamples(id, samples);
  const hr = pts.filter((x) => x.hr != null).map((x) => ({ t: x.t, hr: Math.round(x.hr!) }));
  if (hr.length) await appendBiometrics(id, hr);
  for (const b of lines.filter((x) => x.bm)) await addBookmark(id, b.t);
  // right-wrist kinematics recorded on the watch: shift throws, shifter-rest nudges, launches
  for (const w of lines.filter((x) => x.ws != null)) await addWatchEvent(id, w.t, 'wristShift', w.ws!, w.sm ?? null);
  for (const r of lines.filter((x) => x.rest)) await addWatchEvent(id, r.t, 'shifterRest');
  for (const d of lines.filter((x) => Array.isArray(x.dw))) for (const e of dwellEvents(d.t, { shifter: d.dw![0], wheel: d.dw![1], other: d.dw![2] })) await addWatchEvent(id, e.t, e.kind, e.ms);
  for (const r of lines.filter((x) => x.run === '0-60')) await addWatchEvent(id, r.t, 'launch', r.rx ?? null, r.sec ?? null);
  await finishTrip(id, lines.find((x) => x.end)?.end ?? samples[samples.length - 1].t, 'watch');
  return true;
}

const clampG = (g: number) => Math.max(-1.6, Math.min(1.6, g));
