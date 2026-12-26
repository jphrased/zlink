import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { getSamples, TripSummary } from './trips';
import { PIDS } from '../obd/pids';
import type { Sample } from '../telemetry/types';

const stamp = (t: number) => new Date(t).toISOString().replace(/[:.]/g, '-').slice(0, 19);

/** Channels with a column of their own under another name. */
const NAMED = new Set(['speed', 'rpm', 'throttle']);

/**
 * CSV text with every recorded channel, one row per frame (works in Excel, RaceRender, etc.).
 * The Drive copy follows the same switches as the trip file: no route or heart rate unless they are on.
 */
export function csvText(s: Sample[], include: { gps: boolean; heartRate: boolean } = { gps: true, heartRate: true }): string {
  const seen = new Set<string>();
  for (const x of s) for (const k in x.v) if (typeof x.v[k] === 'number' && !k.startsWith('_') && !NAMED.has(k)) seen.add(k);
  if (!include.heartRate) seen.delete('hr');
  const pids = PIDS.map((p) => p.key).filter((k) => seen.has(k));
  const extraKeys = [...pids, ...[...seen].filter((k) => !pids.includes(k)).sort()]; // the car's readings first, then everything else
  const head = ['time_iso', 'elapsed_s', ...(include.gps ? ['lat', 'lon', 'alt_m', 'heading_deg'] : []), 'speed_kmh', 'rpm', 'throttle_pct', 'boost_kpa', 'gear', 'g_lat', 'g_lon', 'push', ...extraKeys];
  const t0 = s[0]?.t ?? 0;
  const rows = s.map((x) => [
    new Date(x.t).toISOString(), ((x.t - t0) / 1000).toFixed(3), ...(include.gps ? [x.lat ?? '', x.lon ?? '', x.alt ?? '', x.heading ?? ''] : []),
    x.speed.toFixed(1), Math.round(x.rpm), x.throttle.toFixed(1), x.boost.toFixed(1), x.gear ?? '', x.gLat.toFixed(3), x.gLon.toFixed(3), x.intensity.toFixed(3),
    ...extraKeys.map((k) => (x.v[k] != null ? +x.v[k].toFixed(2) : '')),
  ].join(','));
  return [head.join(','), ...rows].join('\n');
}

/** CSV with every channel, shared from the phone. */
export async function exportCsv(trip: TripSummary) {
  return share(`zlink-${stamp(trip.startedAt)}.csv`, csvText(await getSamples(trip.id)), 'text/csv');
}

/** GPX track with speed in extensions (for maps and video overlay tools). */
export async function exportGpx(trip: TripSummary) {
  const s = (await getSamples(trip.id)).filter((x) => x.lat != null && x.lon != null);
  const pts = s.map((x) =>
    `<trkpt lat="${x.lat!.toFixed(7)}" lon="${x.lon!.toFixed(7)}">${x.alt != null ? `<ele>${x.alt.toFixed(1)}</ele>` : ''}<time>${new Date(x.t).toISOString()}</time><extensions><speed>${(x.speed / 3.6).toFixed(2)}</speed></extensions></trkpt>`,
  ).join('\n');
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="ZLink" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>ZLink ${new Date(trip.startedAt).toLocaleString()}</name><trkseg>\n${pts}\n</trkseg></trk>\n</gpx>`;
  return share(`zlink-${stamp(trip.startedAt)}.gpx`, gpx, 'application/gpx+xml');
}

async function share(name: string, content: string, mime: string) {
  const f = new File(Paths.cache, name);
  if (f.exists) f.delete();
  f.create();
  await Promise.resolve(f.write(content));
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(f.uri, { mimeType: mime, dialogTitle: name });
  return f.uri;
}
