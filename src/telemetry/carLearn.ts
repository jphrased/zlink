/**
 * Which Bluetooth head unit is the Z? (pure, Jest-tested)
 *
 * "Start with the car" opens ZLink when the car's Bluetooth connects, but with no car picked it only knows the names
 * NISSAN and MY-CAR. On Dec 28 ZLink was opened by hand a mile into one drive, and a whole drive before the next one was
 * never recorded. The adapter only ever answers in the Z, so the head unit that is connected while it answers
 * is the Z's own. Only car kits count (CarLink.noteHeadUnit), not headphones.
 */
import type { HeadUnit } from './phoneNative';

/** A connection older than this is a leftover (the phone was restarted, say), not this drive. */
export const SEEN_MAX_MS = 6 * 3_600_000;

const connected = (h: HeadUnit | null | undefined, now: number): h is HeadUnit => !!h && h.goneAt === 0 && h.seenAt <= now && now - h.seenAt < SEEN_MAX_MS;

/** Asked when a drive starts with the adapter answering: the car to pick, or null. */
export const learnCar = (h: HeadUnit | null | undefined, now: number): HeadUnit | null => (connected(h, now) ? h : null);

/** For the drive log: did the car's Bluetooth reach ZLink at all, and when? (null = this build can't tell) */
export function headUnitText(h: HeadUnit | null | undefined, now: number): string | null {
  if (h === undefined) return null;
  if (h === null) return 'car Bluetooth: no head unit seen yet';
  if (!connected(h, now)) return 'car Bluetooth: not connected';
  return `car Bluetooth: ${h.name} connected ${Math.round((now - h.seenAt) / 60_000)} min before`;
}
