/** Reference-derived logical coordinates, shared by the native Skia canvas and web QA. */
export type DriveFrameKind = 'panel' | 'gear' | 'tab' | 'mode' | 'modeActive' | 'status' | 'coach' | 'vital' | 'button';
export const DRIVE_FRAMES: Record<DriveFrameKind, { w: number; h: number; d: string }> = {
  tab: { w: 120, h: 32, d: 'M 13 1 H 119 L 103 31 H 1 Z' },
  mode: { w: 86, h: 32, d: 'M 13 1 H 80 Q 86 1 83 8 L 70 27 Q 68 31 61 31 H 5 Q 0 31 3 25 Z' },
  modeActive: { w: 105, h: 32, d: 'M 16 1 H 89 Q 104 1 104 16 Q 104 31 89 31 H 16 Q 1 31 1 16 Q 1 1 16 1 Z' },
  gear: { w: 84, h: 116, d: 'M10 1 H26 L32 8 H52 L58 1 H74 L83 10 V30 L77 40 V76 L83 86 V106 L74 115 H58 L52 108 H32 L26 115 H10 L1 106 V86 L7 76 V40 L1 30 V10 Z' },
  status: { w: 360, h: 52, d: 'M 12 1 H 348 Q 359 1 359 12 V 34 L 354 39 V 47 L 350 51 H 11 Q 1 51 1 40 V 19 L 6 14 V 6 Z' },
  coach: { w: 360, h: 44, d: 'M 12 1 H 348 Q 359 1 359 12 V32 Q359 43 348 43 H12 Q1 43 1 32 V12 Q1 1 12 1 Z' },
  vital: { w: 114, h: 120, d: 'M11 1 H103 Q113 1 113 11 V109 Q113 119 103 119 H11 Q1 119 1 109 V11 Q1 1 11 1 Z' },
  button: { w: 174, h: 44, d: 'M11 1 H163 Q173 1 173 11 V33 Q173 43 163 43 H11 Q1 43 1 33 V11 Q1 1 11 1 Z' },
  panel: { w: 176, h: 34, d: 'M8 1 H168 Q175 1 175 8 V22 Q175 29 168 29 H115 L109 33 H8 Q1 33 1 26 V8 Q1 1 8 1 Z' },
};
