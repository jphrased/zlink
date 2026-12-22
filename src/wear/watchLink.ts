/**
 * One truthful watch label for Coach, Live and Garage → Connections, from what the phone actually knows:
 * - the Watch cues switch (settings.watch),
 * - whether the ZLink Wear native module exists and the Bluetooth link to a watch is up (watchBridge paired),
 * - when the ZLink watch app last talked to the phone (handshake every 10 s, heart rate every second while open).
 *
 * The watch sends no acknowledgement of shift cues, so the phone cannot know that cues are being felt. The label
 * therefore never says READY: it says CONNECTED when the watch app is talking to the phone, which is connectivity.
 */
export const WATCH_HEARD_MS = 25_000; // same window as the engine's watch watchdog (engine.watchHealth)

export type WatchLinkKind = 'off' | 'unsupported' | 'unpaired' | 'appClosed' | 'connected' | 'lost';
export type WatchLink = { kind: WatchLinkKind; label: string; detail: string; tone: 'good' | 'warn' | 'off' };

export function watchLink(i: { enabled: boolean; native: boolean; paired: boolean; lastHeard: number | null; now: number; activeSession?: boolean }): WatchLink {
  if (!i.enabled) return { kind: 'off', label: 'WATCH OFF', detail: 'Watch cues are off (Garage → Connections).', tone: 'off' };
  if (!i.native) return { kind: 'unsupported', label: 'NO WATCH', detail: 'This build has no Galaxy Watch link.', tone: 'off' };
  const heard = i.lastHeard != null && i.now - i.lastHeard < WATCH_HEARD_MS;
  if (heard) return { kind: 'connected', label: 'WATCH CONNECTED', detail: 'The ZLink watch app is talking to the phone. Cues are sent; the watch does not confirm each buzz.', tone: 'good' };
  if (i.activeSession === false && i.paired) return { kind: 'appClosed', label: 'WATCH STANDBY', detail: 'Watch app is quiet while parked. Open ZLink on the watch or reconnect; the phone will request a session wake on the next drive.', tone: 'off' };
  if (i.lastHeard != null) return { kind: 'lost', label: 'WATCH LINK LOST', detail: `The watch app went quiet ${Math.round((i.now - i.lastHeard) / 1000)} s ago. Open ZLink on the watch or bring it closer.`, tone: 'warn' };
  if (i.paired) return { kind: 'appClosed', label: 'WATCH APP CLOSED', detail: 'A watch is linked over Bluetooth but the ZLink watch app has not answered. Open it on the watch.', tone: 'off' };
  return { kind: 'unpaired', label: 'NO WATCH LINKED', detail: 'No Galaxy Watch is linked to this phone.', tone: 'off' };
}
