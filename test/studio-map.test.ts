import { describe, expect, it, jest } from '@jest/globals';
/**
 * Studio street map start-up (desktop/src/mapBase.ts). MapLibre throws while being added to the Leaflet map
 * when WebGL is unavailable; that must come back as a fallback reason (Esri raster / route only), never escape
 * and take Replay down. Handlers must be attached before start-up reports success.
 */
import { startStreetLayer, webglAvailable, type GLLayer, type GLMap } from '../desktop/src/mapBase';

const hooks = () => ({ webgl: true, onLoad: jest.fn(), onFail: jest.fn() });

describe('Studio street map start-up', () => {
  it('no WebGL: does not even create the MapLibre layer, reports a reason', () => {
    const create = jest.fn<() => GLLayer>();
    const r = startStreetLayer({}, create, { ...hooks(), webgl: false });
    expect(r).toEqual({ ok: false, reason: 'WebGL unavailable' });
    expect(create).not.toHaveBeenCalled();
  });

  it('a throw while adding the layer (WebGL context creation) is caught and the half-built layer removed', () => {
    const remove = jest.fn();
    const layer: GLLayer = { addTo: () => { throw new Error('Failed to initialize WebGL'); }, remove, getMaplibreMap: () => null };
    const h = hooks();
    let r: ReturnType<typeof startStreetLayer> | undefined;
    expect(() => { r = startStreetLayer({}, () => layer, h); }).not.toThrow();
    expect(r).toEqual({ ok: false, reason: 'Failed to initialize WebGL' });
    expect(remove).toHaveBeenCalled();
  });

  it('a throw from the layer constructor or a throwing cleanup still falls back', () => {
    expect(startStreetLayer({}, () => { throw new Error('maplibre: boom'); }, hooks())).toEqual({ ok: false, reason: 'maplibre: boom' });
    const layer: GLLayer = { addTo: () => { throw new Error('x'); }, remove: () => { throw new Error('y'); }, getMaplibreMap: () => null };
    expect(startStreetLayer({}, () => layer, hooks())).toEqual({ ok: false, reason: 'x' });
  });

  it('success: load and error handlers are attached before it returns; errors after load are ignored', () => {
    const handlers: Record<string, (e?: unknown) => void> = {};
    const gl: GLMap = { on: (ev, fn) => { handlers[ev] = fn; } };
    const layer: GLLayer = { addTo: jest.fn(), remove: jest.fn(), getMaplibreMap: () => gl };
    const h = hooks();
    const r = startStreetLayer({}, () => layer, h);
    expect(r.ok).toBe(true);
    expect(Object.keys(handlers).sort()).toEqual(['error', 'load']);
    handlers.error({ error: new Error('style 404') });
    expect(h.onFail).toHaveBeenCalledWith('style 404');
    handlers.load();
    handlers.error({ error: new Error('one tile failed') });
    expect(h.onFail).toHaveBeenCalledTimes(1);
    expect(h.onLoad).toHaveBeenCalledTimes(1);
  });

  it('webglAvailable is false without a DOM or when getContext throws/returns null', () => {
    expect(webglAvailable(undefined)).toBe(false);
    expect(webglAvailable({ createElement: () => ({ getContext: () => null }) })).toBe(false);
    expect(webglAvailable({ createElement: () => ({ getContext: () => { throw new Error('blocked'); } }) })).toBe(false);
    expect(webglAvailable({ createElement: () => ({ getContext: (k: string) => (k === 'webgl' ? {} : null) }) })).toBe(true);
  });
});

describe('fallback reason text', () => {
  it('drops URLs and error class names so the on-map note stays short', () => {
    const r = startStreetLayer({}, () => { throw new Error('AJAXError: Failed to fetch (0): https://tiles.openfreemap.org/styles/dark'); }, hooks());
    expect(r).toEqual({ ok: false, reason: 'Failed to fetch' });
  });
});
