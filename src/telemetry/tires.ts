/**
 * Tire sizes and the staggered RZ34 setup.
 * Rolling circumference here is the unloaded geometric one (π × (rim + 2 × sidewall)); it is what
 * ZLink has always used for the FS6R31A gear match, so 275/35R19 stays 2.12 m.
 * Factory sizes and cold pressures (2025 Z Performance: 255/40R19 @ 32 psi front, 275/35R19 @ 29 psi rear)
 * are as listed by tire-pressure references; the door-jamb placard on your car is the authority.
 */
export type TireSize = { w: number; a: number; r: number };
export type TireSetup = { front: TireSize; rear: TireSize; frontPsi: number; rearPsi: number };

export const circumferenceM = (t: TireSize) => (Math.PI * (t.r * 25.4 + 2 * t.w * (t.a / 100))) / 1000;
export const sizeLabel = (t: TireSize) => `${t.w}/${t.a}R${t.r}`;
export const sameSize = (a: TireSize, b: TireSize) => a.w === b.w && a.a === b.a && a.r === b.r;
/** Different sizes front and rear: tires can't be rotated front-to-back, so no rotation reminder. */
export const isStaggered = (s: TireSetup) => !sameSize(s.front, s.rear);

export type TirePreset = { id: string; label: string; setup: TireSetup; factory: boolean };
export const TIRE_PRESETS: TirePreset[] = [
  { id: 'perf', label: 'Performance (factory)', factory: true, setup: { front: { w: 255, a: 40, r: 19 }, rear: { w: 275, a: 35, r: 19 }, frontPsi: 32, rearPsi: 29 } },
  { id: 'sport', label: 'Sport (factory)', factory: true, setup: { front: { w: 245, a: 45, r: 18 }, rear: { w: 245, a: 45, r: 18 }, frontPsi: 33, rearPsi: 33 } },
  { id: 'wide', label: 'Wider 265 / 285 (custom)', factory: false, setup: { front: { w: 265, a: 40, r: 19 }, rear: { w: 285, a: 35, r: 19 }, frontPsi: 32, rearPsi: 29 } },
];
export const DEFAULT_TIRES = TIRE_PRESETS[0].setup;

/** Settings patch for a new tire setup: the gear math follows the driven (rear) axle. */
export const tirePatch = (s: TireSetup) => ({ tires: s, tireCircM: Math.round(circumferenceM(s.rear) * 1000) / 1000, tireCircSource: 'tires' as const });
