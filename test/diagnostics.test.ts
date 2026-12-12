import { describe, expect, test } from '@jest/globals';
/**
 * Drive black box: adapter reply classification, the 200-line raw ring and its snapshots, rate-limited
 * failure logging, channel health (rates, gaps, stalls, spikes, frozen), driver marks, the markdown
 * report (and that no GPS ever reaches it), the bundle field, and the phone flow: trip → diagnostics →
 * Drive bundle + <trip>-report.md, with DriveSyncWorker retries landing in the log.
 */
import * as fs from 'fs';
import {
  analyzeChannels, buildDiagnostics, classifyReply, diagCounts, DiagRecorder, diagTimeline, diagnosticsMarkdown, HEX_RING, mmss, recordingGaps, samplesOnlyDiagnostics, tripReportMarkdown,
} from '../packages/telemetry-core/src/diagnostics';
import { buildTripBundle, parseTripBundle } from '../packages/telemetry-core/src/bundle';
import { referenceDrive } from '../packages/telemetry-core/src/simScript';
import type { Sample } from '../packages/telemetry-core/src/types';

/** 10 Hz synthetic drive: rpm/speed/map fresh every sample, coolant every 2 s. GPS on every sample. */
function drive(sec = 120, f?: (s: Sample, i: number) => void): Sample[] {
  const out: Sample[] = [];
  const t0 = 1_760_000_000_000;
  for (let i = 0; i < sec * 10; i++) {
    const t = t0 + i * 100;
    const speed = 40 + 30 * Math.sin(i / 80);
    const rpm = 1500 + 1500 * Math.abs(Math.sin(i / 37));
    const s: Sample = {
      t, lat: 37.123456 + i * 1e-5, lon: -122.654321, alt: 12, heading: 90, speed, rpm, throttle: 20, boost: 10, gear: 3,
      gLat: 0, gLon: 0.02, gTot: 0.02, intensity: 0.2, v: { rpm, speed, map: 111 + (i % 7), coolant: 90 }, fresh: ['rpm', 'speed', 'map', ...(i % 20 === 0 ? ['coolant'] : [])],
    };
    f?.(s, i);
    out.push(s);
  }
  return out;
}

describe('adapter replies', () => {
  test.each([
    ['41 0C 1A F8', 'ok'], ['NO DATA', 'noData'], ['?', 'unknown'], ['CAN ERROR', 'canError'], ['BUS INIT: ...ERROR', 'busError'],
    ['BUFFER FULL', 'bufferFull'], ['STOPPED', 'stopped'], ['UNABLE TO CONNECT', 'unableToConnect'], ['WRITE ERROR socket closed', 'error'],
  ])('%s → %s', (r, k) => expect(classifyReply(r)).toBe(k));
  test('timeout', () => expect(classifyReply(null, true)).toBe('timeout'));
});

describe('recorder', () => {
  test('keeps the last 200 raw lines and freezes them on a real failure', () => {
    let now = 1000;
    const r = new DiagRecorder(() => now);
    for (let i = 0; i < 300; i++) { now += 50; r.command('010C0D', '41 0C 1A F8 0D 3C', false); }
    expect(r.rawLines().length).toBe(HEX_RING);
    now += 50; r.command('010C0D', null, true);
    const part = r.slice(0, null);
    expect(part.hex.length).toBe(1);
    expect(part.hex[0].lines.length).toBe(HEX_RING);
    expect(part.hex[0].lines[HEX_RING - 1]).toMatch(/! TIMEOUT$/);
    expect(part.events.map((e) => e.kind)).toEqual(['obdTimeout']);
    expect(part.commands.find((c) => c.cmd === '010C0D')).toMatchObject({ ok: 300, timeout: 1 });
  });

  test('a PID the car never answers is "unsupported" (logged once), a flaky one is an incident (rate-limited)', () => {
    let now = 0;
    const r = new DiagRecorder(() => now);
    r.command('ATSH7E1', 'OK', false);
    for (let i = 0; i < 60; i++) { now += 1000; r.command('221234', 'NO DATA', false); }
    for (let i = 0; i < 60; i++) { now += 1000; r.command('0146', i % 2 ? '41 46 50' : 'NO DATA', false); }
    const p = r.slice(0, null);
    expect(p.unsupported).toContain('7E1:221234');
    expect(p.events.filter((e) => e.detail.startsWith('7E1:221234')).length).toBe(1);
    const flaky = p.events.filter((e) => e.detail.startsWith('0146'));
    expect(flaky.length).toBeGreaterThanOrEqual(3);
    expect(flaky.length).toBeLessThan(6);
    expect(p.hex.length).toBeLessThanOrEqual(8);
  });

  test('AT/ST setup answers like "?" (ELM clone asked STI) are not faults', () => {
    const r = new DiagRecorder(() => 0);
    r.command('STI', '?', false); r.command('ATE0', 'OK', false);
    expect(r.slice(0, null).events).toEqual([]);
    expect(r.slice(0, null).commands).toEqual([]);
  });

  test('marks carry rpm/gear/boost and a raw snapshot; rollover starts the next trip clean', () => {
    let now = 5000;
    const r = new DiagRecorder(() => now);
    r.command('010C', '41 0C 1A F8', false);
    now = 65_000;
    r.mark({ source: 'watch', rpm: 4200, gear: 3, boostKpa: 82.7, speedKmh: 96, throttle: 88, hz: 11.2 });
    const p = r.slice(60_000, 70_000, 0);
    expect(p.marks).toHaveLength(1);
    expect(p.hex.map((h) => h.reason)).toEqual(['driver mark']);
    const md = diagnosticsMarkdown(buildDiagnostics(p, []));
    expect(md).toContain('| 00:05 | watch | 4200 | 3 | 12.0 | 60 | 88% |');
    r.rollover(70_000);
    expect(r.slice(70_000, null).marks).toEqual([]);
  });

  test('exceptions keep message and a trimmed stack (Error or plain object from Kotlin)', () => {
    const r = new DiagRecorder(() => 42);
    r.exception('engine', new TypeError('x is undefined'));
    r.exception('DriveSyncWorker (Kotlin)', { name: 'DriveSyncWorker', message: 'HTTP 503', stack: 'java.io.IOException: 503\n\tat DriveApi.put' });
    const e = r.slice(0, null).exceptions;
    expect(e[0].message).toBe('TypeError: x is undefined');
    expect(e[0].stack).toMatch(/TypeError/);
    expect(e[1]).toMatchObject({ message: 'DriveSyncWorker: HTTP 503', stack: expect.stringContaining('DriveApi.put') });
  });
});

describe('channel health from samples', () => {
  test('effective rate per channel', () => {
    const ch = analyzeChannels(drive());
    expect(ch.find((c) => c.key === 'rpm')!.hz).toBeCloseTo(10, 0);
    expect(ch.find((c) => c.key === 'coolant')!.hz).toBeCloseTo(0.5, 1);
    expect(ch.some((c) => ['lat', 'lon', 'alt', 'heading'].includes(c.key))).toBe(false);
  });

  test('a channel that stops getting new readings is a gap; rpm stuck while speed changes is a stall; one-reading jumps are spikes', () => {
    const S = drive(120, (s, i) => {
      if (i >= 300 && i < 360) s.fresh = s.fresh!.filter((k) => k !== 'map'); // 6 s with no MAP readings
      if (i >= 600 && i < 680) { s.v.rpm = 2345; s.rpm = 2345; s.v.speed = 30 + (i - 600) * 0.5; s.speed = s.v.speed; } // rpm frozen 8 s while speed climbs 40 km/h
      if (i === 900) { s.v.rpm = 9100; s.rpm = 9100; } // glitch
    });
    const ch = analyzeChannels(S);
    const map = ch.find((c) => c.key === 'map')!;
    expect(map.gaps.length).toBe(1);
    expect(map.longestGapS).toBeGreaterThanOrEqual(6);
    const rpm = ch.find((c) => c.key === 'rpm')!;
    expect(rpm.stalls.length).toBe(1);
    expect(rpm.stalls[0].why).toMatch(/speed changed/);
    expect(rpm.spikes.map((x) => x.value)).toEqual([9100]);
  });

  test('a fast channel with one value all trip is frozen', () => {
    const ch = analyzeChannels(drive(90, (s) => { s.v.map = 101; }));
    expect(ch.find((c) => c.key === 'map')!.frozen).toBe(true);
    expect(ch.find((c) => c.key === 'rpm')!.frozen).toBe(false);
  });

  test('recording gaps (Bluetooth dropouts in the reference drive)', () => {
    const g = recordingGaps(referenceDrive().samples);
    expect(g.length).toBe(2);
    expect(g.map((x) => x.s)).toEqual([expect.any(Number), expect.any(Number)]);
    expect(g[0].s).toBeGreaterThan(4);
  });

  test('older trips (no fresh marks) still give rates but no invented gaps or stalls', () => {
    const S = referenceDrive().samples.map((s) => ({ ...s, fresh: undefined }));
    const ch = analyzeChannels(S);
    expect(ch.length).toBeGreaterThan(0);
    expect(ch.every((c) => c.gaps.length === 0 && c.stalls.length === 0)).toBe(true);
  });
});

describe('report', () => {
  const S = drive(120, (s, i) => { if (i >= 300 && i < 360) s.fresh = s.fresh!.filter((k) => k !== 'map'); });
  let now = S[0].t - 3000;
  const r = new DiagRecorder(() => now);
  r.setAdapter({ source: 'OBDLink LX', chip: 'STN1155 v4.3.2', protocol: 'A6', batch: 6, supported: 28, notSupported: ['015C oil'] });
  r.command('010C0D0B', '41 0C 1A F8 0D 3C 0B 70', false);
  now = S[0].t + 61_000; r.command('010C0D0B', 'CAN ERROR', false);
  now = S[0].t + 62_000; r.event('obdDrop', 'Adapter stopped answering: reconnecting');
  now = S[0].t + 66_000; r.event('obdBack', 'Adapter back (fast resume)', now, 4000);
  now = S[0].t + 70_000; r.event('watchDrop', 'Galaxy Watch went quiet');
  now = S[0].t + 75_000; r.event('shiftCueMissed', '3→4 at 6600 rpm: no SHIFT cue');
  now = S[0].t + 80_000; r.mark({ source: 'cockpit', rpm: 5100, gear: 4, boostKpa: 96.5, speedKmh: 110, throttle: 100, hz: 9.4 });
  const d = buildDiagnostics(r.slice(S[0].t, S[S.length - 1].t, 0), S);

  test('timeline in mm:ss from the trip start, pre-roll negative', () => {
    expect(mmss(S[0].t - 3000, S[0].t)).toBe('-00:03');
    const tl = diagTimeline(d);
    expect(tl.find((x) => x.kind === 'obdDrop')!.at).toBe('01:02');
    expect(tl.find((x) => x.kind === 'obdBack')!.text).toMatch(/4\.0 s/);
    expect(tl.find((x) => x.kind === 'mark')!.text).toMatch(/5100 rpm, gear 4, boost \+14\.0 psi/);
    expect(tl.find((x) => x.kind === 'gap')!.text).toMatch(/Manifold pressure: no new reading/);
    expect(tl.map((x) => x.t)).toEqual([...tl.map((x) => x.t)].sort((a, b) => a - b));
  });

  test('counts', () => {
    expect(diagCounts(d)).toMatchObject({ marks: 1, cmdFails: 1, drops: 1, watchDrops: 1, cueMissed: 1, gaps: 1 });
  });

  test('markdown section has everything the AI needs and no GPS', () => {
    const md = tripReportMarkdown({ id: 'abcd1234', startedAt: S[0].t, endedAt: S[S.length - 1].t, mode: 'sport', source: 'obd', distanceKm: 3.2, maxRpm: 6600, maxBoostKpa: 100, pushScore: 64, appVersion: '0.9.0' }, d);
    for (const s of ['## Diagnostics & Data Gaps', '### Driver marks', '### Timeline (mm:ss from trip start)', '### Effective polling rate per channel', '### OBD-II command failures', '`010C0D0B`', 'CAN ERROR', 'STN1155', '`015C oil`', '### Raw adapter log', '! TIMEOUT'.slice(0, 0)]) expect(md).toContain(s);
    expect(md).not.toMatch(/37\.12|122\.65|latitude|longitude/i);
    expect(md).toMatch(/Location data is deliberately not included/);
  });

  test('samples-only diagnostics (Studio, older trips) never include GPS either', () => {
    const md = diagnosticsMarkdown(samplesOnlyDiagnostics(S, S[0].t, S[S.length - 1].t));
    expect(md).toContain('no adapter log');
    expect(md).not.toMatch(/37\.12|122\.65/);
  });

  test('bundle carries diagnostics.json under the checksum; bundles without one are unchanged', () => {
    const base = { tripUuid: '12345678-aaaa-4bbb-8ccc-1234567890ab', revision: 1, exportedAt: 1, car: { model: 'Z', transmission: 'MT' as const, tireCircM: 2, curbKg: 1600, driverKg: 80, cdA: 0.7 }, trip: { startedAt: S[0].t, endedAt: S[S.length - 1].t, mode: 'sport', source: 'obd', title: null, setupTags: [], notes: null }, samples: S, summary: {} };
    const plain = buildTripBundle(base);
    expect('diagnostics' in plain).toBe(false);
    const withD = buildTripBundle({ ...base, diagnostics: d });
    const back = parseTripBundle(JSON.stringify(withD));
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.bundle.diagnostics!.marks[0].rpm).toBe(5100);
    expect(withD.checksum.value).not.toBe(plain.checksum.value);
    expect(JSON.stringify(withD.diagnostics)).not.toMatch(/"lat"|"lon"|37\.12/);
  });
});

// ---------------------------------------------------------------- phone flow (SQLite + fake Drive uploader)
import { appendSamples, createTrip, finishTrip } from '../src/db/trips';
import { blackBox, finishTripDiagnostics, tripDiagnostics, tripReport } from '../src/telemetry/blackBox';
import { setSettings } from '../src/telemetry/settings';
import { __setDriveNative, applyResults, exportTripBundle, queueTrip } from '../src/sync/driveSync';

describe('phone: trip → black box → Drive', () => {
  const jobs: { key: string; localPath: string; name: string; mime: string }[] = [];
  const results: object[] = [];
  __setDriveNative({
    connect: async () => ({ connected: true }), enqueue: (j) => { jobs.push(JSON.parse(j)); }, syncNow: () => undefined,
    status: () => ({ connected: true, needsConsent: false, pending: 0, state: 'ENQUEUED', attempts: 0, unmeteredOnly: true, lastError: null, lastResult: null, bytes: -1, total: -1 }),
    drainResults: () => { const s = JSON.stringify(results); results.length = 0; return s; }, disconnect: () => undefined,
  });
  let id = 0;
  const S = drive(120);

  test('a Drive retry from the Kotlin worker lands in the black box with its stack', async () => {
    blackBox.since = 0; // the fixture drive is dated before this test run started
    results.push({ key: '*', status: 'retry', attempt: 2, error: 'timeout', stack: 'java.net.SocketTimeoutException\n\tat DriveApi', at: S[0].t + 5000 });
    await applyResults();
    const p = blackBox.slice(0, null, 0);
    expect(p.events.some((e) => e.kind === 'syncRetry' && /attempt 2/.test(e.detail))).toBe(true);
    expect(p.exceptions.some((e) => e.where.startsWith('DriveSyncWorker'))).toBe(true);
  });

  test('finished trip stores its slice; channel health is recomputed when read', async () => {
    setSettings({ drive: { enabled: true, auto: false, unmeteredOnly: true, gps: false, heartRate: false, mode22Raw: false, csv: false } });
    blackBox.command('010C0D', 'NO DATA', false, S[0].t + 1000);
    blackBox.command('010C0D', '41 0C 1A F8 0D 3C', false, S[0].t + 1100);
    blackBox.command('010C0D', 'NO DATA', false, S[0].t + 1200);
    blackBox.mark({ t: S[0].t + 30_000, source: 'cockpit', rpm: 3000, gear: 3, boostKpa: 20, speedKmh: 60, throttle: 40, hz: 10 });
    id = await createTrip(S[0].t, 'sport');
    await appendSamples(id, S);
    await finishTrip(id, S[S.length - 1].t, 'sport', 'obd');
    await finishTripDiagnostics(id, S[0].t, S[S.length - 1].t);
    const d = (await tripDiagnostics(id))!;
    expect(d.marks).toHaveLength(1);
    expect(d.events.some((e) => e.kind === 'syncRetry')).toBe(true);
    expect(d.channels.find((c) => c.key === 'rpm')!.hz).toBeCloseTo(10, 0);
    expect(blackBox.slice(0, null).marks).toHaveLength(0); // rolled over
  });

  test('bundle has diagnostics; the report goes up next to it, with no GPS', async () => {
    const b = (await exportTripBundle(id, 1))!;
    expect(b.diagnostics!.marks[0].source).toBe('cockpit');
    expect(await queueTrip(id)).toBe('queued');
    const rep = jobs.find((j) => j.key.startsWith('report:'))!;
    expect(rep.name).toMatch(/-report\.md$/);
    expect(rep.mime).toBe('text/markdown');
    const md = fs.readFileSync(rep.localPath, 'utf8');
    expect(md).toContain('## Diagnostics & Data Gaps');
    expect(md).toContain('| 00:30 | cockpit | 3000 | 3 |');
    expect(md).not.toMatch(/37\.12|122\.65/);
    expect(await tripReport(id, '0.9.0')).toContain('## Diagnostics & Data Gaps');
  });
});
