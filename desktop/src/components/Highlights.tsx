/** Highlight replay: the caption strip above the playback bar, and the list with the on/off switch in the Moments tab. */
import type { Highlight } from '../highlights';
import { fmtClock } from '../playback';
import { Icon } from './Icons';

export function HighlightBar({ clips, i, done, onPlay, onClose }: { clips: Highlight[]; i: number; done: boolean; onPlay: (i: number) => void; onClose: () => void }) {
  const c = clips[i];
  return (
    <div className="hlbar" role="region" aria-label="Highlight replay">
      <span className="hlcount">★ {i + 1} of {clips.length}</span>
      <div className="hltext" role="status"><b>{c.title}</b><span>{c.facts.join(' · ')}</span></div>
      <button disabled={i === 0} onClick={() => onPlay(i - 1)}>Previous</button>
      {done ? <button className="hlagain" onClick={() => onPlay(0)}>Play again</button> : <button disabled={i === clips.length - 1} onClick={() => onPlay(i + 1)}>Next</button>}
      <button className="icon" onClick={onClose} title="Close highlight replay" aria-label="Close highlight replay"><Icon.close /></button>
    </div>
  );
}

export function HighlightList({ clips, none, on, setOn, playing, onPlay }: { clips: Highlight[]; none: string; on: boolean; setOn: (on: boolean) => void; playing: number | null; onPlay: (i: number) => void }) {
  return (
    <section className="hllist">
      <div className="hlhead">
        <span className="label">HIGHLIGHTS</span>
        <label className="eh-check"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Highlight replay</label>
      </div>
      {on && !clips.length && <p className="muted small">{none}</p>}
      {clips.map((c, i) => (
        <button key={c.from} className={`hlitem ${playing === i ? 'on' : ''}`} onClick={() => onPlay(i)} title="Play from this highlight">
          <span className="mono">{fmtClock(c.from)}</span><span><b>{c.title}</b>{c.facts.length > 0 && <small>{c.facts.join(' · ')}</small>}</span>
        </button>
      ))}
    </section>
  );
}
