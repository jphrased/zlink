/**
 * The only Engine Health alerts allowed to interrupt a drive: overheating, low oil pressure, severe voltage drop.
 * Everything statistical waits for the post-trip debrief. The same monitor runs live and over the stored trip, so
 * the debrief lists exactly what fired.
 */
export type CriticalKind = 'overheat' | 'oilPressure' | 'voltage';
export const CRITICAL_LABEL: Record<CriticalKind, string> = { overheat: 'Coolant overheating', oilPressure: 'Oil pressure low', voltage: 'Battery voltage dropping' };
export const CRITICAL = {
  hotIdlePsi: 15,
  /** far below any normal charging voltage with the engine running */
  minVolts: 11.8,
  holdMs: { overheat: 5000, oilPressure: 4000, voltage: 10_000 } as Record<CriticalKind, number>,
  /** same alert again only after it cleared, and not within this time */
  repeatMs: 120_000,
};
export type CriticalInput = {
  t: number; rpm: number;
  coolantF: number | null; oilTempF: number | null; voltage: number | null;
  /** null unless the reading is measured AND its channel was verified against a gauge */
  oilPsi: number | null;
  coolantLimitF: number;
};
export type CriticalEvent = { kind: CriticalKind; t: number; value: number; limit: number };

export class CriticalMonitor {
  private since: Partial<Record<CriticalKind, number>> = {};
  private on: Partial<Record<CriticalKind, boolean>> = {};
  private at: Partial<Record<CriticalKind, number>> = {};
  private prevT = 0;
  feed(x: CriticalInput): CriticalEvent[] {
    if (this.prevT && (x.t - this.prevT > 2000 || x.t < this.prevT)) this.since = {}; // a gap proves nothing
    this.prevT = x.t;
    const running = x.rpm >= 500;
    const hot = x.oilTempF != null ? x.oilTempF >= 180 : (x.coolantF ?? 0) >= 170;
    const now: [CriticalKind, boolean, number | null, number][] = [
      ['overheat', running && x.coolantF != null && x.coolantF > x.coolantLimitF, x.coolantF, x.coolantLimitF],
      ['oilPressure', running && hot && x.oilPsi != null && x.oilPsi < CRITICAL.hotIdlePsi, x.oilPsi, CRITICAL.hotIdlePsi],
      ['voltage', x.rpm >= 1000 && x.voltage != null && x.voltage < CRITICAL.minVolts, x.voltage, CRITICAL.minVolts],
    ];
    const out: CriticalEvent[] = [];
    for (const [k, bad, value, limit] of now) {
      if (!bad) { delete this.since[k]; this.on[k] = false; continue; }
      const s = (this.since[k] ??= x.t);
      if (this.on[k] || x.t - s < CRITICAL.holdMs[k] || x.t - (this.at[k] ?? -Infinity) < CRITICAL.repeatMs) continue;
      this.on[k] = true; this.at[k] = x.t;
      out.push({ kind: k, t: x.t, value: value!, limit });
    }
    return out;
  }
}
