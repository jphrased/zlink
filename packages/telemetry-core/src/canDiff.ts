/**
 * CAN Diff Finder: compares passive bus snapshots taken with the clutch pedal up, half way and on the floor, and ranks
 * the bits that changed. Pure (no Bluetooth); the listening is Elm327.monitor / captureBus.
 *
 * Judged per BIT, not per byte: a switch often shares a byte with a counter, so a noisy neighbour lowers the rank
 * instead of hiding the switch. A bit counts only when it held still through each whole snapshot.
 *
 * Hints come from one owner's 2010 370Z notes (github.com/Knio/carhack, Cars/Nissan.markdown). The RZ34 is a different
 * car: a hint only breaks ties and is labelled as such, it never counts as proof.
 */
export type CanFrame = { id: number; bytes: number[]; t: number };
export type CanHint = { id: number; byte: number; mask: number; text: string };
export const Z_HINTS: CanHint[] = [
  { id: 0x216, byte: 0, mask: 0x08, text: '370Z clutch bit (100 → 108)' },
  { id: 0x351, byte: 7, mask: 0x04, text: '370Z clutch bit (2 → 6)' },
];
/** 370Z 6MT gear position frame: moves with the shifter, so it isn't the pedal */
const GEAR_ID = 0x421;

/** One adapter line with headers on, spaces off ("2166C0000…" / 29-bit "18DAF110…"). null for anything else. */
export function parseCanLine(line: string, ext = false): { id: number; bytes: number[] } | null {
  const s = line.replace(/\s/g, '').toUpperCase(), h = ext ? 8 : 3;
  if (!/^[0-9A-F]+$/.test(s) || s.length < h + 2 || s.length > h + 16 || (s.length - h) % 2) return null;
  const bytes: number[] = [];
  for (let i = h; i < s.length; i += 2) bytes.push(parseInt(s.slice(i, i + 2), 16));
  return { id: parseInt(s.slice(0, h), 16), bytes };
}

type ByteStat = { first: number; varied: number; last: number };
type IdStat = { n: number; bytes: ByteStat[] };
/** What each byte of each repeating frame did during one snapshot. */
export class CanSnapshot {
  readonly ids = new Map<number, IdStat>();
  frames = 0;
  add(f: { id: number; bytes: number[] }) {
    this.frames++;
    let s = this.ids.get(f.id);
    if (!s) this.ids.set(f.id, (s = { n: 0, bytes: [] }));
    s.n++;
    f.bytes.forEach((b, i) => {
      const x = s.bytes[i];
      if (!x) s.bytes[i] = { first: b, varied: 0, last: b };
      else { x.varied |= x.first ^ b; x.last = b; }
    });
  }
}
/** a frame seen fewer times than this isn't "repeating" */
export const MIN_FRAMES = 3;

export type CanCandidate = {
  id: number; byte: number;
  /** the bit to read (lowest changed bit when several moved together) */
  mask: number;
  /** all bits that changed in this byte */
  flips: number;
  /** byte value with the pedal up / down */
  up: number; down: number;
  /** half: moved already at half press (upper switch) · floor: only at the floor (lower switch) · null: no half snapshot */
  at: 'half' | 'floor' | null;
  /** other bits in the byte kept changing (counter, checksum, live value) */
  noisy: boolean;
  hint: string | null;
};

const bits = (m: number) => { let n = 0; for (let x = m; x; x &= x - 1) n++; return n; };

/**
 * Bits steady at one value with the pedal up and steady at the other on the floor. `half` splits upper from lower
 * switch; `again` (pedal back up) drops anything that didn't return, such as slow counters and temperatures.
 */
export function diffSnapshots(up: CanSnapshot, floor: CanSnapshot, half?: CanSnapshot | null, again?: CanSnapshot | null): CanCandidate[] {
  const out: CanCandidate[] = [];
  for (const [id, u] of up.ids) {
    const f = floor.ids.get(id);
    if (!f || u.n < MIN_FRAMES || f.n < MIN_FRAMES) continue;
    u.bytes.forEach((ub, byte) => {
      const fb = f.bytes[byte];
      if (!fb) return;
      let flips = (ub.first ^ fb.first) & ~ub.varied & ~fb.varied & 0xff;
      const a = again?.ids.get(id)?.bytes[byte];
      // back up: the whole byte must be where it started, else it was a slow counter or a live value passing by
      if (a && (a.first ^ ub.first) & ~a.varied & ~ub.varied) return;
      if (a) flips &= ~a.varied;
      if (!flips) return;
      const h = half?.ids.get(id)?.bytes[byte];
      // bits that moved at different depths are different switches: report them separately
      const atHalf = h ? flips & (h.first ^ ub.first) & ~h.varied : 0;
      const groups: [number, CanCandidate['at']][] = h ? [[atHalf, 'half'], [flips & ~atHalf, 'floor']] : [[flips, null]];
      for (const [g, at] of groups) {
        if (!g) continue;
        const hint = Z_HINTS.find((z) => z.id === id && z.byte === byte && g & z.mask);
        out.push({ id, byte, mask: hint && bits(g) > 1 ? hint.mask : g & -g, flips: g, up: ub.first, down: fb.first, at, noisy: ((ub.varied | fb.varied) & 0xff) !== 0, hint: hint?.text ?? (id === GEAR_ID ? '370Z gear position frame: probably not the pedal' : null) });
      }
    });
  }
  // how many bytes of the same frame moved: a switch moves one, a live value or checksum drags others along
  const crowd = new Map<number, number>();
  for (const c of out) crowd.set(c.id, (crowd.get(c.id) ?? 0) + 1);
  const score = (c: CanCandidate) => (bits(c.flips) === 1 ? 0 : 100 + bits(c.flips) * 10) + (c.noisy ? 20 : 0) + (c.id === GEAR_ID ? 50 : 0)
    + Math.min(10, crowd.get(c.id)! - 1) - (Z_HINTS.some((z) => z.id === c.id && z.byte === c.byte && c.flips & z.mask) ? 15 : 0)
    - (c.at === 'half' ? 18 : 0); // the upper switch moves first, so it times a shift best
  return out.sort((a, b) => score(a) - score(b) || a.id - b.id || a.byte - b.byte);
}
export const isSingleBit = (c: CanCandidate) => bits(c.flips) === 1;

const hx = (n: number, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');
export const canIdHex = (id: number) => hx(id, id > 0x7ff ? 8 : 3);
export const candidateName = (c: Pick<CanCandidate, 'id' | 'byte' | 'mask'>) => `0x${canIdHex(c.id)} · byte ${'ABCDEFGH'[c.byte]} · bit ${Math.log2(c.mask)}`;
/** e.g. "0x64 → 0x6C (100 → 108)" */
export const candidateChange = (c: CanCandidate) => `0x${hx(c.up)} → 0x${hx(c.down)} (${c.up} → ${c.down})`;

/** Letters for reply bytes in formulas. CAN frames use the first eight; a meter's Mode 22 answer can be longer. */
export const BYTE_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** Custom-channel formula on the frame's bytes: 1 = pressed, whichever way round the switch is wired. */
export function candidateFormula(c: Pick<CanCandidate, 'byte' | 'mask' | 'down'>): string {
  const bit = `((${BYTE_LETTERS[c.byte]}>>${Math.log2(c.mask)})&1)`;
  return c.down & c.mask ? bit : `1-${bit}`;
}
