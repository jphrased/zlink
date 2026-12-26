/**
 * Studio's AI provider and key, shared by the trip chat and the all-drives chat. Free Gemini key (Google AI Studio) or
 * an optional OpenAI key, kept in this PC's Studio settings only (never in exports or the trip cache).
 */
import { useState, useSyncExternalStore } from 'react';
import { geminiRequest, looksLikeOpenAiKey, openaiRequest, type ChatTurn } from '@core/llm';
import { prefs } from '../platform';

type Provider = 'gemini' | 'openai';
const SECRET = 'zlink.studio.secret.';
const secret = {
  get: (p: Provider) => { try { return localStorage.getItem(SECRET + p); } catch { return null; } },
  set: (p: Provider, v: string | null) => { try { v ? localStorage.setItem(SECRET + p, v) : localStorage.removeItem(SECRET + p); } catch { /* blocked */ } },
};
const read = () => ({ provider: prefs.get<Provider>('aiProvider', 'gemini'), hasKey: { gemini: !!secret.get('gemini'), openai: !!secret.get('openai') } });
let state: ReturnType<typeof read> | null = null;
const subs = new Set<() => void>();
const changed = () => { state = read(); subs.forEach((f) => f()); };

export function useAi() {
  const { provider, hasKey } = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => (state ??= read()));
  return { provider, hasKey, ready: hasKey[provider], name: provider === 'gemini' ? 'Gemini (free key)' : 'OpenAI' };
}

export const aiChat = (system: string, turns: ChatTurn[]) => {
  const { provider } = (state ??= read());
  return (provider === 'gemini' ? geminiRequest : openaiRequest)(secret.get(provider), system, turns, { maxTokens: 2500, timeoutMs: 60_000 });
};

export function AiSetup({ onSaved }: { onSaved: (note: string | null) => void }) {
  const { provider, hasKey } = useAi();
  const [draft, setDraft] = useState('');
  const save = () => {
    const k = draft.trim();
    if (!k) return;
    secret.set(provider, k); changed(); setDraft('');
    onSaved(provider === 'openai' && !looksLikeOpenAiKey(k) ? 'That does not look like an OpenAI key (sk-…). Saved anyway.' : null);
  };
  return (
    <div className="asksetup">
      <div className="seg">
        {(['gemini', 'openai'] as Provider[]).map((p) => <button key={p} className={provider === p ? 'on' : ''} onClick={() => { prefs.set('aiProvider', p); changed(); }}>{p === 'gemini' ? 'Gemini (free)' : 'OpenAI (paid key)'}{hasKey[p] ? ' ✓' : ''}</button>)}
      </div>
      <div className="row2">
        <input type="password" placeholder={provider === 'gemini' ? 'Paste your Google AI Studio key (AIza…)' : 'Paste your OpenAI key (sk-…)'} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
        <button onClick={save} disabled={!draft.trim()}>Save</button>
        {hasKey[provider] && <button onClick={() => { secret.set(provider, null); changed(); }}>Remove</button>}
      </div>
      <p className="muted small">The key stays in Studio's settings on this PC. It is never written to trip files or exports. Get a free Gemini key at aistudio.google.com → Get API key. Only trip stats and short sample windows are sent, never GPS.</p>
    </div>
  );
}

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* fall back */ }
  const ta = document.createElement('textarea');
  ta.value = text; document.body.appendChild(ta); ta.select();
  document.execCommand('copy'); ta.remove();
}
