/**
 * Two heat numbers per drive, timed over a whole event instead of averaged: how long a cold engine takes to get its
 * oil warm, and how long the coolant takes to settle after a hard pull. A drive that can't show one leaves it empty.
 */
import type { Sample } from '../../types';
import { REGIME_RULES } from './regime';

const c = (f: number) => (f - 32) / 1.8;
export const HEAT_RULES = {
  /** a cold start: the first oil reading is at or below this */
  coldOilC: c(120),
  /** warm oil, the same 175 °F as the warm-up light. Fixed, so moving that setting never changes an old drive */
  warmOilC: c(175),
  /** the first samples can still hold the last drive's readings */
  settleMs: 8000,
  /** the car's engine-running clock must keep up with the recording, or the engine was off in between. On the real car it runs 2.5% slow */
  clockSlackSec: 15, clockSlack: 0.05,
  pullMinMs: 1500, pullJoinMs: 10_000,
  beforeMs: 20_000, peakMs: 30_000, backMs: 180_000,
  /** the thermostat alone swings the coolant 2-3 °C; on 11 real drives 4 °C came after 6 of 13 pulls but at 1 in 22 other moments */
  riseC: 4,
  /** back to normal = within one sensor step of where it was */
  backC: 1,
  gapMs: 5000,
};

type Reading = { t: number; v: number };
/** Real readings only: slow PIDs repeat their last value between polls. */
function readings(s: Sample[], key: string): Reading[] {
  const out: Reading[] = [];
  for (const x of s) { const v = x.v[key]; if (typeof v === 'number' && Number.isFinite(v) && (!x.fresh || x.fresh.includes(key))) out.push({ t: x.t, v }); }
  return out;
}

/** Minutes of engine running from a cold start until the oil is warm. PID 1F adds the minutes it ran before recording began. */
export function oilWarmupMin(s: Sample[]): number | null {
  if (!s.length) return null;
  const from = s[0].t + HEAT_RULES.settleMs;
  const oil = readings(s, 'oil').filter((x) => x.t >= from), run = readings(s, 'runTime').filter((x) => x.t >= from);
  if (!oil.length || !run.length || oil[0].v > HEAT_RULES.coldOilC) return null;
  const warm = oil.find((x) => x.v >= HEAT_RULES.warmOilC);
  if (!warm) return null;
  const first = run[0], near = run.reduce((a, b) => (Math.abs(b.t - warm.t) < Math.abs(a.t - warm.t) ? b : a));
  const wall = (near.t - first.t) / 1000;
  if (Math.abs(wall - (near.v - first.v)) > HEAT_RULES.clockSlackSec + wall * HEAT_RULES.clockSlack) return null;
  // the car's clock for what ran before recording began, then the phone's
  const sec = first.v + (warm.t - first.t) / 1000;
  return sec > 0 ? sec / 60 : null;
}

/** Seconds from the end of each hard pull until the coolant is back where it was. Pulls that barely moved it, or that ran into the next one, are left out. */
export function pullCooldownSec(s: Sample[]): number[] {
  const R = HEAT_RULES, pulls: { from: number; to: number; ms: number }[] = [], gaps: number[] = [];
  for (let i = 1; i < s.length; i++) {
    const x = s[i], dt = x.t - s[i - 1].t;
    if (dt > R.gapMs) gaps.push(x.t);
    if (!(x.throttle > REGIME_RULES.wotThrottlePct && x.v.map != null && x.boost / 100 > REGIME_RULES.boostBar) || dt > REGIME_RULES.gapMs) continue;
    const last = pulls[pulls.length - 1];
    if (last && x.t - last.to < R.pullJoinMs) { last.to = x.t; last.ms += dt; } else pulls.push({ from: s[i - 1].t, to: x.t, ms: dt });
  }
  const cool = readings(s, 'coolant'), out: number[] = [];
  pulls.forEach((p, i) => {
    if (p.ms < R.pullMinMs) return;
    const pre = cool.filter((x) => x.t >= p.from - R.beforeMs && x.t <= p.from).map((x) => x.v).sort((a, b) => a - b);
    if (pre.length < 3) return;
    const before = pre[pre.length >> 1];
    if (before < c(REGIME_RULES.coldBelowF)) return; // still warming up: it isn't meant to come back down
    const until = Math.min(p.to + R.backMs, pulls[i + 1]?.from ?? Infinity);
    const after = cool.filter((x) => x.t > p.from && x.t <= until);
    const peak = after.filter((x) => x.t <= p.to + R.peakMs).reduce<Reading | null>((a, b) => (a && a.v >= b.v ? a : b), null);
    if (!peak || peak.v - before < R.riseC) return;
    const back = after.find((x) => x.t > peak.t && x.t > p.to && x.v <= before + R.backC);
    if (!back || gaps.some((t) => t > p.from - R.beforeMs && t <= back.t)) return;
    out.push((back.t - p.to) / 1000);
  });
  return out;
}
