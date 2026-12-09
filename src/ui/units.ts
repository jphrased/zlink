import { setSettings, settings, useSettings } from '../telemetry/settings';

export type Units = 'imperial' | 'metric';
export const setUnits = (u: Units) => setSettings({ units: u });
export const useUnits = () => useSettings().units;
export const getUnits = () => settings().units;

export const fmt = {
  speed: (kmh: number, u: Units) => (u === 'imperial' ? kmh * 0.621371 : kmh),
  speedUnit: (u: Units) => (u === 'imperial' ? 'mph' : 'km/h'),
  dist: (km: number, u: Units) => (u === 'imperial' ? km * 0.621371 : km),
  distUnit: (u: Units) => (u === 'imperial' ? 'mi' : 'km'),
  elev: (m: number, u: Units) => (u === 'imperial' ? m * 3.28084 : m),
  elevUnit: (u: Units) => (u === 'imperial' ? 'ft' : 'm'),
  temp: (c: number, u: Units) => (u === 'imperial' ? c * 1.8 + 32 : c),
  tempUnit: (u: Units) => (u === 'imperial' ? '°F' : '°C'),
  boost: (kpa: number, u: Units) => (u === 'imperial' ? kpa * 0.145038 : kpa / 100),
  boostUnit: (u: Units) => (u === 'imperial' ? 'psi' : 'bar'),
};

/** Convert any PID value for display based on its unit. */
export function display(value: number, unit: string, u: Units): { v: string; unit: string } {
  const n = (x: number, d = 0) => x.toFixed(d);
  switch (unit) {
    case '°C': return { v: n(fmt.temp(value, u)), unit: fmt.tempUnit(u) };
    case 'km/h': return { v: n(fmt.speed(value, u)), unit: fmt.speedUnit(u) };
    case 'km': return { v: n(fmt.dist(value, u)), unit: fmt.distUnit(u) };
    case 'kPa': return u === 'imperial' ? { v: n(value * 0.145038, 1), unit: 'psi' } : { v: n(value), unit: 'kPa' };
    case 'V': case 'λ': return { v: n(value, 2), unit };
    case 'g/s': case 'L/h': case '°': return { v: n(value, 1), unit };
    default: return { v: n(value), unit };
  }
}
