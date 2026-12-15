/**
 * Phone replay map state, kept apart from the WebView so the transitions are testable.
 *
 * loading → ready (page drew its first style) or fatal (WebGL/script/WebView failure, or no `ready` within
 * START_TIMEOUT_MS). Fatal shows the SVG route sketch with "Try map again" (a fresh WebView). While ready,
 * a basemap failure keeps the route on a plain background and offers a basemap retry.
 * Messages from a WebView that has been replaced (older `gen`) are ignored.
 */
export const START_TIMEOUT_MS = 20_000;

export type MapStatus = 'loading' | 'ready' | 'fatal';
export type MapState = { status: MapStatus; fatal: string | null; basemap: string | null; gen: number };
export type MapEvent =
  | { type: 'boot' | 'ready'; gen: number }
  | { type: 'basemap'; gen: number; ok: boolean; msg?: string }
  | { type: 'fatal'; gen: number; msg: string }
  | { type: 'timeout'; gen: number }
  | { type: 'retryMap' }
  | { type: 'retryBasemap' };

export const MAP_START: MapState = { status: 'loading', fatal: null, basemap: null, gen: 0 };

export function mapReducer(s: MapState, e: MapEvent): MapState {
  if (e.type === 'retryMap') return { status: 'loading', fatal: null, basemap: null, gen: s.gen + 1 };
  if (e.type === 'retryBasemap') return s.basemap ? { ...s, basemap: null } : s;
  if (e.gen !== s.gen) return s; // a message from a WebView we already replaced
  switch (e.type) {
    case 'boot': return s;
    case 'ready': return s.status === 'fatal' ? s : { ...s, status: 'ready' };
    case 'basemap': return s.status === 'fatal' ? s : { ...s, basemap: e.ok ? null : (e.msg || 'Basemap unavailable') };
    case 'fatal': return { ...s, status: 'fatal', fatal: e.msg || 'Map could not start' };
    case 'timeout': return s.status === 'loading' ? { ...s, status: 'fatal', fatal: 'Map did not start in 20 s' } : s;
  }
}
