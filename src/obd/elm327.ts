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
          reject(new Error(`Timeout on ${cmd}`));
        }, timeoutMs);
        this.pending = { resolve, reject, timer };
        this.t.write(cmd + '\r').catch(reject);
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
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATSP0']) await this.send(c);
    // First real request triggers protocol auto-detect, which can take a few seconds.
    await this.send('0100', 10000);
    this.protocol = await this.send('ATDPN');
    // On CAN (protocols 6-9) address the engine ECU directly so other modules don't answer.
    if (/^A?[6-9]/.test(this.protocol)) await this.send('ATSH7E0');
    await this.discover();
  }

  /** Read the "which PIDs do you support" bitmaps: 0100, 0120, 0140 ... */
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

  async readDtcs(): Promise<string[]> {
    const r = (await this.send('03', 4000)).replace(/\s/g, '');
    const out: string[] = [];
    const m = r.match(/43([0-9A-F]+)/);
    if (!m) return out;
    const hex = m[1].length % 4 === 2 ? m[1].slice(2) : m[1]; // CAN replies include a count byte
    for (let i = 0; i + 4 <= hex.length; i += 4) {
      const v = parseInt(hex.slice(i, i + 4), 16);
      if (!v) continue;
      out.push('PCBU'[v >> 14] + ((v >> 12) & 3) + (v & 0xfff).toString(16).toUpperCase().padStart(3, '0'));
    }
    return out;
  }

  close() {
    return this.t.close();
  }
}

export function parseMode01(reply: string, pid: number): number[] | null {
  if (/NO DATA|ERROR|UNABLE|STOPPED|\?/.test(reply)) return null;
  const hex = reply.replace(/[^0-9A-F]/gi, '').toUpperCase();
  const tag = '41' + hex2(pid);
  const i = hex.indexOf(tag);
  if (i < 0) return null;
  const data = hex.slice(i + 4);
  const out: number[] = [];
  for (let j = 0; j + 2 <= data.length && out.length < 8; j += 2) out.push(parseInt(data.slice(j, j + 2), 16));
  return out;
}

export { PID_BY_NUM };
