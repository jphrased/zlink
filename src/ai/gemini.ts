/**
 * Cloud LLM access, free option: Google's Gemini API with the owner's own AI Studio key.
 *
 * - Get a free key at aistudio.google.com (starts with "AIza"). It is pasted in Garage → Advanced & Privacy → AI Race Engineer
 *   and kept in Android's encrypted storage (expo-secure-store), never in the trip database, exports or logs.
 * - Same privacy rule as Claude: only structured trip stats leave the phone. No GPS route, no coordinates.
 * - Plain REST over fetch (no SDK). Free-tier models change often, so ZLink asks for the rolling
 *   "latest" Flash alias and steps down to Flash-Lite when that one is busy or rate limited.
 * - Fails soft: callers fall back to the on-device rules debrief.
 */
import * as SecureStore from 'expo-secure-store';
import { ChatTurn, GEMINI_MODELS, geminiRequest, LlmError, parseJsonReply } from '../../packages/telemetry-core/src/llm';

const KEY = 'gemini_api_key';
/** Tried in order (telemetry-core/llm.ts). A 404 (model retired), 429 (free-tier quota) or 5xx moves on to the next one. */
export { GEMINI_MODELS };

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

/** Same class as telemetry-core's LlmError (kind: noKey | auth | rate | network | refusal | other). */
export { LlmError as GeminiError, parseJsonReply } from '../../packages/telemetry-core/src/llm';

/** fetch is injectable for tests. */
let fetchImpl: typeof fetch = (...a) => fetch(...a);
export function __setFetch(f: typeof fetch) { fetchImpl = f; }

const NO_KEY = 'No Gemini API key set (Garage → Advanced & Privacy → AI Race Engineer).';
async function key(): Promise<string> {
  const k = await getGeminiKey();
  if (!k) throw new LlmError('noKey', NO_KEY);
  return k;
}

export async function geminiComplete(system: string, user: string, maxTokens = 2000): Promise<{ text: string; model: string }> {
  return geminiRequest(await key(), system, [{ role: 'user', text: user }], { fetch: fetchImpl, maxTokens });
}

/** JSON reply constrained to a JSON Schema. Code fences are stripped in case a model wraps the JSON anyway. */
export async function geminiCompleteJson<T>(system: string, user: string, schema: Record<string, unknown>, maxTokens = 8000): Promise<{ value: T; model: string }> {
  const r = await geminiRequest(await key(), system, [{ role: 'user', text: user }], { fetch: fetchImpl, maxTokens, schema });
  return { value: parseJsonReply<T>(r.text), model: r.model };
}

/** Multi-turn chat (Ask Your Z). */
export async function geminiChat(system: string, turns: ChatTurn[], maxTokens = 2500): Promise<{ text: string; model: string }> {
  return geminiRequest(await key(), system, turns, { fetch: fetchImpl, maxTokens });
}
