/**
 * "Ask about this trip": multi-turn race-engineer chat next to AI findings. Free Gemini key (Google AI Studio)
 * or an optional OpenAI key, kept in this PC's Studio settings only (never in exports or the trip cache).
 * Answers cite [m:ss] times; clicking one moves the trace cursor there. "Copy prompt for ChatGPT" puts the
 * same instructions + context on the clipboard for any chat app. No GPS is ever in the context.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { askSystem, contextBlock, parseCitations, promptForChatApp } from '@core/askZ';
import { geminiRequest, openaiRequest, looksLikeOpenAiKey, LlmError, type ChatTurn } from '@core/llm';
import type { TripBundle } from '@core/bundle';
import type { Trip } from '../analysis';
import { momentContext, STUDIO_UNITS, studioPrompt, studioSections, type CoachMoment, type StudioUnits } from '../aiContext';
import { fmtClock } from '../playback';
import { prefs } from '../platform';

type Provider = 'gemini' | 'openai';
const SECRET = 'zlink.studio.secret.';
const secret = {
  get: (p: Provider) => { try { return localStorage.getItem(SECRET + p); } catch { return null; } },
  set: (p: Provider, v: string | null) => { try { v ? localStorage.setItem(SECRET + p, v) : localStorage.removeItem(SECRET + p); } catch { /* blocked */ } },
};
const SUGGEST = ['What should I fix first?', 'Was my boost recovery better than usual?', 'Where did the intake air heat soak?', 'Which upshift cost me the most boost?'];

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* fall back */ }
  const ta = document.createElement('textarea');
  ta.value = text; document.body.appendChild(ta); ta.select();
  document.execCommand('copy'); ta.remove();
}

/** What the chat shows for each turn: the question as typed plus the moment it was captured at. */
type TurnMeta = { display: string; at?: string; atMs?: number };

export function AskTrip({ A, B, library, onJump, moment, tripName }: {
  A: Trip; B: Trip | null; library: TripBundle[]; onJump: (t: number, spanS?: number) => void;
  /** live playhead + selected range; read only when a question is submitted */
  moment?: CoachMoment; tripName?: string;
}) {
  const [provider, setProvider] = useState<Provider>(prefs.get('aiProvider', 'gemini'));
  const [units, setUnits] = useState<StudioUnits>(prefs.get('units', 'us'));
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [meta, setMeta] = useState<TurnMeta[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [setup, setSetup] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [hasKey, setHasKey] = useState({ gemini: !!secret.get('gemini'), openai: !!secret.get('openai') });
  const [note, setNote] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setTurns([]); setMeta([]); setErr(null); }, [A.b.tripUuid]);
  useEffect(() => { prefs.set('aiProvider', provider); }, [provider]);
  useEffect(() => { prefs.set('units', units); }, [units]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [turns, busy]);

  const prompt = useMemo(() => studioPrompt({ A, B, library }, units), [A, B, library, units]);
  const ready = hasKey[provider];

  async function ask(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    if (!ready) { setSetup(true); return; }
    // capture the moment now: later playback never changes what this question was about
    const ctx = moment ? momentContext(A, moment) : null;
    const next: ChatTurn[] = [...turns, { role: 'user', text: ctx ? `${t}\n\n(${ctx.text})` : t }];
    const nextMeta: TurnMeta[] = [...meta, { display: t, at: ctx?.label, atMs: moment ? (moment.range ? moment.range[0] : moment.cursorMs) : undefined }];
    setTurns(next); setMeta(nextMeta); setQ(''); setBusy(true); setErr(null);
    try {
      const key = secret.get(provider);
      const req = provider === 'gemini' ? geminiRequest : openaiRequest;
      const res = await req(key, prompt.system, next, { maxTokens: 2500, timeoutMs: 60_000 });
      setModel(res.model);
      setTurns([...next, { role: 'assistant', text: res.text }]);
      setMeta([...nextMeta, { display: res.text }]);
    } catch (e) {
      setErr(e instanceof LlmError ? e.message : String(e));
      setTurns(turns); setMeta(meta);
      // give the question back, unless the user already started typing a new one
      setQ((cur) => (cur.trim() ? cur : t));
    } finally { setBusy(false); }
  }

  function saveKey() {
    const k = keyDraft.trim();
    if (!k) return;
    if (provider === 'openai' && !looksLikeOpenAiKey(k)) { setNote('That does not look like an OpenAI key (sk-…). Saved anyway.'); }
    else setNote(null);
    secret.set(provider, k);
    setHasKey({ ...hasKey, [provider]: true });
    setKeyDraft(''); setSetup(false);
  }
  function removeKey() { secret.set(provider, null); setHasKey({ ...hasKey, [provider]: false }); }

  async function copyPrompt() {
    const sys = askSystem(STUDIO_UNITS[units], 'studio');
    const lastQ = q.trim() || undefined;
    await copyText(promptForChatApp(sys, contextBlock(studioSections({ A, B, library })), lastQ));
    setNote('Prompt copied. Paste it into ChatGPT, Gemini or Claude.');
    setTimeout(() => setNote(null), 5000);
  }

  return (
    <section className="ask">
      <h4>ASK ABOUT THIS TRIP <span className="muted">{ready ? (model ?? (provider === 'gemini' ? 'Gemini (free key)' : 'OpenAI')) : 'needs a key'}</span>
        <button className="link" onClick={() => setSetup(!setup)}>{setup ? 'close' : 'settings'}</button>
      </h4>
      {setup ? (
        <div className="asksetup">
          <div className="seg">
            {(['gemini', 'openai'] as Provider[]).map((p) => <button key={p} className={provider === p ? 'on' : ''} onClick={() => setProvider(p)}>{p === 'gemini' ? 'Gemini (free)' : 'OpenAI (paid key)'}{hasKey[p] ? ' ✓' : ''}</button>)}
          </div>
          <div className="seg"><span className="muted">Units</span>{(Object.keys(STUDIO_UNITS) as StudioUnits[]).map((u) => <button key={u} className={units === u ? 'on' : ''} onClick={() => setUnits(u)}>{u === 'us' ? 'US' : 'Metric'}</button>)}</div>
          <div className="row2">
            <input type="password" placeholder={provider === 'gemini' ? 'Paste your Google AI Studio key (AIza…)' : 'Paste your OpenAI key (sk-…)'} value={keyDraft} onChange={(e) => setKeyDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveKey()} />
            <button onClick={saveKey} disabled={!keyDraft.trim()}>Save</button>
            {hasKey[provider] && <button onClick={removeKey}>Remove</button>}
          </div>
          <p className="muted small">The key stays in Studio's settings on this PC. It is never written to trip files or exports. Get a free Gemini key at aistudio.google.com → Get API key. Only trip stats and short sample windows are sent, never GPS.</p>
        </div>
      ) : (
        <div className="chat">
          {!turns.length && (
            <div className="chips">{SUGGEST.map((s) => <button key={s} onClick={() => ask(s)} disabled={busy}>{s}</button>)}</div>
          )}
          {turns.map((t, i) => (
            <p key={i} className={t.role === 'user' ? 'me' : 'eng'}>
              {t.role === 'user' ? <>{meta[i]?.display ?? t.text}{meta[i]?.at && <button className="cite atctx" title="Where the playhead was when you asked: jump there" onClick={() => onJump(A.t0 + (meta[i].atMs ?? 0), 8)}>{meta[i].at}</button>}</> : parseCitations(t.text).map((p, k) => ('cite' in p
                ? <button key={k} className="cite" title="Jump the cursor here" onClick={() => onJump(A.t0 + p.cite * 1000, 8)}>{p.label}</button>
                : <span key={k}>{p.text}</span>))}
            </p>
          ))}
          {busy && <p className="eng muted">Thinking…</p>}
          {err && <p className="warn-text">{err}</p>}
          <div ref={endRef} />
        </div>
      )}
      {moment && !setup && (
        <div className="ctxline mono small" title="Sent with your question: the trip, the playhead, and the selected range if there is one">
          <span className="ctxtrip">{tripName ?? A.b.trip.title ?? A.b.trip.mode}</span>
          <span>@ {fmtClock(moment.cursorMs)}</span>
          {moment.range ? <span className="ctxrange">range {fmtClock(moment.range[0])}–{fmtClock(moment.range[1])}</span> : <span className="dim">no range · asks about this moment</span>}
        </div>
      )}
      <div className="askbar">
        <input placeholder={ready ? 'Ask about this drive…' : 'Add a free Gemini key in settings to ask here'} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ask(q)} disabled={busy} />
        <button className="primary" onClick={() => ask(q)} disabled={busy || !q.trim()}>Ask</button>
        <button onClick={copyPrompt} title="Copies instructions + this trip's context (no GPS) for ChatGPT, Gemini or Claude">Copy prompt for ChatGPT</button>
        {!!turns.length && <button onClick={() => { setTurns([]); setMeta([]); setErr(null); }}>Clear</button>}
      </div>
      {note && <p className="muted small">{note}</p>}
    </section>
  );
}
