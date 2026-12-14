/**
 * Starting the Studio street basemap safely.
 *
 * The street map is a MapLibre GL layer inside Leaflet. MapLibre creates its WebGL context when the layer is
 * added to the map, and throws right there if WebGL is unavailable (old GPU driver, remote desktop, blocked
 * hardware acceleration). That throw used to escape the basemap effect before any error handler was attached
 * and could take Replay down. `startStreetLayer` checks WebGL first, wraps the whole start-up, attaches the
 * load/error handlers before reporting success, and on any failure removes the half-built layer and returns
 * the reason, so the caller falls back to raster tiles (Esri) and, failing those, the route alone.
 *
 * No Leaflet or MapLibre import here, so the logic runs in plain Node tests.
 */
export type GLMap = { on: (ev: string, fn: (e?: unknown) => void) => unknown };
export type GLLayer = { addTo: (m: never) => unknown; remove: () => unknown; getMaplibreMap: () => GLMap | null | undefined };

export type StreetStart =
  | { ok: true; layer: GLLayer }
  | { ok: false; reason: string };

/** True when this browser can create a WebGL context (MapLibre 5 needs WebGL 2 but falls back on WebGL 1 checks). */
export function webglAvailable(doc: { createElement: (t: 'canvas') => { getContext: (k: string) => unknown } } | undefined =
  typeof document !== 'undefined' ? (document as never) : undefined): boolean {
  if (!doc) return false;
  try {
    const c = doc.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

const reasonOf = (e: unknown) => {
  const s = String((e as { message?: string })?.message ?? e ?? '').trim();
  // keep the on-map note short: drop URLs and error class prefixes ("AJAXError: Failed to fetch (0): https://…")
  const t = s.replace(/https?:\/\/\S+/g, '').replace(/^\w*Error:\s*/, '').replace(/[\s:(]+$/, '').replace(/\(\d+\)$/, '').trim();
  return t || 'street map failed to start';
};

/**
 * Creates and adds the street layer. `onLoad` fires on the first render, `onFail` on a style/tile error before
 * it (both handlers are attached before this returns ok). Never throws.
 */
export function startStreetLayer(
  map: unknown,
  create: () => GLLayer,
  hooks: { webgl: boolean; onLoad: () => void; onFail: (reason: string) => void },
): StreetStart {
  if (!hooks.webgl) return { ok: false, reason: 'WebGL unavailable' };
  let layer: GLLayer | null = null;
  try {
    layer = create();
    layer.addTo(map as never);
    const gl = layer.getMaplibreMap();
    if (!gl) throw new Error('street map did not start');
    let loaded = false;
    gl.on('load', () => { loaded = true; hooks.onLoad(); });
    gl.on('error', (e) => { if (!loaded) hooks.onFail(reasonOf((e as { error?: unknown })?.error ?? e)); });
    return { ok: true, layer };
  } catch (e) {
    try { layer?.remove(); } catch { /* half-built layer: nothing more to clean */ }
    return { ok: false, reason: reasonOf(e) };
  }
}
