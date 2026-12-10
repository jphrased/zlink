/**
 * Which hardware is in play right now. The phone decides among the first four; the watch
 * reports the last two itself (it only gets there when it can't reach the phone).
 */
export type Topology = 'FULL_TRIO' | 'PHONE_OBD' | 'PHONE_WATCH_FUSION' | 'PHONE_STANDALONE' | 'WATCH_STANDALONE' | 'WATCH_DIRECT_OBD';

export const TOPOLOGY_LABEL: Record<Topology, string> = {
  FULL_TRIO: 'Phone + watch + OBD-II',
  PHONE_OBD: 'Phone + OBD-II',
  PHONE_WATCH_FUSION: 'Phone + watch (no OBD-II)',
  PHONE_STANDALONE: 'Phone only',
  WATCH_STANDALONE: 'Watch solo',
  WATCH_DIRECT_OBD: 'Watch + BLE OBD-II',
};

/** obd: a real adapter (or the simulator) is streaming; watch: the watch app was heard in the last 30 s. */
export function phoneTopology(obd: boolean, watch: boolean): Topology {
  if (obd && watch) return 'FULL_TRIO';
  if (obd) return 'PHONE_OBD';
  if (watch) return 'PHONE_WATCH_FUSION';
  return 'PHONE_STANDALONE';
}
