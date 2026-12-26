/** Small inline line icons (no icon font, no network): 16 px, currentColor, so active tabs tint them. */
import type { ReactNode } from 'react';

const Svg = ({ children, size = 16 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false" className="ico">{children}</svg>
);

export const Icon = {
  /** Replay: play triangle inside a rewind arc */
  replay: (p: { size?: number }) => <Svg {...p}><path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9" /><path d="M2.5 2.5v2.2h2.2" /><path d="M6.8 5.8v4.4L10.4 8z" fill="currentColor" stroke="none" /></Svg>,
  /** Engineer Report: clipboard with lines */
  report: (p: { size?: number }) => <Svg {...p}><rect x="3" y="2.8" width="10" height="11.2" rx="1.5" /><path d="M6 2.8V2h4v.8" /><path d="M5.5 6.5h5M5.5 9h5M5.5 11.5h3" /></Svg>,
  /** Workbench: stacked chart traces */
  workbench: (p: { size?: number }) => <Svg {...p}><path d="M2 13.5h12" /><path d="M2.5 10.5l3-3 2.5 2 5-5" /><path d="M2.5 6l2.5-2 2.5 1.5" opacity={0.55} /></Svg>,
  /** Engine Health: heartbeat trace */
  health: (p: { size?: number }) => <Svg {...p}><path d="M1.8 8.5h3l1.6-4.5 2.8 8 1.7-3.5h3.3" /></Svg>,
  /** Setup A/B: two bars side by side */
  compare: (p: { size?: number }) => <Svg {...p}><path d="M2 13.5h12" /><path d="M5 13V6.5M11 13V3.5" strokeWidth={2.6} /></Svg>,
  trips: (p: { size?: number }) => <Svg {...p}><path d="M3 4h10M3 8h10M3 12h6" /></Svg>,
  sync: (p: { size?: number }) => <Svg {...p}><path d="M13 7a5 5 0 0 0-9-2.5" /><path d="M3 2.5v2.3h2.3" /><path d="M3 9a5 5 0 0 0 9 2.5" /><path d="M13 13.5v-2.3h-2.3" /></Svg>,
  coach: (p: { size?: number }) => <Svg {...p}><path d="M3 3.5h10v7H7.5L4.5 13v-2.5H3z" /><path d="M5.8 6.2h4.4M5.8 8.2h2.8" /></Svg>,
  chevUp: (p: { size?: number }) => <Svg {...p}><path d="M4 10l4-4 4 4" /></Svg>,
  chevDown: (p: { size?: number }) => <Svg {...p}><path d="M4 6l4 4 4-4" /></Svg>,
  keyboard: (p: { size?: number }) => <Svg {...p}><rect x="1.8" y="4" width="12.4" height="8" rx="1.5" /><path d="M4.5 6.6h.01M7 6.6h.01M9.5 6.6h.01M12 6.6h.01M5 9.4h6" /></Svg>,
  expand: (p: { size?: number }) => <Svg {...p}><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></Svg>,
  frameBack: (p: { size?: number }) => <Svg {...p}><path d="M4 3.5v9" /><path d="M12 3.5L6.5 8l5.5 4.5z" fill="currentColor" stroke="none" /></Svg>,
  frameFwd: (p: { size?: number }) => <Svg {...p}><path d="M12 3.5v9" /><path d="M4 3.5L9.5 8 4 12.5z" fill="currentColor" stroke="none" /></Svg>,
  zoom: (p: { size?: number }) => <Svg {...p}><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2l3.3 3.3M5.3 7h3.4M7 5.3v3.4" /></Svg>,
  close: (p: { size?: number }) => <Svg {...p}><path d="M4 4l8 8M12 4l-8 8" /></Svg>,
};
