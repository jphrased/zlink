/**
 * Parked adapter check and battery drain guard.
 * Nissan's owner's manual cautions against leaving aftermarket OBD-II plug-in devices in the port
 * (they can interfere with vehicle systems). A powered adapter left plugged in also draws a little
 * current with the car off. ZLink reads the port voltage with ATRV (the adapter measures it itself,
 * so it works with the engine off) before live polling starts.
 * 12.1 V resting is roughly a half-charged lead-acid battery; that line is a ZLink caution, not a Nissan figure.
 */
export const PARKED_LOW_V = 12.1;

export type ParkedCheck = { at: number; volts: number | null; engineOn: boolean; verdict: 'ok' | 'low' | 'unknown'; text: string };

export function parkedVerdict(volts: number | null, rpm: number | null, at = Date.now()): ParkedCheck {
  const engineOn = (rpm ?? 0) > 300;
  if (volts == null) return { at, volts, engineOn, verdict: 'unknown', text: 'The adapter did not report battery voltage.' };
  if (engineOn) return { at, volts, engineOn, verdict: volts >= 13.2 ? 'ok' : 'low', text: volts >= 13.2 ? `Charging at ${volts.toFixed(1)} V.` : `Engine running but only ${volts.toFixed(1)} V: the alternator may not be charging.` };
  if (volts < PARKED_LOW_V) return { at, volts, engineOn, verdict: 'low', text: `Battery at ${volts.toFixed(1)} V with the engine off (below ${PARKED_LOW_V} V). Unplug the adapter when parked for days, or use one with a sleep mode.` };
  return { at, volts, engineOn, verdict: 'ok', text: `Battery at ${volts.toFixed(1)} V with the engine off.` };
}

/** Adapter tip shown in Garage. */
export const ADAPTER_SLEEP_TIP = 'OBDLink MX+ and CX sleep by themselves when the car is off (a few mA). Cheaper ELM327 clones often never sleep and can flatten the battery over a week or two: unplug those when you park.';
export const NISSAN_OBD_CAUTION = 'Nissan\'s owner\'s manual says plug-in OBD-II devices used while driving may interfere with or damage vehicle systems, and Nissan doesn\'t endorse ones it hasn\'t approved. ZLink only reads data, but the adapter is your choice and your risk. Keep it clear of your knees and the pedals.';
