import { describe, expect, it } from '@jest/globals';
import { headUnitText, learnCar, SEEN_MAX_MS } from '../src/telemetry/carLearn';
import { missedStart } from '../src/telemetry/sessionGuard';

const T = 1_798_484_191_000, MIN = 60_000;
const car = { name: 'MY Z', address: 'AA', seenAt: T - 5 * MIN, goneAt: 0 };

describe('driving that was not recorded (odometer readings of Dec 27-28)', () => {
  it('idling in the driveway is not a missing start', () => {
    expect(missedStart(320, 15, 17405.0, 17405.0)).toContain('No driving is missing'); // Dec 27, 4:01 PM
    expect(missedStart(225, 15, 17419.5, 17419.5)).toContain('No driving is missing'); // Dec 27, 5:43 PM
  });
  it('driving before or between recordings is named in miles', () => {
    expect(missedStart(302, 15, 17448.5, 17446.8)).toBe('1.1 mi were driven since the last recording without ZLink recording them (the engine had already run 5 min)');
    expect(missedStart(57, 15, 17475.8, 17467.8)).toBe('5.0 mi were driven since the last recording without ZLink recording them');
  });
  it('says nothing when all is well, and falls back without an odometer', () => {
    expect(missedStart(47, 15, 17372.8, 17372.7)).toBeNull();
    expect(missedStart(645, 15)).toContain('start of this drive is missing');
    expect(missedStart(645, 15, 100, 17000)).toContain('start of this drive is missing'); // another car
  });
});

describe('learning which Bluetooth is the car', () => {
  it('needs two drives with the same head unit connected', () => {
    const a = learnCar(null, car, T);
    expect(a).toEqual({ seen: { address: 'AA', drives: 1 }, pick: null });
    expect(learnCar(a.seen, car, T).pick).toBe(car);
  });
  it('starts over for another head unit and ignores one that left or is a leftover', () => {
    const seen = { address: 'BB', drives: 1 };
    expect(learnCar(seen, car, T)).toEqual({ seen: { address: 'AA', drives: 1 }, pick: null });
    for (const h of [null, undefined, { ...car, goneAt: T - MIN }, { ...car, seenAt: T - SEEN_MAX_MS - 1 }]) expect(learnCar(seen, h, T)).toEqual({ seen, pick: null });
  });
  it('the drive log says whether the car reached ZLink', () => {
    expect(headUnitText(car, T)).toBe('car Bluetooth: MY Z connected 5 min before');
    expect(headUnitText(null, T)).toBe('car Bluetooth: no head unit seen yet');
    expect(headUnitText({ ...car, goneAt: T }, T)).toBe('car Bluetooth: not connected');
    expect(headUnitText(undefined, T)).toBeNull();
  });
});
