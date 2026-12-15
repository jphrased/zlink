/**
 * Which element owns a key press: the focused control, or Studio's global playback shortcuts.
 * Space/Enter belong to whatever focused control activates with them (buttons, links, tabs, menus, checkboxes,
 * summary). Arrow keys, Home/End and PageUp/Down belong to controls that move with them (inputs, selects, sliders,
 * tabs, menus, list boxes, the scrubber). Everything else (the workspace, charts, the map, the page body) lets the
 * global shortcuts run.
 */
type El = { tagName?: string; isContentEditable?: boolean; getAttribute?(n: string): string | null; closest?(sel: string): unknown; type?: string } | null;

const TEXT = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const ACTIVATES = 'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="switch"], [role="radio"], [role="link"]';
const ARROWS = '[role="slider"], [role="tab"], [role="tablist"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="radiogroup"], [role="spinbutton"], [role="scrollbar"]';
const NAV = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

export function globalKeyAllowed(target: El, key: string): boolean {
  if (!target || !target.tagName) return true;
  if (TEXT.has(target.tagName) || target.isContentEditable) return false; // typing, or a native select
  const near = (sel: string) => !!target.closest?.(sel);
  if (key === ' ' || key === 'Spacebar' || key === 'Enter') return !near(ACTIVATES) && !near(ARROWS);
  if (NAV.has(key)) return !near(ARROWS);
  return true;
}

/** Scrubber keys (ARIA slider pattern): returns the new position in ms, or null if the key isn't the slider's. */
export function sliderKey(key: string, shift: boolean, elapsed: number, duration: number): number | null {
  const step = shift ? 30_000 : 5_000;
  const clamp = (x: number) => Math.max(0, Math.min(duration, x));
  switch (key) {
    case 'ArrowLeft': case 'ArrowDown': return clamp(elapsed - step);
    case 'ArrowRight': case 'ArrowUp': return clamp(elapsed + step);
    case 'PageDown': return clamp(elapsed - 30_000);
    case 'PageUp': return clamp(elapsed + 30_000);
    case 'Home': return 0;
    case 'End': return duration;
    default: return null;
  }
}
