/** Recorded samples, never interpolated. Shared by mobile and Studio regardless of playback scheduling. */
export const RECORDING_GAP_MS = 2000;
export const REPLAY_SAMPLE_GRACE_MS = 250;

export function sampleIndexAt(count: number, timeAt: (i: number) => number, absoluteMs: number): number {
  if (!count || absoluteMs <= timeAt(0)) return 0;
  if (absoluteMs >= timeAt(count - 1)) return count - 1;
  let lo = 0, hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (timeAt(mid) <= absoluteMs) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function isRecordingIntervalGap(fromMs: number, toMs: number, gapMs = RECORDING_GAP_MS): boolean {
  return toMs - fromMs > gapMs;
}

/** Within a real recording hole, allow one normal sample interval before reporting missing data. */
export function inRecordingGap(fromMs: number, toMs: number, absoluteMs: number, gapMs = RECORDING_GAP_MS): boolean {
  return isRecordingIntervalGap(fromMs, toMs, gapMs) && absoluteMs - fromMs > Math.min(REPLAY_SAMPLE_GRACE_MS, gapMs / 2) && absoluteMs < toMs;
}
