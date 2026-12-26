import { beforeAll, describe, expect, test } from '@jest/globals';
/**
 * AI Coach across all drives (phone and Studio): what is compared, what is left blank, the drive tags, the look-up of
 * other drives' details, and that no location ever goes along.
 */
import { __setFetch, setGeminiKey } from '../src/ai/gemini';
import { askAllDrives, allDrivesChatPrompt, askContext, zTools } from '../src/ai/raceEngineer';
import { appendSamples, createTrip, finishTrip, listTrips, rawDb, type TripSummary } from '../src/db/trips';
import { referenceDrive } from '../src/telemetry/simScript';
import { setSettings } from '../src/telemetry/settings';
import { askFleet, fleetSections, type FleetTrip, localStamp, parseDriveTags, parseNeed } from '../packages/telemetry-core/src/askAll';
import { measuredOnly, trustedMoments } from '../packages/telemetry-core/src/trends';
import { demoTrip } from '../packages/telemetry-core/src/fixtures';
import type { TripBundle } from '../packages/telemetry-core/src/bundle';
import { driveRef, readShifts, studioFleetPrompt } from '../desktop/src/aiContext';

const NEW = Date.UTC(2026, 11, 26, 18), DAY = 86400000;
const drive = (n: number, at: number, x: Partial<FleetTrip> = {}): FleetTrip => ({ ref: String(n), id: n, startedAt: at, endedAt: at + 30 * 60000, mode: 'backroad', source: 'obd', short: false,
  distanceKm: 20, maxSpeed: 100 + n, maxRpm: 6000, maxBoost: 90, maxOil: 90 + n, airSource: 'intake', maxCat: 40, hardScore: 50, maxLatG: 0.6,
  health: { knockMeasured: false, knockEvents: 3, heatSoakSec: 0 }, runs: [], pulls: [], shifts: [], ...x });
const sect = (s: Record<string, unknown>, start: string) => String(Object.entries(s).find(([k]) => k.startsWith(start))?.[1]);
/** one drive's row as { column: cell } */
const row = (s: Record<string, unknown>, ref: string) => {
  const [head, ...rows] = sect(s, 'Drive by drive').split('\n').map((l) => l.split('|'));
  const r = rows.find((c) => c[0].startsWith(`#${ref} `))!;
  return Object.fromEntries(head.map((h, i) => [h, r[i]]));
};

describe('the comparison', () => {
  test('a reading no drive has is named as missing, one drive lacking it is blank, and neither is a zero', () => {
    const s = fleetSections([drive(1, NEW, { maxOil: null }), drive(2, NEW + DAY)], { refs: true });
    expect(row(s, '1').maxOilC).toBe(''); expect(row(s, '2').maxOilC).toBe('92');
    const missing = /Not measured on any drive: (.*)/.exec(sect(s, 'All drives, totals'))![1];
    expect(missing).toMatch(/knock/); expect(missing).toMatch(/heat soak/); expect(missing).toMatch(/0-60 mph/);
    expect(sect(s, 'Drive by drive')).not.toMatch(/knockEvents|heatSoakSec|zeroTo60s/);
  });
  test('G, corners and Push Score from before the G fix are not compared', () => {
    const s = fleetSections([drive(1, NEW - 5 * DAY, { hardScore: 88, corners: [1, 2] }), drive(2, NEW)], { refs: true });
    expect([row(s, '1').pushScore, row(s, '1').maxCorneringG, row(s, '1').corners ?? '']).toEqual(['', '', '']);
    expect([row(s, '2').pushScore, row(s, '2').maxCorneringG]).toEqual(['50', '0.6']);
    expect(sect(s, 'Records')).toMatch(/highest pushScore: 50 on #2/);
    expect(sect(s, 'All drives, totals')).toMatch(/blank on 1 drive from before/);
    expect(sect(fleetSections([drive(1, NEW - 5 * DAY)]), 'All drives, totals')).not.toMatch(/Not measured[^\n]*Push Score/);
    const old = { startedAt: NEW - 5 * DAY, source: 'obd', airSource: 'intake' };
    expect(measuredOnly({ pushScore: 1, maxOilC: 90, smoothness: { maxLatG: 0.4, pctWot: 5 }, thermal: { heatSoakSec: 0 } }, old)).toEqual({ maxOilC: 90, smoothness: { pctWot: 5 }, thermal: {} });
    expect(trustedMoments([{ category: 'corner', label: 'Bend 1: 0.42 g' }, { category: 'bookmark', label: 'Driver bookmark: 80 km/h, 3000 rpm, gear 3, 0.42 g' }], old).map((m) => m.label)).toEqual(['Driver bookmark: 80 km/h, 3000 rpm, gear 3']);
  });
  test('demo drives and errands are left out, and it says so', () => {
    const s = fleetSections([drive(1, NEW), drive(2, NEW + DAY, { source: 'sim', maxSpeed: 260 }), drive(3, NEW + 2 * DAY, { short: true })], { refs: true });
    expect(sect(s, 'All drives, totals')).toMatch(/1 real drive .*\nLeft out: 1 demo drive, 1 short errand\./);
    expect(JSON.stringify(s)).not.toMatch(/260/);
    expect(JSON.stringify(fleetSections([drive(2, NEW, { source: 'sim' })]))).toMatch(/No real drives/);
  });
  test('medians carry how many drives measured the number', () => {
    const s = fleetSections([1, 2, 3, 4].map((n) => drive(n, NEW + n * DAY, n === 4 ? { maxOil: null } : {})), {});
    const [head, latest, before] = sect(s, 'Medians').split('\n').map((l) => l.split('|')), i = head.indexOf('maxOilC');
    expect([latest[0], latest[i]]).toEqual(['latest 2', '93 (1)']); expect([before[0], before[i]]).toEqual(['2 before that', '91.5 (2)']);
  });
  test('without tags drives go by local date, with the open one marked', () => {
    const at = new Date(2026, 11, 26, 23, 30).getTime();
    expect(localStamp(at)).toBe('2026-12-26 Sat 23:30');
    expect(sect(fleetSections([drive(1, at)], { current: '1' }), 'Drive by drive')).toMatch(/^2026-12-26 Sat 23:30 \(THIS DRIVE\)/m);
  });
});

describe('drive tags and look-ups', () => {
  const known = (r: string) => ['12', '14', 'a1b2c3d4'].includes(r);
  test('tags become links; unknown drives and other brackets stay text', () => {
    expect(parseDriveTags('Best was [#12 9:31], then [#14, #a1b2c3d4]. Not [#99] or [note].', known)).toEqual([
      { text: 'Best was ' }, { ref: '12', sec: 571 }, { text: ', then ' }, { ref: '14', sec: null }, { text: ', ' }, { ref: 'a1b2c3d4', sec: null }, { text: '. Not [#99] or [note].' }]);
    expect(parseDriveTags('[#12 1:02:03]', known)).toEqual([{ ref: '12', sec: 3723 }]);
  });
  test('NEED is recognised only when it is the whole reply', () => {
    expect(parseNeed('NEED #12 #14')).toEqual(['12', '14']); expect(parseNeed('NEED [#12], [#14].')).toEqual(['12', '14']);
    expect(parseNeed('You NEED #12 to cool down')).toBeNull(); expect(parseNeed('NEED #12 because it was hot')).toBeNull();
  });
  const run = async (replies: string[], detail: string[] = []) => {
    const asked: [string[], boolean][] = [];
    const r = await askFleet({ turns: [{ role: 'user', text: 'q' }], latest: '14', detail, known, prompt: (d, f) => { asked.push([d, f]); return ''; }, chat: async () => ({ text: replies[asked.length - 1], model: 'm' }) });
    return { asked, r };
  };
  test('an answer costs one request; a look-up costs two, never more', async () => {
    expect((await run(['Fine.'])).asked).toEqual([[['14'], false]]);
    const two = await run(['NEED #12 #99', 'It was 2>3.']);
    expect(two.asked).toEqual([[['14'], false], [['14', '12'], true]]);
    expect(two.r).toEqual({ text: 'It was 2>3.', model: 'm', detail: ['12'] });
    const stuck = await run(['NEED #12', 'NEED #12']);
    expect(stuck.asked).toHaveLength(2); expect(stuck.r.text).toMatch(/could not work that out/);
    expect((await run(['Yes.'], ['12'])).asked).toEqual([[['14', '12'], false]]); // the follow-up keeps them
  });
});

describe('phone', () => {
  let trips: TripSummary[];
  const sent: string[] = [];
  let replies: string[] = [];
  beforeAll(async () => {
    for (const t of ['trips', 'telemetry_frames', 'driver_dna_trips']) await (await rawDb()).runAsync(`DELETE FROM ${t}`);
    for (const [day, source] of [[26, 'obd'], [27, 'obd'], [28, 'sim']] as const) {
      const d = referenceDrive({ startT: Date.UTC(2026, 11, day, 18), seed: day } as never), id = await createTrip(d.samples[0].t, 'backroad');
      await appendSamples(id, d.samples); await finishTrip(id, d.samples[d.samples.length - 1].t, 'backroad', source);
    }
    trips = await listTrips();
    setSettings({ ai: 'cloud', aiProvider: 'gemini' }); await setGeminiKey('AIzaSyTEST-ONLY-0123456789abcdefghijklmn');
    __setFetch((async (_: string, init: { body: string }) => { sent.push(init.body); return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: replies.shift() }] }, finishReason: 'STOP' }] }) }; }) as never);
  });
  const noGps = (s: string) => { expect(s).not.toMatch(/\\?"(lat|lon|shape|heading|elevationM)\\?":/); for (const t of trips) for (const p of t.shape ?? []) expect(s).not.toContain(p[0].toFixed(4)); };

  test('asks with no trip chosen: every real drive in the table, details of the latest real one, then of the one it needs', async () => {
    expect(trips[0].shape!.length).toBeGreaterThan(2); // there is a route to leak
    const [, newer, older] = trips.map((t) => t.id);
    replies = [`NEED #${older}`, `[#${older}] was slower.`];
    const r = await askAllDrives([{ role: 'user', text: 'Compare my two drives' }], { trips, mods: [], detail: [] });
    expect(r.text).toBe(`[#${older}] was slower.`); expect(r.detail).toEqual([String(older)]);
    const [a, b] = sent.map((x) => JSON.parse(x).systemInstruction.parts[0].text as string);
    for (const id of [newer, older]) expect(a).toMatch(new RegExp(`^#${id} 2026-12-2`, 'm'));
    expect(a).toMatch(/Left out: 1 demo drive/);
    expect(a).toContain(`Details of #${newer}: Shifts in order`); expect(a).not.toContain(`Details of #${older}: Shifts`);
    expect(b).toContain(`Details of #${older}: Shifts in order`); expect(b).not.toMatch(/reply with only: NEED/);
    sent.forEach(noGps);
    expect(a.length).toBeLessThan(40000);
  });
  test('the prompt for another AI app and the chat inside a trip carry the comparison too', async () => {
    const p = await allDrivesChatPrompt(trips, [], 'Which was hotter?');
    expect(p).toMatch(/My question: Which was hotter\?$/); expect(p).not.toMatch(/\[#|NEED/); noGps(p);
    const c = await askContext(trips[2], trips, null);
    expect(c.match(/\(THIS DRIVE\)/g)).toHaveLength(1); expect(sect({ 'Drive by drive': c }, 'Drive')).toMatch(/2026-12-27/); noGps(c);
  });
  test("Claude's database tool can't read the route out of a stored summary", async () => {
    const sql = zTools(async () => trips).find((t) => t.def.name === 'sql_select')!;
    const out = JSON.stringify(await sql.run({ sql: 'SELECT summary FROM trips' }));
    expect(out).toMatch(/maxOil/); noGps(out);
    await expect(sql.run({ sql: "SELECT json_extract(summary, '$.shape') FROM trips" })).rejects.toThrow(/Location/);
  });
});

describe('Studio', () => {
  test('compares the library with no trip open: tags per drive, details on request, setup changes, no GPS', async () => {
    const demo = demoTrip(), at = (n: number, tags: string[]): TripBundle => ({ ...demo, tripUuid: `0000000${n}-aaaa`, trip: { ...demo.trip, source: 'obd', setupTags: tags, startedAt: demo.trip.startedAt + n * DAY, endedAt: demo.trip.endedAt! + n * DAY } });
    const lib = [demo, at(1, ['stock']), at(2, ['stock', 'intake'])];
    await readShifts(lib);
    const p = studioFleetPrompt(lib, 'us', [driveRef(lib[2])], { tags: true });
    expect(p).toMatch(/2 real drives/); expect(p).toMatch(/^#00000001 /m); expect(p).toMatch(/^#00000002 /m); expect(p).toMatch(/up23ms/);
    expect(p).toContain('Details of #00000002: Moments'); expect(p).not.toContain('Details of #00000001'); expect(p).toMatch(/first drive with: intake/);
    expect(p).not.toMatch(/"(lat|lon|shape|heading|alt)"\s*:/i); expect(p).not.toContain(String(demo.columns.lat!.find((x) => x != null)));
  });
});
