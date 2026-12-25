/**
 * Full ZLink backup: one .zlink file (a SQLite database) with every trip, raw frames, bookmarks,
 * watch events, dyno runs, mods/fuel log, baselines, code history, plus Garage settings and saved
 * Mode 22 channels in a backup_meta table. Restore replaces the database and settings.
 * The Claude API key is NOT included: it stays in the phone's encrypted storage.
 */
import * as SQLite from 'expo-sqlite';
import { Storage } from 'expo-sqlite/kv-store';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { closeDb, rawDb } from './trips';
import { customChannels, saveCustomChannels } from '../telemetry/custom';
import { migrateHeat, setSettings, settings } from '../telemetry/settings';
import { SHIFT_CALIB_KEY } from '../telemetry/shiftCalib';

const FORMAT = 1;
const pathOf = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ''));

export async function exportBackup(): Promise<{ trips: number; bytes: number }> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 16);
  const out = new File(Paths.cache, `ZLink-backup-${stamp}.zlink`);
  if (out.exists) out.delete();
  const d = await rawDb();
  await d.execAsync('PRAGMA wal_checkpoint(TRUNCATE)').catch(() => undefined);
  await d.execAsync(`VACUUM INTO '${pathOf(out.uri).replace(/'/g, "''")}'`);
  // settings + custom channels + other kv entries into the copy
  const dir = pathOf(Paths.cache.uri).replace(/\/$/, '');
  const b = await SQLite.openDatabaseAsync(out.name, {}, dir);
  const kv: Record<string, string> = {};
  for (const k of Storage.getAllKeysSync()) { if (k === 'settings' || k === 'custom') continue; const v = Storage.getItemSync(k); if (v != null) kv[k] = v; }
  await b.execAsync('CREATE TABLE IF NOT EXISTS backup_meta (key TEXT PRIMARY KEY, value TEXT)');
  const meta: [string, string][] = [
    ['format', String(FORMAT)], ['createdAt', String(Date.now())], ['app', 'ZLink'],
    ['settings', JSON.stringify(settings())], ['custom', JSON.stringify(customChannels())], ['kv', JSON.stringify(kv)],
  ];
  for (const [k, v] of meta) await b.runAsync('INSERT OR REPLACE INTO backup_meta (key, value) VALUES (?, ?)', k, v);
  const trips = (await b.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM trips'))?.n ?? 0;
  await b.closeAsync();
  await Sharing.shareAsync(out.uri, { mimeType: 'application/octet-stream', dialogTitle: 'Save ZLink backup' });
  return { trips, bytes: out.size ?? 0 };
}

/** Pick a .zlink file, check it, then replace the database and settings. Restart the app afterwards. */
export async function restoreBackup(): Promise<{ trips: number; createdAt: number } | null> {
  const pick = await File.pickFileAsync();
  if (pick.canceled || !pick.result) return null;
  const tmp = new File(Paths.cache, 'restore.zlink');
  if (tmp.exists) tmp.delete();
  await pick.result.copy(tmp);
  const dir = pathOf(Paths.cache.uri).replace(/\/$/, '');
  const b = await SQLite.openDatabaseAsync(tmp.name, {}, dir);
  let meta: Record<string, string> = {};
  let trips = 0;
  try {
    const rows = await b.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM backup_meta');
    meta = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    trips = (await b.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM trips'))?.n ?? 0;
  } catch {
    await b.closeAsync().catch(() => undefined);
    throw new Error('That file is not a ZLink backup.');
  }
  if (meta.app !== 'ZLink' || Number(meta.format) > FORMAT) { await b.closeAsync(); throw new Error('That file is not a ZLink backup this version can read.'); }
  await b.execAsync('DROP TABLE backup_meta');
  await b.closeAsync();
  // swap the database file
  await closeDb();
  const base: string = SQLite.defaultDatabaseDirectory;
  const dbDir = new Directory(base.startsWith('file:') ? base : 'file://' + base);
  for (const suffix of ['-wal', '-shm']) { const f = new File(dbDir, `zlink.db${suffix}`); if (f.exists) f.delete(); }
  const main = new File(dbDir, 'zlink.db');
  if (main.exists) main.delete();
  await tmp.move(main);
  // settings, channels, other kv. Shift point edits stay as they are on this phone: only an edit in Garage may move those.
  try { if (meta.settings) setSettings(migrateHeat(JSON.parse(meta.settings))); } catch {}
  try { if (meta.custom) saveCustomChannels(JSON.parse(meta.custom)); } catch {}
  try { const kv = JSON.parse(meta.kv || '{}') as Record<string, string>; for (const k in kv) if (k !== SHIFT_CALIB_KEY) Storage.setItemSync(k, kv[k]); } catch {}
  return { trips, createdAt: Number(meta.createdAt) };
}
