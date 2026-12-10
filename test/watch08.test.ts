import { describe, expect, test } from '@jest/globals';
/** v0.8 watch: shifter vs wheel time travels watch → phone → trip debrief; the Kotlin side sends what the phone parses. */
import * as fs from 'fs';
import * as path from 'path';
import { dwellEvents, handTime, mergeDebrief } from '../src/ai/debriefMerger';
import { referenceDrive } from '../src/telemetry/simScript';

const W = path.join(__dirname, '../wear/app/src/main/java/com/jay/zlink/wear');

describe('shifter vs wheel time', () => {
  test('a dwell message becomes watch events, junk is ignored', () => {
    expect(dwellEvents(5, { shifter: 4000, wheel: 25000, other: 1000 })).toEqual([
      { t: 5, kind: 'dwellShifter', ms: 4000 }, { t: 5, kind: 'dwellWheel', ms: 25000 }, { t: 5, kind: 'dwellOther', ms: 1000 },
    ]);
    expect(dwellEvents(5, { shifter: -3, wheel: 'x', other: 0 })).toEqual([]);
  });
  test('totals and percentages; nothing under 30 s of data', () => {
    const ev = [...dwellEvents(1, { shifter: 6000, wheel: 24000 }), ...dwellEvents(2, { shifter: 3000, wheel: 6000, other: 1000 })].map((e) => ({ ...e, score: null }));
    expect(handTime(ev)).toEqual({ shifterSec: 9, wheelSec: 30, otherSec: 1, shifterPct: 23, wheelPct: 75 });
    expect(handTime(dwellEvents(1, { shifter: 1000, wheel: 2000 }).map((e) => ({ ...e, score: null })))).toBeNull();
  });
  test('lands in the unified debrief', () => {
    const S = referenceDrive().samples;
    const ev = dwellEvents(S[10].t, { shifter: 12000, wheel: 48000 }).map((e) => ({ ...e, score: null }));
    const m = mergeDebrief(S, { maxBoost: 100, runs: [] }, [], [], ev);
    expect(m.driverKinematics.handTime?.wheelPct).toBe(80);
  });
  test('the watch sends the fields the phone reads, on a path the phone handles', () => {
    const link = fs.readFileSync(path.join(W, 'PhoneLink.kt'), 'utf8');
    expect(link).toMatch(/"\/zlink\/habit".*put\("kind", "dwell"\).*put\("shifter".*put\("wheel".*put\("other"/);
    const svc = fs.readFileSync(path.join(W, 'WearBackgroundSessionService.kt'), 'utf8');
    expect(svc).toContain('put("dw"'); // solo file line, read by soloImport as dw: [shifter, wheel, other]
    expect(fs.readFileSync(path.join(__dirname, '../src/wear/soloImport.ts'), 'utf8')).toContain('x.dw');
  });
});
