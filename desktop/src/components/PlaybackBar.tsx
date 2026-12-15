/** Persistent bottom bar: Play/Pause (Replay at the end), 1×/2×/4×, scrubber, elapsed/total, Loop. */
import { useRef, useState } from 'react';
import { sliderKey } from '../keys';
import type { ClockState } from '../playback';
import { fmtClock } from '../playback';

type Props = {
  cs: ClockState;
  gaps: { from: number; to: number }[]; // ms from start, drawn on the scrubber
  toggle: () => void; replay: () => void; seek: (ms: number) => void; setRate: (r: number) => void; setLoop: (on: boolean) => void;
  label: string; demo: boolean;
  /** shift lock times (ms from start): ticks on the scrubber, ◀ ▶ jump between them */
  shifts?: { k: number; ms: number; label: string; bad?: boolean }[];
  onShift?: (dir: -1 | 1) => void;
};

export function PlaybackBar({ cs, gaps, toggle, replay, seek, setRate, setLoop, label, demo, shifts = [], onShift }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [drag, setDrag] = useState(false);
  const stop = () => { dragging.current = false; setDrag(false); };
  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * cs.duration;
  };
  const pct = cs.duration > 0 ? (cs.elapsed / cs.duration) * 100 : 0;
  return (
    <div className="playbar">
      {onShift && <button className="mini shiftbtn" onClick={() => onShift(-1)} disabled={!shifts.length} title="Previous shift" aria-label="Previous shift">◀<span className="lbl"> Shift</span></button>}
      {cs.ended && !cs.loop
        ? <button className="play" onClick={replay} title="Play again from the start (Space)">↺ Replay</button>
        : <button className="play" onClick={toggle} title="Play / Pause (Space)">{cs.playing ? '❚❚ Pause' : '▶ Play'}</button>}
      {onShift && <button className="mini shiftbtn" onClick={() => onShift(1)} disabled={!shifts.length} title="Next shift" aria-label="Next shift"><span className="lbl">Shift </span>▶</button>}
      <div className="seg rates" role="group" aria-label="Playback speed">{[1, 2, 4].map((r) => <button key={r} className={cs.rate === r ? 'on' : ''} aria-pressed={cs.rate === r} onClick={() => setRate(r)}>{r}×</button>)}</div>
      <span className="mono time">{fmtClock(cs.elapsed)}</span>
      {/* ARIA slider: focusable, ←/→ 5 s (Shift 30 s), PageUp/PageDown 30 s, Home/End; a cancelled or lost pointer
          ends the drag so the knob can't stay stuck to the mouse */}
      <div className={`track ${drag ? 'dragging' : ''}`} ref={track} tabIndex={0}
        onPointerDown={(e) => { if (e.button !== 0) return; dragging.current = true; setDrag(true); e.currentTarget.setPointerCapture?.(e.pointerId); seek(at(e.clientX)); }}
        onPointerMove={(e) => { if (dragging.current && (e.buttons & 1)) seek(at(e.clientX)); else if (dragging.current) stop(); }}
        onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onBlur={stop}
        onKeyDown={(e) => { const ms = sliderKey(e.key, e.shiftKey, cs.elapsed, cs.duration); if (ms == null) return; e.preventDefault(); e.stopPropagation(); seek(ms); }}
        role="slider" aria-label="Playback position" aria-valuemin={0} aria-valuemax={Math.round(cs.duration)} aria-valuenow={Math.round(cs.elapsed)}
        aria-valuetext={`${fmtClock(cs.elapsed)} of ${fmtClock(cs.duration)}`}>
        <div className="rail" />
        {gaps.map((g, i) => <div key={i} className="gapmark" style={{ left: `${(g.from / cs.duration) * 100}%`, width: `${Math.max(0.3, ((g.to - g.from) / cs.duration) * 100)}%` }} title="Recording gap" />)}
 {cs.duration > 0 && shifts.map((x) => <div key={x.k} className={`stick ${x.bad ? 'bad' : ''}`} style={{ left: `${(x.ms / cs.duration) * 100}%` }} title={`Shift ${x.label}`} />)}
        <div className="fill" style={{ width: `${pct}%` }} />
        <div className="knob" style={{ left: `${pct}%` }} />
      </div>
      <span className="mono time muted">{fmtClock(cs.duration)}</span>
      <button className={`loopbtn ${cs.loop ? 'on' : ''}`} onClick={() => setLoop(!cs.loop)} title="Loop" aria-pressed={cs.loop}>⟲<span className="lbl"> Loop</span></button>
      <span className="muted small pbl">{demo && <span className="pill demo" title="Simulated sample trip">DEMO</span>}<span className="pbltxt">{label}</span></span>
      <span className="muted small keys">Space play/pause · ←/→ 5 s · Shift 30 s</span>
    </div>
  );
}
