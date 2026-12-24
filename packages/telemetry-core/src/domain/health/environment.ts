/** Weather and hidden-variable stamp for one trip. Anything unknown is null and is never guessed. */
import { densityAltitudeFt } from '../../dyno';

export type PrecipFlag = 'DRY' | 'WET' | 'HUMID';
export type TripConditions = {
  ambient_f: number | null; ambient_from: 'weather' | 'car' | null;
  humidity_pct: number | null; dew_point_f: number | null; precip: PrecipFlag | null;
  baro_mbar: number | null; baro_from: 'phone' | 'weather' | 'car' | null;
  elevation_ft: number | null; dry_air_kpa: number | null; density_alt_ft: number | null;
  /** share of engine-on time with the A/C load on; null until the A/C channel is found */
  ac_on_ratio: number | null;
  /** longest standstill (engine running) that ended within a minute before a full-throttle pull */
  pre_pull_idle_sec: number | null;
  fuel_level_pct: number | null; fuel_end_pct: number | null; fuel_station_tag: string | null;
  /** average grade while moving, from GPS altitude; + = uphill */
  road_grade_pct: number | null;
};
/** what the weather lookup at trip start returned (tripModels Weather) */
export type WeatherIn = { tempC: number; humidityPct: number; pressureHpa: number; dewC: number; surface: 'dry' | 'damp' | 'wet'; elevationM?: number | null };

/** Water vapour pressure (kPa) at a dew point: Magnus formula. */
export const vapourKpa = (dewC: number) => 0.6112 * Math.exp((17.62 * dewC) / (243.12 + dewC));
/** Dry-air (partial) pressure: the part of the barometer that carries oxygen. */
export const dryAirKpa = (baroMbar: number, dewC: number) => baroMbar / 10 - vapourKpa(dewC);

/** Damp counts as WET: it is the road surface that matters for traction and throttle cuts. */
export function precipFlag(w: Pick<WeatherIn, 'surface' | 'humidityPct' | 'dewC'>): PrecipFlag {
  if (w.surface !== 'dry') return 'WET';
  return w.humidityPct >= 80 || w.dewC >= 18.3 ? 'HUMID' : 'DRY'; // 18.3 °C = 65 °F dew point
}

/** SAE J1349 reference: 99 kPa dry air, 25 °C. Absolute load is air mass per stroke, so it falls with thinner, hotter air. */
export const dryAirCorrectedLoad = (absLoadPct: number, dryKpa: number, ambientF: number) =>
  absLoadPct * (99 / dryKpa) * (((ambientF - 32) / 1.8 + 273.15) / 298.15);

export function ambientStamp(o: { weather: WeatherIn | null; phoneBaroHpa: number | null; carAmbientF: number | null; carBaroKpa: number | null; gpsAltM: number | null }) {
  const w = o.weather;
  const ambient_f = w ? w.tempC * 1.8 + 32 : o.carAmbientF;
  const baro_mbar = o.phoneBaroHpa ?? w?.pressureHpa ?? (o.carBaroKpa != null ? o.carBaroKpa * 10 : null);
  const elevM = w?.elevationM ?? o.gpsAltM;
  const r = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
  return {
    ambient_f: ambient_f == null ? null : r(ambient_f), ambient_from: w ? 'weather' as const : o.carAmbientF != null ? 'car' as const : null,
    humidity_pct: w?.humidityPct ?? null, dew_point_f: w ? r(w.dewC * 1.8 + 32) : null, precip: w ? precipFlag(w) : null,
    baro_mbar: baro_mbar == null ? null : r(baro_mbar), baro_from: o.phoneBaroHpa != null ? 'phone' as const : w ? 'weather' as const : o.carBaroKpa != null ? 'car' as const : null,
    elevation_ft: elevM == null ? null : Math.round(elevM * 3.28084),
    dry_air_kpa: baro_mbar != null && w ? r(dryAirKpa(baro_mbar, w.dewC), 2) : null,
    density_alt_ft: baro_mbar != null && ambient_f != null ? Math.round(densityAltitudeFt(baro_mbar / 10, (ambient_f - 32) / 1.8, w?.dewC ?? null)) : null,
  };
}

/** Road grade from GPS altitude over the last ~200 m of road (GPS height is too noisy over less). */
export class GradeMeter {
  private pts: { m: number; alt: number }[] = [];
  private m = 0; private last: { t: number } | null = null;
  feed(t: number, speedMph: number, alt: number | null): number | null {
    const dt = this.last ? (t - this.last.t) / 1000 : 0;
    this.last = { t };
    if (dt > 0 && dt < 2) this.m += speedMph * 0.44704 * dt; else if (dt >= 2) this.pts = [];
    if (alt == null) return null;
    const p = this.pts[this.pts.length - 1];
    if (!p || this.m - p.m >= 10) this.pts.push({ m: this.m, alt });
    while (this.pts.length > 2 && this.m - this.pts[1].m >= 200) this.pts.shift();
    const d = this.m - this.pts[0].m;
    if (d < 200) return null;
    const g = ((alt - this.pts[0].alt) / d) * 100;
    return Math.abs(g) > 20 ? null : g; // steeper than any road: a GPS height jump
  }
}
