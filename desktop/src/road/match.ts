/**
 * Which roads the drive took. GPS alone wanders by several metres and hops between parallel roads, so every GPS point
 * gets a few candidate roads and the whole drive is solved at once: the best answer is the chain of roads that is near
 * the points AND as long as the wheels say the car drove (a hidden Markov model; Newson & Krumm 2009).
 *
 * A drive can come back as several runs: a new one starts after a recording gap, or where the map has no road that
 * connects the points. Nothing is drawn across such a hole.
 */
import { nearest } from './geo';
import type { Network, RoadEdge } from './network';

/** go = metres driven, by the wheels, up to this point */
export type Fix = { t: number; x: number; y: number; go: number };
/** an edge driven: w 1 along it, -1 against it; from = metres of the run before it */
export type Leg = { e: RoadEdge; w: 1 | -1; from: number };
export type Run = { legs: Leg[]; /** the GPS points used, and for each how far along the run it is and how far from the road */ fixes: Fix[]; at: number[]; off: number[]; len: number };

/** Driven this far without GPS, the roads taken would be a guess. */
export const BLIND_M = 800;
const SIGMA_M = 6, REACH_M = 45, KEEP = 14;
/** wheel distance is this good: a few metres plus three percent (tyre size) */
const slack = (drove: number) => 4 + drove * 0.03;
/** parking lots and driveways lose to a real road that is just as close */
const SERVICE_COST = 1.5;

type State = { e: RoadEdge; w: 1 | -1; s: number; d: number; cost: number };
type Reach = Map<number, { d: number; from: number | null; via: RoadEdge }>;

export function matchRoads(net: Network, fixes: Fix[]): Run[] {
  const roads = net.edges.filter((e) => e.drive).map((e) => {
    const xs = e.p.map((p) => p[0]), ys = e.p.map((p) => p[1]);
    return { e, x0: Math.min(...xs) - REACH_M, x1: Math.max(...xs) + REACH_M, y0: Math.min(...ys) - REACH_M, y1: Math.max(...ys) + REACH_M };
  });
  const states = (f: Fix): State[] => {
    const out: State[] = [];
    for (const r of roads) {
      if (f.x < r.x0 || f.x > r.x1 || f.y < r.y0 || f.y > r.y1) continue;
      const { d, s } = nearest(r.e.p, r.e.cum, [f.x, f.y]);
      if (d > REACH_M) continue;
      const cost = 0.5 * (d / SIGMA_M) ** 2 + (r.e.cls === 'service' ? SERVICE_COST : 0);
      for (const w of [1, -1] as const) if (!r.e.dir || r.e.dir === w) out.push({ e: r.e, w, s, d, cost });
    }
    return out.sort((a, b) => a.cost - b.cost).slice(0, KEEP);
  };

  const runs: Run[] = [];
  type Step = { f: Fix; S: State[]; score: number[]; back: number[] };
  let steps: Step[] = [];
  const close = () => { const r = finish(net, steps); if (r) runs.push(r); steps = []; };
  for (const f of fixes) {
    const S = states(f);
    if (!S.length) continue;
    if (steps.length && f.go - steps[steps.length - 1].f.go > BLIND_M) close();
    const prev = steps[steps.length - 1];
    if (prev) {
      const drove = Math.max(0, f.go - prev.f.go), beta = slack(drove), score = S.map(() => Infinity), back = S.map(() => -1);
      prev.S.forEach((p, pi) => {
        if (prev.score[pi] === Infinity) return;
        const net0 = reachable(net, p, drove * 1.3 + 60);
        S.forEach((c, ci) => {
          let d = Infinity;
          if (c.e === p.e && c.w === p.w) { const a = (c.s - p.s) * c.w; if (a >= -8) d = Math.max(0, a); }
          const n = net0.get(c.w > 0 ? c.e.a : c.e.b);
          if (n && n.via !== c.e) d = Math.min(d, n.d + (c.w > 0 ? c.s : c.e.len - c.s));
          const total = prev.score[pi] + Math.abs(d - drove) / beta + c.cost;
          if (total < score[ci]) { score[ci] = total; back[ci] = pi; }
        });
      });
      if (score.some((x) => x < Infinity)) { steps.push({ f, S, score, back }); continue; }
      close();
    }
    steps.push({ f, S, score: S.map((s) => s.cost), back: S.map(() => -1) });
  }
  close();
  return runs;
}

/** Every joint the car can get to within `max` metres, going on from where it is. */
function reachable(net: Network, c: State, max: number): Reach {
  const out: Reach = new Map(), queue: { d: number; n: number; from: number | null; via: RoadEdge }[] = [{ d: c.w > 0 ? c.e.len - c.s : c.s, n: c.w > 0 ? c.e.b : c.e.a, from: null, via: c.e }];
  while (queue.length) {
    let k = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i].d < queue[k].d) k = i;
    const q = queue[k]; queue[k] = queue[queue.length - 1]; queue.pop();
    if (out.has(q.n) || q.d > max) continue;
    out.set(q.n, { d: q.d, from: q.from, via: q.via });
    for (const e of net.nodes[q.n].edges) {
      if (!e.drive || e === q.via) continue; // no turning round in the middle of the road
      if (e.a === q.n && e.dir !== -1) queue.push({ d: q.d + e.len, n: e.b, from: q.n, via: e });
      if (e.b === q.n && e.dir !== 1) queue.push({ d: q.d + e.len, n: e.a, from: q.n, via: e });
    }
  }
  return out;
}

function finish(net: Network, steps: { f: Fix; S: State[]; score: number[]; back: number[] }[]): Run | null {
  if (steps.length < 3) return null;
  const pick: State[] = [];
  const last = steps[steps.length - 1];
  for (let i = steps.length - 1, k = last.score.indexOf(Math.min(...last.score)); i >= 0; k = steps[i].back[k], i--) pick[i] = steps[i].S[k];
  const legs: Leg[] = [], at: number[] = [];
  let len = 0, before: State | null = null;
  const push = (e: RoadEdge, w: 1 | -1) => { legs.push({ e, w, from: len }); len += e.len; };
  pick.forEach((c, i) => {
    if (!before) push(c.e, c.w);
    else if (c.e !== before.e || c.w !== before.w || (c.s - before.s) * c.w < -8) {
      const net0 = reachable(net, before, Math.max(0, steps[i].f.go - steps[i - 1].f.go) * 1.3 + 60), mid: [RoadEdge, 1 | -1][] = [];
      for (let n: number | null = c.w > 0 ? c.e.a : c.e.b; n != null;) { const v: { from: number | null; via: RoadEdge } | undefined = net0.get(n); if (!v || v.from == null) break; mid.unshift([v.via, v.via.b === n ? 1 : -1]); n = v.from; }
      for (const [e, w] of mid) push(e, w);
      push(c.e, c.w);
    }
    at.push(legs[legs.length - 1].from + (c.w > 0 ? c.s : c.e.len - c.s));
    before = c;
  });
  return { legs, fixes: steps.map((s) => s.f), at, off: pick.map((c) => c.d), len };
}
