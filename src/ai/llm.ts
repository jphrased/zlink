/**
 * Which cloud model the race engineer talks to (Garage → AI Race Engineer → Provider).
 *
 *  - gemini: Google AI Studio free-tier key ($0). Default.
 *  - openai: OpenAI key (billed per use), optional.
 *  - claude: Anthropic API key (billed per use).
 *
 * All get the same prompts and the same trip-stats-only payload (never GPS). When the chosen provider has
 * no key, no signal or fails, callers fall back to the on-device rules.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { askWithTools, complete as claudeComplete, completeJson as claudeJson, hasApiKey, MODEL as CLAUDE_MODEL, ToolImpl } from './claude';
import { geminiChat, geminiComplete, geminiCompleteJson, hasGeminiKey } from './gemini';
import { hasOpenAiKey, openaiChat, openaiComplete, openaiCompleteJson } from './openai';
import type { ChatTurn } from '../../packages/telemetry-core/src/llm';
import { settings } from '../telemetry/settings';

export type AiProvider = 'gemini' | 'openai' | 'claude';
export const provider = (): AiProvider => settings().aiProvider ?? 'gemini';
export const PROVIDER_LABEL: Record<AiProvider, string> = { gemini: 'Gemini', openai: 'OpenAI', claude: 'Claude' };

export const hasProviderKey = (p: AiProvider = provider()) => (p === 'gemini' ? hasGeminiKey() : p === 'openai' ? hasOpenAiKey() : hasApiKey());

/** Cloud engine on, and the chosen provider has a key. */
export async function cloudReady(): Promise<boolean> {
  if (settings().ai !== 'cloud') return false;
  return hasProviderKey();
}

export async function llmComplete(system: string, user: string, opts: { effort?: 'low' | 'medium' | 'high'; maxTokens?: number } = {}): Promise<{ text: string; model: string }> {
  const p = provider();
  if (p === 'gemini') return geminiComplete(system, user, opts.maxTokens ?? 2000);
  if (p === 'openai') return openaiComplete(system, user, Math.max(4000, opts.maxTokens ?? 0));
  return { text: await claudeComplete(system, user, opts), model: CLAUDE_MODEL };
}

export async function llmCompleteJson<T>(system: string, user: string, schema: Record<string, unknown>, effort: 'low' | 'medium' | 'high' = 'high'): Promise<{ value: T; model: string }> {
  const p = provider();
  if (p === 'gemini') return geminiCompleteJson<T>(system, user, schema);
  if (p === 'openai') return openaiCompleteJson<T>(system, user, schema);
  return { value: await claudeJson<T>(system, user, schema, effort), model: CLAUDE_MODEL };
}

/**
 * Multi-turn chat. Gemini and OpenAI get the context in the system prompt; Claude also gets read-only
 * database tools (its tool loop), so it can look past the trips in the context.
 */
export async function llmChat(system: string, turns: ChatTurn[], tools?: ToolImpl[]): Promise<{ text: string; model: string }> {
  const p = provider();
  if (p === 'gemini') return geminiChat(system, turns);
  if (p === 'openai') return openaiChat(system, turns);
  const history: Anthropic.Beta.BetaMessageParam[] = turns.map((t) => ({ role: t.role, content: t.text }));
  const r = await askWithTools(system, history, tools ?? []);
  return { text: r.answer, model: CLAUDE_MODEL };
}

/** Short badge for a stored ai_model value: 'rules', 'claude-…', 'gemini-…', 'gpt-…'. */
export function modelBadge(model: string | null | undefined): string {
  if (!model || model === 'rules') return 'ON-DEVICE';
  if (model.startsWith('gemini')) return 'GEMINI';
  if (model.startsWith('claude')) return 'CLAUDE';
  if (model.startsWith('gpt') || /^o\d/.test(model)) return 'OPENAI';
  return model.toUpperCase();
}
