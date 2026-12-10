/**
 * Emissions readiness monitors (OBD-II Mode 01 PID 01, SAE J1979).
 *  A: bit 7 = check-engine light (MIL), bits 0–6 = number of stored emission codes
 *  B: bits 0–2 = continuous tests supported (misfire, fuel system, components), bits 4–6 = not complete;
 *     bit 3 = 0 for spark ignition (gasoline)
 *  C / D (spark ignition): supported / not complete for catalyst, heated catalyst, EVAP, secondary air,
 *     gasoline particulate filter (was A/C refrigerant), O2 sensor, O2 sensor heater, EGR/VVT
 */
export type MonitorState = 'complete' | 'incomplete' | 'unsupported';
export type Monitor = { id: string; label: string; state: MonitorState; continuous: boolean };
export type Readiness = { mil: boolean; dtcCount: number; monitors: Monitor[]; at: number };

const CONTINUOUS = [['misfire', 'Misfire'], ['fuel', 'Fuel system'], ['components', 'Comprehensive components']] as const;
const SPARK = [['catalyst', 'Catalyst'], ['heatedCat', 'Heated catalyst'], ['evap', 'EVAP system'], ['secondaryAir', 'Secondary air'], ['gpf', 'Particulate filter / A-C'], ['o2', 'O2 sensor'], ['o2Heater', 'O2 sensor heater'], ['egr', 'EGR / VVT']] as const;

export function decodeReadiness(b: number[], at = Date.now()): Readiness | null {
  if (b.length < 4) return null;
  const [A, B, C, D] = b;
  const monitors: Monitor[] = [];
  CONTINUOUS.forEach(([id, label], i) => {
    const sup = (B >> i) & 1, inc = (B >> (i + 4)) & 1;
    monitors.push({ id, label, continuous: true, state: !sup ? 'unsupported' : inc ? 'incomplete' : 'complete' });
  });
  SPARK.forEach(([id, label], i) => {
    const sup = (C >> i) & 1, inc = (D >> i) & 1;
    monitors.push({ id, label, continuous: false, state: !sup ? 'unsupported' : inc ? 'incomplete' : 'complete' });
  });
  return { mil: !!(A & 0x80), dtcCount: A & 0x7f, monitors, at };
}

/** Typical inspection rule of thumb: model year 2001+ gasoline cars may have at most one incomplete non-continuous monitor (varies by state). */
export function readyForInspection(r: Readiness): boolean {
  return !r.mil && r.monitors.filter((m) => !m.continuous && m.state === 'incomplete').length <= 1;
}

/** One monitor's state changes over time, oldest first (from the readiness log). */
export type MonitorChange = { at: number; id: string; from: MonitorState | null; to: MonitorState };
export function readinessChanges(log: { at: number; monitors: { id: string; state: MonitorState }[] }[]): MonitorChange[] {
  const out: MonitorChange[] = [];
  const last = new Map<string, MonitorState>();
  for (const row of [...log].sort((a, b) => a.at - b.at)) {
    for (const m of row.monitors) {
      const prev = last.get(m.id) ?? null;
      if (prev !== m.state) { out.push({ at: row.at, id: m.id, from: prev, to: m.state }); last.set(m.id, m.state); }
    }
  }
  return out;
}
export const MONITOR_LABEL: Record<string, string> = Object.fromEntries([...CONTINUOUS, ...SPARK].map(([id, l]) => [id, l]));

/** Log a new row only when something changed (or the last row is over a day old). */
export function readinessWorthLogging(prev: { at: number; mil: boolean; dtcCount: number; monitors: { id: string; state: MonitorState }[] } | null, cur: Readiness): boolean {
  if (!prev) return true;
  if (prev.mil !== cur.mil || prev.dtcCount !== cur.dtcCount) return true;
  if (cur.at - prev.at > 86400000) return true;
  return cur.monitors.some((m) => prev.monitors.find((p) => p.id === m.id)?.state !== m.state);
}
