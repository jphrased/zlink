import { afterEach, describe, expect, test } from '@jest/globals';
/**
 * Free AI options: Gemini (AI Studio key) as a cloud provider for the race engineer, the "Send to AI App"
 * prompt, and "Paste Debrief" storage. The privacy rule is checked on every payload: no GPS ever leaves.
 */
import { referenceDrive } from '../src/telemetry/simScript';
import { addMod, appendSamples, createTrip, finishTrip, getDebrief, getPastedDebrief, listMods, rawDb, setPastedDebrief, TripSummary } from '../src/db/trips';
import { __setFetch, GEMINI_MODELS, geminiComplete, looksLikeGeminiKey, parseJsonReply, setGeminiKey } from '../src/ai/gemini';
import { cloudReady, modelBadge } from '../src/ai/llm';
import { debriefTrip } from '../src/ai/raceEngineer';
import { buildSharePrompt } from '../src/ai/sharePrompt';
import { setSettings, settings } from '../src/telemetry/settings';
import { setApiKey } from '../src/ai/claude';
const secure = require('expo-secure-store');

const KEY = 'AIzaSyTEST-ONLY-0123456789abcdefghijklmn';
type Call = { url: string; headers: Record<string, string>; body: any };
function fakeFetch(replies: ((c: Call) => { status: number; json: unknown })[]) {
  const calls: Call[] = [];
  __setFetch((async (url: string, init: any) => {
    const c = { url, headers: init.headers, body: JSON.parse(init.body) };
    calls.push(c);
    const r = replies[Math.min(calls.length - 1, replies.length - 1)](c);
    return { ok: r.status < 400, status: r.status, json: async () => r.json } as any;
  }) as any);
  return calls;
}
const ok = (text: string) => () => ({ status: 200, json: { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] } });

/** Anything that looks like a coordinate pair or a GPS field. */
function hasGps(s: string, t: TripSummary) {
  if (/\b(lat|lon|latitude|longitude|shape)\b/i.test(s)) return true;
  return (t.shape ?? []).some(([la, lo]) => s.includes(la.toFixed(4)) || s.includes(lo.toFixed(4)));
}

let trip: TripSummary;
afterEach(() => { __setFetch(((...a: any[]) => (fetch as any)(...a)) as any); });

describe('setup', () => {
  test('record a reference drive', async () => {
    const d = referenceDrive();
    const id = await createTrip(d.samples[0].t, 'backroad');
    await appendSamples(id, d.samples);
    await addMod({ at: d.samples[0].t - 86400000, kind: 'mod', title: 'Front-mount heat exchanger', notes: null });
    await addMod({ at: d.samples[0].t - 3600000, kind: 'fuel', title: 'Fill-up', octane: '93', notes: null });
    trip = (await finishTrip(id, d.samples[d.samples.length - 1].t, 'backroad', 'obd'))!;
    expect(trip).not.toBeNull();
    expect((trip.shifts ?? []).length).toBeGreaterThan(0);
  });
});

describe('Gemini client', () => {
  test('key format check and storage in encrypted storage only', async () => {
    expect(looksLikeGeminiKey(KEY)).toBe(true);
    expect(looksLikeGeminiKey('sk-ant-api03-xyz')).toBe(false);
    await setGeminiKey(KEY);
    expect(await secure.getItemAsync('gemini_api_key')).toBe(KEY);
  });

  test('request: key in a header (not the URL), system prompt as systemInstruction, latest Flash first', async () => {
    const calls = fakeFetch([ok('Nice drive.')]);
    const r = await geminiComplete('SYS', 'USER');
    expect(r).toEqual({ text: 'Nice drive.', model: GEMINI_MODELS[0] });
    expect(calls[0].url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODELS[0]}:generateContent`);
    expect(calls[0].url).not.toContain(KEY);
    expect(calls[0].headers['x-goog-api-key']).toBe(KEY);
    expect(calls[0].body.systemInstruction.parts[0].text).toBe('SYS');
    expect(calls[0].body.contents[0].parts[0].text).toBe('USER');
  });

  test('free-tier rate limit (429) steps down to Flash-Lite; a rejected key does not retry', async () => {
    let calls = fakeFetch([() => ({ status: 429, json: { error: { message: 'quota' } } }), ok('from lite')]);
    expect(await geminiComplete('S', 'U')).toEqual({ text: 'from lite', model: GEMINI_MODELS[1] });
    expect(calls.length).toBe(2);
    calls = fakeFetch([() => ({ status: 400, json: { error: { message: 'API key not valid. Please pass a valid API key.' } } })]);
    await expect(geminiComplete('S', 'U')).rejects.toMatchObject({ kind: 'auth' });
    expect(calls.length).toBe(1);
  });

  test('thought parts are skipped and fenced JSON still parses', async () => {
    fakeFetch([() => ({ status: 200, json: { candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: 'answer' }] } }] } })]);
    expect((await geminiComplete('S', 'U')).text).toBe('answer');
    expect(parseJsonReply<{ a: number }>('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
});

describe('race engineer on Gemini', () => {
  test('provider defaults to Gemini; cloud is ready only with the chosen provider\'s key', async () => {
    expect(settings().aiProvider).toBe('gemini');
    expect(await cloudReady()).toBe(true);
    setSettings({ aiProvider: 'claude' });
    await setApiKey(null);
    expect(await cloudReady()).toBe(false);
    setSettings({ aiProvider: 'gemini' });
  });

  test('debrief + insights come from Gemini, are cached with the model name, and the payload has no GPS', async () => {
    const mid = trip.moments?.[0]?.id ?? 'none';
    const calls = fakeFetch([ok(JSON.stringify({ debrief: 'Gemini says: smoother 2→3 next time.', insights: [{ momentId: mid, summary: 'Look here.' }] }))]);
    const r = await debriefTrip(trip, [], true);
    expect(r.text).toBe('Gemini says: smoother 2→3 next time.');
    expect(r.model).toBe(GEMINI_MODELS[0]);
    expect(modelBadge(r.model)).toBe('GEMINI');
    expect((await getDebrief(trip.id))!.model).toBe(GEMINI_MODELS[0]);
    const body = calls[0].body;
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseJsonSchema.required).toEqual(['debrief', 'insights']);
    expect(hasGps(JSON.stringify(body), trip)).toBe(false);
  });

  test('a Gemini failure falls back to the on-device debrief and says why', async () => {
    fakeFetch([() => ({ status: 500, json: {} })]);
    const r = await debriefTrip(trip, [], true);
    expect(r.model).toBe('rules');
    expect(r.error).toMatch(/Gemini error 500/);
    expect(r.text.length).toBeGreaterThan(20);
  });
});

describe('Send to AI App prompt', () => {
  test('carries shift quality, boost recovery, IAT rise, Push Score and car setup, and never GPS', async () => {
    const p = buildSharePrompt({ ...trip, ambientC: trip.ambientC ?? 20 }, settings(), { mods: await listMods(), debrief: 'On-device note.' });
    for (const s of ['SHIFT QUALITY', 'BOOST RECOVERY', 'IAT rise', `Push Score: ${trip.hardScore}/100`, 'CAR SETUP', '265/40R19', 'Pilot Sport All Season', 'Front-mount heat exchanger', 'On-device note.', 'No GPS']) expect(p).toContain(s);
    expect(p).not.toContain('Fill-up'); // fuel entries are summarised as the current fuel, not listed as mods
    expect(trip.shape?.length).toBeGreaterThan(0);
    expect(hasGps(p.replace('No GPS or location is included on purpose.', ''), trip)).toBe(false);
  });
});

describe('Paste Debrief', () => {
  test('saved apart from the in-app debrief; empty text clears it', async () => {
    const before = await getDebrief(trip.id);
    await setPastedDebrief(trip.id, '  Claude: work on the 3→2 blip.  ', 1765500000000);
    expect(await getPastedDebrief(trip.id)).toEqual({ text: 'Claude: work on the 3→2 blip.', at: 1765500000000 });
    expect(await getDebrief(trip.id)).toEqual(before);
    await setPastedDebrief(trip.id, '   ');
    expect(await getPastedDebrief(trip.id)).toBeNull();
    const cols = (await (await rawDb()).getAllAsync<{ name: string }>('PRAGMA table_info(trips)')).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['ai_chat', 'ai_chat_at']));
  });
});
