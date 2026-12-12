/**
 * Which cloud model the race engineer talks to (Garage → AI Race Engineer → Provider).
 *
 *  - gemini: Google AI Studio free-tier key ($0).
 *  - claude: Anthropic API key (billed per use).
 *
 * Both get the same prompts and the same trip-stats-only payload (never GPS). When the chosen provider has
 * no key, no signal or fails, callers fall back to the on-device rules.
 */
import { complete as claudeComplete, completeJson as claudeJson, hasApiKey, MODEL as CLAUDE_MODEL } from './claude';
import { geminiComplete, geminiCompleteJson, hasGeminiKey } from './gemini';
import { settings } from '../telemetry/settings';

export type AiProvider = 'gemini' | 'claude';
export const provider = (): AiProvider => settings().aiProvider ?? 'gemini';
export const PROVIDER_LABEL: Record<AiProvider, string> = { gemini: 'Gemini', claude: 'Claude' };

/** Cloud engine on, and the chosen provider has a key. */
export async function cloudReady(): Promise<boolean> {
  if (settings().ai !== 'cloud') return false;
  return provider() === 'gemini' ? hasGeminiKey() : hasApiKey();
}

export async function llmComplete(system: string, user: string, opts: { effort?: 'low' | 'medium' | 'high'; maxTokens?: number } = {}): Promise<{ text: string; model: string }> {
  if (provider() === 'gemini') return geminiComplete(system, user, opts.maxTokens ?? 2000);
  return { text: await claudeComplete(system, user, opts), model: CLAUDE_MODEL };
}

export async function llmCompleteJson<T>(system: string, user: string, schema: Record<string, unknown>, effort: 'low' | 'medium' | 'high' = 'high'): Promise<{ value: T; model: string }> {
  if (provider() === 'gemini') return geminiCompleteJson<T>(system, user, schema);
  return { value: await claudeJson<T>(system, user, schema, effort), model: CLAUDE_MODEL };
}

/** Short badge for a stored ai_model value: 'rules', 'claude-…', 'gemini-…'. */
export function modelBadge(model: string | null | undefined): string {
  if (!model || model === 'rules') return 'ON-DEVICE';
  if (model.startsWith('gemini')) return 'GEMINI';
  if (model.startsWith('claude')) return 'CLAUDE';
  return model.toUpperCase();
}
