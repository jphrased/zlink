/** Persistent bottom bar: Play/Pause (Replay at the end), 1×/2×/4×, scrubber, elapsed/total, Loop. */
import { useRef } from 'react';
import type { ClockState } from '../playback';
import { fmtClock } from '../playback';

type Props = {
  cs: ClockState;
  gaps: { from: number; to: number }[]; // ms from start, drawn on the scrubber
  toggle: () => void; replay: () => void; seek: (ms: number) => void; setRate: (r: number) => void; setLoop: (on: boolean) => void;
  label: string; demo: boolean;
};

export function PlaybackBar({ cs, gaps, toggle, replay, seek, setRate, setLoop, label, demo }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * cs.duration;
  };
  const pct = cs.duration > 0 ? (cs.elapsed / cs.duration) * 100 : 0;
  return (
    <div className="playbar">
      {cs.ended && !cs.loop
        ? <button className="play" onClick={replay} title="Play again from the start (Space)">↺ Replay</button>
        : <button className="play" onClick={toggle} title="Play / Pause (Space)">{cs.playing ? '❚❚ Pause' : '▶ Play'}</button>}
      <div className="seg">{[1, 2, 4].map((r) => <button key={r} className={cs.rate === r ? 'on' : ''} onClick={() => setRate(r)}>{r}×</button>)}</div>
      <span className="mono time">{fmtClock(cs.elapsed)}</span>
      <div className="track" ref={track}
        onPointerDown={(e) => { dragging.current = true; (e.target as HTMLElement).setPointerCapture(e.pointerId); seek(at(e.clientX)); }}
        onPointerMove={(e) => { if (dragging.current) seek(at(e.clientX)); }}
        onPointerUp={() => { dragging.current = false; }}
        role="slider" aria-label="Playback position" aria-valuemin={0} aria-valuemax={cs.duration} aria-valuenow={cs.elapsed}>
        <div className="rail" />
        {gaps.map((g, i) => <div key={i} className="gapmark" style={{ left: `${(g.from / cs.duration) * 100}%`, width: `${Math.max(0.3, ((g.to - g.from) / cs.duration) * 100)}%` }} title="Recording gap" />)}
        <div className="fill" style={{ width: `${pct}%` }} />
        <div className="knob" style={{ left: `${pct}%` }} />
      </div>
      <span className="mono time muted">{fmtClock(cs.duration)}</span>
      <button className={cs.loop ? 'on' : ''} onClick={() => setLoop(!cs.loop)} title="Loop">⟲ Loop</button>
      <span className="muted small pbl">{demo && <span className="pill demo">DEMO</span>}{label}</span>
      <span className="muted small keys">Space play/pause · ←/→ 5 s · Shift 30 s</span>
    </div>
  );
}
