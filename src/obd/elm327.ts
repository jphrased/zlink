import { Transport } from './transport';
import { PIDS, PID_BY_NUM, PidDef, hex2 } from './pids';

/**
 * Talks the ELM327 text protocol (also spoken by OBDLink/STN and Vgate adapters).
 * One command in flight at a time; each reply ends with the '>' prompt.
 */
export class Elm327 {
  private buf = '';
  private pending: { resolve: (s: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  supported = new Set<number>();
  protocol = '';
  isStn = false;
  /** what the chip calls itself: STI on STN chips (OBDLink LX/MX+/CX: "STN1155 v4.x"), ATI on ELM327 clones ("ELM327 v1.5") */
  chip = '';
  /** How many PIDs to ask for in one request (CAN allows up to 6). 1 = no batching. */
  batch = 1;
  isCan = false;

  /** Drive black box: every command with its raw reply (null + timedOut on a timeout). Set by the engine. */
  static tap: ((cmd: string, reply: string | null, timedOut: boolean) => void) | null = null;

  constructor(private t: Transport) {
    t.onData((chunk) => {
      this.buf += chunk;
      const i = this.buf.indexOf('>');
      if (i >= 0 && this.pending) {
        const reply = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        const p = this.pending;
        this.pending = null;
        clearTimeout(p.timer);
        p.resolve(reply);
      }
    });
  }

  /** Send a command and get the cleaned reply (no prompt, no echo, no whitespace noise). */
  send(cmd: string, timeoutMs = 2000): Promise<string> {
    const run = () =>
      new Promise<string>((resolve, reject) => {
        this.buf = '';
        const timer = setTimeout(() => {
          this.pending = null;
          try { Elm327.tap?.(cmd, null, true); } catch {}
          reject(new Error(`Timeout on ${cmd}`));
        }, timeoutMs);
        this.pending = { resolve, reject, timer };
        this.t.write(cmd + '\r').catch((e) => { clearTimeout(timer); this.pending = null; try { Elm327.tap?.(cmd, `WRITE ERROR ${e?.message ?? e}`, false); } catch {} reject(e); });
      }).then((r) => {
        try { Elm327.tap?.(cmd, r, false); } catch {}
        return r;
      }).then((r) =>
        r
          .replace(/\r/g, '\n')
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l && l !== cmd && !/^SEARCHING/.test(l))
          .join('\n'),
      );
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async init(): Promise<void> {
    await this.send('ATZ', 4000).catch(() => '');
    // STN chips (OBDLink MX+/CX/LX/EX) answer STI; plain ELM clones answer '?'
    const sti = await this.send('STI').catch(() => '?');
    this.isStn = /STN/i.test(sti);
    this.chip = this.isStn ? sti.split('\n')[0].trim() : (await this.send('ATI').catch(() => '')).split('\n')[0].trim();
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATSP0']) await this.send(c);
    // First real request triggers protocol auto-detect, which can take a few seconds.
    await this.send('0100', 10000);
    this.protocol = await this.send('ATDPN');
    // On CAN (protocols 6-9) address the engine ECU directly so other modules don't answer.
    this.isCan = /^A?[6-9]/.test(this.protocol);
    if (this.isCan) await this.send('ATSH7E0');
    await this.discover();
    await this.probeBatching();
  }

  /** Read the "which PIDs do you support" bitmaps: 0100, 0120, 0140 ... */
  /**
   * Fast re-init after a Bluetooth dropout: skip protocol search and PID
   * discovery and reuse what the previous session learned.
   */
  async resume(prev: Elm327): Promise<void> {
    await this.send('ATWS', 1500).catch(() => '');
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1']) await this.send(c, 800);
    const proto = prev.protocol.replace(/^A/, '');
    if (proto) await this.send(`ATSP${proto}`, 800);
    this.protocol = prev.protocol; this.isStn = prev.isStn; this.chip = prev.chip; this.isCan = prev.isCan; this.batch = prev.batch;
    this.supported = new Set(prev.supported);
    if (this.isCan) await this.send('ATSH7E0', 800);
  }

  private async discover() {
    this.supported.clear();
    for (let base = 0; base <= 0xa0; base += 0x20) {
      const bytes = await this.query(base).catch(() => null);
      if (!bytes || bytes.length < 4) break;
      for (let i = 0; i < 32; i++) {
        if (bytes[i >> 3] & (0x80 >> (i & 7))) this.supported.add(base + i + 1);
      }
      if (!this.supported.has(base + 0x20)) break;
    }
  }

  /** Check whether the car + adapter answer several PIDs per request (big speed-up). */
  private async probeBatching() {
    this.batch = 1;
    if (!this.isCan) return;
    const test = [0x0c, 0x0d, 0x11].filter((p) => this.supported.has(p));
    if (test.length < 2) return;
    const r = await this.send('01' + test.map(hex2).join('')).catch(() => '');
    if (test.every((p) => parseMulti(r).has(p))) this.batch = 6;
  }

  /** Read several PIDs, batched when possible. Returns decoded values by key. */
  async readMany(defs: PidDef[]): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (let i = 0; i < defs.length; i += this.batch) {
      const group = defs.slice(i, i + this.batch);
      const r = await this.send('01' + group.map((d) => hex2(d.pid)).join(''));
      const m = parseMulti(r);
      for (const d of group) {
        const b = m.get(d.pid);
        if (b && b.length >= d.bytes) { out[d.key] = d.decode(b); if (d.extra) Object.assign(out, d.extra(b)); }
      }
    }
    return out;
  }

  /**
   * Mode 22 (manufacturer "enhanced") read: returns the data bytes after 62 DID,
   * or null if the module refuses. `header` picks the module (7E0 engine, 7E1 transmission...).
   */
  async query22(did: number, header = '7E0'): Promise<number[] | null> {
    if (!this.isCan) return null;
    if (header !== this.header) {
      await this.send('ATSH' + header);
      this.header = header;
    }
    const b = replyBytes((await this.send('22' + did.toString(16).toUpperCase().padStart(4, '0'), 1000)).toUpperCase());
    const hi = did >> 8, lo = did & 255;
    const i = b.findIndex((x, k) => x === 0x62 && b[k + 1] === hi && b[k + 2] === lo);
    return i < 0 ? null : b.slice(i + 3);
  }
  private header = '7E0';

  /** Make sure later Mode 01 requests go to the engine ECU again. */
  async engineHeader() {
    if (this.isCan && this.header !== '7E0') {
      await this.send('ATSH7E0');
      this.header = '7E0';
    }
  }

  /** Raw data bytes of a Mode 01 reply, or null for NO DATA. */
  async query(pid: number): Promise<number[] | null> {
    const reply = await this.send('01' + hex2(pid));
    return parseMode01(reply, pid);
  }

  supportedDefs(): PidDef[] {
    return PIDS.filter((p) => this.supported.has(p.pid));
  }

  async read(def: PidDef): Promise<number | null> {
    const b = await this.query(def.pid);
    if (!b || b.length < def.bytes) return null;
    return def.decode(b);
  }

  /** One PID with any extra values packed in the same reply ({} when it didn't answer). */
  async readAll(def: PidDef): Promise<Record<string, number>> {
    const b = await this.query(def.pid);
    if (!b || b.length < def.bytes) return {};
    return { [def.key]: def.decode(b), ...(def.extra ? def.extra(b) : {}) };
  }

  async readDtcs(): Promise<string[]> { return this.readCodes('03'); }

  /** Mode 03 stored, 07 pending (this or last drive cycle), 0A permanent codes. */
  async readCodes(mode: '03' | '07' | '0A'): Promise<string[]> { return (await this.scanCodes(mode)) ?? []; }
  /** Same, but null when the car didn't answer: "no reply" is not "no codes". */
  async scanCodes(mode: '03' | '07' | '0A', timeoutMs = 4000): Promise<string[] | null> { return parseDtcs(await this.send(mode, timeoutMs), mode); }

  /**
   * Mode 02 freeze frame 0: the snapshot the ECU stored when a code set.
   * Returns the trigger code and a few key readings, or null if no frame is stored.
   */
  async readFreezeFrame(): Promise<FreezeFrame | null> {
    const ask = async (pid: number) => {
      const r = (await this.send('02' + hex2(pid) + '00', 2000).catch(() => '')).replace(/\s/g, '').toUpperCase();
      const m = r.match(new RegExp('42' + hex2(pid) + '00([0-9A-F]+)'));
      if (!m) return null;
      const b: number[] = [];
      for (let i = 0; i + 2 <= m[1].length; i += 2) b.push(parseInt(m[1].slice(i, i + 2), 16));
      return b;
    };
    const dtc = await ask(0x02);
    if (!dtc || dtc.length < 2 || (dtc[0] === 0 && dtc[1] === 0)) return null;
    const v = (dtc[0] << 8) | dtc[1];
    const code = 'PCBU'[v >> 14] + ((v >> 12) & 3) + (v & 0xfff).toString(16).toUpperCase().padStart(3, '0');
    const ff: FreezeFrame = { code, at: Date.now() };
    const one = async (pid: number, f: (b: number[]) => number) => { const b = await ask(pid); return b && b.length ? Math.round(f(b) * 10) / 10 : null; };
    ff.rpm = await one(0x0c, (b) => (b[0] * 256 + (b[1] ?? 0)) / 4);
    ff.speedKmh = await one(0x0d, (b) => b[0]);
    ff.coolantC = await one(0x05, (b) => b[0] - 40);
    ff.loadPct = await one(0x04, (b) => (b[0] * 100) / 255);
    ff.throttlePct = await one(0x11, (b) => (b[0] * 100) / 255);
    ff.mapKpa = await one(0x0b, (b) => b[0]);
    ff.iatC = await one(0x0f, (b) => b[0] - 40);
    ff.stftPct = await one(0x06, (b) => (b[0] - 128) * 100 / 128);
    ff.ltftPct = await one(0x07, (b) => (b[0] - 128) * 100 / 128);
    return ff;
  }

  /** Battery voltage at the OBD port (pin 16), measured by the adapter itself: works with the engine off. */
  async readVoltage(): Promise<number | null> {
    try { const r = await this.send('ATRV', 1500); const m = r.match(/(\d+(?:\.\d+)?)\s*V?/i); return m ? parseFloat(m[1]) : null; } catch { return null; }
  }

  close() {
    return this.t.close();
  }
}

export type FreezeFrame = {
  code: string; at: number;
  rpm?: number | null; speedKmh?: number | null; coolantC?: number | null; loadPct?: number | null; throttlePct?: number | null;
  mapKpa?: number | null; iatC?: number | null; stftPct?: number | null; ltftPct?: number | null;
};

export function parseMode01(reply: string, pid: number): number[] | null {
  const all = parseMulti(reply);
  return all.get(pid) ?? null;
}

/** Flatten an ELM/STN reply (single or multi-frame ISO-TP, headers off) into data bytes. */
export function replyBytes(reply: string): number[] {
  if (/NO DATA|ERROR|UNABLE|STOPPED|\?/.test(reply)) return [];
  const lines = reply.split('\n').map((l) => l.trim()).filter(Boolean);
  const multi = lines.some((l) => /^[0-9A-F]:/i.test(l));
  let hex = '';
  let total = -1;
  for (const l of lines) {
    if (multi && /^[0-9A-F]{3}$/i.test(l)) { total = parseInt(l, 16); continue; } // ISO-TP total length
    hex += l.replace(/^[0-9A-F]:/i, '').replace(/[^0-9A-F]/gi, '');
  }
  const out: number[] = [];
  for (let j = 0; j + 2 <= hex.length; j += 2) out.push(parseInt(hex.slice(j, j + 2), 16));
  return total > 0 ? out.slice(0, total) : out; // drop frame padding
}

/** Trouble codes in a Mode 03 / 07 / 0A reply; [] = answered with none, null = not answered. */
export function parseDtcs(reply: string, mode: '03' | '07' | '0A'): string[] | null {
  const up = reply.toUpperCase(), resp = 0x40 + parseInt(mode, 16);
  // several ECUs may answer: single frames come one per line, a long (multi-frame) reply as numbered lines
  const lines = up.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  const replies = lines.some((l) => /^[0-9A-F]:/.test(l)) ? [replyBytes(up.replace(/\r/g, '\n'))] : lines.map((l) => replyBytes(l));
  const out = new Set<string>();
  let answered = false;
  for (const r of replies) {
    if (r[0] !== resp) continue;
    answered = true;
    const b = r.length % 2 === 0 ? r.slice(2) : r.slice(1); // CAN replies carry a count byte after the service byte
    for (let i = 0; i + 2 <= b.length; i += 2) {
      const v = (b[i] << 8) | b[i + 1];
      if (v) out.add('PCBU'[v >> 14] + ((v >> 12) & 3) + (v & 0xfff).toString(16).toUpperCase().padStart(3, '0'));
    }
  }
  return answered ? [...out] : null;
}

/** Parse a Mode 01 reply that may hold several PIDs ("41 0C 1A F8 0D 3C 11 40"). */
export function parseMulti(reply: string): Map<number, number[]> {
  const b = replyBytes(reply.toUpperCase());
  const out = new Map<number, number[]>();
  let i = b.indexOf(0x41);
  if (i < 0) return out;
  i++;
  while (i < b.length) {
    const pid = b[i];
    const isBitmap = pid % 0x20 === 0;
    const len = isBitmap ? 4 : PID_BY_NUM.get(pid)?.bytes;
    if (len == null || i + 1 + len > b.length) break;
    out.set(pid, b.slice(i + 1, i + 1 + len));
    i += 1 + len;
    if (b[i] === 0x41) i++; // some adapters repeat the service byte per frame
  }
  return out;
}

export { PID_BY_NUM };
