/**
 * Optional OpenAI provider (paid key, "sk-…"): same prompts and the same trip-stats-only payload as Gemini.
 * The key lives in Android's encrypted storage (expo-secure-store), never in the trip DB, exports or logs.
 */
import * as SecureStore from 'expo-secure-store';
import { ChatTurn, LlmError, openaiRequest, parseJsonReply } from '../../packages/telemetry-core/src/llm';

export { looksLikeOpenAiKey, OPENAI_MODELS } from '../../packages/telemetry-core/src/llm';

const KEY = 'openai_api_key';
let cached: string | null | undefined;
export async function getOpenAiKey(): Promise<string | null> {
  if (cached !== undefined) return cached;
  cached = await SecureStore.getItemAsync(KEY).catch(() => null);
  return cached;
}
export async function setOpenAiKey(key: string | null) {
  cached = key?.trim() || null;
  if (cached) await SecureStore.setItemAsync(KEY, cached);
  else await SecureStore.deleteItemAsync(KEY);
}
export const hasOpenAiKey = async () => !!(await getOpenAiKey());

let fetchImpl: typeof fetch = (...a) => fetch(...a);
export function __setOpenAiFetch(f: typeof fetch) { fetchImpl = f; }

async function key(): Promise<string> {
  const k = await getOpenAiKey();
  if (!k) throw new LlmError('noKey', 'No OpenAI API key set (Garage → Advanced & Privacy → AI Race Engineer).');
  return k;
}
export async function openaiComplete(system: string, user: string, maxTokens = 4000) {
  return openaiRequest(await key(), system, [{ role: 'user', text: user }], { fetch: fetchImpl, maxTokens });
}
export async function openaiCompleteJson<T>(system: string, user: string, schema: Record<string, unknown>, maxTokens = 8000) {
  const r = await openaiRequest(await key(), system, [{ role: 'user', text: user }], { fetch: fetchImpl, maxTokens, schema });
  return { value: parseJsonReply<T>(r.text), model: r.model };
}
export async function openaiChat(system: string, turns: ChatTurn[], maxTokens = 4000) {
  return openaiRequest(await key(), system, turns, { fetch: fetchImpl, maxTokens });
}
