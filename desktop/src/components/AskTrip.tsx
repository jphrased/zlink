/**
 * "Ask about this trip": multi-turn race-engineer chat next to AI findings. Free Gemini key (Google AI Studio)
 * or an optional OpenAI key, kept in this PC's Studio settings only (never in exports or the trip cache).
 * Answers cite [m:ss] times; clicking one moves the trace cursor there. "Copy prompt for ChatGPT" puts the
 * same instructions + context on the clipboard for any chat app. No GPS is ever in the context.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { askSystem, contextBlock, parseCitations, promptForChatApp } from '@core/askZ';
import { LlmError, type ChatTurn } from '@core/llm';
import type { TripBundle } from '@core/bundle';
import type { Trip } from '../analysis';
import { momentContext, readShifts, STUDIO_UNITS, studioPrompt, studioSections, tripChatMoments, type CoachMoment, type StudioUnits } from '../aiContext';
import { fmtClock } from '../playback';
import { aiChat, AiSetup, copyText, useAi } from './aiKey';

const SUGGEST = ['What should I fix first?', 'Was my boost recovery better than usual?', 'Which upshift cost me the most boost?'];

/** What the chat shows for each turn: the question as typed plus the moment it was captured at. */
type TurnMeta = { display: string; at?: string; atMs?: number; toMs?: number };

export function AskTrip({ A, B, library, onJump, moment, tripName, units }: {
  A: Trip; B: Trip | null; library: TripBundle[]; onJump: (t: number, spanS?: number) => void;
  /** live playhead + selected range; read only when a question is submitted */
  moment?: CoachMoment; tripName?: string;
  /** Studio's one units setting (Measurements) */
  units: StudioUnits;
}) {
  const ai = useAi();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [meta, setMeta] = useState<TurnMeta[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [setup, setSetup] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setTurns([]); setMeta([]); setErr(null); }, [A.b.tripUuid]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [turns, busy]);

  // only a time that is a moment of this drive becomes a link
  const known = useMemo(() => (turns.length ? tripChatMoments(A, units, meta.flatMap((m): [number, number][] => (m.atMs != null ? [[m.atMs, m.toMs ?? m.atMs]] : []))) : undefined), [A, units, meta, turns.length]);

  const { ready } = ai;

  async function ask(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    if (!ready) { setSetup(true); return; }
    // capture the moment now: later playback never changes what this question was about
    const ctx = moment ? momentContext(A, moment) : null;
    const next: ChatTurn[] = [...turns, { role: 'user', text: ctx ? `${t}\n\n(${ctx.text})` : t }];
    const nextMeta: TurnMeta[] = [...meta, { display: t, at: ctx?.label, atMs: moment ? (moment.range ? Math.min(...moment.range) : moment.cursorMs) : undefined, toMs: moment ? (moment.range ? Math.max(...moment.range) : moment.cursorMs) : undefined }];
    setTurns(next); setMeta(nextMeta); setQ(''); setBusy(true); setErr(null);
    try {
      await readShifts(library);
      const res = await aiChat(studioPrompt({ A, B, library }, units).system, next);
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

  async function copyPrompt() {
    await readShifts(library);
    const sys = askSystem(STUDIO_UNITS[units], 'studio');
    const lastQ = q.trim() || undefined;
    await copyText(promptForChatApp(sys, contextBlock(studioSections({ A, B, library }, units)), lastQ));
    setNote('Prompt copied. Paste it into ChatGPT, Gemini or Claude.');
    setTimeout(() => setNote(null), 5000);
  }

  return (
    <section className="ask">
      <h4>ASK ABOUT THIS TRIP <span className="muted">{ready ? (model ?? ai.name) : 'needs a key'}</span>
        <button className="link" onClick={() => setSetup(!setup)}>{setup ? 'close' : 'settings'}</button>
      </h4>
      {setup ? (
        <AiSetup onSaved={(n) => { setNote(n); setSetup(false); }} />
      ) : (
        <div className="chat">
          {!turns.length && (
            <div className="chips">{SUGGEST.map((s) => <button key={s} onClick={() => ask(s)} disabled={busy}>{s}</button>)}</div>
          )}
          {turns.map((t, i) => (
            <p key={i} className={t.role === 'user' ? 'me' : 'eng'}>
              {t.role === 'user' ? <>{meta[i]?.display ?? t.text}{meta[i]?.at && <button className="cite atctx" title="Where the playhead was when you asked: jump there" onClick={() => onJump(A.t0 + (meta[i].atMs ?? 0), 8)}>{meta[i].at}</button>}</> : parseCitations(t.text, known).map((p, k) => ('cite' in p
                ? <button key={k} className="cite" title={`Jump to: ${p.moment!.label}`} onClick={() => onJump(p.moment!.at, 8)}>{p.label}</button>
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
        <input placeholder={ready ? 'Ask about this drive or compare it…' : 'Add a free Gemini key in settings to ask here'} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ask(q)} disabled={busy} />
        <button className="primary" onClick={() => ask(q)} disabled={busy || !q.trim()}>Ask</button>
        <button onClick={copyPrompt} title="Copies instructions + this trip's context (no GPS) for ChatGPT, Gemini or Claude">Copy prompt for ChatGPT</button>
        {!!turns.length && <button onClick={() => { setTurns([]); setMeta([]); setErr(null); }}>Clear</button>}
      </div>
      {note && <p className="muted small">{note}</p>}
    </section>
  );
}
