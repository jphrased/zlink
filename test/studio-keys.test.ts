import { describe, expect, it } from '@jest/globals';
/** Studio keyboard ownership: focused controls keep their own keys; the scrubber follows the ARIA slider pattern. */
import { globalKeyAllowed, sliderKey } from '../desktop/src/keys';

type Fake = { tagName: string; attrs: Record<string, string>; parent: Fake | null; isContentEditable?: boolean };
const el = (tagName: string, attrs: Record<string, string> = {}, parent: Fake | null = null): Fake => ({ tagName: tagName.toUpperCase(), attrs, parent });
function matches(e: Fake, sel: string): boolean {
  const m = /^([a-z]*)(?:\[([a-z-]+)(?:="([^"]*)")?\])?$/.exec(sel.trim());
  if (!m) return false;
  const [, tag, attr, val] = m;
  if (tag && e.tagName !== tag.toUpperCase()) return false;
  if (attr && (e.attrs[attr] == null || (val != null && e.attrs[attr] !== val))) return false;
  return true;
}
const dom = (e: Fake) => ({
  tagName: e.tagName, isContentEditable: !!e.isContentEditable, getAttribute: (n: string) => e.attrs[n] ?? null,
  closest(sel: string) { for (let c: Fake | null = e; c; c = c.parent) if (sel.split(',').some((s) => matches(c!, s))) return c; return null; },
});

describe('globalKeyAllowed', () => {
  const body = el('div');
  it('lets Space toggle playback from the workspace', () => {
    expect(globalKeyAllowed(dom(el('div', {}, body)), ' ')).toBe(true);
    expect(globalKeyAllowed(null, ' ')).toBe(true);
  });
  it('leaves Space and Enter to a focused button (Engineer Report tab button)', () => {
    const btn = el('button', {}, el('nav', {}, body));
    expect(globalKeyAllowed(dom(btn), ' ')).toBe(false);
    expect(globalKeyAllowed(dom(btn), 'Enter')).toBe(false);
    // the button's inner span is still the button
    expect(globalKeyAllowed(dom(el('span', {}, btn)), ' ')).toBe(false);
  });
  it('never steals keys from inputs, selects or editable text', () => {
    for (const t of ['input', 'textarea', 'select']) for (const k of [' ', 'ArrowLeft', 'Home', 'k']) expect(globalKeyAllowed(dom(el(t)), k)).toBe(false);
    const ed = el('div'); ed.isContentEditable = true;
    expect(globalKeyAllowed(dom(ed), ' ')).toBe(false);
  });
  it('arrow, Home/End and Page keys belong to sliders and tabs', () => {
    const slider = el('div', { role: 'slider' });
    for (const k of ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', ' ']) expect(globalKeyAllowed(dom(slider), k)).toBe(false);
    expect(globalKeyAllowed(dom(el('button', { role: 'tab' })), 'ArrowRight')).toBe(false);
  });
  it('a plain button keeps Space but lets the arrows seek', () => {
    expect(globalKeyAllowed(dom(el('button')), 'ArrowRight')).toBe(true);
  });
});

describe('sliderKey', () => {
  const D = 600_000;
  it('steps 5 s, 30 s with Shift, clamps to the trip', () => {
    expect(sliderKey('ArrowRight', false, 10_000, D)).toBe(15_000);
    expect(sliderKey('ArrowLeft', true, 10_000, D)).toBe(0);
    expect(sliderKey('ArrowUp', true, D - 1000, D)).toBe(D);
    expect(sliderKey('PageUp', false, 0, D)).toBe(30_000);
    expect(sliderKey('PageDown', false, 20_000, D)).toBe(0);
  });
  it('Home/End jump to the ends; other keys are not the slider’s', () => {
    expect(sliderKey('Home', false, 123, D)).toBe(0);
    expect(sliderKey('End', false, 123, D)).toBe(D);
    expect(sliderKey(' ', false, 123, D)).toBeNull();
    expect(sliderKey('a', false, 123, D)).toBeNull();
  });
});
