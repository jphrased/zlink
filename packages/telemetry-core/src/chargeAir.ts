/**
 * Which air temperature a recording has, so intake air is never labelled charge air.
 *  - cact (PID 77 or a verified Mode 22 slot): charge air, after the intercooler
 *  - iat (PID 0F): charge air only when Garage says the sensor sits after the intercooler, else intake air
 *  - iatSensor (PID 68 sensor 1, what the RZ34 answers): intake air; its position is not verified as charge air
 */
export type IatLocation = 'postIc' | 'preTurbo';
export type AirSource = 'charge' | 'intake';
type V = Record<string, number | null | undefined>;

/** Charge-air temperature, or null. `loc` undefined = not recorded, so PID 0F is not taken for charge air. */
export const chargeAirTemp = (v: V, loc?: IatLocation): number | null => v.cact ?? (loc === 'postIc' ? v.iat ?? null : null);
/** Intake-air temperature, or null. */
export const intakeAirTemp = (v: V, loc?: IatLocation): number | null => (loc === 'postIc' ? null : v.iat) ?? v.iatSensor ?? null;

/**
 * The channel a live air tile shows. Only a verified charge-air sensor may be called charge air; else the intake air the car
 * answers (0F, or 68 on the RZ34). `limit`: does the heat-soak limit apply to it? Not to PID 68, which isn't charge air.
 */
export function liveAir(v: V, cactVerified: boolean): { key: 'cact' | 'iat' | 'iatSensor'; charge: boolean; limit: boolean } {
  if (v.cact != null && cactVerified) return { key: 'cact', charge: true, limit: true };
  const key = v.iat == null && v.iatSensor != null ? 'iatSensor' : 'iat';
  return { key, charge: false, limit: key === 'iat' };
}

/** What a whole recording can show: charge air if it was ever measured, else intake air, else null (neither). */
export function airSourceOf(samples: { v: V }[], loc?: IatLocation): AirSource | null {
  let intake = false;
  for (const { v } of samples) {
    if (chargeAirTemp(v, loc) != null) return 'charge';
    intake ||= intakeAirTemp(v, loc) != null;
  }
  return intake ? 'intake' : null;
}
/** The reading a trip's air chart shows for its source; null where there was no reading (a gap, never 0). */
export const airTemp = (v: V, source: AirSource, loc?: IatLocation): number | null => (source === 'charge' ? chargeAirTemp(v, loc) : intakeAirTemp(v, loc));
export const airLabel = (source: AirSource | null | undefined) => (source === 'charge' ? 'CHARGE AIR' : source === 'intake' ? 'INTAKE AIR' : 'AIR TEMP');
