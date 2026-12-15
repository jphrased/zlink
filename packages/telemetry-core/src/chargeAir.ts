/**
 * Which temperature is charge air (the one the intercooler heat-soak rules use), shared by the phone, the watch
 * frame, the trip summary, reports and Studio.
 *
 * PID 0F (v.iat) is "intake air temperature", but where the sensor sits differs by car and by Garage setting:
 *  - postIc:   after the intercooler, so PID 0F IS charge air
 *  - preTurbo: before the turbos, so PID 0F is intake/ambient air and never charge air
 *  - unknown:  an older trip that didn't record where its sensor was. Treated like preTurbo for charge-air maths
 *              (no heat-soak verdict from a sensor that may be measuring ambient), labelled as unknown.
 * A dedicated charge-air channel (Mode 22 slot `cact`) is charge air wherever PID 0F sits.
 * Changing the Garage setting today never reinterprets an old drive: recordings carry their own location.
 */
export type IatLocation = 'postIc' | 'preTurbo' | 'unknown';
type V = Record<string, number | null | undefined>;

/** Charge-air temperature for this sample, or undefined when this recording has no charge-air sensor. */
export function chargeAirTemp(v: V, loc: IatLocation): number | undefined {
  if (v.cact != null) return v.cact;
  if (loc === 'postIc' && v.iat != null) return v.iat;
  return undefined;
}
/** Intake (pre-compressor) air temperature, or undefined. PID 68 sensor 1 when the car reports it. */
export function intakeAirTemp(v: V, loc: IatLocation): number | undefined {
  if (loc === 'preTurbo' && v.iat != null) return v.iat;
  return v.iatSensor ?? v.ambient ?? undefined;
}
/** Where a recording's PID 0F sat: from its own metadata, else unknown (never from today's Garage setting). */
export function recordedIatLocation(meta: { sensors?: { iatLocation?: string } | null } | null | undefined): IatLocation {
  const l = meta?.sensors?.iatLocation;
  return l === 'postIc' || l === 'preTurbo' ? l : 'unknown';
}
/** Display name of PID 0F for a recording. */
export function iatLabel(loc: IatLocation): string {
  return loc === 'postIc' ? 'Charge air (PID 0F, after intercooler)' : loc === 'preTurbo' ? 'Intake air (PID 0F, before turbos)' : 'Intake air (PID 0F, sensor location unknown)';
}
/** Short label for the PID 0F trace / tile. */
export const iatShort = (loc: IatLocation) => (loc === 'postIc' ? 'CHARGE AIR' : 'INTAKE AIR');
