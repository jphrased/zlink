import { describe, expect, test } from '@jest/globals';
/**
 * Backup / restore round trip on a real SQLite file: record a drive through the app's own database code
 * (frames, link events, bookmarks, mod + fuel log, dyno runs, code history), export a .zlink, wipe
 * everything, restore, and require 100 % parity. The Anthropic key must never be in the file.
 */
import * as fs from 'fs';
import * as path from 'path';
import { referenceDrive } from '../src/telemetry/simScript';
import { addBookmark, addMod, addWatchEvent, appendSamples, closeDb, createTrip, finishTrip, getTripEvents, listTrips, rawDb, recordDtcScan } from '../src/db/trips';
import { exportBackup, restoreBackup } from '../src/db/backup';
import { customChannels, saveCustomChannels } from '../src/telemetry/custom';
import { setSettings, settings } from '../src/telemetry/settings';
import { setApiKey } from '../src/ai/claude';
import { setGeminiKey } from '../src/ai/gemini';
import { linkMarkers } from '../src/telemetry/linkMarkers';
const sqlite = require('expo-sqlite');
const fsMock = require('expo-file-system');
const sharing = require('expo-sharing');
const secure = require('expo-secure-store');
const kv = require('expo-sqlite/kv-store');
const { DatabaseSync } = (process as any).getBuiltinModule('node:sqlite');

const SECRET = 'sk-ant-api03-TEST-ONLY-do-not-ship-7f3c9a';
const GEMINI_SECRET = 'AIzaSyTEST-ONLY-do-not-ship-0123456789ab';
const CHANNEL = { key: 'm22_oilp', name: 'Oil pressure', header: '7E0', did: 0x1104, formula: '(A*256+B)/10', unit: 'kPa' };

async function dump() {
  const d = await rawDb();
  const tables = (await d.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")).map((r) => r.name);
  const out: Record<string, unknown[]> = {};
  for (const t of tables) out[t] = await d.getAllAsync(`SELECT * FROM "${t}" ORDER BY rowid`);
  const ver = await d.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  return { tables: out, userVersion: ver?.user_version };
}

describe('backup and restore', () => {
  let before: Awaited<ReturnType<typeof dump>>;
  let file = '';
  const drive = referenceDrive();

  test('record a full trip with everything a backup must carry', async () => {
    const S = drive.samples;
    const id = await createTrip(S[0].t, 'daily');
    for (let i = 0; i < S.length; i += 500) await appendSamples(id, S.slice(i, i + 500));
    for (const e of drive.events) await addWatchEvent(id, e.t, e.kind, e.ms);
    await addWatchEvent(id, S[900].t, 'wristShift', 310, 82);
    await addBookmark(id, S[2000].t);
    await addMod({ at: S[0].t - 86400000, kind: 'mod', title: 'Z1 cold air intake', notes: 'install day' });
    await addMod({ at: S[0].t - 3600000, kind: 'fuel', title: 'Fill-up', octane: '93', notes: null });
    await recordDtcScan([{ code: 'P0300', status: 'pending' }], null, id);
    const sum = await finishTrip(id, S[S.length - 1].t, 'daily', 'obd');
    expect(sum).not.toBeNull();
    expect(sum!.source).toBe('obd');
    // dyno runs: the app stores clean pulls (one row each)
    const d = await rawDb();
    for (const p of sum!.pulls ?? []) await d.runAsync('INSERT INTO dyno_runs (trip_id, at, gear, peak_whp, peak_whp_rpm, peak_tq, peak_tq_rpm, curve) VALUES (?,?,?,?,?,?,?,?)', id, p.t, p.gear, p.peakWhp, p.peakWhpRpm, p.peakTq, p.peakTqRpm, JSON.stringify(p.curve));
    saveCustomChannels([CHANNEL]);
    setSettings({ units: 'metric', catHotC: 55, tireCircM: 2.14 });
    kv.Storage.setItemSync('lastLap', '{"best":92.4}');
    await setApiKey(SECRET);
    await setGeminiKey(GEMINI_SECRET);
    expect(await secure.getItemAsync('anthropic_api_key')).toBe(SECRET);
    // gap markers survive a database round trip with exact timestamps
    const ev = await getTripEvents(id);
    const m = linkMarkers(S, ev);
    expect(m.find((x) => x.kind === 'obdDrop')!.t).toBe(drive.events[0].t);
    expect(m.find((x) => x.kind === 'obdBack')!.t).toBe(drive.events[1].t);
    before = await dump();
    expect(before.tables.telemetry_frames.length).toBe(S.length);
    expect(before.tables.bookmarks.length).toBe(1);
    expect(before.tables.mods_log.length).toBe(2);
    expect(before.tables.dyno_runs.length).toBeGreaterThanOrEqual(3);
    expect(before.tables.dtc_cases.length).toBe(1);
    expect(before.tables.watch_events.length).toBe(3);
  });

  test('export writes one .zlink file without the Anthropic key', async () => {
    const r = await exportBackup();
    expect(r.trips).toBe(1);
    file = decodeURIComponent(sharing.__shared[sharing.__shared.length - 1].uri.replace('file://', ''));
    expect(file.endsWith('.zlink')).toBe(true);
    const bytes = fs.readFileSync(file);
    expect(bytes.includes(Buffer.from(SECRET))).toBe(false);
    expect(bytes.includes(Buffer.from(GEMINI_SECRET))).toBe(false);
    expect(bytes.includes(Buffer.from('sk-ant-'))).toBe(false);
    const b = new DatabaseSync(file, { readOnly: true });
    const meta = Object.fromEntries(b.prepare('SELECT key, value FROM backup_meta').all().map((x: any) => [x.key, x.value]));
    b.close();
    expect(Object.keys(meta).sort()).toEqual(['app', 'createdAt', 'custom', 'format', 'kv', 'settings']);
    expect(JSON.stringify(meta)).not.toMatch(/anthropic|api_key|sk-ant/i);
    expect(JSON.parse(meta.custom)).toEqual([CHANNEL]);
    expect(JSON.parse(meta.settings).units).toBe('metric');
  });

  test('wipe, restore, and every table, setting and Mode 22 formula comes back identical', async () => {
    // wipe: database files, settings, channels, kv, and the key store (a new phone)
    await closeDb();
    for (const f of fs.readdirSync(sqlite.defaultDatabaseDirectory)) fs.rmSync(path.join(sqlite.defaultDatabaseDirectory, f));
    saveCustomChannels([]);
    setSettings({ units: 'imperial', catHotC: 57.2, tireCircM: 2.12 });
    kv.__map.clear();
    secure.__map.clear();
    expect(await listTrips()).toEqual([]);
    await closeDb();

    fsMock.__nextPick = file;
    const r = await restoreBackup();
    expect(r).not.toBeNull();
    expect(r!.trips).toBe(1);
    const after = await dump();
    expect(after).toEqual(before);
    expect(after.tables.backup_meta).toBeUndefined(); // stripped on restore
    expect(customChannels()).toEqual([CHANNEL]);
    expect(settings().units).toBe('metric');
    expect(settings().catHotC).toBe(55);
    expect(settings().tireCircM).toBe(2.14);
    expect(kv.Storage.getItemSync('lastLap')).toBe('{"best":92.4}');
    // the key is not resurrected from the backup: it has to be pasted again on a new phone
    expect(await secure.getItemAsync('anthropic_api_key')).toBeNull();
    const trips = await listTrips();
    expect(trips).toHaveLength(1);
    expect(trips[0].samples).toBe(drive.samples.length);
  });

  test('a file that is not a ZLink backup is refused and nothing is replaced', async () => {
    const junk = path.join(fsMock.__root, 'junk.zlink');
    const j = new DatabaseSync(junk); j.exec('CREATE TABLE x(a)'); j.close();
    fsMock.__nextPick = junk;
    await expect(restoreBackup()).rejects.toThrow(/not a ZLink backup/);
    expect(await listTrips()).toHaveLength(1);
  });
});
