/**
 * Which Bluetooth head unit is the Z? (pure, Jest-tested)
 *
 * "Start with the car" opens ZLink when the car's Bluetooth connects, but with no car picked it only knows the names
 * NISSAN and MY-CAR. On Dec 28 ZLink was opened by hand a mile into one drive, and a whole drive before the next one was
 * never recorded. The adapter only ever answers in the Z, so a head unit that is connected while it answers, on two
 * separate drives, is the Z's own.
 */
import type { HeadUnit } from './phoneNative';

export type CarSeen = { address: string; drives: number } | null;
export const DRIVES_TO_LEARN = 2;
/** A connection older than this is a leftover (the phone was restarted, say), not this drive. */
export const SEEN_MAX_MS = 6 * 3_600_000;

const connected = (h: HeadUnit | null | undefined, now: number): h is HeadUnit => !!h && h.goneAt === 0 && h.seenAt <= now && now - h.seenAt < SEEN_MAX_MS;

/** Once per recorded drive with the adapter: the new count, and the car to pick once it is certain. */
export function learnCar(seen: CarSeen, h: HeadUnit | null | undefined, now: number): { seen: CarSeen; pick: HeadUnit | null } {
  if (!connected(h, now)) return { seen, pick: null };
  const next = { address: h.address, drives: seen?.address === h.address ? seen.drives + 1 : 1 };
  return { seen: next, pick: next.drives >= DRIVES_TO_LEARN ? h : null };
}

/** For the drive log: did the car's Bluetooth reach ZLink at all, and when? (null = this build can't tell) */
export function headUnitText(h: HeadUnit | null | undefined, now: number): string | null {
  if (h === undefined) return null;
  if (h === null) return 'car Bluetooth: no head unit seen yet';
  if (!connected(h, now)) return 'car Bluetooth: not connected';
  return `car Bluetooth: ${h.name} connected ${Math.round((now - h.seenAt) / 60_000)} min before`;
}
