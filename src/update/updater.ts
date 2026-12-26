/**
 * In-app updates for the phone and the watch, from the private GitHub repo's "latest" release.
 *
 * How a check works (every time ZLink opens, and when it comes back to the front after 15 min):
 *  1. GET api.github.com/repos/jphrased/zlink/releases/tags/latest with Jay's read-only token.
 *     (Not /releases/latest: that endpoint skips pre-releases, and "latest" is published as one.)
 *  2. Download the zlink-version.json asset that CI writes next to the APKs: build number, commit,
 *     message, and SHA-256 + size of ZLink.apk and ZLink-Wear.apk.
 *  3. Compare build numbers with this APK's versionCode (CI sets versionCode = build number) and with
 *     the watch app's build (the watch sends it in every handshake).
 * Install: download the APK natively (token only ever sent to api.github.com), check SHA-256, then
 * Android's PackageInstaller shows its own "Update ZLink?" sheet. Watch: the phone streams
 * ZLink-Wear.apk over the Wearable Data Layer and the watch asks before installing.
 *
 * The token lives in expo-secure-store (Android Keystore-backed), never in the database, backups or logs.
 */
import { requireOptionalNativeModule } from 'expo';
import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';
import { setSettings, settings, UPDATE_DEFAULTS } from '../telemetry/settings';
import { canPushWatchUpdate, onWatchUpdateStatus, pushWatchUpdate, watchAppBuild, WatchUpdateStatus } from '../wear/watchBridge';

export const REPO = 'jphrased/zlink';
export const RELEASE_TAG = 'latest';
export const MANIFEST_ASSET = 'zlink-version.json';
const TOKEN_KEY = 'github_update_token';
const API = 'https://api.github.com';
export const RECHECK_MS = 15 * 60_000;
const WATCH_REPUSH_MS = 12 * 3600_000;

export type ManifestFile = { asset: string; build: number; version: string; sha256: string; size: number };
export type ReleaseManifest = { schema: 1; channel: string; build: number; commit: string; message: string; builtAt: string; files: Record<string, ManifestFile> };
type Asset = { name: string; url: string; size: number };

type NativeUpdate = {
  buildInfo(): { build: number; version: string };
  fetchText(url: string, token: string, accept: string): Promise<string>;
  download(url: string, token: string, name: string, sha256: string, size: number): Promise<string>;
  canInstall(): boolean;
  openInstallPermission(): void;
  archiveInfo(path: string): { package: string | null; build: number };
  install(path: string): Promise<void>;
  cleanup(): void;
  addListener(event: 'progress', fn: (e: { name: string; bytes: number; total: number }) => void): { remove(): void };
  addListener(event: 'install', fn: (e: { state: string; message: string | null }) => void): { remove(): void };
};
let native: NativeUpdate | null = requireOptionalNativeModule<NativeUpdate>('ZLinkUpdate');
/** tests swap in a fake */
export function __setUpdateNative(n: NativeUpdate | null) { native = n; }

/** App version + CI build number for trip files and reports, e.g. "0.11.0 (build 147)". */
export function appVersionLabel(fallback = 'unknown'): string {
  try { const b = native?.buildInfo(); if (b && b.build > 0) return `${b.version} (build ${b.build})`; if (b?.version) return b.version; } catch {}
  return fallback;
}

// ---------------------------------------------------------------- pure rules (unit-tested)

const HEX64 = /^[0-9a-f]{64}$/i;
/** Validates CI's zlink-version.json; throws with a short reason if it is not usable. */
export function parseManifest(text: string): ReleaseManifest {
  let m: any;
  try { m = JSON.parse(text); } catch { throw new Error('release manifest is not JSON'); }
  if (!m || m.schema !== 1) throw new Error('unknown release manifest version');
  if (!Number.isInteger(m.build) || m.build < 1) throw new Error('release manifest has no build number');
  const files: Record<string, ManifestFile> = {};
  for (const [k, f] of Object.entries<any>(m.files ?? {})) {
    if (!f || typeof f.asset !== 'string' || !Number.isInteger(f.build) || !HEX64.test(String(f.sha256)) || !(f.size > 0)) throw new Error(`release manifest entry "${k}" is incomplete`);
    files[k] = { asset: f.asset, build: f.build, version: String(f.version ?? ''), sha256: String(f.sha256).toLowerCase(), size: f.size };
  }
  return { schema: 1, channel: String(m.channel ?? ''), build: m.build, commit: String(m.commit ?? ''), message: String(m.message ?? ''), builtAt: String(m.builtAt ?? ''), files };
}

/** What is newer than what's installed. watchBuild < 0 = unknown (watch app older than 0.8, or not seen): no push. */
export function decide(m: ReleaseManifest, phoneBuild: number, watchBuild: number): { phone: ManifestFile | null; watch: ManifestFile | null } {
  const p = m.files.phone, w = m.files.wear;
  return {
    phone: p && p.build > phoneBuild ? p : null,
    watch: w && watchBuild > 0 && w.build > watchBuild ? w : null,
  };
}

/** Plain-English errors for the banner / Garage. */
export function explain(e: unknown): string {
  const code = String((e as any)?.code ?? '');
  const msg = String((e as any)?.message ?? e);
  if (code === 'E_HTTP_401' || /HTTP 401/.test(msg)) return 'GitHub token rejected (expired or mistyped). Paste a new one in Garage → Advanced & Privacy → App updates.';
  if (code === 'E_HTTP_404' || /HTTP 404/.test(msg)) return "The token can't see the zlink repo (or nothing is published yet). It needs Contents: Read-only on jphrased/zlink.";
  if (code === 'E_HTTP_403' || /HTTP 403/.test(msg)) return 'GitHub refused the request (token permissions or rate limit). Try again later.';
  if (/Unable to resolve host|timeout|timed out|Network|ECONN/i.test(msg)) return 'No connection to GitHub. ZLink will check again next time it opens.';
  return msg.replace(/^Error:\s*/, '');
}

// ---------------------------------------------------------------- token

let tokenCache: string | null | undefined;
export async function getToken(): Promise<string | null> {
  if (tokenCache !== undefined) return tokenCache;
  tokenCache = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
  return tokenCache;
}
export async function setToken(t: string | null) {
  tokenCache = t?.trim() || null;
  if (tokenCache) await SecureStore.setItemAsync(TOKEN_KEY, tokenCache);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
  set({ error: null, phase: tokenCache ? 'idle' : 'noToken' });
}

// ---------------------------------------------------------------- state

export type UpdatePhase = 'unsupported' | 'noToken' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'installing' | 'error';
export type UpdateState = {
  phase: UpdatePhase;
  installed: { build: number; version: string } | null;
  watchBuild: number;
  manifest: ReleaseManifest | null;
  phone: ManifestFile | null;
  watch: ManifestFile | null;
  progress: { name: string; bytes: number; total: number } | null;
  watchNote: string | null;
  error: string | null;
  checkedAt: number | null;
  dismissedBuild: number | null;
  dismissedWatch: number | null;
};
let state: UpdateState = {
  phase: native ? 'idle' : 'unsupported', installed: null, watchBuild: -1, manifest: null, phone: null, watch: null,
  progress: null, watchNote: null, error: null, checkedAt: null, dismissedBuild: null, dismissedWatch: null,
};
const ls = new Set<() => void>();
function set(p: Partial<UpdateState>) { state = { ...state, ...p }; ls.forEach((l) => l()); }
export const updateState = () => state;
export const useUpdate = () => useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => state);

let assets: Asset[] = [];

const api = (url: string, token: string, accept = 'application/vnd.github+json') => native!.fetchText(url, token, accept);

/** One check against GitHub. Never throws: problems land in state.error. */
export async function checkForUpdates(opts: { force?: boolean; now?: number } = {}): Promise<UpdateState> {
  const now = opts.now ?? Date.now();
  if (!native) { set({ phase: 'unsupported' }); return state; }
  if (state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'installing') return state;
  if (!opts.force && state.checkedAt && now - state.checkedAt < RECHECK_MS) return state;
  const installed = native.buildInfo();
  const watchBuild = watchAppBuild();
  set({ installed, watchBuild });
  const token = await getToken();
  if (!token) { set({ phase: 'noToken' }); return state; }
  set({ phase: 'checking', error: null });
  try {
    const rel = JSON.parse(await api(`${API}/repos/${REPO}/releases/tags/${RELEASE_TAG}`, token));
    assets = (rel.assets ?? []).map((a: any) => ({ name: a.name, url: a.url, size: a.size }));
    const ma = assets.find((a) => a.name === MANIFEST_ASSET);
    if (!ma) throw new Error('The latest release has no version manifest yet (it appears after the next CI build).');
    const manifest = parseManifest(await api(ma.url, token, 'application/octet-stream'));
    const d = decide(manifest, installed.build, watchBuild);
    set({ manifest, phone: d.phone, watch: d.watch, phase: d.phone ? 'available' : 'current', checkedAt: now });
    if (d.watch && settings().updates?.autoWatch !== false) void maybeAutoPushWatch(now);
  } catch (e) {
    set({ phase: 'error', error: explain(e), checkedAt: now });
  }
  return state;
}

function assetFor(f: ManifestFile): Asset {
  const a = assets.find((x) => x.name === f.asset);
  if (!a) throw new Error(`${f.asset} is missing from the release`);
  return a;
}

async function fetchApk(f: ManifestFile): Promise<string> {
  const token = await getToken();
  if (!token) throw new Error('No GitHub token (Garage → Advanced & Privacy → App updates).');
  const sub = native!.addListener('progress', (p) => set({ progress: p }));
  try {
    const path = await native!.download(assetFor(f).url, token, f.asset, f.sha256, f.size);
    const info = native!.archiveInfo(path);
    if (info.package !== 'com.jay.zlink' || info.build !== f.build) throw new Error(`Downloaded ${f.asset} is not ZLink build ${f.build}`);
    return path;
  } finally { sub.remove(); set({ progress: null }); }
}

/** Phone: download, verify, and hand to Android's installer (it asks "Update ZLink?"). */
export async function installPhoneUpdate(): Promise<void> {
  const f = state.phone;
  if (!native || !f) return;
  if (!native.canInstall()) {
    set({ error: 'Allow ZLink to install updates: switch on "Allow from this source", come back, then tap Install again.' });
    native.openInstallPermission();
    return;
  }
  set({ phase: 'downloading', error: null });
  try {
    const path = await fetchApk(f);
    set({ phase: 'installing' });
    const sub = native.addListener('install', (e) => {
      if (e.state === 'cancelled') { set({ phase: 'available' }); sub.remove(); }
      else if (e.state === 'failed') { set({ phase: 'error', error: e.message ?? 'Install failed' }); sub.remove(); }
      // 'prompt': Android's sheet is up; 'success': this process is about to be replaced
    });
    await native.install(path);
  } catch (e) {
    set({ phase: 'error', error: explain(e) });
  }
}

/** How long to wait for the transfer, and then for the watch's own "I have it". */
export const WATCH_SEND_MS = 4 * 60_000;
export const WATCH_ACK_MS = 60_000;
let watchSend: 'idle' | 'sending' | 'sent' = 'idle';
let ackTimer: ReturnType<typeof setTimeout> | null = null;
const failedAt = (step: string, why: string) => `Watch update stopped at: ${step}. ${why[0].toUpperCase()}${why.slice(1).replace(/\.$/, '')}.`;

/** Watch: download ZLink-Wear.apk and stream it to the watch; the watch asks before installing. Any problem names its step. */
export async function sendWatchUpdate(): Promise<void> {
  const f = state.watch;
  if (!native || !f || watchSend === 'sending') return;
  if (!canPushWatchUpdate()) { set({ watchNote: 'This phone build has no watch link.' }); return; }
  watchSend = 'sending';
  if (ackTimer) clearTimeout(ackTimer);
  set({ watchNote: 'Step 1 of 3: downloading the watch app…' });
  let step = 'downloading to the phone';
  let limit: ReturnType<typeof setTimeout> | undefined;
  try {
    const path = await fetchApk(f);
    step = 'sending to the watch';
    set({ watchNote: 'Step 2 of 3: sending to the watch. Keep ZLink open on the watch…' });
    await Promise.race([
      pushWatchUpdate(path, f.build),
      new Promise((_, no) => { limit = setTimeout(() => no(new Error('the watch took too long. Open ZLink on the watch, keep it near the phone and send again')), WATCH_SEND_MS); }),
    ]);
    // the watch may already have answered (received / failed) while the promise was on its way
    if (watchSend !== 'sending') return;
    watchSend = 'sent';
    set({ watchNote: 'Step 2 of 3: sent. Waiting for the watch to say it has it…' });
    ackTimer = setTimeout(() => {
      if (watchSend !== 'sent') return;
      watchSend = 'idle';
      set({ watchNote: failedAt('the watch saving it', "the phone sent the file, but the watch didn't confirm it. Open ZLink on the watch and send again") });
    }, WATCH_ACK_MS);
  } catch (e) {
    watchSend = 'idle';
    // explain() is about GitHub; the watch link's errors already say what happened
    set({ watchNote: failedAt(step, step === 'sending to the watch' ? String((e as any)?.message ?? e) : explain(e)) });
  } finally {
    clearTimeout(limit);
  }
}

/** What the watch reports back. Only its "received" counts as delivered, so a lost file is sent again. */
function onWatchStatus(s: WatchUpdateStatus) {
  if (s.state === 'received' || s.state === 'failed') { watchSend = 'idle'; if (ackTimer) clearTimeout(ackTimer); }
  if (s.state === 'received') setSettings({ updates: { ...UPDATE_DEFAULTS, ...settings().updates, lastWatchPush: { build: s.build, at: Date.now() } } });
  const note = s.state === 'received' ? `Step 3 of 3: the watch has build ${s.build}. Confirm the install on the watch. If it isn't asking, close ZLink there and open it again.`
    : s.state === 'installed' ? `Watch updated to build ${s.build}.`
    : s.state === 'needs_permission' ? 'Watch needs "Install unknown apps" for ZLink once (see Garage → Advanced & Privacy → App updates → Help).'
    : s.state === 'failed' ? failedAt('the watch', s.message || 'it gave no reason') : null;
  if (note) set({ watchNote: note, ...(s.state === 'installed' ? { watch: null, watchBuild: s.build } : {}) });
}

async function maybeAutoPushWatch(now: number) {
  const last = settings().updates?.lastWatchPush;
  if (state.watch && last && last.build === state.watch.build && now - last.at < WATCH_REPUSH_MS) return;
  await sendWatchUpdate();
}

export function dismiss() { set({ dismissedBuild: state.phone?.build ?? null }); }
export function dismissWatch() { set({ dismissedWatch: state.watch?.build ?? null }); }

// ---------------------------------------------------------------- settings + lifecycle

let started = false;
/** Call once from the app shell: checks now and every time the app returns to the front (after 15 min). */
export function startUpdater(appState?: { addEventListener(ev: 'change', fn: (s: string) => void): { remove(): void } }) {
  if (started || !native) return;
  started = true;
  native.cleanup();
  onWatchUpdateStatus(onWatchStatus);
  const auto = () => settings().updates?.auto !== false;
  if (auto()) void checkForUpdates();
  appState?.addEventListener('change', (s) => { if (s === 'active' && auto()) void checkForUpdates(); });
}
