/**
 * Tire sizes and the staggered RZ34 setup.
 * Rolling circumference here is the unloaded geometric one (π × (rim + 2 × sidewall)); it is what
 * ZLink has always used for the FS6R31A gear match, so 275/35R19 stays 2.12 m.
 * Factory sizes and cold pressures (2025 Z Performance: 255/40R19 @ 32 psi front, 275/35R19 @ 29 psi rear)
 * are as listed by tire-pressure references; the door-jamb placard on your car is the authority.
 */
export type TireSize = { w: number; a: number; r: number };
/**
 * model + rollingCircM: a named tire with the maker's rolling circumference (from its revolutions per mile, loaded),
 * which is what the wheel really covers per turn. Sizes without it use the geometric circumference.
 */
export type TireSetup = { front: TireSize; rear: TireSize; frontPsi: number; rearPsi: number; model?: string; rollingCircM?: { front: number; rear: number } };
/** Wheel spacers etc.: setup metadata only (kept apart from the tires; no effect on the gear math). */
export type WheelSetup = { spacerFrontMm: number; spacerRearMm: number };

export const circumferenceM = (t: TireSize) => (Math.PI * (t.r * 25.4 + 2 * t.w * (t.a / 100))) / 1000;
export const sizeLabel = (t: TireSize) => `${t.w}/${t.a}R${t.r}`;
export const sameSize = (a: TireSize, b: TireSize) => a.w === b.w && a.a === b.a && a.r === b.r;
/** Different sizes front and rear: tires can't be rotated front-to-back, so no rotation reminder. */
export const isStaggered = (s: TireSetup) => !sameSize(s.front, s.rear);

export type TirePreset = { id: string; label: string; setup: TireSetup; factory: boolean };
/** circumference (m) of a tire that turns `revsPerMile` times per mile */
export const circFromRevsPerMile = (revsPerMile: number) => Math.round((1609.344 / revsPerMile) * 1000) / 1000;
/**
 * Michelin Pilot Sport All Season 4, 265/40ZR19 102Y XL front, 285/35ZR19 103Y XL rear (Jay's car, 2026-12-20).
 * Revolutions per mile 760 / 774 as listed on tiresize.com's Michelin pages: 2.118 m / 2.079 m rolling, about 3 %
 * shorter than the geometric 2.182 / 2.143 m. The rear figure agrees with what the Dec 18-20 drives measured
 * (≈2.07 m from steady 5th/6th cruising).
 */
export const PSAS4: TireSetup = {
  front: { w: 265, a: 40, r: 19 }, rear: { w: 285, a: 35, r: 19 }, frontPsi: 32, rearPsi: 29,
  model: 'Michelin Pilot Sport All Season 4', rollingCircM: { front: circFromRevsPerMile(760), rear: circFromRevsPerMile(774) },
};
export const TIRE_PRESETS: TirePreset[] = [
  { id: 'perf', label: 'Performance (factory)', factory: true, setup: { front: { w: 255, a: 40, r: 19 }, rear: { w: 275, a: 35, r: 19 }, frontPsi: 32, rearPsi: 29 } },
  { id: 'sport', label: 'Sport (factory)', factory: true, setup: { front: { w: 245, a: 45, r: 18 }, rear: { w: 245, a: 45, r: 18 }, frontPsi: 33, rearPsi: 33 } },
  { id: 'psas4', label: 'Michelin Pilot Sport All Season 4', factory: false, setup: PSAS4 },
  { id: 'wide', label: 'Wider 265 / 285 (custom)', factory: false, setup: { front: { w: 265, a: 40, r: 19 }, rear: { w: 285, a: 35, r: 19 }, frontPsi: 32, rearPsi: 29 } },
];
export const DEFAULT_TIRES = TIRE_PRESETS[0].setup;

/** Rolling circumference of one axle: the maker's figure for a named tire, else the geometric one. */
export const axleCircM = (s: TireSetup, axle: 'front' | 'rear') => s.rollingCircM?.[axle] ?? Math.round(circumferenceM(s[axle]) * 1000) / 1000;

/** Settings patch for a new tire setup: the gear math follows the driven (rear) axle. A size edit drops the maker's figure. */
export const tirePatch = (s: TireSetup) => ({ tires: s, tireCircM: axleCircM(s, 'rear'), tireCircSource: 'tires' as const });

/** Same setup as a preset (sizes, pressures and model); used to highlight the active preset. */
export const samePreset = (a: TireSetup, b: TireSetup) => sameSize(a.front, b.front) && sameSize(a.rear, b.rear) && a.frontPsi === b.frontPsi && a.rearPsi === b.rearPsi && (a.model ?? null) === (b.model ?? null);

/**
 * One-time Garage update (tires v1, Jay 2026-12-20): Pilot Sport All Season 4 becomes the active setup, keeping the
 * saved cold pressures. The gear math takes the rear rolling circumference unless a measured one is in use
 * (tireCircSource 'learned': that override stays). 20 mm spacers all round go in as separate setup metadata (only if
 * none were saved). Every other setting is left exactly as it was.
 */
export const TIRES_V = 1;
export function migrateTires<T extends { tires: TireSetup; tireCircM: number; tireCircSource?: 'tires' | 'learned'; wheelSetup?: WheelSetup | null; tiresV?: number }>(s: T): T & { tires: TireSetup; wheelSetup?: WheelSetup | null } {
  if ((s.tiresV ?? 0) >= TIRES_V) return s;
  const tires: TireSetup = { ...PSAS4, frontPsi: s.tires?.frontPsi ?? PSAS4.frontPsi, rearPsi: s.tires?.rearPsi ?? PSAS4.rearPsi };
  const measured = s.tireCircSource === 'learned';
  return {
    ...s, tires, tiresV: TIRES_V,
    tireCircM: measured ? s.tireCircM : axleCircM(tires, 'rear'), tireCircSource: measured ? 'learned' : 'tires',
    wheelSetup: s.wheelSetup ?? { spacerFrontMm: 20, spacerRearMm: 20 },
  };
}
