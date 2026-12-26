import { useEffect, useState } from 'react';
import { isTauri, native } from '../platform';

type Check = Awaited<ReturnType<typeof native.updateCheck>>;

/**
 * Header pill: Studio checks the GitHub release every time it opens (and every 6 hours while open).
 * A newer build → "Update to build N" → download, SHA-256 check, installer runs passively and reopens Studio.
 */
export function Updates() {
  const [info, setInfo] = useState<{ build: number; version: string } | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const run = async () => {
    try { setErr(null); setCheck(await native.updateCheck()); } catch (e) { setErr(String(e)); }
  };
  useEffect(() => {
    if (!isTauri()) return;
    native.updateInfo().then((i) => { setInfo(i); void run(); }).catch(() => undefined);
    const h = setInterval(() => { void run(); }, 6 * 3600_000);
    return () => clearInterval(h);
  }, []);
  if (!isTauri() || !info) return null;

  const install = async () => {
    setBusy('Downloading…');
    const un = await native.onUpdateProgress((n, t) => setBusy(`Downloading… ${t ? Math.round((100 * n) / t) : 0}%`));
    try { await native.updateInstall(); setBusy('Installing… Studio will reopen'); } catch (e) { setErr(String(e)); setBusy(null); } finally { un(); }
  };

  const label = busy ?? (check?.available ? `Update to build ${check.latest}` : err ? 'Update check failed' : `Build ${info.build || 'dev'}`);
  return (
    <div className="updates">
      <button className={check?.available ? 'on' : ''} onClick={() => (check?.available && !busy ? void install() : setOpen(!open))} title={check?.message || err || ''}>{label}</button>
      {check?.available && !busy && <button className="mini" onClick={() => setOpen(!open)}>⋯</button>}
      {open && (
        <div className="updates-pop">
          <div className="label">ZLINK STUDIO UPDATES</div>
          <div className="mono small">This build {info.build || 'dev'} · v{info.version}{check ? ` · GitHub build ${check.latest} (${check.commit.slice(0, 7)})` : ''}</div>
          {check?.available && <div className="small">“{check.message}” · {(check.size / 1048576).toFixed(1)} MB</div>}
          {err && <div className="warn-text small">{err}</div>}
          <div className="btns">
            <button onClick={() => void run()}>Check now</button>
            {check?.available && <button className="on" onClick={() => void install()} disabled={!!busy}>Install build {check.latest}</button>}
          </div>
        </div>
      )}
    </div>
  );
}
