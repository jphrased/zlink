import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
/**
 * Sending the watch app from the phone (Dec 25: "watch is not reachable" every time). Resource shrinking had dropped
 * the watch's capability label, so the phone never found it. Covers the label, the fallback, and that every
 * failure names the step it stopped at.
 */
import * as fs from 'fs';

const mockLink = { push: async (_p: string, _b: number): Promise<number> => 1, status: null as null | ((s: any) => void), sent: [] as number[] };
jest.mock('../src/wear/watchBridge', () => ({
  canPushWatchUpdate: () => true,
  watchAppBuild: () => 304,
  onWatchUpdateStatus: (fn: any) => { mockLink.status = fn; },
  pushWatchUpdate: (p: string, b: number) => { mockLink.sent.push(b); return mockLink.push(p, b); },
}));
import * as updater from '../src/update/updater';
import { setSettings, settings, UPDATE_DEFAULTS } from '../src/telemetry/settings';

const file = (asset: string) => ({ asset, build: 330, version: '1', sha256: 'a'.repeat(64), size: 9 });
const manifest = JSON.stringify({ schema: 1, channel: 'latest', build: 330, commit: 'c', message: 'm', builtAt: '', files: { phone: file('ZLink.apk'), wear: file('ZLink-Wear.apk') } });
const release = JSON.stringify({ assets: ['ZLink.apk', 'ZLink-Wear.apk', 'zlink-version.json'].map((name) => ({ name, url: `https://x/${name}`, size: 9 })) });
let download: () => Promise<string>;
updater.__setUpdateNative({
  buildInfo: () => ({ build: 330, version: '1' }), fetchText: async (u: string) => (u.endsWith('zlink-version.json') ? manifest : release),
  download: () => download(), canInstall: () => true, openInstallPermission() {}, archiveInfo: () => ({ package: 'com.jay.zlink', build: 330 }),
  install: async () => undefined, cleanup() {}, addListener: () => ({ remove() {} }),
} as any);
const note = () => updater.updateState().watchNote;
let now = 1_000_000;

beforeEach(async () => {
  download = async () => '/w.apk'; mockLink.push = async () => 1;
  setSettings({ updates: { ...UPDATE_DEFAULTS, auto: false, autoWatch: false } });
  await (updater as any).setToken?.('t');
  updater.startUpdater();
  await updater.checkForUpdates({ force: true, now: (now += 1000) });
  mockLink.sent = [];
  jest.useFakeTimers();
});
afterEach(() => { mockLink.status!({ state: 'failed', build: 330, message: 'reset' }); jest.useRealTimers(); });

describe('send to watch', () => {
  test('counts as delivered only when the watch says so', async () => {
    await updater.sendWatchUpdate();
    expect(mockLink.sent).toEqual([330]);
    expect(note()).toMatch(/Step 2 of 3: sent\. Waiting/);
    expect(settings().updates?.lastWatchPush).toBeFalsy();
    mockLink.status!({ state: 'received', build: 330, message: null });
    expect(note()).toMatch(/Step 3 of 3: the watch has build 330/);
    expect(settings().updates?.lastWatchPush?.build).toBe(330);
    jest.advanceTimersByTime(updater.WATCH_ACK_MS + 1);
    expect(note()).toMatch(/Step 3 of 3/);
  });
  test('the watch answers before the send itself returns', async () => {
    mockLink.push = async () => { mockLink.status!({ state: 'received', build: 330, message: null }); return 1; };
    await updater.sendWatchUpdate();
    expect(note()).toMatch(/Step 3 of 3/);
  });
  test('no answer from the watch is reported, not left as "sent"', async () => {
    await updater.sendWatchUpdate();
    jest.advanceTimersByTime(updater.WATCH_ACK_MS + 1);
    expect(note()).toMatch(/stopped at: the watch saving it/);
  });
  test('each failure names its step', async () => {
    download = async () => { throw new Error('Unable to resolve host'); };
    await updater.sendWatchUpdate();
    expect(note()).toMatch(/stopped at: downloading to the phone\. No connection/);
    download = async () => '/w.apk';
    mockLink.push = async () => { throw new Error("the phone isn't connected to a watch right now"); };
    await updater.sendWatchUpdate();
    expect(note()).toBe("Watch update stopped at: sending to the watch. The phone isn't connected to a watch right now.");
    mockLink.status!({ state: 'failed', build: 330, message: 'The transfer was cut off after 900 KB.' });
    expect(note()).toBe('Watch update stopped at: the watch. The transfer was cut off after 900 KB.');
  });
  test('a transfer that never starts ends with a message, and SEND works again', async () => {
    mockLink.push = () => new Promise(() => undefined);
    const p = updater.sendWatchUpdate();
    await jest.advanceTimersByTimeAsync(0);
    void updater.sendWatchUpdate(); // a second tap doesn't start a second transfer
    await jest.advanceTimersByTimeAsync(updater.WATCH_SEND_MS + 1);
    await p;
    expect(mockLink.sent).toEqual([330]);
    expect(note()).toMatch(/took too long/);
    mockLink.push = async () => 1;
    await updater.sendWatchUpdate();
    expect(mockLink.sent).toEqual([330, 330]);
  });
});

describe('finding the watch', () => {
  const kt = fs.readFileSync('modules/zlink-wear/android/src/main/java/com/jay/zlinkwear/ZLinkWearModule.kt', 'utf8');
  test('the watch keeps its label through resource shrinking, and CI checks the built APKs for it', () => {
    expect(fs.readFileSync('wear/app/src/main/res/raw/keep.xml', 'utf8')).toMatch(/tools:keep="@array\/android_wear_capabilities"/);
    const yml = fs.readFileSync('.github/workflows/android-apk.yml', 'utf8');
    for (const s of ['ZLink.apk zlink_phone', 'ZLink-Wear-pr.apk zlink_wear', 'ZLink-Wear.apk zlink_wear']) expect(yml).toContain(`scripts/verify-capability.sh ${s}`);
  });
  test('a watch without the label (builds up to 320) is still used: updates and opening the watch app fall back to connected watches', () => {
    expect(kt).toMatch(/if \(cap\.nodes\.isEmpty\(\)\) connected\(\) else then/);
    expect(kt.match(/watchNodes\(\{/g)).toHaveLength(2);
  });
});
