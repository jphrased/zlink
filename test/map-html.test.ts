import { expect, test } from '@jest/globals';
import { mapHtml } from '../src/map/mapHtml';

test('the map page carries its own setup, so it starts without the first app->page message', () => {
  const html = mapHtml([{ type: 'init', basemap: 'street' }, { type: 'pins', pins: [{ label: '</script><b>' }] }]);
  const m = html.match(/window\.__ZL_SETUP=(.*?);<\/script>/);
  expect(m).not.toBeNull();
  expect(m![1]).not.toContain('</script');
  expect(JSON.parse(m![1])).toEqual([{ type: 'init', basemap: 'street' }, { type: 'pins', pins: [{ label: '</script><b>' }] }]);
  expect(html).toContain("(window.__ZL_SETUP||[]).forEach");
});

test('the page gives up loudly instead of hanging on "Loading map…"', () => {
  const html = mapHtml();
  expect(html).toContain('Map did not finish loading in 25 s');
  expect(html).toContain("MapLibre script did not load");
  expect(html).toContain('window.__ZL_SETUP=[];');
});

test('satellite needs no key: the page asks for no token', () => {
  const page = mapHtml().split('window.__ZL_SETUP')[1];
  expect(page).toContain('World_Imagery/MapServer/tile');
  expect(page).not.toMatch(/token/i);
});
