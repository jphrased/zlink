/**
 * Cloud LLM access, free option: Google's Gemini API with the owner's own AI Studio key.
 *
 * - Get a free key at aistudio.google.com (starts with "AIza"). It is pasted in Garage → AI Race Engineer
 *   and kept in Android's encrypted storage (expo-secure-store), never in the trip database, exports or logs.
 * - Same privacy rule as Claude: only structured trip stats leave the phone. No GPS route, no coordinates.
 * - Plain REST over fetch (no SDK). Free-tier models change often, so ZLink asks for the rolling
 *   "latest" Flash alias and steps down to Flash-Lite when that one is busy or rate limited.
 * - Fails soft: callers fall back to the on-device rules debrief.
 */
import * as SecureStore from 'expo-secure-store';

const KEY = 'gemini_api_key';
const API = 'https://generativelanguage.googleapis.com/v1beta/models';
/** Tried in order. A 404 (model retired), 429 (free-tier quota) or 5xx moves on to the next one. */
export const GEMINI_MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest'];

let cached: string | null | undefined;
export async function getGeminiKey(): Promise<string | null> {
  if (cached !== undefined) return cached;
  cached = await SecureStore.getItemAsync(KEY).catch(() => null);
  return cached;
}
export async function setGeminiKey(key: string | null) {
  cached = key?.trim() || null;
  if (cached) await SecureStore.setItemAsync(KEY, cached);
  else await SecureStore.deleteItemAsync(KEY);
}
export const hasGeminiKey = async () => !!(await getGeminiKey());
/** AI Studio keys look like "AIza" + 35 more characters. Used for a gentle warning, not to block saving. */
export const looksLikeGeminiKey = (k: string) => /^AIza[0-9A-Za-z_-]{30,}$/.test(k.trim());

export class GeminiError extends Error {
  constructor(public kind: 'noKey' | 'auth' | 'rate' | 'network' | 'refusal' | 'other', message: string, public status?: number) { super(message); }
}

type Part = { text?: string; thought?: boolean };
type GenResponse = {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { code?: number; message?: string; status?: string };
};

/** fetch is injectable for tests. */
let fetchImpl: typeof fetch = (...a) => fetch(...a);
export function __setFetch(f: typeof fetch) { fetchImpl = f; }

async function call(model: string, apiKey: string, body: unknown, timeoutMs: number): Promise<{ text: string; model: string }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl(`${API}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
  } catch {
    throw new GeminiError('network', 'No connection to the Gemini API.');
  } finally { clearTimeout(timer); }
  const j: GenResponse = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = j.error?.message ?? `HTTP ${res.status}`;
    if (res.status === 400 && /api key/i.test(msg)) throw new GeminiError('auth', 'The Gemini API key was rejected.', 400);
    if (res.status === 401 || res.status === 403) throw new GeminiError('auth', 'The Gemini API key was rejected.', res.status);
    if (res.status === 429) throw new GeminiError('rate', 'Gemini free-tier limit reached. Try again in a minute.', 429);
    throw new GeminiError('other', `Gemini error ${res.status}: ${msg}`, res.status);
  }
  if (j.promptFeedback?.blockReason) throw new GeminiError('refusal', 'Gemini declined this request.');
  const c = j.candidates?.[0];
  const text = (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
  if (!text) throw new GeminiError(c?.finishReason === 'SAFETY' ? 'refusal' : 'other', `Gemini returned no text${c?.finishReason ? ` (${c.finishReason})` : ''}.`);
  return { text, model };
}

/** Runs the request on the first model that answers. Auth and refusal errors stop right away. */
async function generate(body: Record<string, unknown>, timeoutMs = 60_000): Promise<{ text: string; model: string }> {
  const apiKey = await getGeminiKey();
  if (!apiKey) throw new GeminiError('noKey', 'No Gemini API key set (Garage → AI Race Engineer).');
  let last: unknown;
  for (const m of GEMINI_MODELS) {
    try { return await call(m, apiKey, body, timeoutMs); } catch (e) {
      last = e;
      const st = e instanceof GeminiError ? e.status : undefined;
      if (!(st === 404 || st === 429 || (st != null && st >= 500))) throw e;
    }
  }
  throw last;
}

const req = (system: string, user: string, maxTokens: number, extra: Record<string, unknown> = {}) => ({
  systemInstruction: { parts: [{ text: system }] },
  contents: [{ role: 'user', parts: [{ text: user }] }],
  generationConfig: { maxOutputTokens: maxTokens, temperature: 0.4, ...extra },
});

export async function geminiComplete(system: string, user: string, maxTokens = 2000): Promise<{ text: string; model: string }> {
  return generate(req(system, user, maxTokens));
}

/** JSON reply constrained to a JSON Schema. Code fences are stripped in case a model wraps the JSON anyway. */
export async function geminiCompleteJson<T>(system: string, user: string, schema: Record<string, unknown>, maxTokens = 8000): Promise<{ value: T; model: string }> {
  const r = await generate(req(system, user, maxTokens, { responseMimeType: 'application/json', responseJsonSchema: schema }));
  return { value: parseJsonReply<T>(r.text), model: r.model };
}

export function parseJsonReply<T>(text: string): T {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(t) as T; } catch {
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1)) as T;
    throw new GeminiError('other', 'Gemini did not return valid JSON.');
  }
}
