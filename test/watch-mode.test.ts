/** The drive mode picked on the phone is the mode on the watch (Jay, 2026-12-25). */
import { afterEach, expect, jest, test } from '@jest/globals';
import type * as Bridge from '../src/wear/watchBridge';
import type * as Settings from '../src/telemetry/settings';

type Sent = { path: string; body: any };
function phone(savedWatchMode = 'auto') {
  jest.resetModules();
  const sent: Sent[] = [];
  let saved = savedWatchMode, reachable = true;
  let hear: (e: { path: string; json: string }) => void = () => undefined;
  const native = {
    getShiftMode: () => saved,
    setShiftMode: (m: string) => { saved = m; },
    connectedNodes: async () => (reachable ? ['Galaxy Watch'] : []),
    addListener: (_: string, fn: typeof hear) => { hear = fn; return { remove() {} }; },
    drainPending: () => [],
    sendMessage: async (path: string, json: string) => { if (!reachable) throw new Error('watch out of range'); sent.push({ path, body: JSON.parse(json) }); },
  };
  jest.doMock('expo', () => ({ requireOptionalNativeModule: (n: string) => (n === 'ZLinkWear' ? native : null), requireNativeModule: () => { throw new Error('native module in test'); } }));
  const bridge = require('../src/wear/watchBridge') as typeof Bridge;
  const st = require('../src/telemetry/settings') as typeof Settings;
  bridge.initWatchHub();
  (require('../src/wear/driveModeSync') as { syncDriveMode: () => void }).syncDriveMode();
  return {
    bridge, st, sent: () => sent.map((m) => m.path), savedMode: () => saved, reach: (on: boolean) => { reachable = on; },
    modes: () => sent.filter((m) => m.path === '/zlink/drive_mode').map((m) => m.body.drive),
    fromWatch: (path: string, body: object = {}) => hear({ path, json: JSON.stringify(body) }),
  };
}
const tick = () => new Promise((r) => setImmediate(r));
afterEach(() => { jest.dontMock('expo'); });

test('picking a mode on the phone reaches the watch at once, without a drive running', () => {
  const p = phone();
  p.st.setSettings({ driveMode: 'daily' });
  p.fromWatch('/zlink/handshake');
  p.st.setSettings({ driveMode: 'auto' });
  p.st.setSettings({ driveMode: 'circuit' });
  expect(p.modes()).toEqual(['daily', 'auto', 'circuit']);
});

test('other settings do not resend the mode', () => {
  const p = phone();
  p.fromWatch('/zlink/handshake');
  const n = p.modes().length;
  p.st.setSettings({ haptics: false });
  p.fromWatch('/zlink/hr', { bpm: 70 });
  expect(p.modes()).toHaveLength(n);
});

test('a change the watch missed goes out as soon as it is heard again', async () => {
  const p = phone();
  p.fromWatch('/zlink/handshake');
  p.reach(false);
  p.st.setSettings({ driveMode: 'backroad' });
  await tick();
  expect(p.modes()).not.toContain('backroad');
  p.reach(true);
  p.fromWatch('/zlink/hr', { bpm: 70 });
  expect(p.modes().at(-1)).toBe('backroad');
});

test('a Spirited saved by an older version no longer overrides the phone; Stealth stays', () => {
  const p = phone('spirited');
  expect(p.bridge.getWatchShiftMode()).toBe('auto');
  expect(p.savedMode()).toBe('auto');
  p.fromWatch('/zlink/set_shift_mode', { mode: 'track' });
  expect(p.bridge.getWatchShiftMode()).toBe('auto');
  p.fromWatch('/zlink/set_shift_mode', { mode: 'stealth' });
  expect(p.bridge.getWatchShiftMode()).toBe('stealth');
  expect(phone('stealth').bridge.getWatchShiftMode()).toBe('stealth');
});

test('a buzz strength picked on the watch shows up in Garage, and is not sent back', () => {
  const p = phone();
  p.fromWatch('/zlink/haptic_preset', { preset: 'triple' });
  expect(p.st.settings().watchHaptic).toBe('triple');
  p.fromWatch('/zlink/haptic_preset', { preset: 'louder' });
  expect(p.st.settings().watchHaptic).toBe('triple');
  expect(p.sent()).not.toContain('/zlink/haptic_preset');
});

test('the watch never changes the drive mode on the phone', () => {
  const p = phone();
  p.st.setSettings({ driveMode: 'drag' });
  p.fromWatch('/zlink/set_shift_mode', { mode: 'street' });
  expect(p.st.settings().driveMode).toBe('drag');
});
