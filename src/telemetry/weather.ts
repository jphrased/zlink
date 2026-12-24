/**
 * Weather at trip start from Open-Meteo (https://open-meteo.com, free for non-commercial use, no key).
 *
 * Privacy: this is the one place ZLink sends a location off the phone. Only the trip-start fix is
 * sent, rounded to 2 decimals (about 1 km), once per trip, and only when Settings.weather is on.
 * Nothing else about the trip is sent.
 */
import type { Weather } from '../db/trips';
import { densityAltitudeFt } from './virtualDyno';

const URL = 'https://api.open-meteo.com/v1/forecast';

/** Dew point (°C) from temperature and relative humidity (Magnus formula). */
export function dewPoint(tempC: number, rhPct: number) {
  const a = 17.27, b = 237.7;
  const g = (a * tempC) / (b + tempC) + Math.log(Math.max(1, rhPct) / 100);
  return (b * g) / (a - g);
}

/** Surface state from precipitation now and in the last 3 hours (Open-Meteo's precipitation = rain + showers + snow, mm). */
export function surfaceState(precipNowMm: number, precip3hMm: number, rhPct: number): Weather['surface'] {
  if (precipNowMm >= 0.2) return 'wet';
  if (precip3hMm >= 0.5) return 'damp';
  if (precip3hMm > 0 && rhPct > 90) return 'damp';
  return 'dry';
}

export async function fetchWeather(lat: number, lon: number, timeoutMs = 8000): Promise<Weather | null> {
  const q = new URLSearchParams({
    latitude: lat.toFixed(2),
    longitude: lon.toFixed(2),
    current: 'temperature_2m,relative_humidity_2m,surface_pressure,wind_speed_10m,wind_direction_10m,precipitation,weather_code',
    hourly: 'precipitation',
    past_hours: '3',
    forecast_hours: '1',
    wind_speed_unit: 'kmh',
    timezone: 'GMT',
  });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${URL}?${q}`, { signal: ctl.signal });
    if (!r.ok) return null;
    const j = await r.json();
    const c = j.current ?? {};
    const tempC = Number(c.temperature_2m), rh = Number(c.relative_humidity_2m), hpa = Number(c.surface_pressure);
    if (![tempC, rh, hpa].every(Number.isFinite)) return null;
    const hourly: number[] = (j.hourly?.precipitation ?? []).filter((x: unknown) => typeof x === 'number');
    const precip3h = hourly.slice(0, 3).reduce((a, b) => a + b, 0);
    const precipNow = Number(c.precipitation) || 0;
    const dewC = dewPoint(tempC, rh);
    return {
      fetchedAt: Date.now(), source: 'open-meteo',
      tempC, humidityPct: rh, pressureHpa: hpa,
      windKmh: Number(c.wind_speed_10m) || 0, windDirDeg: Number(c.wind_direction_10m) || 0,
      precipMm: precipNow, precip3hMm: Math.round(precip3h * 10) / 10, weatherCode: Number(c.weather_code) || 0,
      surface: surfaceState(precipNow, precip3h, rh),
      dewC: Math.round(dewC * 10) / 10,
      densityAltFt: Math.round(densityAltitudeFt(hpa / 10, tempC, dewC)),
      ...(Number.isFinite(j.elevation) ? { elevationM: Number(j.elevation) } : {}),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Short badge text, e.g. "72°F · 41% RH · DA 1,240 ft · Dry". */
export function weatherBadge(w: Weather, imperial: boolean) {
  const t = imperial ? `${Math.round(w.tempC * 9 / 5 + 32)}°F` : `${Math.round(w.tempC)}°C`;
  const da = imperial ? `DA ${Math.round(w.densityAltFt).toLocaleString()} ft` : `DA ${Math.round(w.densityAltFt * 0.3048).toLocaleString()} m`;
  return `${t} · ${Math.round(w.humidityPct)}% RH · ${da} · ${w.surface[0].toUpperCase()}${w.surface.slice(1)}`;
}
