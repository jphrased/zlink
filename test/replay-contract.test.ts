import { expect, test } from '@jest/globals';
import { PlaybackClock as MobileClock, cursorAt } from '../src/replay/playback';
import { indexAt, inGap } from '../desktop/src/playback';
import { recordingGaps } from '../packages/telemetry-core/src/cockpit/replayModel';
import type { Sample } from '../packages/telemetry-core/src/types';

test('phone and Studio agree on cursor and missing-data classification', () => {
  const t = [1000, 1200, 2700, 5100, 5300];
  const samples = t.map(t => ({ t }));
  const phone = new MobileClock(samples);
  for (const [ms, idx, gap] of [[-10, 0, false], [200, 1, false], [1000, 1, false], [1800, 2, false], [2300, 2, true], [4100, 3, false]] as const) {
    phone.seekMs(ms);
    expect(cursorAt(samples, ms)).toBe(idx);
    expect(indexAt(t, t[0], ms)).toBe(idx);
    expect(phone.snap().inGap).toBe(gap);
    expect(inGap(t, t[0], ms)).toBe(gap);
  }
  expect(recordingGaps(samples as Sample[])).toEqual([[2700, 5100]]);
});
