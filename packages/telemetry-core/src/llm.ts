/**
 * Cloud LLM REST clients shared by the phone and ZLink Studio: Google Gemini (free AI Studio key) and,
 * optionally, OpenAI (paid key). Plain fetch, no SDKs, no key storage here: callers pass the key.
 *
 * Model choice: free-tier Gemini models change often (gemini-2.5-flash was shut down 2026-10-16), so ZLink
 * asks for Google's rolling "latest" Flash alias and steps down to Flash-Lite on 404 (retired), 429 (free
 * quota) or 5xx. OpenAI: gpt-5-mini, then gpt-4.1-mini.
 */
export type ChatTurn = { role: 'user' | 'assistant'; text: string };
export type LlmKind = 'noKey' | 'auth' | 'rate' | 'network' | 'refusal' | 'other';

export class LlmError extends Error {
  constructor(public kind: LlmKind, message: string, public status?: number) { super(message); }
}

export const GEMINI_MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest'];
export const OPENAI_MODELS = ['gpt-5-mini', 'gpt-4.1-mini'];
const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta/models';
const OPENAI_API = 'https://api.openai.com/v1/chat/completions';

export type LlmOpts = {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxTokens?: number;
  /** JSON Schema: the reply must be JSON matching it (Gemini responseJsonSchema / OpenAI json_schema) */
  schema?: Record<string, unknown>;
  temperature?: number;
};

const doFetch = (o: LlmOpts): typeof fetch => o.fetch ?? ((...a) => fetch(...a));

async function post(o: LlmOpts, url: string, headers: Record<string, string>, body: unknown, who: string): Promise<{ status: number; ok: boolean; j: any }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 60_000);
  let res: Response;
  try {
    res = await doFetch(o)(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctl.signal });
  } catch {
    throw new LlmError('network', `No connection to the ${who} API.`);
  } finally { clearTimeout(timer); }
  const j = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, j };
}

/** Try each model in order; only "this model can't right now" errors move on. */
async function firstThatAnswers(models: string[], run: (m: string) => Promise<{ text: string; model: string }>) {
  let last: unknown;
  for (const m of models) {
    try { return await run(m); } catch (e) {
      last = e;
      const st = e instanceof LlmError ? e.status : undefined;
      if (!(st === 404 || st === 429 || (st != null && st >= 500))) throw e;
    }
  }
  throw last;
}

// ---------------------------------------------------------------- Gemini

export function geminiBody(system: string, turns: ChatTurn[], o: LlmOpts = {}) {
  return {
    systemInstruction: { parts: [{ text: system }] },
    contents: turns.map((t) => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.text }] })),
    generationConfig: {
      maxOutputTokens: o.maxTokens ?? 2000, temperature: o.temperature ?? 0.4,
      ...(o.schema ? { responseMimeType: 'application/json', responseJsonSchema: o.schema } : {}),
    },
  };
}

export async function geminiRequest(apiKey: string | null, system: string, turns: ChatTurn[], o: LlmOpts = {}): Promise<{ text: string; model: string }> {
  if (!apiKey) throw new LlmError('noKey', 'No Gemini API key set.');
  const body = geminiBody(system, turns, o);
  return firstThatAnswers(GEMINI_MODELS, async (model) => {
    const { status, ok, j } = await post(o, `${GEMINI_API}/${model}:generateContent`, { 'x-goog-api-key': apiKey }, body, 'Gemini');
    if (!ok) {
      const msg = j.error?.message ?? `HTTP ${status}`;
      if (status === 400 && /api key/i.test(msg)) throw new LlmError('auth', 'The Gemini API key was rejected.', 400);
      if (status === 401 || status === 403) throw new LlmError('auth', 'The Gemini API key was rejected.', status);
      if (status === 429) throw new LlmError('rate', 'Gemini free-tier limit reached. Try again in a minute.', 429);
      throw new LlmError('other', `Gemini error ${status}: ${msg}`, status);
    }
    if (j.promptFeedback?.blockReason) throw new LlmError('refusal', 'Gemini declined this request.');
    const c = j.candidates?.[0];
    const text = ((c?.content?.parts ?? []) as { text?: string; thought?: boolean }[]).filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
    if (!text) throw new LlmError(c?.finishReason === 'SAFETY' ? 'refusal' : 'other', `Gemini returned no text${c?.finishReason ? ` (${c.finishReason})` : ''}.`);
    return { text, model };
  });
}

// ---------------------------------------------------------------- OpenAI (optional, paid)

export const looksLikeOpenAiKey = (k: string) => /^sk-[A-Za-z0-9_-]{20,}$/.test(k.trim()) && !k.trim().startsWith('sk-ant-');

export async function openaiRequest(apiKey: string | null, system: string, turns: ChatTurn[], o: LlmOpts = {}): Promise<{ text: string; model: string }> {
  if (!apiKey) throw new LlmError('noKey', 'No OpenAI API key set.');
  const messages = [{ role: 'system', content: system }, ...turns.map((t) => ({ role: t.role, content: t.text }))];
  return firstThatAnswers(OPENAI_MODELS, async (model) => {
    // gpt-5 models only accept the default temperature, so none is sent
    const body: Record<string, unknown> = { model, messages, max_completion_tokens: o.maxTokens ?? 4000 };
    if (o.schema) body.response_format = { type: 'json_schema', json_schema: { name: 'reply', schema: o.schema } };
    const { status, ok, j } = await post(o, OPENAI_API, { Authorization: `Bearer ${apiKey}` }, body, 'OpenAI');
    if (!ok) {
      const msg = j.error?.message ?? `HTTP ${status}`;
      if (status === 401 || status === 403) throw new LlmError('auth', 'The OpenAI API key was rejected.', status);
      if (status === 429) throw new LlmError(/quota|billing/i.test(msg) ? 'auth' : 'rate', /quota|billing/i.test(msg) ? 'OpenAI says this key has no credit (OpenAI keys are paid).' : 'OpenAI rate limit. Try again in a minute.', /quota|billing/i.test(msg) ? 402 : 429);
      throw new LlmError('other', `OpenAI error ${status}: ${msg}`, status);
    }
    const text = String(j.choices?.[0]?.message?.content ?? '').trim();
    if (!text) throw new LlmError(j.choices?.[0]?.message?.refusal ? 'refusal' : 'other', 'OpenAI returned no text.');
    return { text, model };
  });
}

/** Strips ``` fences and finds the JSON object if a model wraps it in prose. */
export function parseJsonReply<T>(text: string): T {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(t) as T; } catch {
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)) as T; } catch { /* fall through */ } }
    throw new LlmError('other', 'The model did not return valid JSON.');
  }
}
