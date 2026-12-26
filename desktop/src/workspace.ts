/**
 * Replay workspace rules, kept pure so test/studio-workspace.test.ts can drive them without a DOM:
 *   - event markers on the scrubber (shifts, bookmarks, driver issue marks, pulls, link drops, gaps)
 *   - frame stepping (one frame = one recorded sample) and [ / ] marker jumps
 *   - the keyboard map, including the input focus guard (single keys never fire while typing)
 *   - the widescreen layout breakpoints (Trips → rail first, then Coach → drawer, then stacked panes)
 *   - the magnified zoom window around the playhead
 * Everything is in trip milliseconds from the first sample (the playback clock's `elapsed`).
 */

export type MarkerKind = 'shift' | 'bookmark' | 'issue' | 'pull' | 'link' | 'gap' | 'event';
export type Marker = { ms: number; kind: MarkerKind; label: string; bad?: boolean; k?: number };

type MarkerTrip = {
  t0: number;
  b: { events: { t: number; kind: string; label?: string }[]; diagnostics?: { marks?: { t: number; source?: string }[] } | null };
  s: { t: number }[];
  pullsRaw: { startIdx: number; gear: number; rpmFrom: number; rpmTo: number }[];
  gaps: { fromT: number; toT: number; explained: boolean }[];
};
type MarkerShift = { k: number; tLock: number; from: number; to: number; boost: { state: string } };

const LINK = new Set(['obdDrop', 'obdLost', 'obdBack', 'obdConnect']);
// covered by their own marker kinds (shift ticks come from studioShifts, recovery belongs to its shift)
const SKIP = new Set(['shift', 'shiftLight', 'boostRecovery', 'bookmark', 'mark']);

/** 1st, 2nd, 3rd, 4th… */
export const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n] ?? 'th'}`;

/** Every logged moment worth jumping to, sorted, clamped to the trip, one per (kind, time). */
export function eventMarkers(tr: MarkerTrip, shifts: MarkerShift[], durationMs: number): Marker[] {
  const at = (t: number) => t - tr.t0;
  const out: Marker[] = [];
  for (const w of shifts) out.push({ ms: at(w.tLock), kind: 'shift', label: `Shift ${w.from}→${w.to}`, bad: w.boost.state === 'notReached', k: w.k });
  for (const e of tr.b.events) {
    if (e.kind === 'bookmark') out.push({ ms: at(e.t), kind: 'bookmark', label: e.label ?? 'Bookmark' });
    else if (LINK.has(e.kind)) out.push({ ms: at(e.t), kind: 'link', label: e.kind === 'obdBack' || e.kind === 'obdConnect' ? 'OBD reconnected' : 'OBD link dropped', bad: e.kind !== 'obdBack' && e.kind !== 'obdConnect' });
    else if (!SKIP.has(e.kind) && !e.kind.startsWith('cue:ready')) out.push({ ms: at(e.t), kind: 'event', label: e.label ?? e.kind });
  }
  for (const m of tr.b.diagnostics?.marks ?? []) out.push({ ms: at(m.t), kind: 'issue', label: `Issue marked${m.source ? ` (${m.source})` : ''}`, bad: true });
  tr.pullsRaw.forEach((p, i) => { const x = tr.s[p.startIdx]; if (x) out.push({ ms: at(x.t), kind: 'pull', label: `Pull ${i + 1} · ${ordinal(p.gear)} · ${p.rpmFrom}→${p.rpmTo}` }); });
  for (const g of tr.gaps) out.push({ ms: at(g.fromT), kind: 'gap', label: `Recording gap · ${((g.toT - g.fromT) / 1000).toFixed(1)} s${g.explained ? ' (OBD drop)' : ''}`, bad: true });
  const seen = new Set<string>();
  return out
    .filter((m) => Number.isFinite(m.ms) && m.ms >= 0 && m.ms <= durationMs)
    .sort((a, b) => a.ms - b.ms)
    .filter((m) => { const key = `${m.kind}:${Math.round(m.ms / 100)}`; if (seen.has(key)) return false; seen.add(key); return true; });
}

/**
 * Next / previous marker from the playhead. A small tolerance means pressing ] while parked on a marker goes
 * to the one after it instead of the same one.
 */
export function stepMarker(markers: Marker[], nowMs: number, dir: -1 | 1, tolMs = 40): Marker | null {
  if (dir > 0) return markers.find((m) => m.ms > nowMs + tolMs) ?? null;
  for (let i = markers.length - 1; i >= 0; i--) if (markers[i].ms < nowMs - tolMs) return markers[i];
  return null;
}

/** Index of the sample at or before `ms` (binary search on sample times). */
export function sampleAt(t: ArrayLike<number>, t0: number, ms: number): number {
  const x = t0 + ms;
  let lo = 0, hi = t.length - 1;
  if (hi < 0 || x <= t[0]) return 0;
  if (x >= t[hi]) return hi;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= x) lo = m; else hi = m; }
  return lo;
}

/** One frame = one recorded sample. Returns the playhead time (ms from start) `n` samples away. */
export function stepFrame(t: ArrayLike<number>, t0: number, nowMs: number, n: number): number {
  if (!t.length) return 0;
  const i = sampleAt(t, t0, nowMs);
  // sitting between samples (after a seek): a step back lands on the sample we're on, not one before it
  const onSample = Math.abs(t[i] - (t0 + nowMs)) < 0.5;
  const j = n < 0 && !onSample ? Math.max(0, i + n + 1) : Math.max(0, Math.min(t.length - 1, i + n));
  return t[j] - t0;
}

/* ------------------------------------------------------------------ keyboard */

export type Action =
  | 'toggleTop' | 'toggleTimeline' | 'fullscreen' | 'playPause'
  | 'frameBack' | 'frameFwd' | 'frameBack10' | 'frameFwd10' | 'prevMarker' | 'nextMarker' | 'help';

export type KeyLike = { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean };
type TargetLike = { tagName?: string; isContentEditable?: boolean; type?: string; role?: string | null; getAttribute?: (name: string) => string | null } | null;

const TEXT_INPUTS = new Set(['text', 'search', 'password', 'email', 'number', 'url', 'tel', '']);
/** Is focus somewhere the user types (Coach input, key fields, search, trip picker)? */
export function isTyping(el: TargetLike): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = (el.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return tag === 'INPUT' && TEXT_INPUTS.has((el.type ?? '').toLowerCase());
}

/**
 * Map a key press to a workspace action. Ctrl/Cmd+Shift chords work everywhere (they never type a character);
 * single keys (Space, F, arrows, [ ], ?) are ignored while the user is typing.
 */
export function shortcutFor(e: KeyLike, target: TargetLike): Action | null {
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (mod && e.shiftKey && !e.altKey) {
    if (k === 'h') return 'toggleTop';
    if (k === 't') return 'toggleTimeline';
    if (k === 'f') return 'fullscreen';
    return null;
  }
  if (mod || e.altKey || isTyping(target)) return null;
  const tag = target?.tagName?.toUpperCase(), role = target?.getAttribute?.('role') ?? target?.role;
  // Focused native controls and ARIA sliders own their keyboard input.
  if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || role === 'slider' || role === 'button' || role === 'tab') return null;
  if (e.code === 'Space' || e.key === ' ') return 'playPause';
  if (k === 'f' && !e.shiftKey) return 'fullscreen';
  if (e.key === 'ArrowLeft') return e.shiftKey ? 'frameBack10' : 'frameBack';
  if (e.key === 'ArrowRight') return e.shiftKey ? 'frameFwd10' : 'frameFwd';
  if (e.key === '[' || e.code === 'BracketLeft') return 'prevMarker';
  if (e.key === ']' || e.code === 'BracketRight') return 'nextMarker';
  if (e.key === '?') return 'help';
  return null;
}

export const SHORTCUTS: { keys: string; mac: string; what: string }[] = [
  { keys: 'Space', mac: 'Space', what: 'Play / pause' },
  { keys: '← / →', mac: '← / →', what: 'Step 1 frame (one recorded sample)' },
  { keys: 'Shift + ← / →', mac: '⇧ ← / →', what: 'Step 10 frames' },
  { keys: '[ / ]', mac: '[ / ]', what: 'Previous / next event marker' },
  { keys: 'F  or  Ctrl + Shift + F', mac: 'F  or  ⌘ ⇧ F', what: 'Full view: hide the Trip & Sync bar and the timeline' },
  { keys: 'Ctrl + Shift + H', mac: '⌘ ⇧ H', what: 'Collapse / expand the Trip & Sync bar' },
  { keys: 'Ctrl + Shift + T', mac: '⌘ ⇧ T', what: 'Collapse / expand the telemetry timeline' },
  { keys: '?', mac: '?', what: 'Show this list' },
];

/** Full view toggles both bars together: if either is open, hide both; if both are hidden, show both. */
export function fullscreenToggle(topCollapsed: boolean, timelineOpen: boolean): { topCollapsed: boolean; timelineOpen: boolean } {
  const full = topCollapsed && !timelineOpen;
  return full ? { topCollapsed: false, timelineOpen: true } : { topCollapsed: true, timelineOpen: false };
}

/* ------------------------------------------------------------------ layout */

export const RAIL_W = 46;
export const SIDEBAR_W = 300;
export const COACH_W = 360;
/** Below this center-stage width the 3D and map panes stack instead of sitting side by side. */
export const STACK_BELOW = 760;

export type Layout = { sidebar: 'open' | 'rail'; coach: 'docked' | 'drawer' | 'closed' };
/**
 * Center stage wins: Trips folds to its rail first, then Coach moves into a drawer. The user's own
 * preference (sideOpen / coachOpen) is honored whenever the window is wide enough for it.
 */
export function layoutFor(width: number, sideOpen: boolean, coachOpen: boolean): Layout {
  const minCenter = STACK_BELOW + 60; // ~820 px keeps both panes usable side by side (about 410 px each)
  const coachFits = width - RAIL_W - COACH_W >= minCenter;
  const coach = !coachOpen ? 'closed' : coachFits ? 'docked' : 'drawer';
  const used = coach === 'docked' ? COACH_W : 0;
  const sideFits = width - SIDEBAR_W - used >= minCenter;
  return { sidebar: sideOpen && sideFits ? 'open' : 'rail', coach };
}

/* ------------------------------------------------------------------ zoom */

export const ZOOM_SPANS = [10_000, 30_000, 120_000] as const;
/** The magnified window: `span` ms centered on the playhead, clamped to the trip. */
export function zoomWindow(nowMs: number, durationMs: number, span: number): { from: number; to: number } {
  if (durationMs <= span) return { from: 0, to: Math.max(1, durationMs) };
  const from = Math.max(0, Math.min(durationMs - span, nowMs - span / 2));
  return { from, to: from + span };
}

/** Tick step (ms) for a window, so the zoom ruler shows 6–12 labels. */
export function tickStep(span: number): number {
  for (const s of [500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000]) if (span / s <= 12) return s;
  return 600_000;
}

/** Inspector "Moments" tab: the trip's markers grouped the way a driver looks for them. Marked moments (watch or
 * phone bookmarks, Mark Issue) come first, then shifts with the rough ones on top, then pulls, then link drops and
 * recording gaps, then anything else. Times stay in trip order inside each group. */
export type MomentGroup = { key: 'marked' | 'shifts' | 'pulls' | 'link' | 'other'; title: string; items: Marker[] };
const GROUP_OF: Record<MarkerKind, MomentGroup['key']> = { bookmark: 'marked', issue: 'marked', shift: 'shifts', pull: 'pulls', link: 'link', gap: 'link', event: 'other' };
const GROUP_TITLE: Record<MomentGroup['key'], string> = { marked: 'MARKED IN THE CAR', shifts: 'SHIFTS', pulls: 'PULLS', link: 'LINK DROPS & GAPS', other: 'OTHER EVENTS' };
export function momentGroups(markers: Marker[]): MomentGroup[] {
  const order: MomentGroup['key'][] = ['marked', 'shifts', 'pulls', 'link', 'other'];
  return order
    .map((key) => {
      const items = markers.filter((m) => GROUP_OF[m.kind] === key).slice().sort((a, b) => a.ms - b.ms);
      if (key === 'shifts') items.sort((a, b) => Number(!!b.bad) - Number(!!a.bad) || a.ms - b.ms);
      return { key, title: GROUP_TITLE[key], items };
    })
    .filter((g) => g.items.length > 0);
}
