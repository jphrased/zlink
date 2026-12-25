/**
 * Parked adapter check and battery drain guard.
 * Nissan's owner's manual cautions against leaving aftermarket OBD-II plug-in devices in the port
 * (they can interfere with vehicle systems). A powered adapter left plugged in also draws a little
 * current with the car off. ZLink reads the port voltage with ATRV (the adapter measures it itself,
 * so it works with the engine off) before live polling starts.
 * Engine running: Nissan's 2025 owner's manual calls 11 to 15 V normal, and the Z lowers its charging on purpose (a real start
 * read 13.0 V). 12.1 V resting is roughly a half-charged lead-acid battery; that line is a ZLink caution, not a Nissan figure.
 */
export const PARKED_LOW_V = 12.1;
export const RUNNING_V = { min: 11, max: 15 } as const;

export type ParkedCheck = { at: number; volts: number | null; engineOn: boolean; verdict: 'ok' | 'low' | 'high' | 'unknown'; text: string };

export function parkedVerdict(volts: number | null, rpm: number | null, at = Date.now()): ParkedCheck {
  const engineOn = (rpm ?? 0) > 300;
  if (volts == null) return { at, volts, engineOn, verdict: 'unknown', text: 'The adapter did not report battery voltage.' };
  const v = volts.toFixed(1);
  if (engineOn && volts < RUNNING_V.min) return { at, volts, engineOn, verdict: 'low', text: `Engine running but only ${v} V, under Nissan's normal 11 to 15 V: the alternator may not be charging.` };
  if (engineOn && volts > RUNNING_V.max) return { at, volts, engineOn, verdict: 'high', text: `Engine running at ${v} V, over Nissan's normal 11 to 15 V: the alternator may be overcharging.` };
  if (engineOn) return { at, volts, engineOn, verdict: 'ok', text: `${v} V with the engine running, in Nissan's normal range.` };
  if (volts < PARKED_LOW_V) return { at, volts, engineOn, verdict: 'low', text: `Battery at ${volts.toFixed(1)} V with the engine off (below ${PARKED_LOW_V} V). Unplug the adapter when parked for days, or use one with a sleep mode.` };
  return { at, volts, engineOn, verdict: 'ok', text: `Battery at ${volts.toFixed(1)} V with the engine off.` };
}

/** Adapter tip shown in Garage. */
export const ADAPTER_SLEEP_TIP = 'OBDLink MX+ and CX sleep by themselves when the car is off (a few mA). Cheaper ELM327 clones often never sleep and can flatten the battery over a week or two: unplug those when you park.';
export const NISSAN_OBD_CAUTION = 'Nissan\'s owner\'s manual says plug-in OBD-II devices used while driving may interfere with or damage vehicle systems, and Nissan doesn\'t endorse ones it hasn\'t approved. ZLink only reads data, but the adapter is your choice and your risk. Keep it clear of your knees and the pedals.';
