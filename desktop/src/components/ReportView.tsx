/**
 * Engineer Report tab: the phone's `-report.md` for this trip (or, until it arrives, the same report rebuilt
 * from the bundle's black box). A small Markdown renderer (headings, lists, tables, quotes, code) with every
 * in-trip `mm:ss` stamp clickable: it seeks the playback clock, so map, charts and readouts follow.
 */
import { useMemo, type ReactNode } from 'react';
import { tripReportMarkdown } from '@core/diagnostics';
import type { TripBundle } from '@core/bundle';
import { reportPieces } from '../syncCore';
import type { Companion } from '../library';
import { native } from '../platform';

export function reportFor(b: TripBundle, comp: Companion | undefined): { text: string; source: 'phone' | 'generated' } | null {
  if (comp?.reportText) return { text: comp.reportText, source: 'phone' };
  if (!b.diagnostics) return null;
  const s = b.summary as Record<string, number | undefined>;
  return {
    source: 'generated',
    text: tripReportMarkdown({
      id: b.tripUuid.slice(0, 8), startedAt: b.trip.startedAt, endedAt: b.trip.endedAt, mode: b.trip.mode, source: b.trip.source,
      distanceKm: s.distanceKm ?? null, maxRpm: s.maxRpm ?? null, maxBoostKpa: s.maxBoost ?? null, maxOilC: s.maxOil ?? null, maxCoolantC: s.maxCoolant ?? null,
      pushScore: s.hardScore ?? null, appVersion: b.app.version, car: b.car.model,
    }, b.diagnostics),
  };
}

export function ReportView({ b, comp, durationS, onSeek }: { b: TripBundle; comp: Companion | undefined; durationS: number; onSeek: (s: number) => void }) {
  const rep = useMemo(() => reportFor(b, comp), [b, comp]);
  const body = useMemo(() => (rep ? renderMd(rep.text, durationS, onSeek) : null), [rep, durationS, onSeek]);
  if (!rep) {
    return <div className="report empty"><b>No Engineer Report for this trip</b><p className="muted">The phone writes one next to each trip (…-report.md) from ZLink 0.9 on. Older trips and demo trips have none. Replay and charts still work.</p></div>;
  }
  return (
    <div className="report">
      <div className="rephead">
        <span className={`pill ${rep.source === 'phone' ? 'good' : 'warn'}`}>{rep.source === 'phone' ? `ENGINEER REPORT · ${comp?.reportName ?? 'from the phone'}` : 'REBUILT FROM THE BUNDLE · the phone\'s report hasn\'t synced yet'}</span>
        {comp?.csv && <CsvButton csv={comp.csv} />}
        <span className="muted small">Click a yellow time to jump there.</span>
      </div>
      <div className="md">{body}</div>
    </div>
  );
}

function CsvButton({ csv }: { csv: NonNullable<Companion['csv']> }) {
  const save = async () => {
    try {
      const where = csv.path ? await native.exportCopy(csv.path) : csv.driveId ? await native.exportFile(csv.name.replace(/[^A-Za-z0-9._-]/g, '_'), await native.driveDownload(csv.driveId)) : null;
      if (where) alertish(`Saved ${where}`);
    } catch (e) { alertish(String(e)); }
  };
  return <button className="mini" onClick={save} title={csv.name}>CSV available · Save to Downloads</button>;
}
const alertish = (m: string) => window.dispatchEvent(new CustomEvent('zlink-toast', { detail: m }));

// ---------------------------------------------------------------- tiny Markdown

function inline(s: string, dur: number, seek: (s: number) => void, key: string): ReactNode[] {
  // phone reports escape Markdown when they pass through Google Docs-style exports: undo "\#", "\-", "\`"
  s = s.replace(/\\([#*_`>|\-[\]()])/g, '$1');
  const out: ReactNode[] = [];
  const parts = s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  parts.forEach((p, i) => {
    const k = `${key}.${i}`;
    if (p.startsWith('`') && p.endsWith('`') && p.length > 1) out.push(<code key={k}>{stamps(p.slice(1, -1), dur, seek, k)}</code>);
    else if (p.startsWith('**') && p.endsWith('**')) out.push(<b key={k}>{stamps(p.slice(2, -2), dur, seek, k)}</b>);
    else if (p) out.push(...stamps(p, dur, seek, k));
  });
  return out;
}
function stamps(s: string, dur: number, seek: (s: number) => void, key: string): ReactNode[] {
  return reportPieces(s, dur).map((p, i) => p.seekS != null
    ? <button key={`${key}:${i}`} className="ts" onClick={() => seek(p.seekS!)} title="Jump to this moment">{p.text}</button>
    : <span key={`${key}:${i}`}>{p.text}</span>);
}

export function renderMd(md: string, dur: number, seek: (s: number) => void): ReactNode[] {
  const lines = md.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/, ''));
  const out: ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], k = `l${i}`;
    const un = l.replace(/^\\(?=[#>-])/, '');
    if (/^```/.test(un) || /^\\`\\`\\`/.test(l)) {
      const buf: string[] = [];
      for (i++; i < lines.length && !/^(```|\\`\\`\\`)/.test(lines[i]); i++) buf.push(lines[i]);
      out.push(<pre key={k}>{buf.join('\n')}</pre>); // raw adapter log: wall-clock times, not trip times
      continue;
    }
    const h = un.match(/^(#{1,4})\s+(.*)$/);
    if (h) { const H = `h${Math.min(4, h[1].length + 1)}` as 'h2'; out.push(<H key={k}>{inline(h[2], dur, seek, k)}</H>); continue; }
    if (/^\s*\|/.test(un)) {
      const rows: string[][] = [];
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
      i--;
      const [head, , ...rest] = rows;
      out.push(<table key={k}><thead><tr>{head.map((c, j) => <th key={j}>{inline(c, dur, seek, `${k}h${j}`)}</th>)}</tr></thead><tbody>{rest.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c, dur, seek, `${k}r${ri}c${j}`)}</td>)}</tr>)}</tbody></table>);
      continue;
    }
    if (/^>\s?/.test(un)) { out.push(<blockquote key={k}>{inline(un.replace(/^>\s?/, ''), dur, seek, k)}</blockquote>); continue; }
    if (/^\s*[-*]\s+/.test(un)) {
      const items: string[] = [];
      for (; i < lines.length && /^\s*\\?[-*]\s+/.test(lines[i]); i++) items.push(lines[i].replace(/^\s*\\?[-*]\s+/, ''));
      i--;
      out.push(<ul key={k}>{items.map((it, j) => <li key={j}>{inline(it, dur, seek, `${k}.${j}`)}</li>)}</ul>);
      continue;
    }
    if (!un.trim()) continue;
    out.push(<p key={k}>{inline(un, dur, seek, k)}</p>);
  }
  return out;
}
