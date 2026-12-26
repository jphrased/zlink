/** Right rail (collapsible): trip facts, privacy, checksum, and every channel's real capture rate + value at the cursor. */
import { useMemo, useState } from 'react';
import type { Trip } from '../analysis';
import { conv, fmtU, kindOf, unitOf, type Units } from '../units';
import { diagCounts, diagTimeline, samplesOnlyDiagnostics, tripReportMarkdown } from '@core/diagnostics';

const SEV = { info: 'var(--ink2)', warn: '#F5B800', bad: '#FF2A3C' } as const;

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* fall back */ }
  const ta = document.createElement('textarea');
  ta.value = text; document.body.appendChild(ta); ta.select();
  document.execCommand('copy'); ta.remove();
}

/** Drive black box: the phone's diagnostics.json when the trip has one, else what the samples alone show. Never GPS. */
function DiagPanel({ tr }: { tr: Trip }) {
  const b = tr.b;
  const d = useMemo(() => b.diagnostics ?? samplesOnlyDiagnostics(tr.s, b.trip.startedAt, b.trip.endedAt), [b, tr.s]);
  const rows = useMemo(() => diagTimeline(d), [d]);
  const c = diagCounts(d);
  const [msg, setMsg] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const copy = async () => {
    const s = b.summary as Record<string, number | null | undefined>;
    const md = tripReportMarkdown({ id: b.tripUuid.slice(0, 8), startedAt: b.trip.startedAt, endedAt: b.trip.endedAt, mode: b.trip.mode, source: b.trip.source,
      distanceKm: s.distanceKm ?? null, maxRpm: s.maxRpm ?? null, maxBoostKpa: s.maxBoost ?? null, maxOilC: s.maxOil ?? null, maxCoolantC: s.maxCoolant ?? null, pushScore: s.hardScore ?? null, appVersion: b.app.version, car: b.car.model }, d);
    await copyText(md);
    setMsg(`Copied ${Math.round(md.length / 1024)} KB: paste it into Claude or Gemini (no GPS).`);
  };
  return (
    <>
      <div className="label" style={{ marginTop: 14 }}>DIAGNOSTICS & DATA GAPS <span className="muted">{b.diagnostics ? 'phone black box' : 'from samples only'}</span></div>
      <p className="small" style={{ margin: '4px 0' }}>
        {c.marks} mark{c.marks === 1 ? '' : 's'} · {c.cmdFails} OBD failure{c.cmdFails === 1 ? '' : 's'} · {c.drops} dropout{c.drops === 1 ? '' : 's'} · {c.gaps} gap{c.gaps === 1 ? '' : 's'} · {c.stalls} stall{c.stalls === 1 ? '' : 's'} · {c.spikes} spike{c.spikes === 1 ? '' : 's'}
        {c.watchDrops ? ` · ${c.watchDrops} watch drop${c.watchDrops === 1 ? '' : 's'}` : ''}{c.cueMissed ? ` · ${c.cueMissed} missed cue${c.cueMissed === 1 ? '' : 's'}` : ''}{c.sync ? ` · ${c.sync} sync` : ''}{c.exceptions ? ` · ${c.exceptions} app error${c.exceptions === 1 ? '' : 's'}` : ''}
      </p>
      {d.adapter && <p className="muted small" style={{ margin: '2px 0' }}>{d.adapter.chip || 'adapter'} · protocol {d.adapter.protocol || '?'}{d.pollHz != null ? ` · loop ${d.pollHz} Hz` : ''}</p>}
      {c.frozen.length > 0 && <p className="small" style={{ color: SEV.bad, margin: '2px 0' }}>Frozen all trip: {c.frozen.join(', ')}</p>}
      <div className="diaglist">
        {!rows.length && <p className="muted small">Clean drive: nothing ZLink could see went wrong.</p>}
        {(all ? rows : rows.slice(0, 30)).map((r, i) => (
          <div key={i} className="small" style={{ padding: '2px 0', borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
            <span className="mono">{r.at}</span> <b style={{ color: SEV[r.severity] }}>{r.kind === 'mark' ? 'MARK' : r.kind}</b> {r.kind === 'mark' ? r.text.replace(/^MARK \(\w+\): /, '') : r.text}
          </div>
        ))}
        {rows.length > 30 && !all && <button onClick={() => setAll(true)}>Show all {rows.length}</button>}
      </div>
      {d.hex.length > 0 && <details className="small"><summary>Raw adapter log ({d.hex.length} snapshot{d.hex.length === 1 ? '' : 's'})</summary>{d.hex.map((h, i) => <div key={i}><div className="muted">{h.reason}</div><pre className="mono small" style={{ whiteSpace: 'pre-wrap', maxHeight: 200, overflow: 'auto' }}>{h.lines.join('\n')}</pre></div>)}</details>}
      <button onClick={copy} style={{ marginTop: 8 }}>COPY DIAGNOSTIC REPORT</button>
      {msg && <p className="muted small">{msg}</p>}
    </>
  );
}

export function Inspector({ tr, cursor, units }: { tr: Trip; cursor: number | null; units: Units }) {
  const b = tr.b;
  const w = (b.weather ?? {}) as Record<string, number | string>;
  return (
    <div className="inspector inspector-embedded">
      <dl>
        <dt>Trip</dt><dd>{b.trip.title ?? '—'}</dd>
        <dt>Car</dt><dd>{b.car.model}</dd>
        <dt>Source</dt><dd>{b.trip.source ?? '—'}{b.trip.source === 'sim' ? ' (simulated)' : ''}</dd>
        <dt>Mode</dt><dd>{b.trip.mode}</dd>
        <dt>Setup</dt><dd>{b.trip.setupTags.join(', ') || '—'}</dd>
        <dt>Setup provenance</dt><dd>{b.car.setupStatus === 'recorded' ? 'Configured at trip start' : 'Historical setup unknown · calculations use assumptions'}</dd>
        <dt>Weather</dt><dd>{w.tempC != null ? `${conv(units, 'temp', Number(w.tempC)).toFixed(0)} ${unitOf(units, 'temp')} · ${w.pressureHpa} hPa` : '—'}</dd>
        <dt>SAE</dt><dd>{tr.sae != null ? `×${tr.sae.toFixed(3)} (${tr.atmos.from})` : 'no weather → raw only'}</dd>
        <dt>Revision</dt><dd>{b.revision} · app {b.app.version}</dd>
        <dt>SHA-256</dt><dd className="mono small">{b.checksum.value.slice(0, 16)}… ✓</dd>
        <dt>Privacy</dt><dd>GPS {b.privacy.gps ? 'included' : 'left out'} · HR {b.privacy.heartRate ? 'included' : 'left out'} · Mode 22 raw {b.privacy.mode22Raw ? 'included' : 'left out'}</dd>
        <dt>Samples</dt><dd>{b.n.toLocaleString()}{tr.gaps.length ? ` · ${tr.gaps.length} gap${tr.gaps.length > 1 ? 's' : ''}` : ''}</dd>
      </dl>
      <div className="label">CHANNELS <span className="muted">real capture rate</span></div>
      <table className="chans">
        <thead><tr><th>Channel</th><th>Hz</th><th>At cursor</th></tr></thead>
        <tbody>
          {b.channels.filter((c) => !['lat', 'lon', 'alt', 'heading', 'intensity'].includes(c.key) && !(c.key.startsWith('v.') && b.columns[c.key.slice(2)])).map((c) => {
            const v = cursor != null ? b.columns[c.key]?.[cursor] : null;
            return (
              <tr key={c.key} title={c.readings === 'recorded' ? 'Phone recorded which samples had a new reading' : c.readings === 'inferred' ? 'Older trip: a reading = the value changed' : 'Every sample is a reading'}>
                <td>{c.label}</td>
                <td className="mono">{c.hz ?? '—'}{c.readings === 'inferred' ? '*' : ''}</td>
                <td className="mono">{v == null ? '—' : kindOf(c.key) ? fmtU(units, c.key, v) : `${Math.round(v * 100) / 100} ${c.unit}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small">* inferred from value changes (older trips). Slow PIDs show as steps; nothing is interpolated.</p>
      <DiagPanel tr={tr} />
    </div>
  );
}
