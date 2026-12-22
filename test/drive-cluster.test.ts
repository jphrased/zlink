import { describe, expect, test } from '@jest/globals';
import { ARC, DRIVE_RPM_MAX, DRIVE_SEGMENTS, arcPath, drivePowerEffects, finiteReading, pointOnArc, rpmFraction, rpmRemaining, segmentFill, shiftLedCount, thermalFill } from '../src/ui/driveCluster';
import { migrateSaved } from '../src/telemetry/settings';

describe('Drive gauge physically honest geometry', () => {
  test('sweeps a 90 degree arc from zero to the true 6,800 rpm redline', () => {
    expect(DRIVE_RPM_MAX).toBe(6800);
    expect(pointOnArc(0).x).toBeCloseTo(ARC.x - ARC.radius);
    expect(pointOnArc(0).y).toBeCloseTo(ARC.y);
    expect(pointOnArc(1).x).toBeCloseTo(ARC.x);
    expect(pointOnArc(1).y).toBeCloseTo(ARC.y - ARC.radius);
    const mid = pointOnArc(rpmFraction(3780)), end = pointOnArc(rpmFraction(6600));
    expect(mid.x).toBeLessThan(end.x);
    expect(mid.y).toBeGreaterThan(end.y);
    expect(arcPath(0, 1)).toMatch(/^M .+ A 201 201 0 0 1 /);
  });
  test('partial segment never overstates rpm and missing values do not illuminate the gauge', () => {
    for (const rpm of [0, 100, 3780, 6600, 6800, 8000]) {
      const f = rpmFraction(rpm);
      let total = 0;
      for (let i = 0; i < DRIVE_SEGMENTS; i++) total += segmentFill(f, i, DRIVE_SEGMENTS);
      expect(total / DRIVE_SEGMENTS).toBeCloseTo(f);
    }
    for (const value of [null, undefined, NaN, Infinity]) {
      expect(finiteReading(value)).toBeNull();
      expect(rpmFraction(value)).toBe(0);
    }
    expect(rpmRemaining(3780, 6600)).toBe(2820);
    expect(rpmRemaining(null, 6600)).toBeNull();
    expect(rpmRemaining(6800, 6600)).toBe(0);
    expect(thermalFill(null, 130)).toBe(0);
    expect(thermalFill(80, 130)).toBeCloseTo(80 / 130);
    expect(thermalFill(140, 130)).toBe(1);
  });
  test('shift lamps follow real coach state and never light with missing RPM', () => {
    expect(shiftLedCount('off', 1, 3780)).toBe(0);
    expect(shiftLedCount('approach', .5, 5900)).toBe(5);
    expect(shiftLedCount('ready', 1, 6300)).toBe(10);
    expect(shiftLedCount('shift', 1, null)).toBe(0);
    expect(shiftLedCount('overRev', 1, NaN)).toBe(0);
  });
});

describe('bounded cosmetic effects', () => {
  const pull = { enabled: true, reduced: false, speedKmh: 75, rpm: 5100, throttle: 95, gLon: .35, stage: 'off' as const, warning: false };
  const off = { heat: 0, rattle: false };
  test('only genuine acceleration raises throttle energy and triggers the speed effect', () => {
    expect(drivePowerEffects(pull).heat).toBeGreaterThan(.7);
    expect(drivePowerEffects(pull).rattle).toBe(true);
    expect(drivePowerEffects({ ...pull, throttle: 75 }).rattle).toBe(false);
    expect(drivePowerEffects({ ...pull, throttle: 34 })).toEqual(off);
    expect(drivePowerEffects({ ...pull, speedKmh: 0 })).toEqual(off);
    expect(drivePowerEffects({ ...pull, gLon: -.6 })).toEqual(off);
  });
  test('reduced motion, opt-out, faults, warnings, stale signals and actual shift cues suppress effects', () => {
    for (const p of [{ enabled: false }, { reduced: true }, { warning: true }, { speedKmh: null }, { rpm: null }, { throttle: null }, { gLon: null }, { rpm: Infinity }, { stage: 'ready' as const }, { stage: 'shift' as const }, { stage: 'overRev' as const }]) {
      expect(drivePowerEffects({ ...pull, ...p })).toEqual(off);
    }
    expect(migrateSaved(null).driveEffects).toBe(true);
    expect(migrateSaved({ driveEffects: false }).driveEffects).toBe(false);
  });
});
