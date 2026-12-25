/** The adapter drops out mid-drive: keep trying, and only after a good while on a moving car let the phone take over. */
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { DropWatch, PHONE_TAKEOVER_MS } from '../src/telemetry/sessionGuard';

const mockLink = { up: false, closed: 0, opened: 0, hang: false };
jest.mock('react-native-ble-plx', () => ({ BleManager: class {} }));
jest.mock('react-native-bluetooth-classic', () => ({}));
jest.mock('../src/obd/classic', () => ({
  connectClassic: () => {
    if (mockLink.hang) return new Promise(() => undefined);
    if (!mockLink.up) return Promise.reject(new Error('no answer'));
    mockLink.opened++;
    return Promise.resolve({ name: 'fake', onData: () => undefined, write: async () => undefined, close: async () => { mockLink.closed++; } });
  },
}));

describe('is the car still being driven?', () => {
  const feed = (w: DropWatch, from: number, to: number, kmh: number, acc = 5) => { for (let t = from; t <= to; t += 1000) w.fix(t, kmh, acc); };
  test('a moving car: only after 30 s', () => {
    const w = new DropWatch(0); feed(w, 0, 29_000, 60);
    expect(w.takeOver(29_000)).toBe(false);
    feed(w, 30_000, 31_000, 60);
    expect(w.takeOver(PHONE_TAKEOVER_MS + 1000)).toBe(true);
  });
  test('parking, walking away, or one bad GPS jump is not driving', () => {
    const roll = new DropWatch(0); feed(roll, 0, 8000, 40); feed(roll, 9000, 90_000, 5);
    expect([roll.driven, roll.takeOver(60_000)]).toEqual([false, false]);
    const jump = new DropWatch(0); jump.fix(40_000, 90, 5); feed(jump, 41_000, 60_000, 80, 200);
    expect(jump.driven).toBe(false);
  });
  test('a red light: not at once, but it still counts as a drive', () => {
    const w = new DropWatch(0); feed(w, 0, 20_000, 50); feed(w, 21_000, 80_000, 0);
    expect([w.takeOver(40_000), w.driven]).toEqual([false, true]);
  });
});

describe('the live engine', () => {
  let e: any, speed = 60, gps: ReturnType<typeof setInterval>, ended: string[];
  const run = async (s: number) => { for (let i = 0; i < s; i++) await jest.advanceTimersByTimeAsync(1000); };
  beforeEach(async () => {
    jest.useFakeTimers({ now: 1_798_000_000_000 });
    Object.assign(mockLink, { up: false, closed: 0, opened: 0, hang: false }); speed = 60; ended = [];
    e = require('../src/telemetry/engine').engine;
    e.startTrip = async () => undefined; e.startBaro = async () => undefined; e.scanCodesQuietly = async () => undefined;
    e.stopTrip = async (_m: boolean, why: string) => { ended.push(why); e.set({ recording: false }); };
    e.kind = { classic: 'x' }; e.running = true; e.elm = { close: async () => undefined };
    e.values = { rpm: 3000, speed: 60, coolant: 95, map: 120 };
    e.set({ status: 'live', source: 'MX+', recording: true, dropouts: 0 });
    gps = setInterval(() => { e.imu.lastAt = Date.now(); e.onFix({ lat: 1, lon: 1, alt: 5, heading: 0, speed, t: Date.now(), acc: 5 }); }, 1000);
  });
  afterEach(async () => { clearInterval(gps); await e.disconnect(); jest.useRealTimers(); });

  test('moving: the phone takes over the same trip, without frozen car readings', async () => {
    let out: unknown; void e.reconnect().then((r: unknown) => { out = r; });
    await run(25); expect([out, e.connectKind]).toEqual([undefined, { classic: 'x' }]);
    await run(15); expect([out, e.connectKind, e.state.recording, ended]).toEqual(['phone', 'phone', true, []]);
    expect(e.state.sample).toMatchObject({ speed: 60, rpm: 0, gear: null });
    expect(e.state.sample.v).toMatchObject({ spdGps: 1, spd: 60 });
    expect(e.state.sample.v.coolant).toBeUndefined();
  });

  test('Bluetooth hanging does not stop the takeover', async () => {
    mockLink.hang = true;
    let out: unknown; void e.reconnect().then((r: unknown) => { out = r; });
    await run(60); expect(out).toBe('phone');
  });

  test('parked: no takeover, the drive ends as before', async () => {
    speed = 0; let out: unknown; void e.reconnect().then((r: unknown) => { out = r; });
    await run(100); expect([out, e.connectKind]).toEqual([false, { classic: 'x' }]);
  });

  test('taken over, then parked for 5 minutes: everything closes', async () => {
    void e.reconnect(); await run(40); expect(e.connectKind).toBe('phone');
    speed = 0; await run(290); expect(ended).toEqual([]);
    await run(20); expect(ended[0]).toBe('park_timeout');
    expect([e.running, e.takeover, e.state.status]).toEqual([false, null, 'idle']);
  });

  test('the adapter answers but the car does not: the link is closed again and the phone goes on', async () => {
    void e.reconnect(); await run(40);
    mockLink.up = true; await run(120);
    expect(e.connectKind).toBe('phone');
    expect(mockLink.opened).toBeGreaterThan(1);
    expect(mockLink.opened - mockLink.closed).toBeLessThanOrEqual(1);
  });

  test('the adapter comes back: full readings again, same trip', async () => {
    const { Elm327 } = require('../src/obd/elm327');
    const init = jest.spyOn(Elm327.prototype, 'init').mockResolvedValue(undefined as never), defs = jest.spyOn(Elm327.prototype, 'supportedDefs').mockReturnValue([{ key: 'rpm', pid: 12, rate: 'fast' }] as never);
    e.loop = async () => undefined;
    void e.reconnect(); await run(40); mockLink.up = true; await run(25);
    expect([e.connectKind, e.takeover, e.phoneTimer, e.state.recording, e.state.dropouts, ended]).toEqual([{ classic: 'x' }, null, null, true, 1, []]);
    expect(e.values.speed).toBeUndefined();
    init.mockRestore(); defs.mockRestore();
  });

  test('Disconnect during the takeover stops the search', async () => {
    void e.reconnect(); await run(40); await e.disconnect();
    mockLink.up = true; await run(60);
    expect([mockLink.opened, e.running]).toEqual([0, false]);
  });
});
