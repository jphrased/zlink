/**
 * Essential telemetry in the bottom dock, on the same cursor as the 3D twin and the map marker: speed, the one
 * gear answer ("4 → 3 · SHIFTING"), tach + rpm, boost, pedal, oil, coolant. It sits above the playback bar so it
 * never covers either pane. Every value carries its honesty state (stale, gap, not recorded) like the old
 * instrument column did; PID provenance is in the tooltips.
 */
import { useMemo } from 'react';
import type { Trip } from '../analysis';
import { gearView, replayShiftRpm } from '@core/cockpit/replayModel';
import { inGap } from '../playback';
import { gearKnown, type StudioShift } from '../shifts';
import { fmtU, unitOf, type Units } from '../units';
import { pedalKey, provenance, read, stateText, type Reading } from './readouts';
import { Tach } from './Tach';

export function TelemetryStrip({ tr, idx, elapsedMs, shifts, units, accent, dimmed }: {
  tr: Trip; idx: number; elapsedMs: number; shifts: StudioShift[]; units: Units; accent: string; dimmed?: string | null;
}) {
  const prov = useMemo(() => provenance(tr), [tr]);
  const known = useMemo(() => gearKnown(tr), [tr]);
  const gap = inGap(tr.b.columns.t as number[], tr.t0, elapsedMs);
  const t = tr.s[idx]?.t ?? tr.t0;
  const g = gap ? { text: '—', sub: 'NO DATA', kind: 'unknown' as const } : gearView(t, tr.s[idx], shifts, known);
  const sp = read(tr, 'speed', idx, gap, 2000), rpm = read(tr, 'rpm', idx, gap, 2000);
  const pk = pedalKey(tr);
  const boost = read(tr, 'boost', idx, gap, 2000), pedal = read(tr, pk, idx, gap, 2000);
  const oil = read(tr, 'v.oil', idx, gap, 12_000), cool = read(tr, 'v.coolant', idx, gap, 12_000);
  let peak: number | null = null;
  if (!gap) for (let i = idx; i >= 0 && t - tr.s[i].t <= 2000; i--) { const v = tr.s[i].rpm; if (v != null && (peak == null || v > peak)) peak = v; }
  const shiftRpm = replayShiftRpm(tr.s[idx] ?? { t: tr.t0, gear: null, v: {} }, tr.b.trip.mode);
  return (
    <div className={`tstrip ${dimmed ? 'dimmed' : ''}`} title={dimmed ?? undefined} aria-label="Telemetry at the playhead">
      {gap && <span className="gapnote">NO DATA · recording gap</span>}
      <Cell label={unitOf(units, 'speed').toUpperCase()} r={sp} text={fmtU(units, 'speed', sp.v, false)} tip={prov.speed} big />
      <div className={`tcell gear ${g.kind}`} title={prov.gear}>
        <span className="tl">{g.kind === 'shifting' ? 'SHIFTING' : g.kind === 'gear' ? 'GEAR' : g.sub}</span>
        <span className="mono tv">{g.text}</span>
      </div>
      <div className="tcell tachcell" title={prov.rpm}>
        <span className="tl">RPM <span className="dim">· shift {shiftRpm.toLocaleString()}</span></span>
        <div className="tachrow"><Tach rpm={rpm.v} peak={peak} target={shiftRpm} accent={accent} /><span className="mono tv">{rpm.v == null ? '—' : Math.round(rpm.v).toLocaleString()}</span></div>
      </div>
      <Cell label="BOOST" r={boost} text={fmtU(units, 'boost', boost.v)} tip={prov.boost} />
      <Cell label={pk === 'v.pedal' ? 'PEDAL' : 'THROTTLE'} r={pedal} text={pedal.v == null ? '—' : `${Math.round(pedal.v)} %`} tip={prov.pedal} />
      <Cell label="OIL" r={oil} text={fmtU(units, 'v.oil', oil.v)} tip={prov.oil} />
      <Cell label="COOLANT" r={cool} text={fmtU(units, 'v.coolant', cool.v)} tip={prov.coolant} />
    </div>
  );
}

function Cell({ label, r, text, tip, big }: { label: string; r: Reading; text: string; tip?: string; big?: boolean }) {
  return (
    <div className={`tcell ${r.state} ${big ? 'bigc' : ''}`} title={r.state === 'measured' ? tip : `${stateText(r)}${tip ? ` · ${tip}` : ''}`}>
      <span className="tl">{label}{r.state !== 'measured' && r.state !== 'missing' ? <span className="ts"> · {stateText(r)}</span> : null}</span>
      <span className="mono tv">{r.v == null ? '—' : text}</span>
    </div>
  );
}
