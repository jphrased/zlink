/** Right rail (collapsible): trip facts, privacy, checksum, and every channel's real capture rate + value at the cursor. */
import type { Trip } from '../analysis';

export function Inspector({ tr, cursor, open, toggle }: { tr: Trip; cursor: number | null; open: boolean; toggle: () => void }) {
  if (!open) return <aside className="inspector closed"><button onClick={toggle} title="Show inspector">◀</button></aside>;
  const b = tr.b;
  const w = (b.weather ?? {}) as Record<string, number | string>;
  return (
    <aside className="inspector">
      <div className="ihead"><span className="label">INSPECTOR</span><button onClick={toggle} title="Hide">▶</button></div>
      <dl>
        <dt>Trip</dt><dd>{b.trip.title ?? '—'}</dd>
        <dt>Car</dt><dd>{b.car.model}</dd>
        <dt>Source</dt><dd>{b.trip.source ?? '—'}{b.trip.source === 'sim' ? ' (simulated)' : ''}</dd>
        <dt>Mode</dt><dd>{b.trip.mode}</dd>
        <dt>Setup</dt><dd>{b.trip.setupTags.join(', ') || '—'}</dd>
        <dt>Weather</dt><dd>{w.tempC != null ? `${w.tempC} °C · ${w.pressureHpa} hPa` : '—'}</dd>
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
                <td className="mono">{v == null ? '—' : `${Math.round(v * 100) / 100} ${c.unit}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small">* inferred from value changes (older trips). Slow PIDs show as steps; nothing is interpolated.</p>
    </aside>
  );
}
