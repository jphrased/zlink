/**
 * Coach lag probe (Jay, 2026-12-20: "measure first"). Four timestamps per rpm sample, keyed by the sample's time:
 *   arrive  the adapter's reply with rpm came back (the poll loop's fast batch)
 *   emit    the engine published the sample to the screens
 *   coach   the Coach tab's listener got it
 *   fill    the Coach fill's UI-thread animation started moving toward it (Reanimated reaction on the level)
 * Stage gaps are kept for the last 240 samples (about 40 s); Coach shows the medians on a long-press of the rpm
 * readout, and a summary line goes into the drive black box when the Coach tab closes.
 * Pure TypeScript, no React Native: the engine, the Coach screen and the tests share it.
 */
export type LagStage = 'arrive' | 'emit' | 'coach' | 'fill';
type Row = { id: number; arrive?: number; emit?: number; coach?: number; fill?: number };
export type LagStats = {
  samples: number;
  /** median / 95th percentile in ms for each gap; null until there are samples */
  arriveToEmit: { p50: number; p95: number } | null;
  emitToCoach: { p50: number; p95: number } | null;
  coachToFill: { p50: number; p95: number } | null;
  arriveToFill: { p50: number; p95: number } | null;
  /** median time between rpm samples (the adapter's rate, not the screen's) */
  sampleMs: number | null;
};

const KEEP = 240;

function pct(v: number[], p: number): number {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))];
}
const gap = (rows: Row[], a: LagStage, b: LagStage) => {
  const d = rows.filter((r) => r[a] != null && r[b] != null).map((r) => r[b]! - r[a]!).filter((x) => x >= 0 && x < 10_000);
  return d.length ? { p50: Math.round(pct(d, 50)), p95: Math.round(pct(d, 95)) } : null;
};

export class LagProbe {
  private rows: Row[] = [];
  private byId = new Map<number, Row>();

  mark(stage: LagStage, id: number, t: number) {
    if (!Number.isFinite(id) || !Number.isFinite(t)) return;
    let r = this.byId.get(id);
    if (!r) {
      r = { id };
      this.rows.push(r); this.byId.set(id, r);
      while (this.rows.length > KEEP) this.byId.delete(this.rows.shift()!.id);
    }
    if (r[stage] == null) r[stage] = t; // first time only: a re-render can't move a stage later
  }

  stats(): LagStats {
    const rows = this.rows;
    const ids = rows.map((r) => r.id);
    const steps = ids.slice(1).map((t, i) => t - ids[i]).filter((x) => x > 0 && x < 5000);
    return {
      samples: rows.length,
      arriveToEmit: gap(rows, 'arrive', 'emit'),
      emitToCoach: gap(rows, 'emit', 'coach'),
      coachToFill: gap(rows, 'coach', 'fill'),
      arriveToFill: gap(rows, 'arrive', 'fill'),
      sampleMs: steps.length ? Math.round(pct(steps, 50)) : null,
    };
  }

  reset() { this.rows = []; this.byId.clear(); }
}

/** "adapter→screen 34 ms · screen→Coach 3 ms · Coach→fill 12 ms · rpm every 160 ms (p50)" */
export function lagText(s: LagStats): string {
  const f = (g: { p50: number; p95: number } | null) => (g ? `${g.p50} ms (p95 ${g.p95})` : '--');
  return `adapter→engine ${f(s.arriveToEmit)} · engine→Coach ${f(s.emitToCoach)} · Coach→fill ${f(s.coachToFill)} · total ${f(s.arriveToFill)} · rpm every ${s.sampleMs ?? '--'} ms · ${s.samples} samples`;
}

/** one probe for the app (engine + Coach) */
export const coachLag = new LagProbe();
