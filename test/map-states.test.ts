import { describe, expect, test } from '@jest/globals';
/** Phone replay map: every failure leaves a usable route and a way back (mapState reducer + mapHtml retry hook). */
import { mapReducer, MAP_START, type MapState } from '../src/map/mapState';
import { mapHtml } from '../src/map/mapHtml';

const run = (evs: Parameters<typeof mapReducer>[1][], s: MapState = MAP_START) => evs.reduce(mapReducer, s);

describe('phone map state', () => {
  test('boot then ready', () => {
    expect(run([{ type: 'boot', gen: 0 }, { type: 'ready', gen: 0 }]).status).toBe('ready');
  });
  test('a WebView that never reports ready falls back to the route sketch', () => {
    const s = run([{ type: 'boot', gen: 0 }, { type: 'timeout', gen: 0 }]);
    expect(s.status).toBe('fatal');
    expect(s.fatal).toMatch(/did not start/);
    // the timeout never overrides a map that did start
    expect(run([{ type: 'ready', gen: 0 }, { type: 'timeout', gen: 0 }]).status).toBe('ready');
  });
  test('WebGL failure is fatal; Try map again starts a fresh WebView and ignores the old one', () => {
    let s = run([{ type: 'fatal', gen: 0, msg: 'WebGL map could not start' }]);
    expect(s).toMatchObject({ status: 'fatal', fatal: 'WebGL map could not start' });
    s = mapReducer(s, { type: 'retryMap' });
    expect(s).toMatchObject({ status: 'loading', fatal: null, gen: 1 });
    s = mapReducer(s, { type: 'fatal', gen: 0, msg: 'late error from the old WebView' });
    expect(s.status).toBe('loading');
    s = mapReducer(s, { type: 'timeout', gen: 0 });
    expect(s.status).toBe('loading');
    expect(mapReducer(s, { type: 'ready', gen: 1 }).status).toBe('ready');
  });
  test('basemap failure keeps the map (route stays) and can be retried', () => {
    let s = run([{ type: 'ready', gen: 0 }, { type: 'basemap', gen: 0, ok: false, msg: 'Map tiles could not load (offline?)' }]);
    expect(s).toMatchObject({ status: 'ready', basemap: 'Map tiles could not load (offline?)' });
    s = mapReducer(s, { type: 'retryBasemap' });
    expect(s.basemap).toBeNull();
    s = mapReducer(s, { type: 'basemap', gen: 0, ok: false });
    expect(s.basemap).toBe('Basemap unavailable');
    expect(mapReducer(s, { type: 'basemap', gen: 0, ok: true }).basemap).toBeNull();
  });
  test('a fatal map is not revived by a stray ready/basemap message', () => {
    const s = run([{ type: 'fatal', gen: 0, msg: 'WebGL context lost' }, { type: 'ready', gen: 0 }, { type: 'basemap', gen: 0, ok: false, msg: 'x' }]);
    expect(s).toMatchObject({ status: 'fatal', basemap: null });
  });
  test('map page handles retryBasemap and falls back to a plain background when the style fails', () => {
    const html = mapHtml();
    expect(html).toContain("m.type==='retryBasemap'");
    expect(html).toContain('map.setStyle(blank())');
    expect(html).toMatch(/send\(\{type:'fatal'/);
  });
});
