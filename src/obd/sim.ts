import { Transport } from './transport';
import { SimModel } from '../telemetry/simModel';
import { hex2 } from './pids';

/** A fake ELM327 that answers from SimModel, so the real parsing code runs in demo mode. */
export function simTransport(model: SimModel): Transport {
  let cb: (s: string) => void = () => {};
  const u8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const u16 = (v: number) => { const x = Math.max(0, Math.min(65535, Math.round(v))); return [x >> 8, x & 255]; };
  const answers: Record<number, () => number[]> = {
    0x04: () => [u8((model.st.load * 255) / 100)],
    0x05: () => [u8(model.st.coolant + 40)],
    0x0b: () => [u8(model.st.map)],
    0x0c: () => u16(model.st.rpm * 4),
    0x0d: () => [u8(model.st.speed)],
    0x0e: () => [u8((model.st.timing + 64) * 2)],
    0x0f: () => [u8(model.st.iat + 40)],
    0x10: () => u16(model.st.maf * 100),
    0x11: () => [u8((model.st.throttle * 255) / 100)],
    0x1f: () => u16(model.st.runTime),
    0x2f: () => [u8((model.st.fuel * 255) / 100)],
    0x33: () => [u8(model.st.baro)],
    0x42: () => u16(model.st.voltage * 1000),
    0x46: () => [u8(model.st.ambient + 40)],
    0x49: () => [u8((model.st.throttle * 255) / 100)],
    0x5c: () => [u8(model.st.oil + 40)],
  };
  const supported = Object.keys(answers).map(Number);
  const bitmap = (base: number) => {
    const b = [0, 0, 0, 0];
    for (const p of supported) if (p > base && p <= base + 32) { const i = p - base - 1; b[i >> 3] |= 0x80 >> (i & 7); }
    if (base === 0) b[3] |= 1; // 0x20 supported -> keep going
    if (base === 0x20) b[3] |= 1;
    return b;
  };
  const reply = (cmd: string): string => {
    cmd = cmd.trim().toUpperCase();
    if (cmd === 'ATZ') return 'ELM327 v1.5 (ZLink simulator)';
    if (cmd === 'ATDPN') return 'A6';
    if (cmd.startsWith('AT')) return 'OK';
    if (cmd === '03') return '43 00';
    const m = cmd.match(/^01([0-9A-F]{2})$/);
    if (!m) return '?';
    const pid = parseInt(m[1], 16);
    let data: number[] | null = null;
    if (pid % 0x20 === 0 && pid <= 0x40) data = bitmap(pid);
    else if (answers[pid]) data = answers[pid]();
    return data ? ['41', hex2(pid), ...data.map(hex2)].join('') : 'NO DATA';
  };
  return {
    name: 'Simulator',
    async write(text) {
      const out = reply(text.replace(/\r/g, ''));
      setTimeout(() => cb(out + '\r\r>'), 8 + Math.random() * 10);
    },
    onData(c) { cb = c; },
    async close() {},
  };
}
