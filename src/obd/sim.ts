import { Transport } from './transport';
import { SimModel } from '../telemetry/simModel';
import { hex2 } from './pids';

/** Reply delay of the fake adapter (ms). Tests set it to a real adapter's timing to measure the poll loop. */
export const SIM_REPLY_MS = { min: 8, spread: 10 };

/** A fake ELM327 that answers from SimModel, so the real parsing code runs in demo mode. */
export function simTransport(model: SimModel): Transport {
  let cb: (s: string) => void = () => {};
  const u8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const u16 = (v: number) => { const x = Math.max(0, Math.min(65535, Math.round(v))); return [x >> 8, x & 255]; };
  const answers: Record<number, () => number[]> = {
    0x01: () => [0x00, 0x07, 0xe5, model.st.runTime > 600 ? 0x00 : 0x21], // readiness: no MIL; catalyst + O2 incomplete for the first 10 min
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
  // passive listening (ATMA / STM) with the filters and self-repeating requests the app uses
  let mon: ReturnType<typeof setInterval> | null = null;
  let cra: number | null = null, cf = 0, cm = 0, pass: number[] = [], rep: { ms: number; data: string; at: number }[] = [];
  const line = (id: number, b: number[]) => id.toString(16).toUpperCase().padStart(3, '0') + b.map(hex2).join('') + '\r';
  const listen = (stm: boolean) => {
    mon = setInterval(() => {
      const now = Date.now();
      let out = '';
      for (const [id, b] of model.canFrames()) {
        if (stm ? !pass.length || pass.includes(id) : (cra == null || id === cra) && (id & cm) === (cf & cm)) out += line(id, b);
      }
      if (stm) for (const p of rep) if (now - p.at >= p.ms) {
        p.at = now;
        const r = reply(p.data.slice(2, 2 + parseInt(p.data.slice(0, 2), 16) * 2)), n = r.length / 2;
        if (/^41/.test(r) && pass.includes(0x7e8)) out += line(0x7e8, [n, ...r.match(/../g)!.map((h) => parseInt(h, 16)), ...Array(7 - n).fill(0)]);
      }
      if (out) cb(out);
    }, 20);
  };
  const stopListening = () => { clearInterval(mon!); mon = null; };
  const setup = (cmd: string): string | null => {
    let m: RegExpMatchArray | null;
    if (cmd === 'ATCRA') { cra = null; cf = cm = 0; return 'OK'; }
    if ((m = cmd.match(/^ATCRA([0-9A-F]{3})$/))) { cra = parseInt(m[1], 16); return 'OK'; }
    if ((m = cmd.match(/^ATC([FM])([0-9A-F]{3})$/))) { if (m[1] === 'F') cf = parseInt(m[2], 16); else cm = parseInt(m[2], 16); return 'OK'; }
    if (cmd === 'STFAC' || cmd === 'STFA') { pass = []; return 'OK'; }
    if ((m = cmd.match(/^STFPA ([0-9A-F]{3}),7FF$/))) { pass.push(parseInt(m[1], 16)); return 'OK'; }
    if ((m = cmd.match(/^STPPMA (\d+),7E0,([0-9A-F]{16})$/))) { rep.push({ ms: +m[1], data: m[2], at: 0 }); return String(rep.length); }
    if (cmd === 'STPPMC') { rep = []; return 'OK'; }
    return null;
  };
  let header = '7E0';
  const reply = (cmd: string): string => {
    cmd = cmd.trim().toUpperCase();
    if (/^ATSH/.test(cmd)) { header = cmd.slice(4); return 'OK'; }
    const st = setup(cmd);
    if (st != null) return st;
    if (cmd === 'ATZ') return 'ELM327 v1.5 (ZLink simulator)';
    if (cmd === 'STI') return 'STN2120 r5.10.3 (simulated)';
    if (cmd.startsWith('ST')) return 'OK';
    const m22 = cmd.match(/^22([0-9A-F]{4})$/);
    if (m22) {
      // A couple of made-up enhanced DIDs so the scanner has something to find in demo mode
      const did = parseInt(m22[1], 16);
      const b = model.pedalDids(header, did);
      if (b) return `62${m22[1]}${b.map(hex2).join('')}`;
      if (!header.startsWith('7E')) return '7F2231';
      if (did === 0x1101) return '62 11 01 ' + hex2(u8(model.st.oil + 50));
      if (did === 0x1220) return '62 12 20 ' + u16(model.st.map * 10).map(hex2).join(' ');
      return '7F 22 31';
    }
    if (cmd === 'ATDPN') return 'A6';
    if (cmd === 'ATRV') return `${(model.st.rpm > 300 ? 14.2 : 12.6).toFixed(1)}V`;
    if (cmd.startsWith('AT')) return 'OK';
    if (cmd === '03') return '43 00';
    if (cmd === '07') return '47 00';
    const m = cmd.match(/^01((?:[0-9A-F]{2}){1,6})1?$/); // trailing 1 = "return after one reply"
    if (!m) return '?';
    const pids = m[1].match(/../g)!.map((h) => parseInt(h, 16));
    const parts: string[] = [];
    for (const pid of pids) {
      let data: number[] | null = null;
      if (pid % 0x20 === 0 && pid <= 0x40) data = bitmap(pid);
      else if (answers[pid]) data = answers[pid]();
      if (data) parts.push(hex2(pid) + data.map(hex2).join(''));
    }
    return parts.length ? '41' + parts.join('') : 'NO DATA';
  };
  return {
    name: 'Simulator',
    async write(text) {
      if (mon) { stopListening(); setTimeout(() => cb('STOPPED\r\r>'), SIM_REPLY_MS.min); return; }
      const c = text.trim().toUpperCase();
      if (c === 'ATMA' || c === 'STM') { listen(c === 'STM'); return; }
      const out = reply(text.replace(/\r/g, ''));
      setTimeout(() => cb(out + '\r\r>'), SIM_REPLY_MS.min + Math.random() * SIM_REPLY_MS.spread);
    },
    onData(c) { cb = c; },
    async close() { if (mon) stopListening(); },
  };
}
