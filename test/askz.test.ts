import { afterEach, describe, expect, test } from '@jest/globals';
/**
 * Free AI loop: multi-trip trends in the debrief, Ask Your Z on Gemini (and optional OpenAI) with the trip,
 * debrief, moments and trends in context, [m:ss] citations, and the ChatGPT share prompt. No GPS anywhere.
 */
import { referenceDrive } from '../src/telemetry/simScript';
import { appendSamples, createTrip, finishTrip, TripSummary } from '../src/db/trips';
import { __setFetch, GEMINI_MODELS, setGeminiKey } from '../src/ai/gemini';
import { __setOpenAiFetch, setOpenAiKey } from '../src/ai/openai';
import { askYourZ, buildDebriefInput, rulesDebrief } from '../src/ai/raceEngineer';
import { buildSharePrompt } from '../src/ai/sharePrompt';
import { setSettings, settings } from '../src/telemetry/settings';
import { computeTrends, parseCitations, stripGps, OPENAI_MODELS, looksLikeOpenAiKey } from '../packages/telemetry-core/src';

type Call = { url: string; headers: Record<string, string>; body: any };
function fake(set: (f: typeof fetch) => void, reply: (c: Call) => { status: number; json: unknown }) {
  const calls: Call[] = [];
  set((async (url: string, init: any) => {
    const c = { url, headers: init.headers, body: JSON.parse(init.body) };
    calls.push(c);
    const r = reply(c);
    return { ok: r.status < 400, status: r.status, json: async () => r.json } as any;
  }) as any);
  return calls;
}
const gem = (text: string) => () => ({ status: 200, json: { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] } });
const hasGps = (s: string, t: TripSummary) => /"(lat|lon|latitude|longitude|shape|heading)"/i.test(s) || (t.shape ?? []).some(([la, lo]) => s.includes(la.toFixed(4)) || s.includes(lo.toFixed(4)));

afterEach(() => { __setFetch(((...a: any[]) => (fetch as any)(...a)) as any); });

const trips: TripSummary[] = [];
async function record(day: number, car: Record<string, unknown>) {
  const d = referenceDrive({ startT: Date.UTC(2026, 10, day, 15, 0, 0), ...car } as any);
  const id = await createTrip(d.samples[0].t, 'backroad');
  await appendSamples(id, d.samples);
  const t = (await finishTrip(id, d.samples[d.samples.length - 1].t, 'backroad', 'obd'))!;
  trips.unshift(t); // newest first, like listTrips
  return t;
}

describe('trends across drives', () => {
  test('three hot drives, then a cooler one: IAT rise per pull shows as improved', async () => {
    for (const day of [1, 3, 5]) await record(day, { catRisePerSec: 1.7, seed: day });
    const cur = await record(8, { catRisePerSec: 0.9, seed: 8 });
    const tr = computeTrends(cur, trips);
    expect(tr.trips).toBe(3);
    const iat = tr.metrics.find((m) => m.key === 'iatRiseC')!;
    expect(iat.current).not.toBeNull();
    expect(iat.baseline).not.toBeNull();
    expect(iat.current!).toBeLessThan(iat.baseline!);
    expect(iat.verdict).toBe('improved');
    expect(tr.lines.some((l) => /Charge-air rise per pull improved/.test(l))).toBe(true);
    expect(iat.series.length).toBe(4);
  });
  test('the debrief input carries the trend and the on-device debrief mentions it', () => {
    const cur = trips[0];
    const i = buildDebriefInput(cur, trips);
    expect(i.trends?.trips).toBe(3);
    expect(i.trends?.changes.join(' ')).toMatch(/improved/);
    expect(rulesDebrief(i)).toMatch(/Compared with your recent drives/);
  });
  test('first drive: no trend, nothing invented', () => {
    const first = trips[trips.length - 1];
    expect(computeTrends(first, trips).trips).toBe(0);
    expect(buildDebriefInput(first, trips).trends).toBeUndefined();
  });
});

describe('Ask Your Z on the free Gemini key', () => {
  test('multi-turn: history goes as turns, context (stats, debrief, moments, trends) as system; no GPS', async () => {
    setSettings({ ai: 'cloud', aiProvider: 'gemini' });
    await setGeminiKey('AIzaSyTEST-ONLY-0123456789abcdefghijklmn');
    const calls = fake(__setFetch, gem('Your 2→3 at [9:31] was the slow one.'));
    const cur = trips[0];
    const r = await askYourZ(cur, [
      { role: 'user', text: 'How were my shifts?' }, { role: 'assistant', text: 'Mostly smooth.' }, { role: 'user', text: 'Which was slowest?' },
    ], { recent: trips, debrief: 'Good drive, watch the heat.' });
    expect(r).toMatchObject({ text: 'Your 2→3 at [9:31] was the slow one.', model: GEMINI_MODELS[0] });
    const b = calls[0].body;
    expect(b.contents.map((c: any) => c.role)).toEqual(['user', 'model', 'user']);
    const sys = b.systemInstruction.parts[0].text as string;
    expect(sys).toMatch(/CONTEXT/);
    expect(sys).toMatch(/Good drive, watch the heat\./);
    expect(sys).toMatch(/Trend vs recent drives/);
    expect(sys).toMatch(/\[12:34\]/); // citation format taught
    expect(hasGps(JSON.stringify(b), cur)).toBe(false);
  });
  test('without a key it says how to fix it instead of failing silently', async () => {
    await setGeminiKey(null);
    await expect(askYourZ(trips[0], [{ role: 'user', text: 'hi' }], { recent: trips, debrief: null })).rejects.toThrow(/Gemini key/);
  });
  test('optional OpenAI key: Chat Completions, bearer key, gpt-5-mini first, no temperature', async () => {
    setSettings({ aiProvider: 'openai' });
    await setOpenAiKey('sk-proj-TESTONLY0123456789abcdefgh');
    const calls = fake(__setOpenAiFetch, () => ({ status: 200, json: { choices: [{ message: { content: 'From OpenAI [1:05].' } }] } }));
    const r = await askYourZ(trips[0], [{ role: 'user', text: 'q' }], { recent: trips, debrief: null });
    expect(r.model).toBe(OPENAI_MODELS[0]);
    expect(calls[0].url).toBe('https://api.openai.com/v1/chat/completions');
    expect(calls[0].headers.Authorization).toBe('Bearer sk-proj-TESTONLY0123456789abcdefgh');
    expect(calls[0].body.messages[0].role).toBe('system');
    expect(calls[0].body.temperature).toBeUndefined();
    expect(hasGps(JSON.stringify(calls[0].body), trips[0])).toBe(false);
    setSettings({ aiProvider: 'gemini' });
    expect(looksLikeOpenAiKey('sk-ant-api03-abcdefghijklmnopqrstuvwxyz')).toBe(false);
  });
});

describe('citations and privacy helpers', () => {
  test('[m:ss] and [h:mm:ss] become clickable times; other brackets stay text', () => {
    const p = parseCitations('At [9:31] and [1:02:03], not [note] or [99].');
    expect(p.filter((x) => 'cite' in x)).toEqual([{ cite: 571, label: '9:31' }, { cite: 3723, label: '1:02:03' }]);
    expect(p.map((x) => ('text' in x ? x.text : `<${x.label}>`)).join('')).toBe('At <9:31> and <1:02:03>, not [note] or [99].');
  });
  test('stripGps removes location keys at any depth', () => {
    expect(stripGps({ a: 1, lat: 2, inner: [{ lon: 3, heading: 4, b: 5, shape: [[1, 2]] }] })).toEqual({ a: 1, inner: [{ b: 5 }] });
  });
  test('Send to AI App prompt (ChatGPT / Gemini / Claude) has trends and m:ss moments, no GPS', () => {
    const cur = trips[0];
    const p = buildSharePrompt(cur, settings(), { recent: trips, debrief: null });
    expect(p).toMatch(/TREND VS MY LAST 3 DRIVES/);
    expect(p).toMatch(/KEY MOMENTS/);
    expect(p).toMatch(/\n- \d+:\d\d /);
    expect(hasGps(p, cur)).toBe(false);
  });
});
