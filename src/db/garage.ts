/** v0.8 tables: service planner, labeled pulls, discarded runs, factory-gauge checks, readiness timeline. */
import { rawDb } from './trips';
import type { ServiceEntry } from '../telemetry/service';

// ---- service planner ----
export async function addService(e: ServiceEntry) {
  const d = await rawDb();
  const r = await d.runAsync('INSERT INTO service_log (at, odo_mi, item, action, value, oil_spec, oil_used, notes) VALUES (?,?,?,?,?,?,?,?)',
    e.at, e.odoMi, e.item, e.action, e.value ?? null, e.oilSpec ?? null, e.oilUsed ?? null, e.notes ?? null);
  return Number(r.lastInsertRowId);
}
export async function listService(): Promise<ServiceEntry[]> {
  const rows = await (await rawDb()).getAllAsync<any>('SELECT * FROM service_log ORDER BY at DESC');
  return rows.map((r) => ({ id: r.id, at: r.at, odoMi: r.odo_mi, item: r.item, action: r.action, value: r.value, oilSpec: r.oil_spec, oilUsed: r.oil_used, notes: r.notes }));
}
export async function deleteService(id: number) { await (await rawDb()).runAsync('DELETE FROM service_log WHERE id = ?', id); }

// ---- labeled pulls (Drag → Save as labeled pull) and discarded runs ----
export type LabeledPull = { id: number; tripId: number | null; t0: number; t1: number; kind: string; runName: string; label: string; modId: number | null; createdAt: number };
export async function saveLabeledPull(p: Omit<LabeledPull, 'id' | 'createdAt'>) {
  const r = await (await rawDb()).runAsync('INSERT INTO labeled_pulls (trip_id, t0, t1, kind, run_name, label, mod_id, created_at) VALUES (?,?,?,?,?,?,?,?)',
    p.tripId, p.t0, p.t1, p.kind, p.runName, p.label, p.modId, Date.now());
  return Number(r.lastInsertRowId);
}
export async function listLabeledPulls(): Promise<LabeledPull[]> {
  const rows = await (await rawDb()).getAllAsync<any>('SELECT * FROM labeled_pulls ORDER BY created_at DESC');
  return rows.map((r) => ({ id: r.id, tripId: r.trip_id, t0: r.t0, t1: r.t1, kind: r.kind, runName: r.run_name, label: r.label, modId: r.mod_id, createdAt: r.created_at }));
}
export async function discardRun(tripId: number | null, t: number, runName: string) {
  await (await rawDb()).runAsync('INSERT INTO discarded_runs (trip_id, t, run_name) VALUES (?,?,?)', tripId, t, runName);
}
export async function discardedRuns(tripId: number): Promise<{ t: number; runName: string }[]> {
  return (await (await rawDb()).getAllAsync<any>('SELECT t, run_name FROM discarded_runs WHERE trip_id = ?', tripId)).map((r) => ({ t: r.t, runName: r.run_name }));
}

// ---- Verify Sensors (factory gauge pairing) ----
export type SensorCheck = { id: number; at: number; channel: string; zlinkValue: number | null; gaugeValue: number | null; unit: string; source: string; verdict: 'match' | 'off' | null; note: string | null };
export async function addSensorCheck(c: Omit<SensorCheck, 'id'>) {
  await (await rawDb()).runAsync('INSERT INTO sensor_checks (at, channel, zlink_value, gauge_value, unit, source, verdict, note) VALUES (?,?,?,?,?,?,?,?)',
    c.at, c.channel, c.zlinkValue, c.gaugeValue, c.unit, c.source, c.verdict, c.note);
}
export async function listSensorChecks(): Promise<SensorCheck[]> {
  const rows = await (await rawDb()).getAllAsync<any>('SELECT * FROM sensor_checks ORDER BY at DESC');
  return rows.map((r) => ({ id: r.id, at: r.at, channel: r.channel, zlinkValue: r.zlink_value, gaugeValue: r.gauge_value, unit: r.unit, source: r.source, verdict: r.verdict, note: r.note }));
}

// ---- emissions readiness timeline ----
export type ReadinessRow = { id: number; at: number; tripId: number | null; mil: boolean; dtcCount: number; monitors: { id: string; state: 'complete' | 'incomplete' | 'unsupported' }[]; note: string | null };
export async function addReadiness(r: Omit<ReadinessRow, 'id'>) {
  await (await rawDb()).runAsync('INSERT INTO readiness_log (at, trip_id, mil, dtc_count, monitors, note) VALUES (?,?,?,?,?,?)', r.at, r.tripId, r.mil ? 1 : 0, r.dtcCount, JSON.stringify(r.monitors), r.note);
}
export async function listReadiness(): Promise<ReadinessRow[]> {
  const rows = await (await rawDb()).getAllAsync<any>('SELECT * FROM readiness_log ORDER BY at DESC');
  return rows.map((r) => ({ id: r.id, at: r.at, tripId: r.trip_id, mil: !!r.mil, dtcCount: r.dtc_count, monitors: JSON.parse(r.monitors || '[]'), note: r.note }));
}
export async function noteReadiness(id: number, note: string) { await (await rawDb()).runAsync('UPDATE readiness_log SET note = ? WHERE id = ?', note, id); }
