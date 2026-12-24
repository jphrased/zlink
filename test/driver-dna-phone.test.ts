import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import { __setFetch, setGeminiKey } from '../src/ai/gemini';
import { askContext, buildDebriefInput, debriefTrip, spokenRecap } from '../src/ai/raceEngineer';
import { buildSharePrompt } from '../src/ai/sharePrompt';
import { appendSamples, createTrip, deleteTrip, finishTrip, rawDb, setDebrief, type TripSummary } from '../src/db/trips';
import { backfillDna, processDna, setDnaBusy, withRevMatch } from '../src/telemetry/driverDna';
import { setSettings, settings } from '../src/telemetry/settings';
import { loops, shiftDrive } from './fixtures/shiftDrive';

const CRITIQUE = /rev-match target|blip a little|shifts were smooth|% off rev|"quality"|mismatchPct"/;
const record = async (day: number, by: 'car' | 'foot', source: 'obd' | 'sim' | 'phone' = 'obd') => {
  const s = shiftDrive(loops(4, by), { t0: Date.UTC(2026, 11, day, 18) }), id = await createTrip(s[0].t, 'daily');
  await appendSamples(id, s);
  const t = (await finishTrip(id, s[s.length - 1].t, 'daily', source))!;
  // grades as an older build stored them, bad enough to be criticised
  const shifts: TripSummary['shifts'] = [0, 1, 2, 3].map((idx) => ({ idx, from: 3, to: 2, quality: 'rough', mismatchPct: 12, slip: false }));
  const m = (t.moments ?? [])[0];
  return { ...t, shifts, moments: [...(t.moments ?? []), { ...(m ?? { startIdx: 0, endIdx: 1, startTimeMs: t.startedAt, endTimeMs: t.startedAt + 1000, distKm: 0, focusChannels: [] }), id: 'shift-0', category: 'shift', label: '3→2 rough, 12% off rev-match', value: 12 }] } as TripSummary;
};
const rows = async () => (await rawDb()).getAllAsync<{ trip_id: number; record: string }>('SELECT * FROM driver_dna_trips ORDER BY trip_id');

beforeEach(async () => {
  const d = await rawDb();
  for (const t of ['trips', 'telemetry_frames', 'driver_dna_trips']) await d.runAsync(`DELETE FROM ${t}`);
  setSettings({ ai: 'rules' as never, driverDna: true }); setDnaBusy(() => false);
});
afterEach(() => { __setFetch(((...a: any[]) => (fetch as any)(...a)) as any); });

describe('saving per drive', () => {
  test('earlier real drives are read once; demo and phone-only drives never; trips are not changed', async () => {
    const a = await record(13, 'car'); await record(14, 'car', 'sim'); await record(15, 'car', 'phone');
    const before = await (await rawDb()).getAllAsync('SELECT * FROM trips');
    await backfillDna(); await backfillDna();
    expect((await rows()).map((r) => r.trip_id)).toEqual([a.id]);
    expect(await (await rawDb()).getAllAsync('SELECT * FROM trips')).toEqual(before);
    expect((await rows())[0].record).not.toMatch(/lat|lon/);
  });
  test('waits while connected to the car, and does nothing when switched off', async () => {
    await record(13, 'car');
    setDnaBusy(() => true); await backfillDna(); expect(await rows()).toHaveLength(0);
    setDnaBusy(() => false); setSettings({ driverDna: false }); await backfillDna(); expect(await rows()).toHaveLength(0);
  });
  test('a finished drive is added, a deleted one goes, an older record is read again', async () => {
    const a = await record(13, 'car'); await processDna(a.id); expect(await rows()).toHaveLength(1);
    await (await rawDb()).runAsync(`UPDATE driver_dna_trips SET record = '{"v":0}'`); await backfillDna();
    expect(JSON.parse((await rows())[0].record).v).toBeGreaterThan(0);
    await deleteTrip(a.id); expect(await rows()).toHaveLength(0);
    await processDna(a.id); expect(await rows()).toHaveLength(0);
  });
});

describe('AI debrief', () => {
  test('the car matched the revs: no critique on the phone, in the chat context, the share prompt or the spoken recap', async () => {
    const t = await record(13, 'car'), [fair] = await withRevMatch(t);
    expect(fair.revMatchBy).toBe('car');
    const d = await debriefTrip(t, [], true);
    expect(d.text + JSON.stringify(d.insights)).not.toMatch(CRITIQUE); expect(d.text).not.toMatch(/blip/i);
    expect(await askContext(t, [], '50% of your 4 shifts were smooth. You took 2 corners.')).not.toMatch(CRITIQUE);
    expect(buildSharePrompt(fair, settings(), { debrief: 'Next time, blip a little earlier on downshifts.' })).not.toMatch(CRITIQUE);
    expect(spokenRecap(buildDebriefInput(fair))).not.toMatch(/smooth/);
    expect(JSON.stringify(await (await rawDb()).getAllAsync('SELECT summary FROM trips'))).not.toMatch(/revMatchBy/);
  });
  test('the driver blipped: rev-match coaching stays', async () => {
    const t = await record(13, 'foot'), d = await debriefTrip(t, [], true);
    expect(d.text).toMatch(/blip a little earlier/);
    expect(await askContext(t, [], null)).toMatch(/mismatchPct/);
  });
  test('a debrief saved before this rule loses the critique without a new cloud request', async () => {
    const t = await record(13, 'car');
    let calls = 0; __setFetch((async () => { calls++; throw new Error('no'); }) as any);
    await setDebrief(t.id, 'You took 4 corners. Blip earlier on the 3→2.', 'gemini-x');
    expect((await debriefTrip(t)).text).toBe('You took 4 corners.'); expect(calls).toBe(0);
  });
  test('the cloud model is told, gets no grades, and a reply that ignores it is cleaned', async () => {
    setSettings({ ai: 'cloud', aiProvider: 'gemini' }); await setGeminiKey('AIzaSyTEST-ONLY-0123456789abcdefghijklmn');
    let sent = '';
    __setFetch((async (_: string, init: any) => { sent = init.body; return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ debrief: 'Oil stayed cool. Your rev-match was late on the 3→2.', insights: [] }) }] }, finishReason: 'STOP' }] }) }; }) as any);
    const d = await debriefTrip(await record(13, 'car'), [], true);
    expect(d.text).toBe('Oil stayed cool.');
    expect(sent).toMatch(/the car matched the revs itself/); expect(sent).not.toMatch(/off rev-match\b[^"\\]*",|\\"mismatchPct\\":|\\"rough\\":/);
  });
});
