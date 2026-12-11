import { beforeEach, describe, expect, test } from '@jest/globals';
/**
 * In-app updater (phone side) with a fake native module standing in for GitHub + PackageInstaller:
 * CI's manifest script and the app's parser agree, only newer builds are offered, the token is required and
 * stored in secure storage, GitHub errors become plain English, the check is throttled, and Install goes
 * permission → download (with the manifest's SHA-256) → package check → Android's installer.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { __setUpdateNative, checkForUpdates, decide, explain, getToken, installPhoneUpdate, parseManifest, RECHECK_MS, setToken, updateState } from '../src/update/updater';

const ROOT = path.join(__dirname, '..');
const SHA = 'a'.repeat(64);
const manifest = (build: number, extra: object = {}) => JSON.stringify({
  schema: 1, channel: 'latest', build, commit: 'abc1234def', message: 'Add updater\nbody', builtAt: '2026-12-11T00:00:00Z',
  files: {
    phone: { asset: 'ZLink.apk', build, version: '0.10.0', sha256: SHA, size: 26_000_000 },
    wear: { asset: 'ZLink-Wear.apk', build, version: '0.8.0', sha256: SHA.replace(/a/g, 'b'), size: 9_000_000 },
  },
  ...extra,
});
const release = {
  assets: [
    { name: 'ZLink.apk', url: 'https://api.github.com/repos/jphrased/zlink/releases/assets/1', size: 26_000_000 },
    { name: 'ZLink-Wear.apk', url: 'https://api.github.com/repos/jphrased/zlink/releases/assets/2', size: 9_000_000 },
    { name: 'zlink-version.json', url: 'https://api.github.com/repos/jphrased/zlink/releases/assets/3', size: 500 },
  ],
};

type Call = { fn: string; args: unknown[] };
let calls: Call[] = [];
let remote = { build: 60, fail: null as null | string };
let installed = 57;
let allowed = true;
let apkInfo = { package: 'com.jay.zlink', build: 60 };
const listeners: Record<string, ((e: any) => void)[]> = {};
const fake = {
  buildInfo: () => ({ build: installed, version: '0.10.0' }),
  fetchText: async (url: string, token: string, accept: string) => {
    calls.push({ fn: 'fetchText', args: [url, token, accept] });
    if (remote.fail) { const e: any = new Error(`HTTP ${remote.fail.slice(-3)}`); e.code = remote.fail; throw e; }
    return url.endsWith('/releases/tags/latest') ? JSON.stringify(release) : manifest(remote.build);
  },
  download: async (...args: unknown[]) => { calls.push({ fn: 'download', args }); listeners.progress?.forEach((l) => l({ name: 'ZLink.apk', bytes: 1, total: 2 })); return '/cache/zlink-updates/ZLink.apk'; },
  canInstall: () => allowed,
  openInstallPermission: () => { calls.push({ fn: 'openInstallPermission', args: [] }); },
  archiveInfo: () => apkInfo,
  install: async (p: string) => { calls.push({ fn: 'install', args: [p] }); },
  cleanup: () => undefined,
  addListener: (ev: string, fn: (e: any) => void) => { (listeners[ev] ??= []).push(fn); return { remove: () => { listeners[ev] = listeners[ev].filter((x) => x !== fn); } }; },
};
__setUpdateNative(fake as any);

let clock = 1_000_000;
const check = () => checkForUpdates({ force: true, now: (clock += 1000) });

beforeEach(async () => {
  calls = []; remote = { build: 60, fail: null }; installed = 57; allowed = true; apkInfo = { package: 'com.jay.zlink', build: 60 };
  await setToken('github_pat_test');
});

describe('release manifest: CI script ↔ app parser', () => {
  test('scripts/release-manifest.mjs output is accepted by parseManifest (same shape the Rust side tests)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-'));
    fs.writeFileSync(path.join(dir, 'ZLink.apk'), 'phone');
    fs.writeFileSync(path.join(dir, 'ZLink-Wear.apk'), 'watch');
    const out = path.join(dir, 'zlink-version.json');
    execFileSync('node', [path.join(ROOT, 'scripts/release-manifest.mjs'), '--out', out, '--channel', 'latest', '--build', '61', '--commit', 'deadbeef', '--message', 'Updater\nmore',
      `phone=${path.join(dir, 'ZLink.apk')}@0.10.0`, `wear=${path.join(dir, 'ZLink-Wear.apk')}@0.8.0`], { stdio: 'pipe' });
    const m = parseManifest(fs.readFileSync(out, 'utf8'));
    expect(m.build).toBe(61);
    expect(m.message).toBe('Updater');
    expect(m.files.phone).toMatchObject({ asset: 'ZLink.apk', build: 61, version: '0.10.0', size: 5 });
    expect(m.files.wear.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  test('broken manifests are rejected with a reason', () => {
    expect(() => parseManifest('nope')).toThrow(/JSON/);
    expect(() => parseManifest(manifest(60, { schema: 2 }))).toThrow(/version/);
    expect(() => parseManifest(manifest(0))).toThrow(/build/);
    expect(() => parseManifest(manifest(60).replace(SHA, 'xyz'))).toThrow(/phone/);
  });
  test('CI stamps the build number into both APKs and publishes the manifest with them', () => {
    const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/android-apk.yml'), 'utf8');
    expect(yml).toMatch(/ZLINK_BUILD: \$\{\{ github\.run_number \}\}/);
    expect(yml).toMatch(/versionCode=Number\(process\.env\.ZLINK_BUILD\)/);
    expect(yml).toMatch(/-PzlinkBuild=\$ZLINK_BUILD/);
    expect(yml).toMatch(/files: \|[\s\S]*zlink-version\.json/);
    // the gate is unchanged: publish still needs both release builds, which need the tests
    expect(yml).toMatch(/publish:[\s\S]*needs: \[apk, smoke, wear\]/);
    expect(yml).toMatch(/apk:[\s\S]*needs: test/);
    expect(fs.readFileSync(path.join(ROOT, 'wear/app/build.gradle.kts'), 'utf8')).toMatch(/versionCode = \(\(findProperty\("zlinkBuild"\)/);
  });
});

describe('what gets offered', () => {
  const m = parseManifest(manifest(60));
  test('only strictly newer builds', () => {
    expect(decide(m, 57, 57).phone?.build).toBe(60);
    expect(decide(m, 60, 60)).toEqual({ phone: null, watch: null });
    expect(decide(m, 61, 61)).toEqual({ phone: null, watch: null });
  });
  test('watch: pushed only when its build is known (watch apps older than 0.8 have no updater)', () => {
    expect(decide(m, 60, -1).watch).toBeNull();
    expect(decide(m, 60, 10).watch?.asset).toBe('ZLink-Wear.apk');
  });
});

describe('check', () => {
  test('without a token nothing is requested', async () => {
    await setToken(null);
    expect(await getToken()).toBeNull();
    expect((await check()).phase).toBe('noToken');
    expect(calls).toHaveLength(0);
  });
  test('asks for the "latest" tag (not /releases/latest, which skips pre-releases), then the manifest asset', async () => {
    const s = await check();
    expect(calls.map((c) => c.args[0])).toEqual(['https://api.github.com/repos/jphrased/zlink/releases/tags/latest', release.assets[2].url]);
    expect(calls[1].args[2]).toBe('application/octet-stream');
    expect(calls.every((c) => c.args[1] === 'github_pat_test')).toBe(true);
    expect(s.phase).toBe('available');
    expect(s.phone?.build).toBe(60);
  });
  test('same build → up to date', async () => {
    remote.build = 57;
    expect((await check()).phase).toBe('current');
  });
  test.each([['E_HTTP_401', /token rejected/], ['E_HTTP_404', /Contents: Read-only/], ['E_HTTP_403', /refused/]])('%s → plain-English error', async (code, re) => {
    remote.fail = code;
    const s = await check();
    expect(s.phase).toBe('error');
    expect(s.error).toMatch(re);
  });
  test('throttled: reopening within 15 minutes does not hit GitHub again', async () => {
    await check();
    const t = clock; calls = [];
    await checkForUpdates({ now: t + RECHECK_MS - 1 });
    expect(calls).toHaveLength(0);
    await checkForUpdates({ now: t + RECHECK_MS + 1 });
    expect(calls.length).toBeGreaterThan(0);
  });
  test('explain() maps network failures', () => {
    expect(explain(new Error('Unable to resolve host "api.github.com"'))).toMatch(/No connection/);
  });
});

describe('install', () => {
  test('first time: opens Android\'s "Install unknown apps" switch instead of downloading', async () => {
    await check(); allowed = false;
    await installPhoneUpdate();
    expect(calls.map((c) => c.fn)).toContain('openInstallPermission');
    expect(calls.map((c) => c.fn)).not.toContain('download');
    expect(updateState().error).toMatch(/Allow from this source/);
  });
  test('downloads the asset with the manifest SHA-256 + size, checks the package, then hands it to Android', async () => {
    await check(); calls = [];
    await installPhoneUpdate();
    const dl = calls.find((c) => c.fn === 'download')!;
    expect(dl.args).toEqual([release.assets[0].url, 'github_pat_test', 'ZLink.apk', SHA, 26_000_000]);
    expect(calls.find((c) => c.fn === 'install')!.args[0]).toBe('/cache/zlink-updates/ZLink.apk');
    expect(updateState().phase).toBe('installing');
    expect(updateState().progress).toBeNull();
  });
  test('Android cancel puts the banner back; failure shows the reason', async () => {
    await check(); await installPhoneUpdate();
    listeners.install.forEach((l) => l({ state: 'cancelled', message: null }));
    expect(updateState().phase).toBe('available');
    await installPhoneUpdate();
    listeners.install.forEach((l) => l({ state: 'failed', message: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' }));
    expect(updateState()).toMatchObject({ phase: 'error', error: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' });
  });
  test('a download that is not ZLink build N is never installed', async () => {
    await check(); calls = [];
    apkInfo = { package: 'com.jay.zlink', build: 59 };
    await installPhoneUpdate();
    expect(calls.map((c) => c.fn)).not.toContain('install');
    expect(updateState().error).toMatch(/not ZLink build 60/);
  });
});
