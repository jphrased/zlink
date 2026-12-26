/**
 * Eyes-up cues: phone haptics, short spoken words over phone / car Bluetooth audio,
 * and wrist haptics on the watch. One dispatcher so the three never talk over each other.
 *
 * Priority: critical (knock, oil pressure) > heat soak > shift > rev-match.
 * A cue only fires on the rising edge, and each kind has a cooldown.
 */
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { settings } from './settings';
import { watchCue } from '../wear/watchBridge';

export type CueKind = 'shift' | 'shiftDaily' | 'shiftSport' | 'shiftRace' | 'revMatch' | 'revMatchHit' | 'heatSoak' | 'knock' | 'oilPressure' | 'overheat' | 'lowVoltage' | 'reconnect';

const PRIORITY: Record<CueKind, number> = { oilPressure: 5, overheat: 5, lowVoltage: 5, knock: 5, heatSoak: 3, reconnect: 2, shift: 2, shiftDaily: 2, shiftSport: 2, shiftRace: 4, revMatch: 1, revMatchHit: 1 };
const COOLDOWN_MS: Record<CueKind, number> = { oilPressure: 5000, overheat: 60000, lowVoltage: 60000, knock: 4000, heatSoak: 60000, reconnect: 10000, shift: 1500, shiftDaily: 1500, shiftSport: 1200, shiftRace: 800, revMatch: 2500, revMatchHit: 2500 };
const WORDS: Partial<Record<CueKind, string>> = { shift: 'Shift', shiftSport: 'Shift', shiftRace: 'Shift', knock: 'Knock', oilPressure: 'Oil pressure', overheat: 'Engine overheating', lowVoltage: 'Low battery voltage', heatSoak: 'Heat soak' };

const last = new Map<CueKind, number>();
let busyUntil = 0, busyPriority = 0;

export function cue(kind: CueKind, now = Date.now()) {
  const set = settings();
  if ((last.get(kind) ?? 0) + COOLDOWN_MS[kind] > now) return;
  const pr = PRIORITY[kind];
  if (now < busyUntil && pr <= busyPriority) return; // something more important is playing
  last.set(kind, now);
  busyUntil = now + 600; busyPriority = pr;

  if (set.haptics) {
    if (pr >= 5) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    else if (kind === 'heatSoak' || kind === 'reconnect') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
    else if (kind === 'shiftRace') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    else if (kind === 'shift' || kind === 'shiftSport') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => undefined);
    else if (kind === 'shiftDaily') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    else if (kind === 'revMatchHit') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    else Haptics.selectionAsync().catch(() => undefined);
  }
  const w = WORDS[kind];
  if (set.spokenCues === 'always' && w) {
    if (pr >= 5) Speech.stop().catch(() => undefined);
    Speech.speak(w, { rate: 1.15 });
  }
  if (set.watch) watchCue(kind);
}

/** A critical or heat alert was just given (signature sounds stay out of its way). */
export const alertCueBusy = (now = Date.now()) => now < busyUntil && busyPriority >= 3;

/** Edge detector: call every frame with the current state of each condition. */
export class CueEdges {
  private prev: Partial<Record<CueKind, boolean>> = {};
  update(state: Partial<Record<CueKind, boolean>>, now = Date.now()) {
    for (const k of Object.keys(state) as CueKind[]) {
      const on = !!state[k];
      if (on && !this.prev[k]) cue(k, now);
      this.prev[k] = on;
    }
  }
}
