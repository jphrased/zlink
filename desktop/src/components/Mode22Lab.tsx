/**
 * Mode 22 Lab: look at raw reply bytes, try a formula (the same safe parser the phone uses), overlay the
 * decoded value on a reference PID captured at the same time, read the residual error, then hand the
 * channel back to the phone (Data tab → Import from ZLink Studio).
 */
import { useMemo, useState } from 'react';
import { channelExport, channelKey, compileFormula, correlateHex, validateFormula, type HexCapture } from '@core/mode22';
import { native } from '../platform';
import { XYChart } from './XYChart';

const LET = 'ABCDEFGH';
const hex2 = (b: number) => b.toString(16).toUpperCase().padStart(2, '0');
const didHex = (d: number) => d.toString(16).toUpperCase().padStart(4, '0');

export type CaptureRef = { cap: HexCapture; from: string };

export function Mode22Lab({ captures }: { captures: CaptureRef[] }) {
  const [sel, setSel] = useState(0);
  const c = captures[sel]?.cap;
  const cands = useMemo(() => (c ? correlateHex(c) : []), [c]);
  const refKeys = c ? Object.keys(c.refs).filter((k) => c.refs[k].length) : [];
  const [formula, setFormula] = useState('');
  const [ref, setRef] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const f = formula.trim().toUpperCase();
  const ok = !!f && !!compileFormula(f);
  const check = useMemo(() => (c && ok ? validateFormula(c, f, ref) : null), [c, f, ok, ref]);
  const used = new Set((f.match(/[A-H]/g) ?? []).map((x) => x.charCodeAt(0) - 65));

  if (!c) return (
    <div className="lab empty scroll">
      <h3>Mode 22 Lab</h3>
      <p>No raw Mode 22 captures in the loaded trips.</p>
      <p className="muted">On the phone: Data → Diagnostics → Mode 22 scanner → capture a DID (parked, engine running, rev it), then turn on <b>Garage → Connections → Google Drive → Raw Mode 22 captures</b> so they travel with the next synced trip. The demo trip includes one capture to try the Lab.</p>
    </div>
  );

  const t0 = c.frames[0]?.t ?? 0;
  const pick = (formula: string, matches: string | null) => { setFormula(formula); if (matches) setRef(matches); setMsg(null); };
  const def = { key: channelKey(name || `${c.header}_${didHex(c.did)}`), name: name.trim() || `DID ${didHex(c.did)}`, header: c.header, did: c.did, formula: f, unit: unit.trim() };
  const exportText = ok ? channelExport(def, check) : '';

  return (
    <div className="lab scroll">
      <div className="labtop">
        <select value={sel} onChange={(e) => { setSel(+e.target.value); setFormula(''); setRef(null); }}>
          {captures.map((x, i) => <option key={i} value={i}>{x.cap.header}:{didHex(x.cap.did)} · {x.cap.frames.length} frames · {x.from}</option>)}
        </select>
        <span className="muted">Header {c.header} · DID {didHex(c.did)} · {(((c.frames.at(-1)?.t ?? t0) - t0) / 1000).toFixed(1)} s · references: {refKeys.join(', ') || 'none'}</span>
      </div>
      <div className="grid2">
        <div className="panel">
          <h4>RAW BYTES <span className="muted">every reply, oldest first · bytes used by the formula are highlighted</span></h4>
          <div className="bytes">
            <table>
              <thead><tr><th>s</th>{Array.from({ length: Math.max(...c.frames.map((x) => x.bytes.length)) }, (_, i) => <th key={i} className={used.has(i) ? 'used' : ''}>{LET[i] ?? i}</th>)}</tr></thead>
              <tbody>
                {c.frames.map((fr, k) => (
                  <tr key={k}><td className="muted">{((fr.t - t0) / 1000).toFixed(1)}</td>{fr.bytes.map((b, i) => <td key={i} className={used.has(i) ? 'used' : ''}>{hex2(b)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="panel">
          <h4>PROPOSED FORMULAS <span className="muted">byte or byte pair fitted to each reference, |r| ≥ 0.95</span></h4>
          <div className="list">
            {cands.map((x, i) => (
              <button key={i} className="row" onClick={() => pick(x.formula, x.matches)}>
                <b className="mono">{x.formula}</b>
                <span>{x.matches ? `≈ ${x.matches}` : x.changing ? 'changes, matches nothing' : 'constant'}</span>
                <span className="muted mono">{x.r != null ? `r ${x.r.toFixed(3)}` : ''} {x.min}–{x.max}</span>
              </button>
            ))}
            {!cands.length && <p className="muted">No byte tracks a reference. Try reving the engine or a longer warm-up capture.</p>}
          </div>
          <div className="form">
            <label>Formula <input className="mono" value={formula} onChange={(e) => { setFormula(e.target.value); setMsg(null); }} placeholder="(C*256+D)/4" /></label>
            <label>Reference
              <select value={ref ?? ''} onChange={(e) => setRef(e.target.value || null)}>
                <option value="">none</option>
                {refKeys.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label>Name <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Oil pressure" /></label>
            <label>Unit <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="kPa" /></label>
          </div>
          {f && !ok && <p className="warn-text">▲ Not a valid formula. Use bytes A–H, numbers (or 0x hex), + − * / &amp; | &lt;&lt; &gt;&gt; and brackets.</p>}
        </div>
      </div>
      {check && (
        <>
          <div className="stats">
            <div><span className="label">FRAMES</span><b className="mono">{check.n || check.points.length}</b></div>
            <div><span className="label">RMSE</span><b className="mono">{check.rmse ?? '—'}</b></div>
            <div><span className="label">MAX |ERROR|</span><b className="mono">{check.maxAbs ?? '—'}</b></div>
            <div><span className="label">BIAS</span><b className="mono">{check.bias ?? '—'}</b></div>
            <div><span className="label">r</span><b className="mono">{check.r ?? '—'}</b></div>
            <div className="verdict">{check.r == null ? <span className="muted">Pick a reference to measure the error.</span> : check.r > 0.98 && check.rmse != null ? <span className="good-text">● Tracks {ref} closely</span> : <span className="warn-text">▲ Doesn't track {ref} well</span>}</div>
          </div>
          <div className="grid2">
            <div className="panel">
              <h4>DECODED VS REFERENCE</h4>
              <XYChart xLabel="s" yLabel={unit || 'value'} xFmt={(x) => x.toFixed(0)} series={[
                { label: `decoded ${f}`, color: '#338ced', points: check.points.map((p) => [(p.t - t0) / 1000, p.decoded] as [number, number]) },
                ...(ref ? [{ label: `reference ${ref}`, color: '#e76624', dash: [7, 4], points: (c.refs[ref] ?? []).map((p) => [(p.t - t0) / 1000, p.v] as [number, number]) }] : []),
              ]} />
            </div>
            <div className="panel">
              <h4>RESIDUAL <span className="muted">decoded − reference, at each reply</span></h4>
              {ref ? <XYChart xLabel="s" yLabel="error" zeroLine xFmt={(x) => x.toFixed(0)} series={[{ label: 'residual', color: '#00a888', dots: true, points: check.points.map((p) => [(p.t - t0) / 1000, p.residual] as [number, number | null]) }]} />
                : <p className="muted">No reference picked.</p>}
            </div>
          </div>
          <div className="exportbar">
            <div><b>Send to the phone</b><div className="muted small">Phone: Data → Import from ZLink Studio → paste. Becomes a custom channel (header {c.header}, DID {didHex(c.did)}, {f}).</div></div>
            <button disabled={!ok} onClick={async () => { try { await navigator.clipboard.writeText(exportText); setMsg('Copied. Paste it on the phone (Link to Windows can share the clipboard).'); } catch { setMsg('Clipboard blocked: use Save instead.'); } }}>COPY FOR PHONE</button>
            <button disabled={!ok} onClick={async () => { const where = await native.exportFile(`zlink-channel-${didHex(c.did)}.json`, exportText); setMsg(`Saved to ${where}`); }}>SAVE .JSON</button>
            {msg && <span className="muted">{msg}</span>}
          </div>
        </>
      )}
    </div>
  );
}
