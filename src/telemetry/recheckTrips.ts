/**
 * Works out the numbers of already saved drives again after the rules behind them were corrected, once per drive, newest
 * first. Waits while connected to the car. Drives whose numbers changed go to Drive again so Studio shows the same.
 */
import { recheckTrip, tripsToRecheck, tripsWithImpossibleG } from '../db/trips';

/** The app is mostly opened in the car, where it connects within seconds: this used to give up then, until the next start. */
export const RECHECK_WAIT_MS = 30_000;
let busy = () => false;
export const setRecheckBusy = (f: () => boolean) => { busy = f; };
let running: Promise<number> | null = null;

/** Number of drives whose saved numbers changed. */
export function recheckTrips(): Promise<number> {
  running ??= (async () => {
    let changed = 0;
    for (const id of await tripsToRecheck()) {
      while (busy()) await new Promise((r) => setTimeout(r, RECHECK_WAIT_MS));
      if ((await recheckTrip(id).catch(() => 'skipped')) === 'changed') changed++;
      await new Promise((r) => setTimeout(r, 30)); // let the screens breathe between drives
    }
    return changed;
  })().catch(() => 0).finally(() => { running = null; });
  return running;
}

/** Corrects drives with an impossible peak G right away, before the Trips screen lists them. */
export async function fixImpossibleG(): Promise<void> {
  for (const id of await tripsWithImpossibleG().catch(() => [])) await recheckTrip(id).catch(() => undefined);
}
