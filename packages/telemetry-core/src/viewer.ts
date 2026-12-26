import type { Sample } from './types';

const fahrenheit = (c?: number) => c == null ? null : c * 1.8 + 32;

// Engine samples default some absent channels to zero. Check the raw PID
// dictionary first so an unavailable sensor stays distinct from a real zero.
// `lost`: a slowly polled reading the car stopped sending (live only), so its last value isn't shown as current.
const SLOW = ['oil', 'coolant', 'catTemp1', 'timing', 'turboRpm', 'iatSensor', 'iat', 'lambda1', 'afr1'] as const;
export function viewerPacket(sample?: Sample | null, heartRate: number | null = null, lost?: (key: string) => boolean) {
  const v = { ...sample?.v };
  if (lost) for (const k of SLOW) if (v[k] != null && lost(k)) delete v[k];
  return {
    rpm: v.rpm ?? null,
    speedMph: v.speed == null && v.spd == null ? null : (v.spd ?? v.speed) / 1.609344,
    throttle: v.pedal == null && v.throttle == null ? null : sample?.throttle ?? null,
    boostPsi: sample && (v.map != null || v.boost != null) ? sample.boost / 6.894757 : null,
    gear: sample?.gear ?? null,
    latG: sample?.gLat ?? null, longG: sample?.gLon ?? null,
    oilTemp: fahrenheit(v.oil), coolantTemp: fahrenheit(v.coolant),
    ambientTemp: fahrenheit(v.ambient), voltage: v.voltage ?? null,
    fuelPct: v.fuel ?? null, heartRate: heartRate ?? v.hr ?? null,
    brake: null, clutch: null, steerDeg: null, oilPressure: null,
    diffTemp: null, tmOilTemp: null, odometerMiles: null, rangeMiles: null,
    heatPct: null, intakePct: null, coolantPct: null,
    // for shared/showroom/motion.mjs, which moves the car: when it was read, cornering from the gyro (works however the
    // phone is mounted), torque, catalyst heat, the shift point on the shift light, and the brake switch once it is mapped
    t: sample?.t ?? null, turnG: v.turnG ?? null, torquePct: v.torqueActual ?? null, catC: v.catTemp1 ?? null,
    shiftRpm: v.shiftTgt ?? null, brakeOn: v.brakeSw == null ? null : v.brakeSw >= 0.5,
    // for the X-Ray parts you can tap (shared/showroom/parts.mjs)
    loadPct: v.load ?? null, timingDeg: v.timing ?? null, turboRpm: v.turboRpm ?? null, intakeC: v.iatSensor ?? v.iat ?? null,
    lambda: v.afr1 ?? v.lambda1 ?? null,
  };
}
