/**
 * Left rail, "Trips & Sync": Sync Now, where Studio looked and what changed, the two sources (Drive for
 * Desktop folder, Studio's own Google sign-in), Import Trip File, every trip (DEMO-badged samples), and files
 * that didn't import. When there are no real trips it says why, and Try Demo is an explicit action.
 */
import { useEffect, useRef, useState } from 'react';
import { isTauri, native } from '../platform';
import {
  connectDrive, disconnectDrive, getLibrary, importFiles, isDemo, loadDemos, refreshDrive, removeEntry, reprobe, setDriveFolderId, setInboxDir, syncNow, useLibrary, type Entry,
} from '../library';

export const ago = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 5 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : new Date(t).toLocaleString(); };
const day = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Ticks every few seconds so "x s ago" stays true. */
function useTick(ms: number) { const [, f] = useState(0); useEffect(() => { const h = setInterval(() => f((x) => x + 1), ms); return () => clearInterval(h); }, [ms]); }

type Props = {
  a: string | null; b: string | null;
  pickA: (id: string) => void; pickB: (id: string | null) => void;
  onImported: (firstId: string | null) => void;
  /** fold to the icon rail */
  onCollapse?: () => void;
  overlay?: boolean;
};

export function Sidebar({ a, b, pickA, pickB, onImported, onCollapse, overlay }: Props) {
  const lib = useLibrary();
  useTick(5000);
  const file = useRef<HTMLInputElement>(null);
  const [setup, setSetup] = useState<null | 'folder' | 'google'>(null);
  const real = lib.entries.filter((e) => !isDemo(e));
  const demos = lib.entries.filter(isDemo);
  const app = isTauri();
  const ls = lib.lastSync, lc = lib.lastChange;

  const doImport = async (fs: FileList | null) => {
    if (!fs?.length) return;
    const before = new Set(lib.entries.map((e) => e.id));
    await importFiles([...fs].map((f) => ({ name: f.name, read: () => f.text() })));
    const added = getLibrary().entries.find((e) => !before.has(e.id));
    onImported(added?.id ?? null);
  };

  return (
    <aside className={`inbox ${overlay ? 'overlay' : ''}`} aria-label="Trips and Sync">
      <div className="src">
        <div className="label sbhead">TRIPS &amp; SYNC{onCollapse && <button className="mini ghost" onClick={onCollapse} title="Collapse to the icon rail" aria-label="Collapse Trips and Sync">⟨ Hide</button>}</div>
        <button className="sync-now" disabled={lib.syncing || !app} onClick={() => syncNow()} title={app ? 'Check the Drive folder and Google Drive now' : 'Sync runs in the desktop app'}>
          {lib.syncing ? <><span className="spin" />Syncing…</> : '⟳ Sync Now'}
        </button>
        {lib.progress && <div className="muted small">{lib.progress}</div>}
        {ls && (
          <div className={`syncline tone-${ls.tone}`}>
            <b>{ls.text}</b>
            <div className="muted small">Checked {ago(ls.at)}{ls.where.length ? ':' : ''}</div>
            {ls.where.map((w) => <div key={w} className="mono small where" title={w}>{w}</div>)}
          </div>
        )}
        {lc && lc !== ls && lc.text !== ls?.text && <div className="muted small">Last change {ago(lc.at)}: {lc.text}</div>}

        {app && <Sources setup={setup} setSetup={setSetup} />}
        {!app && <div className="muted small">Browser preview: Import Trip File and drag-and-drop work here; Drive sync runs in the desktop app.</div>}

        <div className="btns">
          <button onClick={() => file.current?.click()} title="Open a .zlink-trip bundle (and optionally its -report.md / .csv) from disk">⇪ Import Trip File</button>
        </div>
        <input ref={file} type="file" multiple accept=".zlink-trip,.json,.md,.csv" style={{ display: 'none' }} onChange={(e) => { doImport(e.target.files); e.target.value = ''; }} />
      </div>

      <div className="trips">
        {real.length > 0 && <div className="label sub">YOUR TRIPS · {real.length}</div>}
        {real.map((e) => <TripRow key={e.id} e={e} isA={e.id === a} isB={e.id === b} pickA={pickA} pickB={pickB} />)}
        {!real.length && <EmptyState onDemo={async () => { const id = await loadDemos(); if (id) pickA(id); }} hasDemos={demos.length > 0} />}
        {demos.length > 0 && <div className="label sub">SAMPLE TRIPS · simulated</div>}
        {demos.map((e) => <TripRow key={e.id} e={e} isA={e.id === a} isB={e.id === b} pickA={pickA} pickB={pickB} />)}
      </div>

      {lib.problems.length > 0 && (
        <div className="problems">
          <div className="label">NOT IMPORTED</div>
          {lib.problems.slice(0, 6).map((p) => <div key={p.file} className="small"><b className="mono">{p.file}</b><br /><span className="muted">{p.error}</span></div>)}
          <div className="muted small">Bad or half-synced files don't block the others; Studio retries them on every sync.</div>
        </div>
      )}
      <div className="foot">
        {real.length > 0 && !demos.length && <button className="mini" onClick={() => loadDemos()}>Try Demo (sample trips)</button>}
        <div className="muted small" title={lib.cachePath}>Imported trips and reports are cached on this PC and open offline.</div>
      </div>
    </aside>
  );
}

function Sources({ setup, setSetup }: { setup: null | 'folder' | 'google'; setSetup: (s: null | 'folder' | 'google') => void }) {
  const lib = useLibrary();
  const [dir, setDir] = useState(lib.inboxDir ?? '');
  const [cid, setCid] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [folderId, setFolderId] = useState(lib.driveFolderId ?? '');
  useEffect(() => { let un: (() => void) | undefined; native.onDriveAuthUrl(setAuthUrl).then((u) => (un = u)); return () => un?.(); }, []);
  const d = lib.drive;
  const probe = lib.probe;

  const connect = async (readonly: boolean) => {
    setBusy('Waiting for Google sign-in in your browser…'); setErr(null);
    try { await connectDrive(readonly); setSetup(null); } catch (e) { setErr(String(e)); } finally { setBusy(null); setAuthUrl(null); }
  };

  return (
    <div className="sources">
      {/* Drive for Desktop folder */}
      <div className="source">
        <div className="sh"><span>Drive folder</span>{lib.inboxDir ? <span className="pill good">FOUND</span> : <span className="pill warn">NOT SET</span>}</div>
        {lib.inboxDir && setup !== 'folder' ? (
          <>
            <div className="path" title={lib.inboxDir}>{lib.inboxDir}</div>
            <div className="btns"><button className="mini" onClick={() => { setDir(lib.inboxDir ?? ''); setSetup('folder'); }}>Change</button></div>
          </>
        ) : (
          <>
            {!lib.inboxDir && (
              <div className="muted small">
                {probe?.drive_desktop_installed === false
                  ? 'Google Drive for Desktop isn\'t installed on this PC, so there is no local trips folder. Connect Google Drive below instead, or install Drive for Desktop.'
                  : `No ZLink\\trips folder found in Google Drive for Desktop (looked in ${probe?.checked.length ?? 0} places${probe?.checked[0] ? `, e.g. ${probe.checked[0]}` : ''}).`}
              </div>
            )}
            {probe && probe.checked.length > 0 && (
              <details className="small"><summary className="muted">Paths checked</summary>{probe.checked.map((p) => <div key={p} className="mono">{p}</div>)}</details>
            )}
            {probe?.found.map((p) => <button key={p} className="mini" onClick={() => { setInboxDir(p); setSetup(null); }}>Use {p}</button>)}
            <input value={dir} onChange={(e) => setDir(e.target.value)} placeholder="G:\My Drive\ZLink\trips" />
            <div className="btns">
              <button className="mini" onClick={() => { setInboxDir(dir.trim() || null); setSetup(null); }}>Select Drive Folder</button>
              <button className="mini" onClick={() => reprobe()}>Look again</button>
              {setup === 'folder' && <button className="mini" onClick={() => setSetup(null)}>Cancel</button>}
            </div>
          </>
        )}
      </div>

      {/* Studio's own Google sign-in */}
      <div className="source">
        <div className="sh"><span>Google Drive</span>{d?.connected ? <span className="pill good">CONNECTED</span> : <span className="pill">OFF</span>}</div>
        {d?.connected ? (
          <>
            <div className="small">{d.email ?? 'Signed in'} <span className="muted">· {d.scope === 'readonly' ? 'read-only, whole Drive' : 'ZLink files only'}</span></div>
            <div className="muted small">
              {lib.driveFolderId ? `Folder id ${lib.driveFolderId}` : lib.driveFolders.length > 1 ? `${lib.driveFolders.length} "ZLink/trips" folders found; all are read` : 'My Drive/ZLink/trips (found by name)'}
            </div>
            <details className="small">
              <summary className="muted">Folder &amp; account</summary>
              <input value={folderId} onChange={(e) => setFolderId(e.target.value)} placeholder="Drive folder id (blank = My Drive/ZLink/trips)" />
              <div className="btns">
                <button className="mini" onClick={() => setDriveFolderId(folderId.trim() || null)}>Use folder id</button>
                {d.scope === 'file' && <button className="mini" onClick={() => connect(true)} title="If the trips folder isn't visible with ZLink-only access">Reconnect read-only</button>}
                <button className="mini" onClick={async () => { await disconnectDrive(); }}>Disconnect</button>
              </div>
            </details>
          </>
        ) : d?.configured ? (
          <div className="btns"><button className="mini primary" disabled={!!busy} onClick={() => connect(false)}>Connect Google Drive</button></div>
        ) : setup === 'google' ? (
          <>
            <div className="muted small">Paste the <b>Desktop app</b> OAuth client from Google Cloud project zlink-517416 (APIs &amp; Services → Credentials). One time only; see docs/studio-sync.md.</div>
            <input value={cid} onChange={(e) => setCid(e.target.value)} placeholder="Client ID …apps.googleusercontent.com" />
            <input value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Client secret" />
            <div className="btns">
              <button className="mini primary" disabled={!!busy} onClick={async () => { setErr(null); try { await native.driveSetClient(cid, secret); await refreshDrive(); await connect(false); } catch (e) { setErr(String(e)); } }}>Save &amp; connect</button>
              <button className="mini" onClick={() => setSetup(null)}>Cancel</button>
            </div>
          </>
        ) : (
          <div className="btns"><button className="mini" onClick={() => setSetup('google')}>Connect Google Drive…</button></div>
        )}
        {busy && <div className="small warn-text">{busy}</div>}
        {busy && authUrl && <div className="muted small">Browser didn't open? <button className="mini" onClick={() => navigator.clipboard?.writeText(authUrl)}>Copy sign-in link</button> and paste it into your browser.</div>}
        {err && <div className="small bad-text">{err}</div>}
      </div>
    </div>
  );
}

function EmptyState({ onDemo, hasDemos }: { onDemo: () => void; hasDemos: boolean }) {
  const lib = useLibrary();
  const app = isTauri();
  const noSource = app && !lib.inboxDir && !lib.drive?.connected;
  const failed = lib.lastSync?.tone === 'bad' || lib.problems.length > 0;
  let head: string, body: string;
  if (!app) { head = 'No trips imported'; body = 'Use Import Trip File or drop a .zlink-trip file on this window.'; }
  else if (lib.syncing && !lib.lastSync) { head = 'Looking for your trips…'; body = 'Checking the Drive folder and Google Drive.'; }
  else if (noSource) { head = 'Pick where your trips are'; body = 'Select your Google Drive for Desktop folder (…\\My Drive\\ZLink\\trips) or connect Google Drive above. The phone uploads each trip there.'; }
  else if (failed) { head = 'Import failed'; body = lib.problems[0] ? `${lib.problems[0].file}: ${lib.problems[0].error}` : lib.lastSync!.text; }
  else { head = 'No trips in the folder yet'; body = `Studio checked ${lib.lastSync?.where.join(' and ') || 'your sources'} and found no .zlink-trip files. On the phone: Garage → Cloud & Backup → Sync now.`; }
  return (
    <div className="emptystate">
      <b>{head}</b>
      <p className="muted small">{body}</p>
      {!hasDemos && <button onClick={onDemo}>Try Demo</button>}
      {!hasDemos && <p className="muted small">Opens simulated sample trips, labelled DEMO.</p>}
    </div>
  );
}

export function tripFacts(e: Entry) {
  const s = e.bundle.summary as { distanceKm?: number; maxBoost?: number };
  const boostCol = e.bundle.columns.boost;
  let peak = typeof s.maxBoost === 'number' ? s.maxBoost : null;
  if (peak == null && boostCol) for (const v of boostCol) if (v != null && (peak == null || v > peak)) peak = v;
  return { mi: s.distanceKm != null ? s.distanceKm * 0.621371 : null, psi: peak != null ? peak * 0.145038 : null };
}

function TripRow({ e, isA, isB, pickA, pickB }: { e: Entry; isA: boolean; isB: boolean; pickA: (id: string) => void; pickB: (id: string | null) => void }) {
  const lib = useLibrary();
  const t = e.bundle.trip;
  const demo = isDemo(e);
  const f = tripFacts(e);
  const comp = lib.companions[e.id];
  const short = e.bundle.tripUuid.slice(0, 8);
  return (
    <div className={`trip ${isA ? 'a' : ''} ${isB ? 'b' : ''}`} onClick={() => pickA(e.id)}>
      <div className="t1">
        {isA && <span className="tag a">A</span>}{isB && <span className="tag b">B</span>}
        <b>{day(t.startedAt)}</b>
        {demo && <span className="pill demo">DEMO</span>}
      </div>
      <div className="t2 muted">
        {t.title ? `${t.title} · ` : ''}{t.mode}{f.mi != null ? ` · ${f.mi.toFixed(1)} mi` : ''}{f.psi != null ? ` · peak ${f.psi.toFixed(1)} psi` : ''}
      </div>
      <div className="t3">
        {!demo && <span className="pill mono" title={e.bundle.tripUuid}>{short}</span>}
        {comp?.reportText && <span className="pill good" title={comp.reportName}>REPORT</span>}
        {comp?.csv && <span className="pill" title={comp.csv.name}>CSV</span>}
        {e.conflict && <span className="pill warn" title="Same revision as another copy but different content. Both kept.">▲ CONFLICT</span>}
        {t.setupTags.map((x) => <span key={x} className="pill">{x}</span>)}
        <span className="spacer" />
        <button className="mini" onClick={(ev) => { ev.stopPropagation(); pickB(isB ? null : e.id); }} title="Overlay as trip B (Compare, Setup A/B)">{isB ? '− B' : '+ B'}</button>
        {!demo && <button className="mini" onClick={(ev) => { ev.stopPropagation(); if (confirmRemove()) removeEntry(e.id); }} title="Remove from Studio's cache (the Drive file is not touched)">✕</button>}
      </div>
    </div>
  );
}
const confirmRemove = () => (typeof window.confirm === 'function' ? window.confirm('Remove this trip from Studio? The file in Google Drive is not touched; it comes back on the next sync if it is still there.') : true);

/**
 * Collapsed Trips & Sync: a 46 px icon rail. Trips opens the full sidebar, Sync Now syncs in place, and the
 * status dot + "ago" keep sync feedback visible while collapsed. Every control has a text label.
 */
const shortAgo = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 10 ? 'now' : s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : s < 86_400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86_400)}d`; };

export function SideRail({ onOpen, overlayOpen }: { onOpen: () => void; overlayOpen?: boolean }) {
  const lib = useLibrary();
  useTick(5000);
  const app = isTauri();
  const ls = lib.lastSync;
  const tone = lib.syncing ? 'busy' : ls?.tone ?? 'none';
  const real = lib.entries.filter((e) => !isDemo(e)).length;
  const status = !app ? 'Browser preview: sync runs in the desktop app' : lib.syncing ? 'Syncing…' : ls ? `${ls.text} · ${ago(ls.at)}` : 'Not synced yet';
  return (
    <nav className="siderail" aria-label="Trips and Sync">
      <button className={`railbtn ${overlayOpen ? 'on' : ''}`} onClick={onOpen} title="Open Trips & Sync" aria-label="Open Trips and Sync">
        <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden><path d="M3 4h10M3 8h10M3 12h6" /></svg>
        <span>Trips</span>{real > 0 && <b className="railcount">{real}</b>}
      </button>
      <button className="railbtn" disabled={lib.syncing || !app} onClick={() => syncNow()} title={app ? 'Sync Now: check the Drive folder and Google Drive' : 'Sync runs in the desktop app'} aria-label="Sync Now">
        <svg className={lib.syncing ? 'spinning' : ''} width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M13 7a5 5 0 0 0-9-2.5" /><path d="M3 2.5v2.3h2.3" /><path d="M3 9a5 5 0 0 0 9 2.5" /><path d="M13 13.5v-2.3h-2.3" /></svg>
        <span>Sync</span>
      </button>
      <div className={`railstatus tone-${tone}`} role="status" title={status} aria-label={status}>
        <i className="dot" />
        <span>{!app ? 'local' : lib.syncing ? '…' : ls ? shortAgo(ls.at) : '—'}</span>
      </div>
    </nav>
  );
}
