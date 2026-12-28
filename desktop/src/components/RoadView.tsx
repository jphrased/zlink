/**
 * Road: the drive on its own road, rebuilt in 3D from the street map and ground heights (desktop/src/road).
 * Nothing is loaded until the view is opened for the first time; while another view is on, it stops drawing.
 */
import { useEffect, useRef, useState } from 'react';
import type { Trip } from '../analysis';
import type { Ghost } from '../ghost';
import { webglAvailable } from '../mapBase';
import { prefs } from '../platform';
import { RoadPlayer, type CamMode, type RoadStatus } from '../road/player';

const CAMS: [CamMode, string][] = [['chase', 'Chase'], ['low', 'Low'], ['hood', 'Hood'], ['side', 'Side'], ['sky', 'Sky'], ['free', 'Free']];

export default function RoadView({ tr, clock, on, ghost }: { tr: Trip; /** the replay clock, read every frame */ clock: () => number; /** shown right now */ on: boolean; ghost: Ghost | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<RoadPlayer | null>(null);
  const time = useRef(clock);
  time.current = clock;
  const [cam, setCam] = useState<CamMode>(() => prefs.get<CamMode>('roadCam', 'chase'));
  const [low, setLow] = useState<boolean>(() => prefs.get('roadLow', false));
  const [status, setStatus] = useState<RoadStatus>({ kind: 'loading', text: 'Loading the map', hills: true });
  const [again, setAgain] = useState(0);

  useEffect(() => {
    if (!webglAvailable()) { setStatus({ kind: 'failed', text: '3D graphics are not available on this PC.', hills: true }); return; }
    try { player.current = new RoadPlayer(canvas.current!, () => time.current(), setStatus); }
    catch (e) { setStatus({ kind: 'failed', text: `3D graphics could not start: ${(e as Error).message}`, hills: true }); }
    return () => { player.current?.dispose(); player.current = null; };
  }, [again]);
  useEffect(() => player.current?.open(tr), [tr, again]);
  useEffect(() => { if (player.current) { player.current.ghost = ghost; player.current.wake(); } }, [ghost, again]);
  useEffect(() => { prefs.set('roadCam', cam); player.current?.setCam(cam); }, [cam, again]);
  useEffect(() => { prefs.set('roadLow', low); player.current?.setLow(low); }, [low, again]);
  useEffect(() => player.current?.run(on), [on, again]);

  return (
    <div className="road">
      <canvas key={again} ref={canvas} aria-label="The drive on its road, in 3D" />
      <div className="roadbar">
        <div className="seg glass" role="group" aria-label="Camera">
          {CAMS.map(([k, l]) => <button key={k} className={cam === k ? 'on' : ''} aria-pressed={cam === k} onClick={() => setCam(k)} title={k === 'free' ? 'Drag to look around the car, scroll to zoom' : undefined}>{l}</button>)}
        </div>
        <button className={`mini ${low ? 'on' : ''}`} aria-pressed={low} onClick={() => setLow(!low)} title="Fewer trees, no shadows, lower resolution: for a smoother picture">Low graphics</button>
      </div>
      {status.kind !== 'ready' && (
        <div className={`roadnote ${status.kind}`} role="status">
          <p>{status.text}{status.kind === 'loading' ? '…' : ''}</p>
          {status.kind === 'failed' && !/No GPS|does not follow/.test(status.text) && <button onClick={() => setAgain(again + 1)}>Try again</button>}
        </div>
      )}
      <span className="roadsrc" title="Roads, buildings, water and woods come from OpenStreetMap (OpenFreeMap, OpenMapTiles). Ground heights: Terrain Tiles (USGS and others). Road widths, paint, single trees and most house heights are normal values, not measured. Phone GPS can't tell which lane you were in, so the car is drawn in the right-hand lane.">
        Scenery rebuilt from map data, lane not known{status.hills ? '' : ' · ground drawn flat, heights could not load'} · © OpenStreetMap
      </span>
    </div>
  );
}
