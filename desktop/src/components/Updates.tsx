import { useEffect, useState } from 'react';
import { isTauri, native } from '../platform';

type Check = Awaited<ReturnType<typeof native.updateCheck>>;
const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

/**
 * Header pill: Studio checks the private GitHub release every time it opens (and every 6 hours while open).
 * A newer build → "Update to build N" → download, SHA-256 check, installer runs passively and reopens Studio.
 */
export function Updates() {
  const [info, setInfo] = useState<{ build: number; version: string; has_token: boolean } | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');

  const run = async () => {
    try { setErr(null); setCheck(await native.updateCheck()); } catch (e) { setErr(String(e)); }
  };
  useEffect(() => {
    if (!isTauri()) return;
    native.updateInfo().then((i) => { setInfo(i); if (i.has_token) void run(); }).catch(() => undefined);
    const h = setInterval(() => { void run(); }, 6 * 3600_000);
    return () => clearInterval(h);
  }, []);
  if (!isTauri() || !info) return null;

  const install = async () => {
    setBusy('Downloading…');
    const un = await native.onUpdateProgress((n, t) => setBusy(`Downloading… ${t ? Math.round((100 * n) / t) : 0}%`));
    try { await native.updateInstall(); setBusy('Installing… Studio will reopen'); } catch (e) { setErr(String(e)); setBusy(null); } finally { un(); }
  };
  const saveToken = async (t: string | null) => {
    await native.updateSetToken(t);
    const i = await native.updateInfo(); setInfo(i); setDraft('');
    if (i.has_token) void run(); else setCheck(null);
  };

  const label = busy ?? (check?.available ? `Update to build ${check.latest}` : !info.has_token ? 'Updates: add token' : err ? 'Update check failed' : `Build ${info.build || 'dev'}`);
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
            <button onClick={() => void run()} disabled={!info.has_token}>Check now</button>
            {check?.available && <button className="on" onClick={() => void install()} disabled={!!busy}>Install build {check.latest}</button>}
          </div>
          <div className="label" style={{ marginTop: 8 }}>GITHUB TOKEN {info.has_token ? '· saved in Windows Credential Manager' : '· not set'}</div>
          {info.has_token ? <button onClick={() => void saveToken(null)}>Remove token</button> : (
            <div className="btns">
              <input type="password" placeholder="github_pat_…" value={draft} onChange={(e) => setDraft(e.target.value)} style={{ flex: 1 }} />
              <button onClick={() => draft.trim() && void saveToken(draft)}>Save</button>
            </div>
          )}
          <div className="muted small">Fine-grained token, only repo jphrased/zlink, Contents: Read-only. The same token as on the phone works. Make one at {TOKEN_URL}</div>
        </div>
      )}
    </div>
  );
}
