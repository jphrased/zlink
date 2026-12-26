/**
 * Ask Coach: questions across every drive in the library, with no trip open. Drives in the answer are buttons (date and
 * time) that open the trip in Replay, at the moment it mentions. Stays mounted, so the chat survives switching tabs.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { askFleet, comparable, parseDriveTags } from '@core/askAll';
import { clock } from '@core/askZ';
import type { TripBundle } from '@core/bundle';
import type { CoachMoment, DriveMoments } from '@core/moments';
import { LlmError, type ChatTurn } from '@core/llm';
import { driveRef, fleetTrips, readShifts, studioFleetPrompt, type StudioUnits } from '../aiContext';
import { aiChat, AiSetup, copyText, useAi } from './aiKey';

const label = (b: TripBundle) => new Date(b.trip.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function AskCoach({ library, units, openTrip }: { library: TripBundle[]; units: StudioUnits; openTrip: (b: TripBundle, moment?: CoachMoment) => void }) {
  const ai = useAi();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [detail, setDetail] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [setup, setSetup] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  /** the moments Coach was given, by drive: only these times become links */
  const [moments, setMoments] = useState<Record<string, DriveMoments>>({});
  const run = useRef(0), end = useRef<HTMLDivElement>(null);
  const byRef = useMemo(() => new Map(library.map((b) => [driveRef(b), b])), [library]);
  const real = useMemo(() => comparable(fleetTrips(library)), [library]);
  const latest = real[real.length - 1]?.ref ?? null;
  useEffect(() => { if (turns.length) end.current?.scrollIntoView({ block: 'end' }); }, [turns, busy]);

  async function ask() {
    const text = q.trim();
    if (!text || busy || !latest) return;
    if (!ai.ready) { setSetup(true); return; }
    const before = turns, next: ChatTurn[] = [...turns, { role: 'user', text }], id = ++run.current;
    setTurns(next); setQ(''); setBusy(true); setErr(null); setSetup(false);
    try {
      await readShifts(library);
      const given: Record<string, DriveMoments> = {};
      const r = await askFleet({ turns: next, latest, detail, known: (x) => byRef.has(x), chat: aiChat,
        prompt: (d, final) => studioFleetPrompt(library, units, d, { tags: true, final }, given) });
      if (id !== run.current) return; // cleared meanwhile
      setMoments((m) => ({ ...m, ...given })); setDetail(r.detail); setTurns([...next, { role: 'assistant', text: r.text }]);
    } catch (e) {
      if (id !== run.current) return;
      setErr(e instanceof LlmError ? e.message : String(e)); setTurns(before);
      setQ((cur) => (cur.trim() ? cur : text));
    }
    setBusy(false);
  }
  async function copy() {
    await readShifts(library);
    await copyText(`${studioFleetPrompt(library, units, latest ? [latest] : [], { tags: false })}\n\n${q.trim() ? `My question: ${q.trim()}` : 'Start with what stands out across my drives, then ask me what I want to dig into.'}`);
    setNote('Prompt copied. Paste it into ChatGPT, Gemini or Claude.');
    setTimeout(() => setNote(null), 5000);
  }

  return (
    <section className="ask askall">
      <h4>ASK COACH <span className="muted">{real.length} {real.length === 1 ? 'drive' : 'drives'} to compare · {ai.ready ? ai.name : 'needs a key'}</span>
        <button className="link" onClick={() => setSetup(!setup)}>{setup ? 'close' : 'settings'}</button>
      </h4>
      {setup ? <AiSetup onSaved={(n) => { setNote(n); setSetup(false); }} /> : (
        <div className="chat">
          {!turns.length && <p className="muted">{latest ? 'Ask about any drive, or compare several: your last five against the five before, two dates, two modes, before and after a mod.'
            : 'No real drives in the library yet. They appear here once they sync from the phone. Demo trips are not compared.'}</p>}
          {turns.map((t, i) => (
            <p key={i} className={t.role === 'user' ? 'me' : 'eng'}>
              {t.role === 'user' ? t.text : parseDriveTags(t.text, (r) => byRef.has(r), (r) => moments[r]).map((p, k) => {
                if ('text' in p) return <span key={k}>{p.text}</span>;
                const b = byRef.get(p.ref)!;
                return <button key={k} className="cite" title={p.moment ? `Open the replay at: ${p.moment.label}` : 'Open this drive in Replay'} onClick={() => openTrip(b, p.moment)}>{label(b)}{p.sec != null ? ` at ${clock(p.sec)}` : ''}</button>;
              })}
            </p>
          ))}
          {busy && <p className="eng muted">Comparing your drives…</p>}
          {err && <p className="warn-text">{err}</p>}
          <div ref={end} />
        </div>
      )}
      <div className="askbar">
        <input aria-label="Ask Coach a question" placeholder={ai.ready ? 'Ask about any of your drives' : 'Add a free Gemini key in settings to ask here'} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ask()} disabled={!latest} />
        <button className="primary" onClick={ask} disabled={busy || !q.trim() || !latest}>Ask</button>
        <button onClick={copy} disabled={!latest} title="Copies instructions + the drive comparison (no GPS) for ChatGPT, Gemini or Claude">Copy prompt for ChatGPT</button>
        {!!turns.length && <button onClick={() => { run.current++; setTurns([]); setDetail([]); setErr(null); setBusy(false); }}>Clear</button>}
      </div>
      {note && <p className="muted small">{note}</p>}
    </section>
  );
}
