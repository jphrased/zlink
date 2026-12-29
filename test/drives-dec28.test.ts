/** Faults in the five drives of Dec 27-28: trips left unfinished, temperatures starved in Coach, a 50° "timing drop". */
import { expect, test } from '@jest/globals';
import { readFileSync } from 'fs';
import { appendBiometrics, appendSamples, createTrip, finishTrip, getBiometrics, getSamples, saveHabits } from '../src/db/trips';
import { PIDS } from '../src/obd/pids';
import { PriorityPlan, tiers } from '../src/obd/priority';
import { KnockGuard } from '../src/telemetry/derived';
import type { Sample } from '../src/telemetry/types';

const mk = (t: number, o: Partial<Sample> = {}): Sample => ({ t, lat: null, lon: null, alt: null, heading: null, speed: 50, rpm: 2200, throttle: 60, boost: 20, gear: 3, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: {}, ...o });

test('ending a drive: heart rate, habits and the last samples are written one after another, all of them', async () => {
  const id = await createTrip(1000, 'daily');
  const cell = { key: '2:3:0', gear: 2, thr: 3, grade: 0, n: 1, mean: 2900, m2: 0, updatedAt: 1 };
  await Promise.all([
    appendBiometrics(id, [{ t: 1100, hr: 80 }, { t: 1200, hr: 81 }]),
    saveHabits([cell] as unknown as Parameters<typeof saveHabits>[0], 1),
    appendSamples(id, Array.from({ length: 40 }, (_, i) => mk(1000 + i * 100)), 1),
  ]);
  expect(await getBiometrics(id)).toHaveLength(2);
  expect(await getSamples(id)).toHaveLength(40);
  expect(await finishTrip(id, 5000, 'daily', 'obd')).not.toBeNull();
});

test('inside a write transaction nothing goes through the outer connection: it would wait for itself', () => {
  const src = readFileSync('src/db/trips.ts', 'utf8');
  const blocks = src.match(/await writeTxn\(d, async txn => \{[\s\S]*?\n  \}\);/g) ?? [];
  expect(blocks).toHaveLength(5);
  for (const b of blocks) expect(b).not.toMatch(/\bd\.\w+Async/);
});

test('a failed write does not block the next one', async () => {
  const id = await createTrip(1000, 'daily');
  await expect(appendBiometrics(id, [{ t: 1, hr: null as unknown as number }])).rejects.toThrow();
  await appendBiometrics(id, [{ t: 2, hr: 70 }]);
  expect(await getBiometrics(id)).toEqual([{ t: 2, hr: 70 }]);
});

test.each([50, 90, 175, 250])('Coach at one round every %i ms: coolant and oil keep coming', (ms) => {
  const zed = PIDS.filter((p) => !['iat', 'cact', 'compOut'].includes(p.key)), plan = new PriorityPlan(tiers(zed), 6);
  const last: Record<string, number> = { coolant: 1e6, oil: 1e6 }; let longest = 0, speed = 0;
  for (let t = 1e6; t < 1e6 + 60_000; t += ms) for (const p of plan.next(t) ?? []) {
    if (p.key in last) { longest = Math.max(longest, t - last[p.key]); last[p.key] = t; }
    if (p.key === 'speed') speed++;
  }
  expect(longest).toBeGreaterThan(0);
  expect(longest).toBeLessThan(14_000);
  expect(speed).toBeGreaterThan((60_000 / Math.max(ms, 100)) * 0.25);
});

test('timing that is 50° lower is another way of running, not a timing drop; 4° still shows', () => {
  const run = (to: number) => {
    const k = new KnockGuard(); let max = 0;
    for (let i = 0; i < 60; i++) k.feed(mk(i * 100, { v: { timing: 54, load: 60 } }));
    for (let i = 60; i < 90; i++) max = Math.max(max, k.feed(mk(i * 100, { v: { timing: to, load: 60 } })));
    return max;
  };
  expect(run(3.5)).toBeLessThan(2);
  expect(run(50)).toBeGreaterThan(3);
});
