import { describe, expect, test } from '@jest/globals';
/**
 * Google Drive trip inbox, phone side, with a fake uploader standing in for the native WorkManager module:
 * a finished trip is queued once with a stable UUID, an unchanged trip is never uploaded twice, an edit
 * (new AI debrief) goes up as revision 2 of the SAME Drive file key, privacy opt-ins are honoured in the file
 * that actually leaves the phone, and the status badge says what's happening.
 */
import * as fs from 'fs';
import { csvText } from '../src/db/export';
import { pullSession } from '../src/telemetry/simScript';
import { appendSamples, createTrip, finishTrip, rawDb, setDebrief, tripsPendingDrive } from '../src/db/trips';
import { setSettings } from '../src/telemetry/settings';
import { saveScanReport } from '../src/telemetry/custom';
import { __setDriveNative, applyResults, onTripFinished, catchUpDrive, queueDocs, queueTrip, syncNow, syncStatus, tripUuid } from '../src/sync/driveSync';
import { parseTripBundle } from '../packages/telemetry-core/src/bundle';

type Job = { key: string; localPath: string; name: string; folder: string; revision: number; sha256: string; appProperties: Record<string, string> };
const jobs: Job[] = [];
const results: object[] = [];
let unmetered: boolean[] = [];
__setDriveNative({
  connect: async () => ({ connected: true }),
  enqueue: (j, u) => { jobs.push(JSON.parse(j)); unmetered.push(u); },
  syncNow: (u) => { unmetered.push(u); },
  status: () => ({ connected: true, needsConsent: false, pending: jobs.length, state: 'ENQUEUED', attempts: 0, unmeteredOnly: true, lastError: null, lastResult: null, bytes: -1, total: -1 }),
  drainResults: () => { const s = JSON.stringify(results); results.length = 0; return s; },
  disconnect: () => undefined,
});
/** the fake worker "uploads" everything queued */
const uploadAll = () => { while (jobs.length) { const j = jobs.shift()!; results.push({ key: j.key, revision: j.revision, sha256: j.sha256, fileId: `drive-${j.key}`, status: 'uploaded', at: Date.now() }); } };

describe('Drive trip inbox (phone side)', () => {
  let id = 0;
  test('setup: one finished drive with heart rate and GPS in the samples', async () => {
    setSettings({ drive: { enabled: true, auto: true, unmeteredOnly: true, gps: false, heartRate: false, csv: false } });
    const S = pullSession({}, 2).samples.map((x) => ({ ...x, v: { ...x.v, hr: 120 }, fresh: ['rpm', 'speed', 'throttle', 'map'] }));
    id = await createTrip(S[0].t, 'drag');
    await appendSamples(id, S);
    await finishTrip(id, S[S.length - 1].t, 'drag', 'obd');
  });

  test('queued once, Wi-Fi only by default, with a stable UUID and a valid checksummed bundle', async () => {
    expect(await queueTrip(id)).toBe('queued');
    const j = jobs.find((x) => x.key.startsWith('trip:'))!;
    expect(j.key).toBe(`trip:${await tripUuid(id)}`);
    expect(j.folder).toBe('trips');
    expect(j.revision).toBe(1);
    expect(unmetered.every(Boolean)).toBe(true);
    const r = parseTripBundle(fs.readFileSync(j.localPath, 'utf8'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.bundle.checksum.value).toBe(j.sha256);
    // privacy defaults: no route, no heart rate
    expect(r.bundle.columns.lat).toBeUndefined();
    expect(r.bundle.columns['v.hr']).toBeUndefined();
    expect(r.bundle.privacy).toEqual({ gps: false, heartRate: false, mode22Raw: false });
    // honest capture rates: recorded fresh keys survive the database
    expect(r.bundle.channels.find((c) => c.key === 'rpm')?.readings).toBe('recorded');
  });

  test('uploaded → applied → never uploaded again while unchanged', async () => {
    uploadAll();
    expect(await applyResults()).toBeGreaterThan(0);
    expect(await queueTrip(id)).toBe('unchanged');
    expect((await syncStatus()).tone).toBe('ok');
  });

  test('an edit goes up as revision 2 of the same Drive file key', async () => {
    await setDebrief(id, 'New debrief text', 'rules');
    expect(await queueTrip(id)).toBe('queued');
    const j = jobs.find((x) => x.key.startsWith('trip:'))!;
    expect(j.revision).toBe(2);
    expect(j.key).toBe(`trip:${await tripUuid(id)}`);
    expect((await syncStatus()).tone).toBe('pending');
    uploadAll(); await applyResults();
    expect(await queueTrip(id)).toBe('unchanged');
  });

  test('opt-ins: precise GPS and heart rate are in the file only when switched on', async () => {
    setSettings({ drive: { enabled: true, auto: true, unmeteredOnly: false, gps: true, heartRate: true, csv: true } });
    expect(await queueTrip(id)).toBe('queued'); // different content (route + HR) = new revision
    const j = jobs.find((x) => x.key.startsWith('trip:'))!;
    const r = parseTripBundle(fs.readFileSync(j.localPath, 'utf8'));
    expect(r.ok && r.bundle.columns.lat && r.bundle.columns['v.hr']).toBeTruthy();
    const csv = jobs.find((x) => x.key.startsWith('csv:') && x.name.endsWith('.csv'))!;
    const cols = fs.readFileSync(csv.localPath, 'utf8').split('\n')[0].split(',');
    expect(cols).toEqual(expect.arrayContaining(['lat', 'lon', 'hr'])); // the CSV has heart rate too
    expect(unmetered[unmetered.length - 1]).toBe(false);
    uploadAll(); await applyResults();
  });

  test('the CSV copy keeps the route and heart rate on the phone unless they are switched on', () => {
    const S = pullSession({}, 1).samples.map((x) => ({ ...x, v: { ...x.v, hr: 120, turnG: 0.2 } }));
    const cols = (inc?: { gps: boolean; heartRate: boolean }) => csvText(S, inc).split('\n')[0].split(',');
    expect(cols()).toEqual(expect.arrayContaining(['lat', 'lon', 'alt_m', 'heading_deg', 'hr', 'turnG']));
    const none = cols({ gps: false, heartRate: false });
    for (const k of ['lat', 'lon', 'alt_m', 'heading_deg', 'hr']) expect(none).not.toContain(k);
    expect(none).toContain('turnG');
    const rows = csvText(S, { gps: false, heartRate: false }).split('\n');
    expect(rows[1].split(',')).toHaveLength(none.length);
  });

  test('baseline, Mode 22 channels and service log go to their folders, only when changed', async () => {
    const q = await queueDocs();
    expect(q.sort()).toEqual(['baseline', 'maintenance', 'mode22']);
    expect(jobs.map((j) => j.folder).sort()).toEqual(['baseline', 'baseline', 'maintenance']);
    uploadAll(); await applyResults();
    expect(await queueDocs()).toEqual([]);
    // a guided scan that found nothing goes up too, so it can be looked into without Copy Result
    saveScanReport('park', 'ZLink parking brake scan');
    expect(await queueDocs()).toEqual(['scans']);
    uploadAll(); await applyResults();
    expect(await queueDocs()).toEqual([]);
  });

  test('Sync Now and auto-upload after a trip', async () => {
    const r = await syncNow();
    expect(r.queued).toBe(0);
    expect(r.unchanged).toBe(1);
    setSettings({ drive: { enabled: false, auto: true, unmeteredOnly: true, gps: false, heartRate: false, csv: false } });
    onTripFinished(id);
    await new Promise((res) => setTimeout(res, 50));
    expect(jobs.length).toBe(0); // sync off: nothing leaves the phone
  });
});

test('a long drive asks for a zipped copy, and the two of Jan 1 go up once more although nothing changed', async () => {
  setSettings({ drive: { enabled: true, auto: true, unmeteredOnly: true, gps: false, heartRate: false, csv: false } });
  const S = pullSession({}, 2).samples, id = await createTrip(S[0].t, 'drag');
  await appendSamples(id, S); await finishTrip(id, S[S.length - 1].t, 'drag', 'obd');
  expect(await onTripFinished(id)).toBe('queued');
  const j = jobs.find((x) => x.key.startsWith('trip:')) as Job & { gzipName: string; gzipOver: number };
  expect(j.gzipName).toMatch(/\.json\.gz$/); expect(j.gzipOver).toBeLessThan(10_000_000);
  uploadAll(); await applyResults();
  expect(await onTripFinished(id)).toBe('unchanged');
  await (await rawDb()).runAsync('UPDATE trips SET drive_pending = 2 WHERE id = ?', id);
  await catchUpDrive();
  expect(jobs.filter((x) => x.key.startsWith('trip:')).map((x) => x.revision)).toEqual([1]);
  expect(await tripsPendingDrive()).toEqual([]);
  uploadAll(); await applyResults();
  expect(await onTripFinished(id)).toBe('unchanged');
  const worker = fs.readFileSync(`${__dirname}/../modules/zlink-drive/android/src/main/java/com/jay/zlinkdrive/DriveSyncWorker.kt`, 'utf8');
  expect(worker).toContain('"gzipName"'); expect(worker).toContain('"gzipOver"'); expect(worker).toContain('"zipped"');
});

test('finalized trip handoff survives a failed enqueue and is retried without duplicate upload', async () => {
  setSettings({drive:{enabled:true,auto:true,unmeteredOnly:true,gps:false,heartRate: false, csv:false}});
  const S=pullSession({},2).samples;
  const data=Array.from({length:130},(_,i)=>({...S[i%S.length],t:1700000000000+i*1000,speed:60}));
  const id=await createTrip(data[0].t,'daily');
  await appendSamples(id,data);
  await finishTrip(id,data.at(-1)!.t,'daily','obd');
  const uuid=await tripUuid(id);
  let fail=true; const saved:string[]=[];
  __setDriveNative({
    connect:async()=>({connected:true}), enqueue:(j)=>{ const k=JSON.parse(j).key; if(fail && k===`trip:${uuid}`){fail=false;throw Error('queue unavailable');} saved.push(k); },
    syncNow:()=>undefined,status:()=>({connected:true,needsConsent:false,pending:0,state:'ENQUEUED',attempts:0,unmeteredOnly:true,lastError:null,lastResult:null,bytes:-1,total:-1}),drainResults:()=> '[]',disconnect:()=>undefined,
  });
  expect(await onTripFinished(id)).toBe('error');
  expect(await tripsPendingDrive()).toContain(id);
  await catchUpDrive(); await catchUpDrive();
  expect(await tripsPendingDrive()).not.toContain(id);
  expect(saved.filter(k=>k===`trip:${uuid}`)).toHaveLength(1);
});
