/** One drive mode on phone and watch, picked on either (Jay, 2026-12-25 and 2026-12-29). */
import { afterEach, expect, jest, test } from '@jest/globals';
import { readFileSync } from 'fs';
import type * as Bridge from '../src/wear/watchBridge';
import type * as Settings from '../src/telemetry/settings';

type Sent = { path: string; body: any };
function phone(savedWatchMode = 'auto', queued: { path: string; json: string }[] = []) {
  const opened: string[] = [];
  jest.resetModules();
  const sent: Sent[] = [];
  let saved = savedWatchMode, reachable = true;
  let hear: (e: { path: string; json: string }) => void = () => undefined;
  const native = {
    getShiftMode: () => saved,
    setShiftMode: (m: string) => { saved = m; },
    connectedNodes: async () => (reachable ? ['Galaxy Watch'] : []),
    addListener: (_: string, fn: typeof hear) => { hear = fn; return { remove() {} }; },
    drainPending: () => queued,
    openOnWatch: (uri: string) => { opened.push(uri); },
    sendMessage: async (path: string, json: string) => { if (!reachable) throw new Error('watch out of range'); sent.push({ path, body: JSON.parse(json) }); },
  };
  jest.doMock('expo', () => ({ requireOptionalNativeModule: (n: string) => (n === 'ZLinkWear' ? native : null), requireNativeModule: () => { throw new Error('native module in test'); } }));
  const bridge = require('../src/wear/watchBridge') as typeof Bridge;
  const st = require('../src/telemetry/settings') as typeof Settings;
  bridge.initWatchHub();
  (require('../src/wear/driveModeSync') as { syncDriveMode: () => void }).syncDriveMode();
  return {
    bridge, st, opened, answers: () => sent.filter((m) => m.path === '/zlink/drive_mode').map((m) => m.body), sent: () => sent.map((m) => m.path), savedMode: () => saved, reach: (on: boolean) => { reachable = on; },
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

test('the old watch buzz modes never change the drive mode on the phone', () => {
  const p = phone();
  p.st.setSettings({ driveMode: 'drag' });
  p.fromWatch('/zlink/set_shift_mode', { mode: 'street' });
  expect(p.st.settings().driveMode).toBe('drag');
});

test('a mode picked on the watch becomes the phone\'s mode, and the phone answers', () => {
  const p = phone();
  p.fromWatch('/zlink/handshake');
  const t = Date.now();
  p.fromWatch('/zlink/pick_drive_mode', { drive: 'backroad', t });
  expect(p.st.settings().driveMode).toBe('backroad');
  expect(p.answers().at(-1)).toMatchObject({ drive: 'backroad', at: t, re: t });
});

test('a pick made while the phone was away loses to a newer one on the phone', () => {
  const p = phone();
  p.fromWatch('/zlink/handshake');
  p.st.setSettings({ driveMode: 'daily' });
  p.st.setSettings({ driveMode: 'circuit' });
  const t = Date.now() - 60_000;
  p.fromWatch('/zlink/pick_drive_mode', { drive: 'daily', t });
  expect(p.st.settings().driveMode).toBe('circuit');
  expect(p.answers().at(-1)).toMatchObject({ drive: 'circuit', re: t }); // the watch hears it and follows
  expect(p.answers().at(-1).at).toBeGreaterThan(t);
});

test('a pick that arrived while the phone app was closed is used at start', () => {
  const t = Date.now() - 60_000;
  const p = phone('auto', [{ path: '/zlink/pick_drive_mode', json: JSON.stringify({ drive: 'drag', t }) }]);
  expect(p.st.settings().driveMode).toBe('drag');
  p.fromWatch('/zlink/handshake');
  expect(p.modes().at(-1)).toBe('drag');
});

test('an unknown mode is refused but still answered, so the watch stops asking', () => {
  const p = phone();
  p.fromWatch('/zlink/handshake');
  const was = p.st.settings().driveMode;
  p.fromWatch('/zlink/pick_drive_mode', { drive: 'warp', t: 123 });
  expect(p.st.settings().driveMode).toBe(was);
  expect(p.answers().at(-1)).toMatchObject({ drive: was, re: 123 });
});

test('the cockpit opens on the watch at drive start and when the watch asks for it', () => {
  const p = phone();
  p.bridge.sendWake();
  p.fromWatch('/zlink/open_watch', { t: 1 });
  expect(p.opened).toEqual(['zlinkwatch://drive', 'zlinkwatch://drive']);
});

test('the watch offers exactly the modes the phone accepts, in the same order', () => {
  const kt = readFileSync('wear/app/src/main/java/com/jay/zlink/wear/DriveMode.kt', 'utf8');
  const names = kt.match(/NAMES = linkedMapOf\((.*)\)/)![1];
  expect([...names.matchAll(/"(\w+)" to/g)].map((m) => m[1])).toEqual([...phone().st.DRIVE_MODES]);
});
