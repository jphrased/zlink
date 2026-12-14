/**
 * Pure sync rules (no Tauri, no React), shared by the Drive folder source, the direct Google Drive source
 * and manual Import Trip File, and unit-tested in test/studio-sync.test.ts.
 *
 * The phone writes three files per trip into My Drive/ZLink/trips:
 *   `2026-12-13 1855 daily 351ba681.zlink-trip`   the bundle (Drive serves it as application/json)
 *   `2026-12-13 1855 daily 351ba681-report.md`    the Engineer Report (black box, no GPS)
 *   `2026-12-13 1855 daily 351ba681.csv`          a companion export
 * Only the bundle makes a trip. Companions attach to the trip whose UUID starts with the 8-hex short id in
 * their name, whenever they show up (same sync or a later one); they never create a trip of their own.
 */

export type FileKind = 'bundle' | 'report' | 'csv';
export type Classified = { kind: FileKind; stem: string; shortId: string | null };

const SHORT = /([0-9a-f]{8})$/i;

/** What a file in the trips folder is, by name (mime type is ignored: bundles arrive as application/json). */
export function classify(name: string): Classified | null {
  const n = name.trim();
  if (!n || n.startsWith('~') || n.startsWith('.')) return null;
  const lower = n.toLowerCase();
  let kind: FileKind, stem: string;
  if (lower.endsWith('.zlink-trip')) { kind = 'bundle'; stem = n.slice(0, -'.zlink-trip'.length); }
  else if (lower.endsWith('.zlink-trip.json')) { kind = 'bundle'; stem = n.slice(0, -'.zlink-trip.json'.length); }
  else if (lower.endsWith('-report.md')) { kind = 'report'; stem = n.slice(0, -'-report.md'.length); }
  else if (lower.endsWith('.csv')) { kind = 'csv'; stem = n.slice(0, -'.csv'.length); }
  else return null;
  // Drive for Desktop renames clashes "name (1).ext"; the short id is still the last hex token
  const core = stem.replace(/\s*\(\d+\)$/, '');
  const m = core.match(SHORT);
  return { kind, stem: core, shortId: m ? m[1].toLowerCase() : null };
}

/** Trip UUID a companion belongs to: same file stem as a bundle first, else the short id prefix. */
export function matchCompanion(c: Classified, bundlesByStem: Map<string, string>, tripIds: string[]): string | null {
  const byStem = bundlesByStem.get(c.stem);
  if (byStem) return byStem;
  if (!c.shortId) return null;
  const hits = tripIds.filter((id) => id.toLowerCase().startsWith(c.shortId!));
  return hits.length === 1 ? hits[0] : null;
}

export type ImportResult = 'added' | 'updated' | 'unchanged' | 'older' | 'conflict' | 'invalid';

export type SyncTally = {
  added: number; updated: number; unchanged: number; conflicts: number;
  reportsAttached: number; csvsAttached: number;
  /** companions whose trip isn't here yet (kept; they attach when the bundle arrives) */
  waiting: number;
  errors: { file: string; error: string }[];
  /** valid bundles shown this session whose offline copy could not be written (older saved copy kept) */
  cacheFailed: { file: string; error: string }[];
};
export const emptyTally = (): SyncTally => ({ added: 0, updated: 0, unchanged: 0, conflicts: 0, reportsAttached: 0, csvsAttached: 0, waiting: 0, errors: [], cacheFailed: [] });

export function countResult(t: SyncTally, r: ImportResult) {
  if (r === 'added') t.added++;
  else if (r === 'updated') t.updated++;
  else if (r === 'conflict') t.conflicts++;
  else if (r === 'unchanged' || r === 'older') t.unchanged++;
}

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** One line for the sidebar: "1 trip imported · Report attached · CSV available", "Up to date", or the error. */
export function summarize(t: SyncTally): { text: string; tone: 'good' | 'info' | 'warn' | 'bad' } {
  const parts: string[] = [];
  if (t.added) parts.push(`${plural(t.added, 'trip')} imported`);
  if (t.updated) parts.push(`${plural(t.updated, 'trip')} updated`);
  if (t.conflicts) parts.push(`${plural(t.conflicts, 'conflicting copy', 'conflicting copies')} kept`);
  if (t.reportsAttached) parts.push(t.reportsAttached === 1 ? 'Report attached' : `${t.reportsAttached} reports attached`);
  if (t.csvsAttached) parts.push(t.csvsAttached === 1 ? 'CSV available' : `${t.csvsAttached} CSVs available`);
  if (t.cacheFailed.length) parts.push(`${plural(t.cacheFailed.length, 'trip')} not saved offline: ${t.cacheFailed[0].error} (previous copy kept)`);
  if (t.errors.length) parts.push(`${plural(t.errors.length, 'file')} not imported: ${t.errors[0].error}`);
  if (!parts.length) return { text: 'Up to date', tone: 'info' };
  const tone = t.errors.length || t.cacheFailed.length ? (t.added || t.updated ? 'warn' : 'bad') : 'good';
  return { text: parts.join(' · '), tone };
}

// ---------------------------------------------------------------- Engineer Report timestamps

export type ReportPiece = { text: string; seekS?: number };

/**
 * Splits a report line into text and clickable `mm:ss` / `h:mm:ss` stamps (seconds from trip start). Only
 * stamps inside the trip are clickable: pre-roll ("-01:00") and anything past the end stay plain text, as do
 * wall-clock adapter lines (hh:mm:ss.mmm).
 */
export function reportPieces(line: string, durationS: number): ReportPiece[] {
  const out: ReportPiece[] = [];
  const re = /(-?)\b(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)\b(?![.:]\d)/g;
  let last = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    const prev = line[m.index - 1];
    if (prev === ':' || prev === '.' || (prev && /\d/.test(prev))) continue;
    if (/duration\s*$/i.test(line.slice(0, m.index))) continue; // "duration 21:14" is a length, not a moment
    const s = (m[2] ? +m[2] * 3600 : 0) + +m[3] * 60 + +m[4];
    if (m[1] === '-' || s > durationS + 1) continue;
    if (m.index > last) out.push({ text: line.slice(last, m.index) });
    out.push({ text: m[0], seekS: s });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last) });
  return out;
}
