import type { IatLocation } from '../../chargeAir';

/** Configured analysis inputs at recording start, not a measurement of the physical car.
 * Deliberately excludes credentials, UI preferences, GPS, HR and device identifiers.
 */
export type VehicleSetupSnapshot = Readonly<{
  transmission: 'MT' | 'AT';
  tireCircM: number;
  curbKg: number;
  driverKg: number;
  cdA: number;
  catHotC: number;
  blipMinKmh: number;
  /** where PID 0F sat for this trip; missing on trips recorded before it was stored */
  iatLocation?: IatLocation;
}>;

export function captureVehicleSetup(s: VehicleSetupSnapshot): VehicleSetupSnapshot {
  return { transmission: s.transmission, tireCircM: s.tireCircM, curbKg: s.curbKg, driverKg: s.driverKg, cdA: s.cdA, catHotC: s.catHotC, blipMinKmh: s.blipMinKmh, ...(s.iatLocation ? { iatLocation: s.iatLocation } : {}) };
}
