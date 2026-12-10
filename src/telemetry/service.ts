/**
 * Factory Service Planner for the 2025 Nissan Z (RZ34, 6MT, VR30DDTT).
 *
 * Normal / Severe intervals come from Nissan's own US maintenance-schedule site for the 2025 Z
 * (maintenance-schedules.nissanusa.com, read 2026-12-10). Where that page was ambiguous it says so.
 * The Track / tuned column is a ZLink advisory (tighter numbers for track days and tunes), never
 * shown as a Nissan figure. Pure logic: the Garage screen and the tests share it.
 */
export type Schedule = 'normal' | 'severe' | 'track';
export type ServiceAction = 'replace' | 'inspect';
export type Interval = { mi: number | null; mo: number | null; action: ServiceAction } | null;
export type ServiceItem = {
  id: string; label: string;
  normal: Interval; severe: Interval; track: Interval;
  note?: string;
  /** false = the Nissan figure could not be confirmed cleanly; shown with a "confirm with dealer" tag */
  verified: boolean;
  /** only for setups where it applies */
  when?: (c: { staggered: boolean }) => boolean;
};

const I = (mi: number | null, mo: number | null, action: ServiceAction = 'replace'): Interval => ({ mi, mo, action });

export const SERVICE_ITEMS: ServiceItem[] = [
  { id: 'oil', label: 'Engine oil & filter (VR30DDTT)', verified: true,
    normal: I(10000, 12), severe: I(10000, 12), track: I(5000, 6),
    note: 'Nissan lists the same 10,000 mi / 12 months for both conditions. Track/tuned uses 5,000 mi / 6 months (ZLink advisory). Sync the dash Oil Control System % below.' },
  { id: 'brakeFluid', label: 'Brake fluid', verified: true,
    normal: I(20000, 24), severe: I(10000, 12), track: I(10000, 12),
    note: 'Track days: many owners flush before each season with high-temp fluid (advisory).' },
  { id: 'airFilters', label: 'Engine air filters (2)', verified: true,
    normal: I(30000, 36), severe: I(30000, 36), track: I(15000, 12),
    note: 'With an aftermarket intake, use the filter maker\'s cleaning interval instead (set a custom interval).' },
  { id: 'cabin', label: 'In-cabin microfilter', verified: true, normal: I(15000, 18), severe: I(15000, 18), track: I(15000, 18) },
  { id: 'mtOil', label: '6MT transmission oil', verified: true,
    normal: I(10000, 12, 'inspect'), severe: I(10000, 12, 'inspect'), track: I(30000, 24),
    note: 'Nissan schedules an inspection only. Replace at 30,000 mi / 24 months on track (ZLink advisory).' },
  { id: 'lsdOil', label: 'Rear differential (LSD) oil', verified: false,
    normal: I(10000, 12, 'inspect'), severe: I(20000, 24), track: I(20000, 24),
    note: 'Nissan\'s page lists "replace 20,000 mi / 24 months" and "inspect 10,000 mi / 12 months" for Performance and NISMO but its table layout is unclear about which goes with which condition. Confirm with your dealer.' },
  { id: 'plugs', label: 'Spark plugs', verified: true, normal: I(105000, 126), severe: I(105000, 126), track: I(30000, null),
    note: '30,000 mi for tuned / track cars is a ZLink advisory, common with higher boost.' },
  { id: 'rotation', label: 'Tire rotation', verified: false, normal: I(5000, null), severe: I(5000, null), track: I(5000, null),
    note: 'Only for same-size tires front and rear (ZLink advisory).', when: (c) => !c.staggered },
];

export type ServiceEntry = { id?: number; at: number; odoMi: number | null; item: string; action: string; value?: number | null; oilSpec?: string | null; oilUsed?: string | null; notes?: string | null };
export type DueStatus = 'ok' | 'soon' | 'due' | 'norecord';
export type DueInfo = {
  item: ServiceItem; interval: NonNullable<Interval>;
  last: ServiceEntry | null;
  dueMi: number | null; dueAt: number | null;
  miLeft: number | null; daysLeft: number | null;
  status: DueStatus;
};

const MONTH_MS = 30.44 * 86400000;

/** Odometer now: the latest reading you typed, plus real (non-demo) trip miles since. */
export function estimateOdo(entries: ServiceEntry[], trips: { startedAt: number; distanceKm: number; source?: string }[]): { mi: number; at: number } | null {
  const odo = entries.filter((e) => e.odoMi != null).sort((a, b) => b.at - a.at)[0];
  if (!odo) return null;
  const since = trips.filter((t) => t.startedAt > odo.at && t.source !== 'sim').reduce((a, t) => a + t.distanceKm * 0.621371, 0);
  return { mi: Math.round(odo.odoMi! + since), at: odo.at };
}

export function dueList(entries: ServiceEntry[], schedule: Schedule, odoNow: number | null, now: number, opts: { staggered: boolean; custom?: Record<string, { mi: number | null; mo: number | null }> } = { staggered: true }): DueInfo[] {
  const out: DueInfo[] = [];
  for (const item of SERVICE_ITEMS) {
    if (item.when && !item.when({ staggered: opts.staggered })) continue;
    const base = item[schedule];
    if (!base) continue;
    const c = opts.custom?.[item.id];
    const interval = c ? { ...base, mi: c.mi, mo: c.mo } : base;
    // an inspection item is reset by an inspection or a replacement; a replace item only by a replacement
    const last = entries.filter((e) => e.item === item.id && (e.action === 'replace' || (interval.action === 'inspect' && e.action === 'inspect'))).sort((a, b) => b.at - a.at)[0] ?? null;
    const dueMi = last?.odoMi != null && interval.mi != null ? last.odoMi + interval.mi : null;
    const dueAt = last && interval.mo != null ? last.at + interval.mo * MONTH_MS : null;
    const miLeft = dueMi != null && odoNow != null ? dueMi - odoNow : null;
    const daysLeft = dueAt != null ? Math.round((dueAt - now) / 86400000) : null;
    let status: DueStatus = 'ok';
    if (!last) status = 'norecord';
    else if ((miLeft != null && miLeft <= 0) || (daysLeft != null && daysLeft <= 0)) status = 'due';
    else if ((miLeft != null && interval.mi != null && miLeft <= Math.max(500, interval.mi * 0.1)) || (daysLeft != null && daysLeft <= 30)) status = 'soon';
    out.push({ item, interval, last, dueMi, dueAt, miLeft, daysLeft, status });
  }
  const rank: Record<DueStatus, number> = { due: 0, soon: 1, norecord: 2, ok: 3 };
  return out.sort((a, b) => rank[a.status] - rank[b.status]);
}

/** OEM oil per the 2025 Z lookups (0W-20, API SP, synthetic). Confirm against the oil filler cap / manual. */
export const OEM_OIL = '0W-20 API SP (full synthetic)';
/** Fluid lookups. Only the oil and LSD grades are from published lookups; the 6MT oil spec isn't published there. */
export const FLUIDS = [
  { id: 'oil', label: 'Engine oil', spec: OEM_OIL, cap: '5.6 qt with filter', verified: false },
  { id: 'mtOil', label: '6MT transmission oil', spec: 'Nissan genuine manual transmission fluid (grade not confirmed by ZLink, check the manual)', cap: null, verified: false },
  { id: 'lsdOil', label: 'Rear differential (LSD)', spec: 'GL-5 80W-90 for limited-slip', cap: '3.3 pt', verified: false },
] as const;

// ---- fuel ----
export type Fuel = { aki: number; ethanolPct: number };
export const FUEL_CHOICES: { label: string; fuel: Fuel }[] = [
  { label: '93 AKI', fuel: { aki: 93, ethanolPct: 10 } },
  { label: '91 AKI', fuel: { aki: 91, ethanolPct: 10 } },
  { label: '94+ AKI', fuel: { aki: 94, ethanolPct: 10 } },
  { label: 'E30', fuel: { aki: 94, ethanolPct: 30 } },
  { label: 'E85', fuel: { aki: 100, ethanolPct: 85 } },
];
/** Stock Z: premium pump gas. E30 / E85 is above the ethanol Nissan specifies for a stock car. */
export const beyondStockFuel = (f: Fuel) => f.ethanolPct > 15;
export const fuelLabel = (f: Fuel) => (f.ethanolPct >= 25 ? `E${Math.round(f.ethanolPct)}` : `${f.aki} AKI${f.ethanolPct ? ` · E${Math.round(f.ethanolPct)}` : ''}`);
