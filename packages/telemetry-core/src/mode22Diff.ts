/**
 * Pedal scan (brake, clutch or parking brake lever): compares Mode 22 readings taken with the pedal up, pressed and up again, and ranks what
 * followed it. An optional half press splits the clutch's upper switch from the lower one. Pure (no Bluetooth); the
 * asking is src/obd/pedalScan.ts. For the parking brake "up" is the lever ON (the safe way to park) and "down" is lowered.
 *
 * Each pass reads a code several times, and it is judged per BIT: a bit counts only when it held still through a pass, so
 * a switch that shares its byte with a counter is still found, one place lower.
 */
import { BYTE_LETTERS, candidateFormula } from './canDiff';

export type PedalKind = 'brake' | 'clutch' | 'park';
/** what each pass is called on screen and in the copied text */
export const PASS_NAMES: Record<PedalKind, { up: string; down: string }> = { brake: { up: 'up', down: 'down' }, clutch: { up: 'up', down: 'floor' }, park: { up: 'on', down: 'off' } };
export type ScanTarget = { header: string; start: number; end: number };
/** One code that answered: every reading of its data bytes, per pass. */
export type ScanHit = { header: string; did: number; up: number[][]; half: number[][]; down: number[][]; again: number[][] };
export const inTarget = (t: ScanTarget) => (h: { header: string; did: number }) => h.header === t.header && h.did >= t.start && h.did <= t.end;

/** What one computer said to the whole range. `refused` counts its "no" answers by UDS reason code. */
export type ModuleResult = ScanTarget & {
  asked: number; readable: number; refused: Record<string, number>; silent: number; unclear: number;
  /** the address it really answered on, when that isn't the usual +0x20 */
  answerId: number | null;
  stopped: boolean;
  /** pedal test: null = not done · number of matches · how many moved but didn't follow the pedal */
  test: { matches: number; background: number } | null;
};
export type Verdict = 'silent' | 'refused' | 'readable';
/** Silent (never said anything) is not the same finding as "answered, but has nothing readable here". */
export const verdict = (r: ModuleResult): Verdict => (r.readable ? 'readable' : Object.keys(r.refused).length ? 'refused' : 'silent');

/** ISO 14229 reasons for "no" */
const NRC: Record<string, string> = { '11': 'reading by code not supported', '12': 'not supported', '13': 'wrong length', '14': 'answer too long', '21': 'busy', '22': 'conditions not right', '31': 'no such code', '33': 'locked', '78': 'still working on it', '7E': 'not in this session', '7F': 'not in this session' };
export const refusedText = (r: Record<string, number>) => Object.entries(r).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} (${k}${NRC[k] ? ` ${NRC[k]}` : ''})`).join(', ');

export type M22Match = {
  header: string; did: number; byte: number;
  /** all bits that changed */
  mask: number;
  up: number; down: number; again: number;
  /** bit: one bit flipped (a switch) · bits: several flipped together · level: a value that rose or fell and came back (pressure, travel) */
  kind: 'bit' | 'bits' | 'level';
  /** half: moved already at half press (upper switch) · floor: only at the floor (lower switch) · null: no clear half reading */
  at: 'half' | 'floor' | null;
  /** other bits in the byte keep moving by themselves */
  noisy: boolean;
};

const popcount = (m: number) => { let n = 0; for (let x = m; x; x &= x - 1) n++; return n; };
type Col = { first: number; varied: number; min: number; max: number; n: number };
/** What one byte did during one pass; null when no reading was long enough. */
function col(reads: number[][], i: number): Col | null {
  let c: Col | null = null;
  for (const r of reads) {
    const b = r[i];
    if (b == null) continue;
    if (!c) c = { first: b, varied: 0, min: b, max: b, n: 1 };
    else { c.varied |= c.first ^ b; c.min = Math.min(c.min, b); c.max = Math.max(c.max, b); c.n++; }
  }
  return c;
}
const width = (h: ScanHit) => Math.max(0, ...h.up.map((r) => r.length));

/** Any byte that read something with the pedal down that it never read with the pedal up: worth a third pass. */
export function movedWhenPressed(h: ScanHit): boolean {
  for (let i = 0; i < width(h); i++) {
    const seen = new Set(h.up.map((r) => r[i]));
    if (h.down.some((r) => r[i] != null && !seen.has(r[i]))) return true;
  }
  return false;
}

/** The value left the range it has with the pedal up, by more than that range is wide, and came back. */
function isLevel(u: Col, d: Col, a: Col): boolean {
  const lo = Math.min(u.min, a.min), hi = Math.max(u.max, a.max);
  const gap = d.min > hi ? d.min - hi : d.max < lo ? lo - d.max : 0;
  return gap > Math.max(1, hi - lo);
}

/** Codes that changed with the pedal down AND went back on release, best first. The rest that moved is background. */
export function diffPasses(hits: ScanHit[]): { matches: M22Match[]; background: number } {
  const matches: M22Match[] = [];
  let background = 0;
  for (const h of hits) {
    if (!movedWhenPressed(h)) continue;
    const before = matches.length;
    for (let i = 0; i < width(h); i++) {
      const u = col(h.up, i), d = col(h.down, i), a = col(h.again, i);
      if (!u || !d || !a) continue;
      const own = u.varied | a.varied;
      // steady before and after but at different values: a slow counter or a live value passing by, not the pedal
      if ((u.first ^ a.first) & ~own) continue;
      const flips = (u.first ^ d.first) & ~own & ~d.varied & 0xff;
      const level = isLevel(u, d, a);
      const hc = col(h.half, i);
      const base = { at: null, header: h.header, did: h.did, byte: i, up: u.first, down: d.first, again: a.first };
      // it kept moving only while pressed: a pressure or travel reading, not a switch
      if (level && d.varied & ~own) matches.push({ ...base, mask: (u.first ^ d.first) & 0xff, kind: 'level', noisy: own !== 0 });
      else if (flips) {
        // bits that moved at different depths are different switches; one that wobbled at half press can't be told
        const early = hc ? flips & (hc.first ^ u.first) & ~hc.varied : 0, late = hc ? flips & ~(hc.first ^ u.first) & ~hc.varied : 0;
        for (const [mask, at] of [[early, 'half'], [late, 'floor'], [flips & ~early & ~late, null]] as const) {
          if (mask) matches.push({ ...base, at, mask, kind: popcount(mask) === 1 ? 'bit' : 'bits', noisy: (own | d.varied) !== 0 });
        }
      }
      else if (level) matches.push({ ...base, mask: (u.first ^ d.first) & 0xff, kind: 'level', noisy: true });
    }
    if (matches.length === before) background++;
  }
  // a switch moves one byte of its reply; a live value or checksum drags others along
  const crowd = new Map<string, Set<number>>();
  const key = (m: M22Match) => `${m.header}:${m.did}`;
  for (const m of matches) crowd.set(key(m), (crowd.get(key(m)) ?? new Set()).add(m.byte));
  const score = (m: M22Match) => (m.kind === 'bit' ? 0 : m.kind === 'bits' ? 200 + popcount(m.mask) * 10 : 400) + (m.noisy ? 100 : 0) + Math.min(9, crowd.get(key(m))!.size - 1)
    - (m.at === 'half' ? 50 : 0); // the upper switch moves first, so it times a shift best
  matches.sort((a, b) => score(a) - score(b) || a.did - b.did || a.byte - b.byte || a.mask - b.mask);
  return { matches, background };
}

/**
 * Custom-channel formula (1 = pressed; for the parking brake 1 = on) for a slot, or null when it can't be one: a level isn't a switch, and
 * formulas reach the first 26 bytes only.
 */
export const matchFormula = (m: M22Match, pedal: PedalKind = 'clutch'): string | null => (m.kind === 'level' || m.byte >= BYTE_LETTERS.length ? null : candidateFormula({ byte: m.byte, mask: m.mask & -m.mask, down: pedal === 'park' ? m.up : m.down }));

const hx = (n: number, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');
export const didHex = (did: number) => hx(did, 4);
export const bytesHex = (b: number[] | undefined) => (b ? b.map((x) => hx(x)).join(' ') : '--');
/** "byte B · bit 3". Letters match the custom-channel formulas; those stop at Z, so later bytes are numbered. */
export const matchPlace = (m: Pick<M22Match, 'byte' | 'mask' | 'kind'>) => `byte ${BYTE_LETTERS[m.byte] ?? m.byte + 1}${m.kind === 'bit' ? ` · bit ${Math.log2(m.mask)}` : ''}`;
const KIND: Record<M22Match['kind'], string> = { bit: 'one bit', bits: 'several bits', level: 'level' };

export type ScanReport = { pedal: PedalKind; at: number; adapter: string; build: string; demo: boolean; results: ModuleResult[]; hits: ScanHit[] };

const MODULE_NAMES: Record<string, string> = { '740': 'ABS', '743': 'Meter', '745': 'BCM', '7E0': 'ECM', '7E1': 'TCM' };
export const moduleName = (header: string) => (MODULE_NAMES[header] ? `${MODULE_NAMES[header]} ${header}` : header);

/** The whole result as short plain text for pasting into a chat. No location, no VIN. */
export function reportText(r: ScanReport): string {
  const nm = PASS_NAMES[r.pedal];
  const L = [`ZLink ${r.pedal === 'park' ? 'parking brake' : r.pedal} scan${r.demo ? ' (DEMO, made-up data)' : ''} · ${new Date(r.at).toISOString().slice(0, 16)}Z · ${r.build} · ${r.adapter || 'adapter unknown'}`, 'Read-only Mode 22. Hex, first reading of each pass.'];
  for (const m of r.results) {
    const v = verdict(m);
    L.push('', `## ${moduleName(m.header)} · ${didHex(m.start)}-${didHex(m.end)}${m.answerId != null ? ` · answers on ${hx(m.answerId, 3)}` : ''}${m.stopped ? ' · STOPPED EARLY' : ''}`);
    L.push(v === 'silent' ? `SILENT: no reply to ${m.asked} requests${m.unclear ? ` (${m.unclear} unclear)` : ''}` : `ANSWERED: ${m.asked} asked, ${m.readable} readable${Object.keys(m.refused).length ? `, refused ${refusedText(m.refused)}` : ''}${m.silent ? `, ${m.silent} no reply` : ''}${m.unclear ? `, ${m.unclear} unclear` : ''}`);
    const hits = r.hits.filter(inTarget(m));
    if (m.test) {
      const { matches } = diffPasses(hits);
      L.push(`TEST: ${matches.length} followed the ${r.pedal === 'park' ? 'lever' : 'pedal'}, ${m.test.background} changed by themselves`);
      matches.forEach((x, i) => {
        const h = hits.find((y) => y.did === x.did)!;
        const n = Math.max(width(h), x.byte + 1);
        const mask = Array.from({ length: n }, (_, k) => (k === x.byte ? x.mask : 0));
        L.push(`${i + 1}. ${m.header}:${didHex(x.did)} ${matchPlace(x)} (${KIND[x.kind]}${x.at ? `, ${x.at === 'half' ? 'UPPER' : 'LOWER'}` : ''}${x.noisy ? ', noisy byte' : ''}) | ${nm.up} ${bytesHex(h.up[0])}${h.half.length ? ` | half ${bytesHex(h.half[0])}` : ''} | ${nm.down} ${bytesHex(h.down[0])} | ${nm.up} ${bytesHex(h.again[0])} | mask ${bytesHex(mask)}`);
      });
    } else if (hits.length) L.push('TEST: not done');
    if (hits.length) L.push('ALL READABLE (' + nm.up + '): ' + hits.map((h) => `${didHex(h.did)}=${h.up[0].map((x) => hx(x)).join('')}`).join(' '));
  }
  return L.join('\n');
}
