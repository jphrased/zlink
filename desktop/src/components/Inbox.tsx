/** Left rail: the Drive folder status, every trip (badged: demo / simulated / conflict), and files that failed validation. */
import { useState } from 'react';
import { isTauri } from '../platform';
import { loadDemos, removeEntry, scanInbox, setInboxDir, useLibrary, type Entry } from '../library';

const ago = (t: number) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`; };
const day = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function Inbox({ a, b, pickA, pickB }: { a: string | null; b: string | null; pickA: (id: string) => void; pickB: (id: string | null) => void }) {
  const lib = useLibrary();
  const [edit, setEdit] = useState(false);
  const [dir, setDir] = useState(lib.inboxDir ?? '');
  return (
    <aside className="inbox">
      <div className="src">
        <div className="label">INBOX</div>
        {isTauri() ? (
          lib.inboxDir && !edit ? (
            <>
              <div className="path" title={lib.inboxDir}>{lib.inboxDir}</div>
              <div className="muted small">{lib.scanning ? 'Checking…' : lib.lastScan ? `Checked ${ago(lib.lastScan)} · every 10 s` : 'Waiting'}</div>
              <div className="btns"><button onClick={() => scanInbox()}>Check now</button><button onClick={() => { setDir(lib.inboxDir ?? ''); setEdit(true); }}>Change</button></div>
            </>
          ) : (
            <>
              <div className="muted small">Google Drive for Desktop folder with your trips, usually <span className="mono">G:\My Drive\ZLink\trips</span>.</div>
              <input value={dir} onChange={(e) => setDir(e.target.value)} placeholder="G:\My Drive\ZLink\trips" />
              <div className="btns"><button onClick={() => { setInboxDir(dir.trim() || null); setEdit(false); }}>Use folder</button>{edit && <button onClick={() => setEdit(false)}>Cancel</button>}</div>
            </>
          )
        ) : <div className="muted small">Browser preview: demo trips and drag-and-drop only. The desktop app also reads your Google Drive folder.</div>}
        <div className="muted small">Or drop <span className="mono">.zlink-trip</span> files anywhere on this window.</div>
      </div>
      <div className="trips">
        {lib.entries.map((e) => <TripRow key={e.id} e={e} isA={e.id === a} isB={e.id === b} pickA={pickA} pickB={pickB} />)}
        {!lib.entries.length && <p className="muted">No trips yet.</p>}
      </div>
      {lib.problems.length > 0 && (
        <div className="problems">
          <div className="label">NOT IMPORTED</div>
          {lib.problems.slice(0, 6).map((p) => <div key={p.file} className="small"><b>{p.file}</b><br /><span className="muted">{p.error}</span></div>)}
          <div className="muted small">A file still syncing fails its checksum; Studio retries on the next check.</div>
        </div>
      )}
      <div className="foot">
        <button onClick={() => loadDemos()}>Load demo trips</button>
        <div className="muted small" title={lib.cachePath}>Validated trips are kept offline in Studio's cache.</div>
      </div>
    </aside>
  );
}

function TripRow({ e, isA, isB, pickA, pickB }: { e: Entry; isA: boolean; isB: boolean; pickA: (id: string) => void; pickB: (id: string | null) => void }) {
  const t = e.bundle.trip;
  const sim = t.source === 'sim' || e.origin === 'demo';
  const km = (e.bundle.summary as { distanceKm?: number }).distanceKm;
  return (
    <div className={`trip ${isA ? 'a' : ''} ${isB ? 'b' : ''}`} onClick={() => pickA(e.id)}>
      <div className="t1">
        {isA && <span className="tag a">A</span>}{isB && <span className="tag b">B</span>}
        <b>{t.title ?? 'Trip'}</b>
      </div>
      <div className="t2 muted">{day(t.startedAt)} · {t.mode}{km != null ? ` · ${km.toFixed(1)} km` : ''} · rev {e.bundle.revision}</div>
      <div className="t3">
        {sim && <span className="pill ok">SIMULATED</span>}
        {e.conflict && <span className="pill warn" title="Same revision as another copy but different content. Both kept.">▲ CONFLICT</span>}
        {t.setupTags.map((x) => <span key={x} className="pill">{x}</span>)}
        <span className="spacer" />
        <button className="mini" onClick={(ev) => { ev.stopPropagation(); pickB(isB ? null : e.id); }} title="Overlay as trip B (Compare, Setup A/B)">{isB ? '− B' : '+ B'}</button>
        {e.origin !== 'demo' && <button className="mini" onClick={(ev) => { ev.stopPropagation(); if (confirmRemove()) removeEntry(e.id); }} title="Remove from Studio's cache (the Drive file is not touched)">✕</button>}
      </div>
    </div>
  );
}
// window.confirm is fine in the desktop app; kept separate so the browser preview can stub it.
const confirmRemove = () => (typeof window.confirm === 'function' ? window.confirm('Remove this trip from Studio? The file in Google Drive is not touched; it will come back if it is still in the inbox.') : true);
