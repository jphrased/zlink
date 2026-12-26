/**
 * Bottom playback dock: frame stepping, Play/Pause (Replay at the end), 1×/2×/4×, Loop, the scrubber with every
 * logged event marker (click one to put the playhead exactly on it), elapsed/total, Demo Pull, and an optional
 * magnified zoom ruler (10 s / 30 s / 2 min around the playhead) for inspecting short segments sample by sample.
 * The scrubber is a focusable slider: ← → step one frame, Shift 10, Home / End jump to the ends.
 */
import { useRef } from 'react';
import type { ClockState } from '../playback';
import { fmtClock } from '../playback';
import { tickStep, ZOOM_SPANS, zoomWindow, type Marker } from '../workspace';
import { Icon } from './Icons';

type Props = {
  cs: ClockState;
  gaps: { from: number; to: number }[]; // ms from start, hatched on the scrubber
  markers: Marker[];
  toggle: () => void; replay: () => void; seek: (ms: number) => void; setRate: (r: number) => void; setLoop: (on: boolean) => void;
  stepFrames: (n: number) => void;
  onMarker: (m: Marker) => void;
  label: string; demo: boolean;
  /** highlight replay; null when switched off. clips are drawn on the scrubber while it plays */
  highlights: { on: boolean; clips: { from: number; to: number }[]; play: () => void } | null;
  /** the road shared with the ghost, while the ghost is on */
  ghostSpan: { from: number; to: number } | null;
  demoPull: boolean; toggleDemoPull: (() => void) | null;
  zoomOpen: boolean; setZoomOpen: (on: boolean) => void; zoomSpan: number; setZoomSpan: (ms: number) => void;
  mac: boolean;
};

const fmtFine = (ms: number) => `${fmtClock(ms)}.${String(Math.floor(Math.max(0, ms) % 1000 / 100))}`;

export function PlaybackBar(p: Props) {
  const { cs, markers, seek } = p;
  const dur = Math.max(1, cs.duration);
  const pct = (ms: number) => `${(Math.max(0, Math.min(dur, ms)) / dur) * 100}%`;
  const zw = zoomWindow(cs.elapsed, cs.duration, p.zoomSpan);
  return (
    <div className="pdock">
      <div className="playbar">
        <div className="pgroup">
          <button className="icon" onClick={() => p.stepFrames(-1)} title="Back 1 frame (←) · Shift+← 10 frames" aria-label="Back one frame"><Icon.frameBack /></button>
          {cs.ended && !cs.loop
            ? <button className="play" onClick={p.replay} title="Play again from the start (Space)">↺ Replay</button>
            : <button className="play" onClick={p.toggle} title="Play / Pause (Space)" aria-label={cs.playing ? 'Pause' : 'Play'}>{cs.playing ? '❚❚ Pause' : '▶ Play'}</button>}
          <button className="icon" onClick={() => p.stepFrames(1)} title="Forward 1 frame (→) · Shift+→ 10 frames" aria-label="Forward one frame"><Icon.frameFwd /></button>
          {p.highlights && <button className={`hlplay ${p.highlights.on ? 'on' : ''}`} onClick={p.highlights.play} title="Play the best moments of this drive, one after another">★ Highlights</button>}
        </div>
        <div className="seg rate" role="group" aria-label="Playback speed">{[1, 2, 4].map((r) => <button key={r} className={cs.rate === r ? 'on' : ''} onClick={() => p.setRate(r)}>{r}×</button>)}</div>
        <span className="mono time" title="Elapsed">{fmtClock(cs.elapsed)}</span>
        <Track dur={dur} cs={cs} gaps={p.gaps} clips={p.highlights?.clips ?? []} ghostSpan={p.ghostSpan} markers={markers} seek={seek} onMarker={p.onMarker} stepFrames={p.stepFrames} win={p.zoomOpen ? zw : null} pct={pct} />
        <span className="mono time muted" title="Total">{fmtClock(cs.duration)}</span>
        <button className={p.zoomOpen ? 'on icon' : 'icon'} onClick={() => p.setZoomOpen(!p.zoomOpen)} title="Magnified timeline around the playhead" aria-pressed={p.zoomOpen} aria-label="Zoom timeline"><Icon.zoom /></button>
        <button className={cs.loop ? 'on' : ''} onClick={() => p.setLoop(!cs.loop)} title="Loop">⟲ Loop</button>
        {p.toggleDemoPull && <button className={`demopull ${p.demoPull ? 'on' : ''}`} onClick={p.toggleDemoPull} aria-pressed={p.demoPull} title="Run the 3D twin's simulated pull. Replay pauses; any replay control returns to the trip.">Demo Pull</button>}
        <span className="pbl small" title={p.label}>
          {p.demoPull ? <span className="mode demo">DEMO PULL · simulated</span> : p.demo ? <span className="mode demo">DEMO TRIP</span> : <span className="mode replay">REPLAY</span>}
          <span className="muted">{p.label}</span>
        </span>
      </div>
      {p.zoomOpen && (
        <div className="zoombar">
          <div className="seg glass" role="group" aria-label="Zoom span">
            {ZOOM_SPANS.map((s) => <button key={s} className={p.zoomSpan === s ? 'on' : ''} onClick={() => p.setZoomSpan(s)}>{s < 60_000 ? `${s / 1000} s` : `${s / 60_000} min`}</button>)}
          </div>
          <span className="mono small time">{fmtFine(cs.elapsed)}</span>
          <ZoomTrack cs={cs} win={zw} gaps={p.gaps} markers={markers} seek={seek} onMarker={p.onMarker} />
          <span className="muted small">{markers.filter((m) => m.ms >= zw.from && m.ms <= zw.to).length} markers in view · [ ] jump</span>
        </div>
      )}
    </div>
  );
}

function MarkerPin({ m, left, onMarker, labelled }: { m: Marker; left: string; onMarker: (m: Marker) => void; labelled?: boolean }) {
  return (
    <button className={`mk k-${m.kind} ${m.bad ? 'bad' : ''}`} style={{ left }} title={`${m.label} · ${fmtFine(m.ms)} (click to jump)`} aria-label={`${m.label} at ${fmtClock(m.ms)}`}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onMarker(m); }}>
      <i />{labelled && <span>{m.kind === 'shift' ? m.label.replace('Shift ', '') : m.kind === 'gap' ? 'gap' : m.kind === 'pull' ? m.label.split(' · ')[0] : m.kind === 'issue' ? 'issue' : m.kind === 'bookmark' ? '★' : ''}</span>}
    </button>
  );
}

function Track({ dur, cs, gaps, clips, ghostSpan, markers, seek, onMarker, stepFrames, win, pct }: { dur: number; cs: ClockState; gaps: Props['gaps']; clips: { from: number; to: number }[]; ghostSpan: Props['ghostSpan']; markers: Marker[]; seek: (ms: number) => void; onMarker: (m: Marker) => void; stepFrames: (n: number) => void; win: { from: number; to: number } | null; pct: (ms: number) => string }) {
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * cs.duration;
  };
  return (
    <div className="track" ref={track} tabIndex={0}
      onPointerDown={(e) => { dragging.current = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); seek(at(e.clientX)); }}
      onPointerMove={(e) => { if (dragging.current) seek(at(e.clientX)); }}
      onPointerUp={() => { dragging.current = false; }}
      onPointerCancel={() => { dragging.current = false; }}
      onLostPointerCapture={() => { dragging.current = false; }}
      onKeyDown={(e) => {
        // arrows are handled by the global shortcut map (frame steps); Home/End/PageUp/PageDown here
        if (e.key === 'Home') { e.preventDefault(); seek(0); }
        else if (e.key === 'End') { e.preventDefault(); seek(cs.duration); }
        else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); stepFrames(e.key === 'PageUp' ? -50 : 50); }
      }}
      role="slider" aria-label="Playback position" aria-valuemin={0} aria-valuemax={Math.round(cs.duration)} aria-valuenow={Math.round(cs.elapsed)} aria-valuetext={`${fmtClock(cs.elapsed)} of ${fmtClock(cs.duration)}`}>
      <div className="rail" />
      {gaps.map((g, i) => <div key={i} className="gapmark" style={{ left: pct(g.from), width: `${Math.max(0.3, ((g.to - g.from) / dur) * 100)}%` }} title="Recording gap" />)}
      {ghostSpan && <div className="ghostspan" style={{ left: pct(ghostSpan.from), width: `${Math.max(0.3, ((ghostSpan.to - ghostSpan.from) / dur) * 100)}%` }} title="Same road as the ghost" />}
      {clips.map((c, i) => <div key={i} className="hlspan" style={{ left: pct(c.from), width: `${Math.max(0.3, ((c.to - c.from) / dur) * 100)}%` }} />)}
      {win && <div className="zwin" style={{ left: pct(win.from), width: `${Math.max(0.4, ((win.to - win.from) / dur) * 100)}%` }} />}
      <div className="fill" style={{ width: pct(cs.elapsed) }} />
      {markers.map((m, i) => <MarkerPin key={`${m.kind}${i}`} m={m} left={pct(m.ms)} onMarker={onMarker} />)}
      <div className="knob" style={{ left: pct(cs.elapsed) }} />
    </div>
  );
}

function ZoomTrack({ cs, win, gaps, markers, seek, onMarker }: { cs: ClockState; win: { from: number; to: number }; gaps: Props['gaps']; markers: Marker[]; seek: (ms: number) => void; onMarker: (m: Marker) => void }) {
  const el = useRef<HTMLDivElement>(null);
  // while dragging, the ruler holds still (otherwise it would re-center under the pointer and run away)
  const frozen = useRef<{ from: number; to: number } | null>(null);
  const w = frozen.current ?? win;
  const span = Math.max(1, w.to - w.from);
  const pos = (ms: number) => `${((ms - w.from) / span) * 100}%`;
  const at = (clientX: number, ww: { from: number; to: number }) => {
    const r = el.current!.getBoundingClientRect();
    return ww.from + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * (ww.to - ww.from);
  };
  const step = tickStep(span);
  const ticks: number[] = [];
  for (let t = Math.ceil(w.from / step) * step; t <= w.to; t += step) ticks.push(t);
  return (
    <div className="ztrack" ref={el}
      onPointerDown={(e) => { frozen.current = { ...win }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); seek(at(e.clientX, frozen.current)); }}
      onPointerMove={(e) => { if (frozen.current) seek(at(e.clientX, frozen.current)); }}
      onPointerUp={() => { frozen.current = null; }}
      onPointerCancel={() => { frozen.current = null; }}
      onLostPointerCapture={() => { frozen.current = null; }}
      aria-label="Magnified timeline">
      {ticks.map((t) => <div key={t} className="ztick" style={{ left: pos(t) }}><span className="mono">{step < 1000 ? fmtFine(t) : fmtClock(t)}</span></div>)}
      {gaps.filter((g) => g.to >= w.from && g.from <= w.to).map((g, i) => <div key={i} className="gapmark" style={{ left: pos(Math.max(w.from, g.from)), width: `${((Math.min(w.to, g.to) - Math.max(w.from, g.from)) / span) * 100}%` }} />)}
      {markers.filter((m) => m.ms >= w.from && m.ms <= w.to).map((m, i) => <MarkerPin key={`${m.kind}${i}`} m={m} left={pos(m.ms)} onMarker={onMarker} labelled />)}
      <div className="zhead" style={{ left: pos(cs.elapsed) }} />
    </div>
  );
}
