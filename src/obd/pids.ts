/**
 * Standard OBD-II Mode 01 PIDs (SAE J1979). The app asks the car which of these
 * it supports (PIDs 00/20/40/60/80/A0 bitmaps) and only polls those, so the
 * "show everything readable" list is discovered from the car itself.
 *
 * Nissan-specific (Mode 21/22) PIDs for things like transmission temp are NOT
 * included yet: they are undocumented for the RZ34 and need to be found on the car.
 */
export type PidDef = {
  pid: number;
  key: string;
  name: string;
  unit: string;
  bytes: number;
  /** 'fast' = polled every cycle, 'medium' = one every few cycles, 'slow' = round-robin */
  rate: 'fast' | 'medium' | 'slow';
  decode: (b: number[]) => number;
  /** more values packed in the same reply (e.g. PID 68 carries two intake temp sensors) */
  extra?: (b: number[]) => Record<string, number>;
  min?: number;
  max?: number;
};

const pct = (b: number[]) => (b[0] * 100) / 255;
const trim = (b: number[]) => (b[0] - 128) * (100 / 128);
const temp = (b: number[]) => b[0] - 40;
const u16 = (b: number[]) => b[0] * 256 + b[1];
/** PIDs 24-2B: bytes C-D are the sensor voltage (0-8 V) */
const o2Volts = (b: number[]) => (u16(b.slice(2)) * 8) / 65536;
/** Two-sensor PIDs start with a support byte: bit 0 = sensor 1, bit 1 = sensor 2. An unfitted sensor is left out, not 0. */
const fitted = (b: number[], bit: number) => (b[0] & (1 << bit)) !== 0;

export const PIDS: PidDef[] = [
  { pid: 0x04, key: 'load', name: 'Engine load', unit: '%', bytes: 1, rate: 'fast', decode: pct, min: 0, max: 100 },
  { pid: 0x05, key: 'coolant', name: 'Coolant temp', unit: '°C', bytes: 1, rate: 'slow', decode: temp, min: -40, max: 130 },
  { pid: 0x06, key: 'stft1', name: 'Short fuel trim B1', unit: '%', bytes: 1, rate: 'slow', decode: trim },
  { pid: 0x07, key: 'ltft1', name: 'Long fuel trim B1', unit: '%', bytes: 1, rate: 'slow', decode: trim },
  { pid: 0x08, key: 'stft2', name: 'Short fuel trim B2', unit: '%', bytes: 1, rate: 'slow', decode: trim },
  { pid: 0x09, key: 'ltft2', name: 'Long fuel trim B2', unit: '%', bytes: 1, rate: 'slow', decode: trim },
  { pid: 0x0a, key: 'fuelPressure', name: 'Fuel pressure', unit: 'kPa', bytes: 1, rate: 'slow', decode: (b) => b[0] * 3 },
  { pid: 0x0b, key: 'map', name: 'Manifold pressure', unit: 'kPa', bytes: 1, rate: 'fast', decode: (b) => b[0], min: 0, max: 255 },
  { pid: 0x0c, key: 'rpm', name: 'Engine RPM', unit: 'rpm', bytes: 2, rate: 'fast', decode: (b) => u16(b) / 4, min: 0, max: 7500 },
  { pid: 0x0d, key: 'speed', name: 'Vehicle speed', unit: 'km/h', bytes: 1, rate: 'fast', decode: (b) => b[0], min: 0, max: 255 },
  { pid: 0x0e, key: 'timing', name: 'Timing advance', unit: '°', bytes: 1, rate: 'slow', decode: (b) => b[0] / 2 - 64 },
  { pid: 0x0f, key: 'iat', name: 'Intake air temp', unit: '°C', bytes: 1, rate: 'slow', decode: temp },
  { pid: 0x10, key: 'maf', name: 'Mass air flow', unit: 'g/s', bytes: 2, rate: 'fast', decode: (b) => u16(b) / 100 },
  { pid: 0x11, key: 'throttle', name: 'Throttle position', unit: '%', bytes: 1, rate: 'fast', decode: pct, min: 0, max: 100 },
  { pid: 0x1f, key: 'runTime', name: 'Run time since start', unit: 's', bytes: 2, rate: 'slow', decode: u16 },
  { pid: 0x21, key: 'distMil', name: 'Distance with MIL on', unit: 'km', bytes: 2, rate: 'slow', decode: u16 },
  { pid: 0x23, key: 'railPressure', name: 'Fuel rail pressure (direct)', unit: 'kPa', bytes: 2, rate: 'slow', decode: (b) => u16(b) * 10 },
  { pid: 0x24, key: 'lambda1', name: 'O2 sensor 1 lambda', unit: 'λ', bytes: 4, rate: 'slow', decode: (b) => (2 / 65536) * u16(b), extra: (b) => ({ afV1: o2Volts(b) }) },
  { pid: 0x28, key: 'lambda5', name: 'O2 sensor 5 lambda', unit: 'λ', bytes: 4, rate: 'slow', decode: (b) => (2 / 65536) * u16(b), extra: (b) => ({ afV2: o2Volts(b) }) },
  { pid: 0x2c, key: 'egrCmd', name: 'Commanded EGR', unit: '%', bytes: 1, rate: 'slow', decode: pct },
  { pid: 0x2e, key: 'evap', name: 'Commanded evap purge', unit: '%', bytes: 1, rate: 'slow', decode: pct },
  { pid: 0x2f, key: 'fuel', name: 'Fuel level', unit: '%', bytes: 1, rate: 'slow', decode: pct, min: 0, max: 100 },
  { pid: 0x30, key: 'warmups', name: 'Warm-ups since codes cleared', unit: '', bytes: 1, rate: 'slow', decode: (b) => b[0] },
  { pid: 0x31, key: 'distClear', name: 'Distance since codes cleared', unit: 'km', bytes: 2, rate: 'slow', decode: u16 },
  { pid: 0x33, key: 'baro', name: 'Barometric pressure', unit: 'kPa', bytes: 1, rate: 'slow', decode: (b) => b[0] },
  { pid: 0x34, key: 'afr1', name: 'Wideband B1S1 lambda', unit: 'λ', bytes: 4, rate: 'slow', decode: (b) => (2 / 65536) * u16(b) },
  { pid: 0x38, key: 'afr2', name: 'Wideband B2S1 lambda', unit: 'λ', bytes: 4, rate: 'slow', decode: (b) => (2 / 65536) * u16(b) },
  { pid: 0x3c, key: 'catTemp1', name: 'Catalyst temp B1S1', unit: '°C', bytes: 2, rate: 'slow', decode: (b) => u16(b) / 10 - 40 },
  { pid: 0x3d, key: 'catTemp2', name: 'Catalyst temp B2S1', unit: '°C', bytes: 2, rate: 'slow', decode: (b) => u16(b) / 10 - 40 },
  { pid: 0x42, key: 'voltage', name: 'Control module voltage', unit: 'V', bytes: 2, rate: 'slow', decode: (b) => u16(b) / 1000 },
  { pid: 0x43, key: 'absLoad', name: 'Absolute load', unit: '%', bytes: 2, rate: 'slow', decode: (b) => (u16(b) * 100) / 255 },
  { pid: 0x44, key: 'lambdaCmd', name: 'Commanded lambda', unit: 'λ', bytes: 2, rate: 'slow', decode: (b) => (2 / 65536) * u16(b) },
  { pid: 0x45, key: 'relThrottle', name: 'Relative throttle', unit: '%', bytes: 1, rate: 'slow', decode: pct },
  // 0x46 (outside air) is left out on purpose: on this car it read up to 27 °F below the weather. engine.ts uses the weather.
  { pid: 0x49, key: 'pedal', name: 'Accelerator pedal D', unit: '%', bytes: 1, rate: 'fast', decode: pct, min: 0, max: 100 },
  { pid: 0x4a, key: 'pedalE', name: 'Accelerator pedal E', unit: '%', bytes: 1, rate: 'slow', decode: pct },
  { pid: 0x4c, key: 'throttleCmd', name: 'Commanded throttle', unit: '%', bytes: 1, rate: 'slow', decode: pct },
  { pid: 0x5a, key: 'relPedal', name: 'Relative pedal position', unit: '%', bytes: 1, rate: 'slow', decode: pct },
  { pid: 0x5c, key: 'oil', name: 'Engine oil temp', unit: '°C', bytes: 1, rate: 'slow', decode: temp, min: -40, max: 150 },
  { pid: 0x5e, key: 'fuelRate', name: 'Fuel rate', unit: 'L/h', bytes: 2, rate: 'slow', decode: (b) => u16(b) / 20 },
  { pid: 0x61, key: 'torqueDemand', name: 'Driver demand torque', unit: '%', bytes: 1, rate: 'slow', decode: (b) => b[0] - 125 },
  { pid: 0x62, key: 'torqueActual', name: 'Actual engine torque', unit: '%', bytes: 1, rate: 'medium', decode: (b) => b[0] - 125 },
  // Turbo / charge-air PIDs from SAE J1979 (2006+). The RZ34 may not report them; discovery decides.
  { pid: 0x66, key: 'mafSum', name: 'Mass air flow (sensor A + B)', unit: 'g/s', bytes: 5, rate: 'slow', decode: (b) => (fitted(b, 0) ? u16(b.slice(1)) / 32 : 0) + (fitted(b, 1) ? u16(b.slice(3)) / 32 : 0) },
  { pid: 0x68, key: 'iatSensor', name: 'Intake air temp (sensor 1)', unit: '°C', bytes: 7, rate: 'slow', decode: (b) => b[1] - 40, extra: (b): Record<string, number> => ((b[0] & 2) && b.length > 2 ? { iatSensor2: b[2] - 40 } : {}) },
  // sensor B's place (bytes H-I) follows the published layout of sensor A; not confirmed on an RZ34
  { pid: 0x70, key: 'boostS1', name: 'Boost sensor A', unit: 'kPa', bytes: 10, rate: 'slow', decode: (b) => u16(b.slice(3)) * 0.03125, extra: (b): Record<string, number> => ((b[0] & 0x10) ? { boostS2: u16(b.slice(7)) * 0.03125 } : {}) },
  { pid: 0x72, key: 'wgdc', name: 'Wastegate A commanded', unit: '%', bytes: 5, rate: 'slow', decode: (b) => (b[1] * 100) / 255, min: 0, max: 100 },
  { pid: 0x74, key: 'turboRpm', name: 'Turbo A speed', unit: 'rpm', bytes: 5, rate: 'slow', decode: (b) => (b[1] * 256 + b[2]) * 10, extra: (b): Record<string, number> => { const r = u16(b.slice(3)) * 10; return fitted(b, 1) && r > 0 ? { turboRpm2: r } : {}; } },
  { pid: 0x75, key: 'compOut', name: 'Compressor outlet temp', unit: '°C', bytes: 7, rate: 'slow', decode: (b) => b[2] - 40 },
  { pid: 0x77, key: 'cact', name: 'Charge air cooler temp', unit: '°C', bytes: 5, rate: 'slow', decode: (b) => b[1] - 40 },
  { pid: 0x78, key: 'egt1', name: 'Exhaust gas temp B1', unit: '°C', bytes: 9, rate: 'slow', decode: (b) => u16(b.slice(1)) / 10 - 40 },
  { pid: 0x79, key: 'egt2', name: 'Exhaust gas temp B2', unit: '°C', bytes: 9, rate: 'slow', decode: (b) => u16(b.slice(1)) / 10 - 40 },
  { pid: 0x63, key: 'torqueRef', name: 'Reference torque', unit: 'Nm', bytes: 2, rate: 'slow', decode: u16 },
  { pid: 0xa6, key: 'odometer', name: 'Odometer', unit: 'km', bytes: 4, rate: 'slow', decode: (b) => ((b[0] << 24) + (b[1] << 16) + (b[2] << 8) + b[3]) / 10 },
];

export const PID_BY_NUM = new Map(PIDS.map((p) => [p.pid, p]));
export const PID_BY_KEY = new Map(PIDS.map((p) => [p.key, p]));

export const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
