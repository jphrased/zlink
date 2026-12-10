/**
 * Drag pre-flight banner and the factory launch control status.
 *  - Oil at least 175 °F (warm) · steering centered (needs the 'steer' Mode 22 slot) · road slope within ±1 %.
 * The ZLink Launch Timer (phone/watch) is ZLink's own stopwatch. Factory 6MT Launch Control is the car's
 * feature: ZLink reports it only from a mapped 'launchCtl' code and never infers it (and never from
 * 9AT launch conditions).
 */
export const PREFLIGHT_OIL_C = ((175 - 32) * 5) / 9; // 79.4
export type Check = { id: 'oil' | 'steer' | 'slope'; label: string; state: 'ok' | 'fail' | 'unknown'; detail: string };

export function dragPreflight(i: { oilC: number | null; steerDeg: number | null; slopePct: number | null }, fmtTemp: (c: number) => string): { ready: boolean; checks: Check[] } {
  const checks: Check[] = [
    i.oilC == null ? { id: 'oil', label: 'Oil warm', state: 'unknown', detail: 'no oil temp reading' }
      : { id: 'oil', label: 'Oil warm', state: i.oilC >= PREFLIGHT_OIL_C ? 'ok' : 'fail', detail: `${fmtTemp(i.oilC)} (needs ${fmtTemp(PREFLIGHT_OIL_C)})` },
    i.steerDeg == null ? { id: 'steer', label: 'Wheel straight', state: 'unknown', detail: 'steering angle code not mapped' }
      : { id: 'steer', label: 'Wheel straight', state: Math.abs(i.steerDeg) <= 5 ? 'ok' : 'fail', detail: `${i.steerDeg.toFixed(0)}°` },
    i.slopePct == null ? { id: 'slope', label: 'Flat road', state: 'unknown', detail: 'slope not known yet' }
      : { id: 'slope', label: 'Flat road', state: Math.abs(i.slopePct) <= 1 ? 'ok' : 'fail', detail: `${i.slopePct > 0 ? '+' : ''}${i.slopePct.toFixed(1)}% (±1% max)` },
  ];
  return { ready: checks.every((c) => c.state !== 'fail') && checks.some((c) => c.state === 'ok'), checks };
}

export type LaunchControlStatus = 'active' | 'off' | 'unknown' | 'n/a';
export function factoryLaunchControl(transmission: 'MT' | 'AT', code: number | undefined | null): LaunchControlStatus {
  if (transmission !== 'MT') return 'n/a';
  if (code == null) return 'unknown';
  return code >= 0.5 ? 'active' : 'off';
}
