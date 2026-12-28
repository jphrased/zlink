import { Transport } from './transport';
import { PIDS, PID_BY_NUM, PidDef, hex2 } from './pids';
import { oneFrame, Periodic } from './priority';
import { CanFrame, canIdHex, CanSnapshot, parseCanLine } from '../../packages/telemetry-core/src/canDiff';

/** How a passive listen ended. silent = the adapter listened but no frame came (nothing broadcast at this port). */
export type MonitorEnd = 'ok' | 'silent' | 'full' | 'unsupported';
/** One Mode 22 read: data · refused (the computer said no, `code` = its reason) · silent (NO DATA) · unclear (damaged or mixed up) */
export type Read22 = { kind: 'data'; bytes: number[] } | { kind: 'refused'; code: string } | { kind: 'silent' } | { kind: 'unclear' };
/** Nissan's own computers, as opposed to the standard 7E0-7E7 ones */
export const NISSAN = /^7[0-6]/;
const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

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
      if (this.onLine) {
        // listening: hand over whole lines as they come, keep the unfinished one
        const parts = this.buf.split(/[\r\n]+/);
        this.buf = parts.pop() ?? '';
        for (const l of parts) this.onLine(l.trim());
      }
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

  private onLine: ((line: string) => void) | null = null;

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
      Object.assign(out, decodeReply(await this.send('01' + group.map((d) => hex2(d.pid)).join('')), group));
    }
    return out;
  }

  /** null = not tried yet. Does the adapter take the "return after 1 reply" digit (ELM327 datasheet, "01 05 1")? */
  private countOk: boolean | null = null;
  /**
   * One priority request. When the reply fits one CAN frame the adapter is told to expect exactly one, so it answers at
   * once instead of waiting to see if more comes. Falls back for good if the adapter doesn't take the extra digit.
   */
  async readFast(group: PidDef[]): Promise<Record<string, number>> {
    const cmd = '01' + group.map((d) => hex2(d.pid)).join('');
    if (this.isCan && this.countOk !== false && oneFrame(group)) {
      const r = await this.send(cmd + '1');
      const out = decodeReply(r, group);
      if (Object.keys(out).length) { this.countOk = true; return out; }
      if (this.countOk) return out; // it worked before: this is a real NO DATA
      const plain = decodeReply(await this.send(cmd), group);
      if (Object.keys(plain).length) this.countOk = false;
      return plain;
    }
    return decodeReply(await this.send(cmd), group);
  }

  // ---------------------------------------------------------------- passive listening

  /** 29-bit IDs on this protocol? (7 and 9) */
  private get ext() { return /[79]$/.test(this.protocol); }

  /**
   * Listen without sending anything to the car, until `done` says so. The adapter can't answer requests meanwhile, and
   * anything else queued waits. `cmd`: ATMA (every ELM327) or STM (STN chips, uses their own filters).
   */
  private listen(cmd: 'ATMA' | 'STM', done: () => boolean, onFrame: (f: CanFrame) => void): Promise<MonitorEnd> {
    const run = async (): Promise<MonitorEnd> => {
      let n = 0, end: MonitorEnd | null = null, over = false;
      this.buf = '';
      const prompt = new Promise<void>((resolve, reject) => {
        this.pending = { resolve: () => { over = true; resolve(); }, reject, timer: setTimeout(() => undefined, 0) };
      });
      this.onLine = (l) => {
        const f = parseCanLine(l, this.ext);
        if (f) { n++; onFrame({ ...f, t: Date.now() }); } else if (/BUFFER FULL/.test(l)) end = 'full'; else if (l === '?') end = 'unsupported';
      };
      try {
        await this.t.write(cmd + '\r');
        while (!over && !done()) await sleep(15);
        // any character stops it. A space, not a return: if it just stopped by itself, a return would repeat the command
        if (!over) await this.t.write(' ');
        await Promise.race([prompt, sleep(1500)]);
        if (!over) throw new Error(`Timeout on ${cmd}`);
      } finally {
        this.onLine = null; this.pending = null;
      }
      const res = end ?? (n ? 'ok' : 'silent');
      try { Elm327.tap?.(cmd, `[${n} frames] ${res}`, false); } catch {}
      return res;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async rawOn() { for (const c of ['ATCAF0', 'ATH1']) await this.send(c); }
  /** back to normal requests: formatting on, headers off, filters as they were */
  private async rawOff() {
    for (const c of ['ATH0', 'ATCAF1']) await this.send(c);
    if (/\?/.test(await this.send('ATCRA'))) {
      // old clones can't clear a filter on its own: reset everything and set up again
      await this.send('ATD');
      for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', `ATSP${this.protocol.replace(/^A/, '') || '0'}`]) await this.send(c);
    }
    await this.send('ATSH' + this.header);
  }

  /**
   * One passive snapshot of the whole bus. If the adapter's buffer overflows (slow Bluetooth, busy bus) it goes over the
   * bus again in eight ID ranges, so every frame gets its turn.
   */
  async captureBus(ms: number, onProgress?: (f: number) => void): Promise<{ end: MonitorEnd; snap: CanSnapshot; sliced: boolean }> {
    const snap = new CanSnapshot();
    if (!this.isCan) return { end: 'unsupported', snap, sliced: false };
    let sliced = false, end: MonitorEnd = 'silent';
    try {
      await this.rawOn();
      const t0 = Date.now(), left = () => t0 + ms - Date.now();
      for (let full = 0; left() > 0;) {
        end = await this.listen('ATMA', () => { onProgress?.(Math.min(1, 1 - left() / ms)); return left() <= 0; }, (f) => snap.add(f));
        if (end === 'unsupported' || end === 'silent') break;
        if (end === 'full' && ++full >= 2) { sliced = true; break; }
      }
      if (sliced && !this.ext) {
        for (let k = 0; k < 8; k++) {
          await this.send(`ATCF${k}00`); await this.send('ATCM700');
          for (const until = Date.now() + ms / 4; Date.now() < until;) {
            if (await this.listen('ATMA', () => Date.now() >= until, (f) => snap.add(f)) !== 'full') break;
          }
          onProgress?.((k + 1) / 8);
        }
      }
    } finally { await this.rawOff(); }
    return { end: snap.frames ? 'ok' : end, snap, sliced };
  }

  /** Follow one frame until `done` (live OUT / IN check). */
  async watchFrame(id: number, done: () => boolean, onFrame: (f: CanFrame) => void): Promise<MonitorEnd> {
    if (!this.isCan) return 'unsupported';
    try {
      await this.rawOn();
      await this.send('ATCRA' + canIdHex(id));
      let end: MonitorEnd = 'silent', got = 0;
      while (!done()) {
        end = await this.listen('ATMA', done, (f) => { if (f.id === id) { got++; onFrame(f); } });
        if (end === 'unsupported') return end;
      }
      return got ? 'ok' : end;
    } finally { await this.rawOff(); }
  }

  /**
   * Streaming (STN chips: OBDLink LX / MX+ / CX). The adapter repeats the requests by itself (STPPMA) while it listens
   * (STM) with two filters: the engine ECU's replies and one broadcast frame. So the clutch frame arrives the moment the
   * car sends it, with rpm and gas in between. Returns false when the adapter refused any part of the setup.
   */
  async stream(id: number, periodic: Periodic[], done: () => boolean, onPids: (v: Record<string, number>) => void, onFrame: (f: CanFrame) => void): Promise<boolean> {
    if (!this.isStn || !this.isCan || this.ext) return false;
    const ok = async (c: string) => /OK/.test(await this.send(c));
    try {
      await this.rawOn();
      if (!(await ok('STFAC')) || !(await ok('STFPA 7E8,7FF')) || !(await ok(`STFPA ${canIdHex(id)},7FF`)) || !(await ok('STCMM1'))) return false;
      for (const [i, p] of periodic.entries()) {
        const r = await this.send(`STPPMA ${p.ms},7E0,${p.data}`);
        if (!/^[0-9A-F]+$/i.test(r)) { if (i === 0) return false; break; } // out of memory: the last ones (slow temps) go without
      }
      while (!done()) {
        const end = await this.listen('STM', done, (f) => {
          if (f.id === id) onFrame(f);
          else if (f.id === 0x7e8 && f.bytes[1] === 0x41 && f.bytes[0] <= 7) onPids(decodeBytes(f.bytes.slice(1, 1 + f.bytes[0])));
        });
        if (end === 'unsupported') return false;
      }
      return true;
    } finally {
      for (const c of ['STPPMC', 'STCMM0', 'STFAC', 'STFA']) await this.send(c);
      await this.rawOff();
    }
  }

  /**
   * Mode 22 (manufacturer "enhanced") read: returns the data bytes after 62 DID,
   * or null if the module refuses. `header` picks the module (7E0 engine, 7E1 transmission...).
   */
  async query22(did: number, header = '7E0'): Promise<number[] | null> {
    if (!this.isCan) return null;
    const r = await this.read22(did, header);
    return r.kind === 'data' ? r.bytes : null;
  }
  /**
   * The same read for a channel asked many times a second (the clutch switch): the adapter is told to expect one reply,
   * as in readFast. Without it, it waits out its timeout every time, which held rpm back (Dec 26: 11.1 -> 6.9 rounds a second).
   * A computer that needs more than one frame, or an adapter that refuses the digit, gets the plain request for good.
   */
  async query22Fast(did: number, header = '7E0'): Promise<number[] | null> {
    if (this.isCan && this.countOk !== false && this.fast22Miss < 3) {
      if (header !== this.header) await this.useHeader(header);
      const reply = await this.send('22' + hex4(did) + '1', 1000), r = parse22(reply, did);
      if (r.kind === 'data' && !/^\s*[0-9A-F]:/im.test(reply)) { this.fast22Miss = 0; return r.bytes; }
      const plain = await this.query22(did, header);
      if (plain) this.fast22Miss++;
      return plain;
    }
    return this.query22(did, header);
  }
  private fast22Miss = 0;
  /** Same read, but says why there is no data: the computer refused (with its reason), or nobody answered. */
  async read22(did: number, header = '7E0'): Promise<Read22> {
    if (!this.isCan) return { kind: 'silent' };
    if (header !== this.header) await this.useHeader(header);
    return parse22(await this.send('22' + hex4(did), 1000), did);
  }
  /**
   * A Nissan computer that stays silent on the usual address: listen to the whole 700-7FF range while asking it for
   * `did` and the standard part-number code. Returns the address it answered on (used from then on), or null.
   */
  async findAnswer(header: string, did: number): Promise<number | null> {
    if (!this.isCan || this.ext || !NISSAN.test(header)) return null;
    if (header !== this.header) await this.useHeader(header);
    let found: number | null = null;
    try {
      for (const c of ['ATH1', 'ATCF700', 'ATCM700']) await this.send(c);
      for (const d of [did, 0xf187]) {
        for (const l of (await this.send('22' + hex4(d), 1500).catch(() => '')).split('\n')) {
          const f = parseCanLine(l), at = f && f.bytes[0] >> 4 === 1 ? 2 : 1; // long answers carry a two-byte length
          if (f && (f.bytes[at] === 0x62 ? f.bytes[at + 1] === d >> 8 : f.bytes[at] === 0x7f && f.bytes[at + 1] === 0x22)) found ??= f.id;
        }
        if (found != null) break;
      }
    } finally {
      await this.send('ATH0');
      if (found != null) this.answerOn.set(header, found);
      await this.useHeader(header); // puts the narrow filter back
    }
    return found;
  }
  private answerOn = new Map<string, number>();
  private header = '7E0';
  /**
   * Nissan's own computers (brakes 740, meter 743…) answer 0x20 higher, where the adapter doesn't listen by default, and
   * long answers need the go-ahead sent to that computer instead of the engine's.
   */
  private async useHeader(header: string) {
    if (!/^7E/.test(this.header)) await this.nissanOff();
    await this.send('ATSH' + header);
    this.header = header;
    if (NISSAN.test(header)) {
      const rx = (this.answerOn.get(header) ?? parseInt(header, 16) + 0x20).toString(16).toUpperCase();
      for (const c of ['ATCRA' + rx, 'ATFCSH' + header, 'ATFCSD300000', 'ATFCSM1']) await this.send(c);
    }
  }
  private async nissanOff() {
    await this.send('ATFCSM0');
    if (/\?/.test(await this.send('ATCRA'))) await this.send('ATAR');
  }

  /** Make sure later Mode 01 requests go to the engine ECU again. */
  async engineHeader() {
    if (this.isCan && this.header !== '7E0') await this.useHeader('7E0');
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

export function parse22(reply: string, did: number): Read22 {
  const up = reply.toUpperCase();
  if (/^\s*NO DATA\s*$/.test(up)) return { kind: 'silent' };
  const b = replyBytes(up);
  const i = b.findIndex((x, k) => x === 0x62 && b[k + 1] === did >> 8 && b[k + 2] === (did & 255));
  if (i >= 0) return b.length > i + 3 ? { kind: 'data', bytes: b.slice(i + 3) } : { kind: 'unclear' };
  // "still working on it" (78) can come before the real answer, so the last one counts
  for (let k = b.length - 3; k >= 0; k--) if (b[k] === 0x7f && b[k + 1] === 0x22) return { kind: 'refused', code: hex2(b[k + 2]) };
  return { kind: 'unclear' };
}

function pick(m: Map<number, number[]>, defs: PidDef[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of defs) {
    const b = m.get(d.pid);
    if (b && b.length >= d.bytes) { out[d.key] = d.decode(b); if (d.extra) Object.assign(out, d.extra(b)); }
  }
  return out;
}
const decodeReply = (r: string, defs: PidDef[]) => pick(parseMulti(r), defs);
const decodeBytes = (b: number[]) => { const m = parsePids(b); return pick(m, [...m.keys()].flatMap((p) => PID_BY_NUM.get(p) ?? [])); };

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
export function parseMulti(reply: string): Map<number, number[]> { return parsePids(replyBytes(reply.toUpperCase())); }
function parsePids(b: number[]): Map<number, number[]> {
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
