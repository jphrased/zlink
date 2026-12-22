/**
 * Cloud LLM access: Anthropic's API with the owner's own key.
 *
 * - The key is pasted in Garage → AI and kept in Android's encrypted storage (expo-secure-store).
 *   It never goes into the trip database, exports, or logs.
 * - Only structured trip stats leave the phone. No GPS route, no coordinates, no VIN.
 * - Every call is opt-in per feature and fails soft: callers fall back to on-device rules.
 */
import Anthropic from '@anthropic-ai/sdk';
import * as SecureStore from 'expo-secure-store';

export const MODEL = 'claude-opus-5-5';
const KEY = 'anthropic_api_key';

let cached: string | null | undefined;
export async function getApiKey(): Promise<string | null> {
  if (cached !== undefined) return cached;
  cached = await SecureStore.getItemAsync(KEY).catch(() => null);
  return cached;
}
export async function setApiKey(key: string | null) {
  cached = key?.trim() || null;
  if (cached) await SecureStore.setItemAsync(KEY, cached);
  else await SecureStore.deleteItemAsync(KEY);
  client = null;
}
export const hasApiKey = async () => !!(await getApiKey());

let client: Anthropic | null = null;
async function getClient(): Promise<Anthropic> {
  if (client) return client;
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error('No API key set (Garage → Advanced & Privacy → AI Race Engineer).');
  client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 2 });
  return client;
}

/** Shared request settings. Server-side fallback keeps a request alive if a safety classifier declines it on this model. */
const BASE = {
  model: MODEL,
  betas: ['server-side-fallback-2026-07-01'],
  fallbacks: 'default' as const,
};

export type AiError = { kind: 'noKey' | 'auth' | 'rate' | 'network' | 'refusal' | 'other'; message: string };

export function toAiError(e: unknown): AiError {
  if (e instanceof Anthropic.AuthenticationError) return { kind: 'auth', message: 'The API key was rejected.' };
  if (e instanceof Anthropic.RateLimitError) return { kind: 'rate', message: 'Rate limited. Try again in a minute.' };
  if (e instanceof Anthropic.APIConnectionError) return { kind: 'network', message: 'No connection to the API.' };
  if (e instanceof Anthropic.APIError) return { kind: 'other', message: `API error ${e.status ?? ''}`.trim() };
  const m = e instanceof Error ? e.message : String(e);
  return { kind: m.startsWith('No API key') ? 'noKey' : 'other', message: m };
}

function textOf(r: Anthropic.Beta.BetaMessage): string {
  if (r.stop_reason === 'refusal') throw Object.assign(new Error('The model declined this request.'), { refusal: true });
  return r.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('').trim();
}

/** One-shot text completion (debriefs, drift explanations). */
export async function complete(system: string, user: string, opts: { effort?: 'low' | 'medium' | 'high'; maxTokens?: number } = {}): Promise<string> {
  const c = await getClient();
  const r = await c.beta.messages.create({
    ...BASE,
    max_tokens: opts.maxTokens ?? 2000,
    output_config: { effort: opts.effort ?? 'low' },
    system,
    messages: [{ role: 'user', content: user }],
  });
  return textOf(r);
}

/** JSON completion constrained to a schema (hex decoder). */
export async function completeJson<T>(system: string, user: string, schema: Record<string, unknown>, effort: 'low' | 'medium' | 'high' = 'high'): Promise<T> {
  const c = await getClient();
  const r = await c.beta.messages.create({
    ...BASE,
    max_tokens: 8000,
    output_config: { effort, format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content: user }],
  });
  return JSON.parse(textOf(r)) as T;
}

export type ToolImpl = { def: Anthropic.Beta.BetaTool; run: (input: any) => Promise<unknown> };

/**
 * Tool-calling loop for "Ask Your Z". The model calls local, read-only tools over the trip
 * database; tool results are computed on the phone and only the rows it asks for are sent.
 */
export async function askWithTools(system: string, history: Anthropic.Beta.BetaMessageParam[], tools: ToolImpl[], maxTurns = 6): Promise<{ answer: string; messages: Anthropic.Beta.BetaMessageParam[] }> {
  const c = await getClient();
  const messages = [...history];
  const byName = new Map(tools.map((t) => [t.def.name, t]));
  for (let turn = 0; turn < maxTurns; turn++) {
    const r = await c.beta.messages.create({
      ...BASE,
      max_tokens: 4000,
      output_config: { effort: 'medium' },
      system,
      tools: tools.map((t) => t.def),
      messages,
    });
    messages.push({ role: 'assistant', content: r.content }); // keep every block (thinking included) unchanged
    if (r.stop_reason === 'refusal') return { answer: 'The model declined this question.', messages };
    if (r.stop_reason !== 'tool_use') return { answer: textOf(r), messages };
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const b of r.content) {
      if (b.type !== 'tool_use') continue;
      const t = byName.get(b.name);
      try {
        const out = t ? await t.run(b.input) : { error: `Unknown tool ${b.name}` };
        results.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(out).slice(0, 20000) });
      } catch (e) {
        results.push({ type: 'tool_result', tool_use_id: b.id, content: String(e instanceof Error ? e.message : e), is_error: true });
      }
    }
    messages.push({ role: 'user', content: results }); // all results in one message
  }
  return { answer: 'That took too many steps. Try a narrower question.', messages };
}
