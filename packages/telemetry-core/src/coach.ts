/**
 * Coach (the phone's full-screen glance view) and cue delivery rules, shared by phone and watch.
 *
 *  - coachView(): what the Coach tab shows for one moment. Same ShiftLight state machine as the watch
 *    ring and the cockpit strip, so the phone colour, the phone buzz and the watch buzz come from one
 *    timestamped shift event. Over-rev (red) is separate from the normal shift target.
 *  - Stale rpm (adapter stopped answering, > staleMs): dark screen, "RPM SIGNAL LOST", no cues until fresh
 *    data returns. Phone-only sessions have no rpm at all.
 *  - CueGate: each cue carries the phone's session id, a sequence number and the send time. The watch (and
 *    the phone's own buzz) plays a cue once; duplicates, out-of-order and stale cues (queued across a
 *    Bluetooth reconnect) are dropped. The watch's Kotlin CueGate mirrors this (contract-tested).
 */
import T from '../shared/shift-light.json';
import { ordinal, SHIFT_LIGHT, ShiftLightOut, ShiftQuality, shiftPrompt } from './shiftLight';

export type CoachState = 'idle' | 'lost' | 'cruise' | 'ready' | 'shift' | 'overRev' | 'post' | 'down' | 'hot';
export type CoachIn = {
  live: boolean;
  /** no rpm source at all (phone-only session) */
  noRpm: boolean;
  /** ms since the last rpm reading (null = never) */
  rpmAgeMs: number | null;
  rpm: number;
  gear: number | null;
  /** engine too hot (shiftCues HeatGuard), temperatures already in the driver's unit: replaces every shift cue */
  heat?: { kind: 'coolant' | 'oil'; text: string } | null;
  sl: Pick<ShiftLightOut, 'stage' | 'rpmToShift' | 'secToShift' | 'nextGear' | 'quality'> & { target: number | null };
};
export type CoachView = { state: CoachState; gear: string; action: string; detail: string };

const QUALITY: Record<ShiftQuality, string> = { good: 'ON THE LIGHT', ok: 'A LITTLE LATE', late: 'LATE SHIFT', early: 'SHORT SHIFT' };
export const rpmFresh = (ageMs: number | null) => ageMs != null && ageMs <= T.staleMs;

export function coachView(i: CoachIn): CoachView {
  const gear = i.gear == null ? 'N' : String(i.gear);
  if (!i.live) return { state: 'idle', gear: '–', action: 'NOT CONNECTED', detail: 'Connect on the Live tab or start Demo Drive in Garage' };
  if (i.noRpm) return { state: 'lost', gear: '–', action: 'NO RPM', detail: 'Phone-only session: shift cues need the OBD-II adapter' };
  if (!rpmFresh(i.rpmAgeMs)) return { state: 'lost', gear, action: 'RPM SIGNAL LOST', detail: 'Shift cues paused until fresh rpm returns' };
  if (i.heat) return { state: 'hot', gear, action: 'ENGINE HOT', detail: `${i.heat.kind.toUpperCase()} ${i.heat.text} · BACK OFF` };
  const sl = i.sl;
  switch (sl.stage) {
    case 'ready': {
      const rpm = (sl.rpmToShift ?? 0).toLocaleString('en-US');
      return { state: 'ready', gear, action: `${rpm} RPM TO SHIFT`, detail: sl.secToShift != null ? `≈ ${sl.secToShift.toFixed(1)} s` : sl.nextGear ? `NEXT ${ordinal(sl.nextGear)}` : '' };
    }
    case 'shift': return { state: 'shift', gear, action: shiftPrompt(sl.nextGear) || 'SHIFT', detail: 'SHIFT NOW' };
    case 'overRev': return { state: 'overRev', gear, action: `OVER-REV ${shiftPrompt(sl.nextGear)}`.trim(), detail: `PAST ${SHIFT_LIGHT.overRevAtRpm.toLocaleString('en-US')}` };
    case 'post': return { state: 'post', gear, action: sl.quality ? QUALITY[sl.quality] : 'SHIFTED', detail: '' };
    default: return { state: 'cruise', gear, action: sl.target ? `SHIFT AT ${sl.target.toLocaleString('en-US')}` : 'CRUISE', detail: sl.stage === 'approach' && sl.rpmToShift != null ? `${sl.rpmToShift.toLocaleString('en-US')} TO GO` : '' };
  }
}

/**
 * Downshift advice on top of the shift-light view (downshift.ts). Only replaces a calm screen (cruise / approach):
 * an armed upshift, over-rev, a shift confirmation or a lost signal always win.
 */
export function withDownshift(v: CoachView, d: { gear: number; blipRpm: number; reason: 'lugging' | 'braking' } | null): CoachView {
  if (!d || v.state !== 'cruise') return v;
  return { state: 'down', gear: v.gear, action: `↓ ${ordinal(d.gear)}`, detail: d.reason === 'lugging' ? `TOO LOW FOR POWER · ${d.blipRpm.toLocaleString('en-US')} RPM` : `BLIP TO ${d.blipRpm.toLocaleString('en-US')} RPM` };
}

/** Shift event as it goes to every output (phone screen, phone buzz, watch). */
export type ShiftCue = { sid: string; seq: number; t: number; stage: 'ready' | 'shift' | 'overRev' | 'post'; next: number | null };

/** Plays each cue once: drops repeats/out-of-order (same session) and cues older than cueMaxAgeMs. */
export class CueGate {
  private sid: string | null = null;
  private last = -1;
  /** why the last cue was dropped (watch session log) */
  lastDrop: 'dup' | 'stale' | null = null;
  constructor(private maxAgeMs = T.cueMaxAgeMs) {}
  admit(c: { sid: string; seq: number; t: number }, now: number): boolean {
    this.lastDrop = null;
    if (c.sid !== this.sid) { this.sid = c.sid; this.last = -1; }
    if (c.seq <= this.last) { this.lastDrop = 'dup'; return false; }
    this.last = c.seq;
    if (now - c.t > this.maxAgeMs) { this.lastDrop = 'stale'; return false; }
    return true;
  }
}
