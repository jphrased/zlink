/**
 * Mode 22 (manufacturer DID) decoding, shared by the phone's scanner and ZLink Studio's Mode 22 Lab:
 *  - HexCapture: one DID polled for a while with reference PIDs sampled in between
 *  - correlateHex: on-device correlator (every byte and byte pair vs every reference)
 *  - evalFormula: a small safe parser for custom-channel formulas (bytes A–H, + − × ÷, & | << >>, parentheses).
 *    No eval / new Function, so it behaves the same in Hermes, Node and the Studio webview.
 *  - validateFormula: residual error of a proposed formula against a reference trace
 */
const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);

/** A raw capture: one DID polled for ~15 s, alongside reference PIDs sampled at the same times. */
export type HexCapture = {
  header: string; did: number;
  frames: { t: number; bytes: number[] }[];
  refs: Record<'rpm' | 'coolant' | 'speed' | 'throttle' | string, { t: number; v: number }[]>;
};

export type HexCandidate = {
  bytes: string; // 'A' | 'A,B' (big-endian pair) | 'B' …
  formula: string; // ZLink custom-channel formula, e.g. '(A*256+B)/4'
  matches: string | null; // reference PID it tracks
  r: number | null; // Pearson correlation with that reference
  scale: number | null; offset: number | null;
  changing: boolean; min: number; max: number;
  nice?: boolean; // scale snapped to a standard OBD scaling
};

const L = 'ABCDEFGH';
function interp(series: { t: number; v: number }[], t: number): number | null {
  if (!series.length) return null;
  let i = 0;
  while (i + 1 < series.length && series[i + 1].t <= t) i++;
  const a = series[i], b = series[i + 1];
  if (!b || b.t === a.t) return Math.abs(a.t - t) < 1000 ? a.v : null;
  return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
}
function pearson(x: number[], y: number[]) {
  const mx = avg(x), my = avg(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}
/** Snap a fitted scale to the nearest common OBD scaling (within 6%), else keep 4 significant digits. */
const SCALES = [1, 2, 4, 5, 10, 100, 0.5, 0.25, 0.125, 0.1, 0.05, 0.01, 1 / 256, 1 / 1024, 100 / 255, 1 / 3, 0.75];
function snap(v: number): number { const c = SCALES.find((k) => Math.abs(Math.abs(v) / k - 1) < 0.06); return c ? Math.sign(v) * c : v; }
const showScale = (v: number) => { const a = Math.abs(v); const inv = 1 / a; const s = Number.isInteger(a) ? `*${a}` : Number.isInteger(Math.round(inv * 1000) / 1000) ? `/${Math.round(inv)}` : a === 100 / 255 ? '*100/255' : `*${+a.toPrecision(4)}`; return (v < 0 ? '*-1' : '') + (s === '*1' ? '' : s); };

/**
 * On-device decoder: tries every single byte and big-endian byte pair (first 8 data bytes)
 * against each reference PID, fits value = raw × scale + offset, and keeps fits with |r| ≥ 0.95.
 * Bytes that change but match nothing are listed too, as unknown signals.
 */
export function correlateHex(c: HexCapture): HexCandidate[] {
  const n = Math.min(8, Math.max(0, ...c.frames.map((f) => f.bytes.length)));
  const out: HexCandidate[] = [];
  const fields: { bytes: string; raw: (b: number[]) => number; expr: string }[] = [];
  for (let i = 0; i < n; i++) fields.push({ bytes: L[i], raw: (b) => b[i] ?? 0, expr: L[i] });
  for (let i = 0; i + 1 < n; i++) fields.push({ bytes: `${L[i]},${L[i + 1]}`, raw: (b) => (b[i] ?? 0) * 256 + (b[i + 1] ?? 0), expr: `(${L[i]}*256+${L[i + 1]})` });
  const constant = (i: number) => new Set(c.frames.map((fr) => fr.bytes[i] ?? 0)).size === 1;
  for (const f of fields) {
    if (f.bytes.length > 1 && (constant(L.indexOf(f.bytes[0])) || constant(L.indexOf(f.bytes[2])))) continue; // a pair with a fixed byte = the single byte
    const raw = c.frames.map((fr) => f.raw(fr.bytes));
    const min = Math.min(...raw), max = Math.max(...raw);
    const changing = max > min;
    let best: HexCandidate | null = null;
    if (changing) {
      for (const [name, series] of Object.entries(c.refs)) {
        const xs: number[] = [], ys: number[] = [];
        c.frames.forEach((fr, k) => { const y = interp(series, fr.t); if (y != null) { xs.push(raw[k]); ys.push(y); } });
        if (xs.length < 8) continue;
        const r = pearson(xs, ys);
        if (Math.abs(r) < 0.95 || (best && Math.abs(best.r ?? 0) >= Math.abs(r))) continue;
        const mx = avg(xs), my = avg(ys);
        const fit = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
        const scale = snap(fit);
        const offset = my - scale * mx;
        const span = Math.abs(scale) * (Math.max(...xs) - Math.min(...xs));
        // an offset under 1 % of the signal's span is timing noise between the two reads, not part of the scaling
        const off = Math.abs(offset) < 0.01 * span ? 0 : Math.abs(offset - Math.round(offset)) < 0.6 ? Math.round(offset) : Math.round(offset * 10) / 10;
        const formula = `${f.expr}${showScale(scale)}${Math.abs(off) >= 0.5 ? (off > 0 ? `+${off}` : `${off}`) : ''}`;
        best = { bytes: f.bytes, formula, matches: name, r: Math.round(r * 1000) / 1000, scale, offset, changing, min, max, nice: scale !== fit };
      }
    }
    if (best) out.push(best);
    else if (changing && f.bytes.length === 1) out.push({ bytes: f.bytes, formula: f.expr, matches: null, r: null, scale: null, offset: null, changing, min, max });
  }
  // A single byte and a pair containing it can both track the same signal (a 16-bit value's high byte,
  // or an 8-bit value plus a noisy neighbour). Keep the one with a standard scaling, then the better fit.
  const drop = new Set<HexCandidate>();
  for (const x of out.filter((c) => c.bytes.length === 1 && c.matches)) {
    for (const p of out.filter((c) => c.bytes.length > 1 && c.matches === x.matches && c.bytes.includes(x.bytes))) {
      const pairWins = p.nice !== x.nice ? !!p.nice : Math.abs(p.r ?? 0) >= Math.abs(x.r ?? 0) - 0.005;
      drop.add(pairWins ? x : p);
    }
  }
  const kept = out.filter((c) => !drop.has(c));
  const covered = kept.filter((c) => c.bytes.length > 1 && c.matches).flatMap((c) => c.bytes.split(','));
  return kept.filter((c) => c.matches || !covered.includes(c.bytes)).sort((a, b) => Math.abs(b.r ?? 0) - Math.abs(a.r ?? 0));
}

// ---------------------------------------------------------------- formula parser

type Tok = { k: 'num'; v: number } | { k: 'byte'; i: number } | { k: 'op'; v: string };
const PREC: Record<string, number> = { '|': 1, '&': 2, '<<': 3, '>>': 3, '+': 4, '-': 4, '*': 5, '/': 5 };
const compiled = new Map<string, ((b: number[]) => number) | null>();

function tokenize(src: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t') { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      const m = /^0[xX][0-9a-fA-F]+/.exec(src.slice(i)) ?? /^[0-9]*\.?[0-9]+/.exec(src.slice(i));
      if (!m) return null;
      const v = m[0].length > 2 && /^0[xX]/.test(m[0]) ? parseInt(m[0], 16) : Number(m[0]);
      if (!Number.isFinite(v)) return null;
      out.push({ k: 'num', v }); i += m[0].length; continue;
    }
    const up = ch.toUpperCase();
    if (up >= 'A' && up <= 'H') { out.push({ k: 'byte', i: up.charCodeAt(0) - 65 }); i++; continue; }
    const two = src.slice(i, i + 2);
    if (two === '<<' || two === '>>') { out.push({ k: 'op', v: two }); i += 2; continue; }
    if ('+-*/()&|'.includes(ch)) { out.push({ k: 'op', v: ch }); i++; continue; }
    return null;
  }
  return out;
}

/** Recursive-descent parser → closure. Returns null for anything that isn't a plain arithmetic formula. */
export function compileFormula(formula: string): ((bytes: number[]) => number) | null {
  if (compiled.has(formula)) return compiled.get(formula)!;
  const toks = tokenize(formula);
  let pos = 0;
  type Node = (b: number[]) => number;
  const primary = (): Node | null => {
    const t = toks![pos++];
    if (!t) return null;
    if (t.k === 'num') { const v = t.v; return () => v; }
    if (t.k === 'byte') { const i = t.i; return (b) => b[i] ?? 0; }
    if (t.v === '-') { const x = primary(); return x ? (b) => -x(b) : null; }
    if (t.v === '+') return primary();
    if (t.v === '(') { const x = expr(0); if (!x || toks![pos++]?.k !== 'op' || (toks![pos - 1] as any).v !== ')') return null; return x; }
    return null;
  };
  const expr = (minPrec: number): Node | null => {
    let lhs = primary();
    if (!lhs) return null;
    for (;;) {
      const t = toks![pos];
      if (!t || t.k !== 'op' || !(t.v in PREC) || PREC[t.v] < minPrec) break;
      pos++;
      const rhs = expr(PREC[t.v] + 1);
      if (!rhs) return null;
      const l: Node = lhs, r: Node = rhs;
      switch (t.v) {
        case '+': lhs = (b) => l(b) + r(b); break;
        case '-': lhs = (b) => l(b) - r(b); break;
        case '*': lhs = (b) => l(b) * r(b); break;
        case '/': lhs = (b) => l(b) / r(b); break;
        case '&': lhs = (b) => l(b) & r(b); break;
        case '|': lhs = (b) => l(b) | r(b); break;
        case '<<': lhs = (b) => l(b) << r(b); break;
        case '>>': lhs = (b) => l(b) >> r(b); break;
      }
    }
    return lhs;
  };
  const fn = toks && toks.length ? expr(0) : null;
  const ok = fn && pos === toks!.length ? fn : null;
  compiled.set(formula, ok);
  return ok;
}

/** Evaluate a custom-channel formula on reply bytes. null = invalid formula or non-finite result. */
export function evalFormula(formula: string, bytes: number[]): number | null {
  const f = compileFormula(formula);
  if (!f) return null;
  const v = f(bytes);
  return Number.isFinite(v) ? v : null;
}

// ---------------------------------------------------------------- validation against a reference

export type FormulaCheck = {
  formula: string;
  reference: string | null;
  n: number; // frames with a reference value at the same time
  rmse: number | null; // in the reference's unit
  maxAbs: number | null;
  r: number | null;
  bias: number | null; // mean(decoded − reference)
  points: { t: number; decoded: number; ref: number | null; residual: number | null }[];
};

/**
 * Decode every frame with `formula` and compare with the reference series (linear interpolation, only
 * where a reference reading exists within 1 s). Residuals are decoded − reference.
 */
export function validateFormula(c: HexCapture, formula: string, refKey: string | null): FormulaCheck {
  const series = refKey ? c.refs[refKey] ?? [] : [];
  const points: FormulaCheck['points'] = [];
  for (const fr of c.frames) {
    const d = evalFormula(formula, fr.bytes);
    if (d == null) continue;
    const ref = refKey ? interp(series, fr.t) : null;
    points.push({ t: fr.t, decoded: d, ref, residual: ref == null ? null : d - ref });
  }
  const paired = points.filter((p) => p.residual != null);
  const res = paired.map((p) => p.residual as number);
  const rmse = res.length ? Math.sqrt(avg(res.map((x) => x * x))) : null;
  return {
    formula, reference: refKey, n: paired.length, points,
    rmse: rmse == null ? null : Math.round(rmse * 1000) / 1000,
    maxAbs: res.length ? Math.round(Math.max(...res.map(Math.abs)) * 1000) / 1000 : null,
    r: paired.length >= 3 ? Math.round(pearson(paired.map((p) => p.decoded), paired.map((p) => p.ref as number)) * 1000) / 1000 : null,
    bias: res.length ? Math.round(avg(res) * 1000) / 1000 : null,
  };
}

/** Parse "62 11 5C 7B 00" style hex (a reply line) into bytes, dropping the 62 + DID echo when present. */
export function parseHexReply(line: string, did?: number): number[] {
  const b = (line.match(/[0-9a-fA-F]{2}/g) ?? []).map((h) => parseInt(h, 16));
  if (did != null && b[0] === 0x62 && b[1] === (did >> 8) && b[2] === (did & 0xff)) return b.slice(3);
  return b;
}

// ---------------------------------------------------------------- Studio → phone channel hand-off

/** Same shape as the phone's custom channel (src/telemetry/custom.ts). */
export type ChannelDef = { key: string; name: string; header: string; did: number; formula: string; unit: string };
export type ChannelExport = {
  format: 'zlink-channel'; schema: 1;
  channels: ChannelDef[];
  /** how the formula was checked in ZLink Studio's Mode 22 Lab (informational) */
  validated: { reference: string | null; n: number; rmse: number | null; r: number | null } | null;
};

export const channelKey = (name: string) => 'c_' + (name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'channel');

export function channelExport(ch: ChannelDef, check: FormulaCheck | null): string {
  return JSON.stringify({
    format: 'zlink-channel', schema: 1, channels: [ch],
    validated: check ? { reference: check.reference, n: check.n, rmse: check.rmse, r: check.r } : null,
  } satisfies ChannelExport);
}

/** Parse what Studio exported (pasted on the phone). Every formula must compile with the shared parser. */
export function parseChannelExport(text: string): { ok: true; channels: ChannelDef[]; validated: ChannelExport['validated'] } | { ok: false; error: string } {
  let x: ChannelExport;
  try { x = JSON.parse(text.trim()); } catch { return { ok: false, error: 'Not ZLink Studio channel text (JSON did not parse).' }; }
  if (x?.format !== 'zlink-channel') return { ok: false, error: 'Not a ZLink Studio channel export.' };
  if (!(x.schema >= 1) || x.schema > 1) return { ok: false, error: `Channel export schema ${x.schema} is newer than this app. Update ZLink.` };
  if (!Array.isArray(x.channels) || !x.channels.length) return { ok: false, error: 'No channels in the export.' };
  for (const c of x.channels) {
    if (typeof c.name !== 'string' || !c.name.trim()) return { ok: false, error: 'A channel has no name.' };
    if (!/^[0-9A-F]{3,8}$/i.test(String(c.header))) return { ok: false, error: `${c.name}: header "${c.header}" is not hex.` };
    if (!Number.isInteger(c.did) || c.did < 0 || c.did > 0xffff) return { ok: false, error: `${c.name}: DID is not 0000–FFFF.` };
    if (!compileFormula(c.formula)) return { ok: false, error: `${c.name}: formula "${c.formula}" is not valid.` };
  }
  return { ok: true, channels: x.channels.map((c) => ({ key: c.key || channelKey(c.name), name: c.name.trim(), header: String(c.header).toUpperCase(), did: c.did, formula: c.formula, unit: c.unit ?? '' })), validated: x.validated ?? null };
}
