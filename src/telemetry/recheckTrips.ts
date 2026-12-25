/**
 * Works out the numbers of already saved drives again after the rules behind them were corrected, once per drive, newest
 * first. Pauses while connected to the car. Drives whose numbers changed go to Drive again so Studio shows the same.
 */
import { recheckTrip, tripsToRecheck } from '../db/trips';

let busy = () => false;
export const setRecheckBusy = (f: () => boolean) => { busy = f; };
let running: Promise<number> | null = null;

/** Number of drives whose saved numbers changed. */
export function recheckTrips(): Promise<number> {
  running ??= (async () => {
    let changed = 0;
    for (const id of await tripsToRecheck()) {
      if (busy()) break;
      if ((await recheckTrip(id).catch(() => 'skipped')) === 'changed') changed++;
      await new Promise((r) => setTimeout(r, 30)); // let the screens breathe between drives
    }
    return changed;
  })().catch(() => 0).finally(() => { running = null; });
  return running;
}
