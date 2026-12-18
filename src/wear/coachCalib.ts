/**
 * Coach → "Calibrate watch": the phone sends /zlink/calibrate, the watch opens Calibrate Shifter, and the saved
 * profile comes back as /zlink/gate_profile (stored in settings().gateProfile). Pure, tested in test/dec17.test.ts.
 */
export type CalibPhase = 'sending' | 'waiting' | 'done' | 'failed' | 'blocked';
/** How long the phone waits for the watch to save a calibration before saying so. */
export const CALIB_WAIT_MS = 10 * 60_000;

/** profile.at is stamped by the watch clock, which can be seconds off the phone: allow a minute of slack. */
export function calibStatus(sentAt: number, profile: { at: number; gates: Record<string, unknown> } | null, now: number): { phase: CalibPhase; msg: string } | null {
  if (profile && profile.at >= sentAt - 60_000 && Object.keys(profile.gates ?? {}).length) {
    const n = Object.keys(profile.gates).length;
    return { phase: 'done', msg: `Saved ${n} position${n === 1 ? '' : 's'} from your watch. Wrist shift checks are on for the next drive.` };
  }
  if (now - sentAt > CALIB_WAIT_MS) return { phase: 'failed', msg: 'No calibration came back from the watch. Open ZLink on the watch and try again.' };
  return null;
}
