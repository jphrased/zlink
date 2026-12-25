/** Reading the brake computer (740): it answers on 760, and the adapter is put back for the engine afterwards. */
import { describe, expect, test } from '@jest/globals';
import { Elm327 } from '../src/obd/elm327';
import type { Transport } from '../src/obd/transport';

test('listens on 760 for 740, and restores the engine set-up', async () => {
  const sent: string[] = []; let cb: (s: string) => void = () => undefined;
  const t = { name: 'fake', onData: (f: (s: string) => void) => { cb = f; }, write: async (s: string) => { const c = s.trim(); sent.push(c); setTimeout(() => cb((c.startsWith('22') ? '62' + c.slice(2) + '0102' : 'OK') + '\r\r>'), 0); }, close: async () => undefined } as unknown as Transport;
  const e = new Elm327(t); e.isCan = true;
  expect(await e.query22(0x1101, '740')).toEqual([1, 2]);
  expect(await e.query22(0x1102, '740')).toEqual([1, 2]);
  await e.engineHeader();
  expect(sent).toEqual(['ATSH740', 'ATCRA760', 'ATFCSH740', 'ATFCSD300000', 'ATFCSM1', '221101', '221102', 'ATFCSM0', 'ATCRA', 'ATSH7E0']);
  sent.length = 0; await e.query22(0x1101, '7E1'); await e.engineHeader();
  expect(sent).toEqual(['ATSH7E1', '221101', 'ATSH7E0']);
});
