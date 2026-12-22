import { describe, expect, test } from '@jest/globals';
import { EMISSION, emissionCore } from "../src/ui/driveEmission";
import { THROTTLE_SEGMENTS, throttleLead, throttleSegment } from "../src/ui/driveThrottle";
import { ARC, DRIVE_RPM_MAX, DRIVE_SEGMENTS, arcPath, drivePowerEffects, finiteReading, gBallPoint, pointOnArc, rpmFraction, rpmRemaining, segmentFill, shiftLedCount, shiftPodGeometry, SHIFT_POD, rpmReadoutGlyphs, measuredDriveBoost, boostMeter, thermalFill, throttleHeatColor, tachZone } from '../src/ui/driveCluster';

describe('Drive gauge physically honest geometry', () => {
  test('sweeps a 90 degree elliptical arc from zero to the true 6,800 rpm redline', () => {
    expect(DRIVE_RPM_MAX).toBe(6800);
    expect(pointOnArc(0).x).toBeCloseTo(ARC.x - ARC.radius);
    expect(pointOnArc(0).y).toBeCloseTo(ARC.y);
    expect(pointOnArc(1).x).toBeCloseTo(ARC.x);
    expect(pointOnArc(1).y).toBeCloseTo(ARC.y - ARC.radius * ARC.aspect);
    const mid = pointOnArc(rpmFraction(3780)), end = pointOnArc(rpmFraction(6600));
    expect(mid.x).toBeLessThan(end.x);
    expect(mid.y).toBeGreaterThan(end.y);
    expect(arcPath(0, 1)).toMatch(/^M .+ A 196\.000 166\.600 0 0 1 /);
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
  });
});

test('G reticle represents measured axes and clamps the radius without distorting direction', () => {
  expect(gBallPoint(null, 0)).toBeNull();
  expect(gBallPoint(0, null)).toBeNull();
  expect(gBallPoint(0, 0)).toEqual({ x: 0, y: -0 });
  expect(gBallPoint(.3, .4)!.x).toBeCloseTo(5.4);
  expect(gBallPoint(.3, .4)!.y).toBeCloseTo(-7.2);
  const p = gBallPoint(3, 4)!;
  expect(Math.hypot(p.x, p.y)).toBeCloseTo(18);
  expect(p.x / -p.y).toBeCloseTo(3/4);
});

test('WOT visual threshold, heat ramp and lift-off are deterministic', () => {
  const pull = {enabled:true,reduced:false,speedKmh:75,rpm:4200,throttle:100,gLon:.3,stage:'approach' as const,warning:false};
  expect(drivePowerEffects({...pull, throttle:69})).toEqual({heat:0,rattle:false});
  expect(drivePowerEffects({...pull, throttle:70}).heat).toBeGreaterThan(0);
  expect(drivePowerEffects(pull).heat).toBe(1);
  expect(drivePowerEffects({...pull, stage:'ready'}).heat).toBe(0);
  expect(drivePowerEffects({...pull, reduced:true}).heat).toBe(0);
  expect(throttleHeatColor(0)).toBe('#43daf6');
  expect(throttleHeatColor(1)).toBe('#ffe7bc');
});

test('throttle light stays on the actual partial segment, never lights a zero reading', () => {
  expect(throttleLead(0)).toBeNull();
  expect(throttleLead(1)).toBe(183);
  expect(throttleLead(1 / THROTTLE_SEGMENTS)).toBe(23);
  expect(throttleLead(.34)).toBeCloseTo(71.24);
  expect(throttleSegment(0,.5)).toBe('M15 13 H19 L13.5 26 H9.5 Z');
});

test('emission is a bounded three-pass palette, and tach color remains tied to the real scale', () => {
  expect(tachZone(0)).toBe('#2d8bd1');
  expect(tachZone(1)).toBe('#fa3f5d');
  expect(emissionCore('#000000',1)).toBe('#ffffff');
  for (const effect of Object.values(EMISSION)) {
    expect(effect.wide).toBeGreaterThan(effect.tight);
    expect(effect.outerAlpha).toBeLessThan(effect.midAlpha);
    expect(effect.midAlpha).toBeLessThanOrEqual(1);
  }
});

test('RPM characters follow the inner ellipse with fixed trailing digit and unit slots', () => {
  const a = rpmReadoutGlyphs(5400), b = rpmReadoutGlyphs(999);
  expect(a.map(g => g.char).join('')).toBe('5,400RPM');
  expect(b.map(g => g.char).join('')).toBe('999RPM');
  expect(a.slice(-6).map(g => [g.x,g.y])).toEqual(b.map(g => [g.x,g.y]));
  expect(rpmReadoutGlyphs(null).map(g=>g.char).join('')).toBe('--RPM');
  for (const g of a) {
    expect(Math.hypot(g.x - ARC.x, (g.y - ARC.y) / ARC.aspect)).toBeCloseTo(145);
    expect(g.angle).toBeGreaterThan(-90);
    expect(g.angle).toBeLessThan(0);
  }
  expect(a[0].angle).toBeLessThan(a[a.length-1].angle);
});

test('shift pod bezel and ten recessed lenses share the tach ellipse', () => {
  const pod = shiftPodGeometry();
  expect(pod.centers).toHaveLength(10);
  expect(pod.housing).toContain(arcPath(SHIFT_POD.from, SHIFT_POD.to, SHIFT_POD.outer));
  for (const p of pod.centers) {
    expect(Math.hypot(p.x-ARC.x,(p.y-ARC.y)/ARC.aspect)).toBeCloseTo(SHIFT_POD.lens);
    expect(p.y).toBeGreaterThan(10);
  }
  expect(DRIVE_RPM_MAX).toBe(6800);
});

test('boost requires both pressure sensors, preserves vacuum, and never lights missing data', () => {
  expect(measuredDriveBoost(206,101,4000)).toBe(105);
  expect(measuredDriveBoost(87,101,1000)).toBe(-14);
  expect(measuredDriveBoost(null,101,0)).toBeNull();
  expect(measuredDriveBoost(101,undefined,null)).toBeNull();
  expect(measuredDriveBoost(101,101,30001)).toBeNull();
  expect(measuredDriveBoost(101,101,null)).toBeNull();
  expect(measuredDriveBoost(101,0,0)).toBeNull();
  expect(boostMeter(null)).toMatchObject({fill:0,available:false});
  expect(boostMeter(-14)).toMatchObject({fill:0,available:true,color:'#43daf6'});
  expect(boostMeter(120)).toMatchObject({fill:1,color:'#ffb94b'});
  expect(boostMeter(200).fill).toBe(1);
});
