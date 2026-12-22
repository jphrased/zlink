/** Shift list (shift-light grade, cue→lock time, boost recovery) and AI findings, both click-to-jump. */
import type { Trip } from '../analysis';
import { mmss } from './Workbench';

const Q: Record<string, { label: string; cls: string }> = {
  good: { label: 'On the light', cls: 'good' }, ok: { label: 'OK', cls: 'ok' }, late: { label: 'Late', cls: 'warn' }, early: { label: 'Early', cls: 'ok' },
};

export function Findings({ tr, onJump }: { tr: Trip; onJump: (t: number, spanS?: number) => void }) {
  const ev = tr.b.events;
  const shifts = ev.filter((e) => e.kind === 'shiftLight');
  const plain = shifts.length ? [] : ev.filter((e) => e.kind === 'shift');
  const boost = ev.filter((e) => e.kind === 'boostRecovery');
  const ai = tr.b.ai?.debrief as { headline?: string; bullets?: string[]; note?: string } | null | undefined;
  const ins = (tr.b.ai?.insights ?? []) as { title?: string; text?: string; t?: number }[];
  const bm = ev.filter((e) => e.kind === 'bookmark');
  return (
    <div className="findings">
      <section>
        <h4>SHIFTS <span className="muted">{shifts.length ? `${shifts.length} graded by the shift light` : `${plain.length} gear changes`}</span></h4>
        <div className="list">
          {shifts.map((e, i) => {
            const q = (e.label ?? '').split(' ')[1] ?? '';
            const qq = Q[q] ?? { label: q, cls: 'ok' };
            return (
              <button key={i} className="row" onClick={() => onJump(e.t, 8)}>
                <span className="mono">{mmss((e.t - tr.t0) / 1000)}</span>
                <b>{(e.label ?? '').split(' ')[0]}</b>
                <span className={`pill ${qq.cls}`}>{qq.cls === 'warn' ? '▲ ' : qq.cls === 'good' ? '● ' : '○ '}{qq.label}</span>
                <span className="muted">{e.value != null ? `${e.value} ms cue→lock` : 'no cue'}</span>
              </button>
            );
          })}
          {plain.map((e, i) => <button key={`p${i}`} className="row" onClick={() => onJump(e.t, 8)}><span className="mono">{mmss((e.t - tr.t0) / 1000)}</span><b>{e.label}</b></button>)}
          {boost.map((e, i) => <button key={`b${i}`} className="row" onClick={() => onJump(e.t, 8)}><span className="mono">{mmss((e.t - tr.t0) / 1000)}</span><b>Boost back</b><span className="muted">{e.label}</span></button>)}
          {bm.map((e, i) => <button key={`m${i}`} className="row" onClick={() => onJump(e.t, 20)}><span className="mono">{mmss((e.t - tr.t0) / 1000)}</span><b>★ Bookmark</b><span className="muted">{e.label}</span></button>)}
          {!shifts.length && !plain.length && <p className="muted">No gear changes recorded.</p>}
        </div>
      </section>
      <section>
        <h4>AI FINDINGS {tr.b.ai?.model ? <span className="muted">{tr.b.ai.model}</span> : <span className="muted">from the phone</span>}</h4>
        {ai ? (
          <div className="list">
            {ai.headline && <p className="headline">{ai.headline}</p>}
            {(ai.bullets ?? []).map((b, i) => <p key={i} className="bullet">{b}</p>)}
            {ins.map((x, i) => <button key={`i${i}`} className="row" onClick={() => x.t != null && onJump(x.t, 20)}><b>{x.title}</b><span className="muted">{x.text}</span></button>)}
            {ai.note && <p className="muted">{ai.note}</p>}
          </div>
        ) : <p className="muted">No debrief in this trip. The phone adds it after the trip (Garage → Advanced & Privacy → AI Race Engineer: free Gemini key, OpenAI or Claude, or the on-device rules debrief).</p>}
      </section>
    </div>
  );
}
