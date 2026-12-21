/**
 * Live tab presentation: Showroom (parked hero), Drive (glanceable) or Telemetry (the full dashboard).
 * A view only changes what is drawn. It never starts, stops or restarts a trip, resets peaks or changes a shift target:
 * every view reads the same engine state.
 *
 * Follow-motion rule (pure, tested in test/redesign.test.ts):
 * - Motion, recording and connection stay separate. Only fresh samples (age <= FRESH_MS) at or above MOTION_KMH for
 *   MOTION_HOLD_MS in a row confirm motion. An open trip alone never does.
 * - Once motion is confirmed, Drive is entered once per trip (or once per no-trip session). A brief stop, stale samples
 *   or a reconnect never flip it back to Showroom.
 * - A manual pick wins for the rest of that trip.
 * - Only the trip ending (tripKey goes from a trip to none) returns Drive to Showroom, and clears the manual pick.
 *   With no trip open, the session ending (not connected and not reconnecting) does the same for an automatic Drive.
 */
export type LiveView = 'showroom' | 'drive' | 'telemetry';
export const LIVE_VIEWS: { key: LiveView; label: string }[] = [
  { key: 'showroom', label: 'Showroom' }, { key: 'drive', label: 'Drive' }, { key: 'telemetry', label: 'Telemetry' },
];

export const MOTION_KMH = 8;
export const STOP_KMH = 3;
export const MOTION_HOLD_MS = 3000;
export const FRESH_MS = 2000;

export type LiveViewState = {
  view: LiveView;
  /** the person picked this view during the current trip (or no-trip session) */
  manual: boolean;
  /** Drive was already entered automatically for this trip */
  autoEntered: boolean;
  /** trip start time (EngineState.tripStartedAt) the flags belong to; null = no trip */
  tripKey: number | null;
  /** first fresh moving sample of the current run of moving samples */
  motionSince: number | null;
};

export const initialLiveView = (view: LiveView = 'showroom'): LiveViewState => ({ view, manual: false, autoEntered: false, tripKey: null, motionSince: null });

export type LiveViewInput = {
  now: number;
  follow: boolean;
  tripKey: number | null;
  /** latest sample's speed and time; null = no sample */
  speed: number | null;
  sampleT: number | null;
  /** a session is up or being restored (live, connecting or reconnecting). Default true. */
  connected?: boolean;
};

export function stepLiveView(s: LiveViewState, i: LiveViewInput): LiveViewState {
  let next = s;
  if (i.tripKey !== s.tripKey) {
    const ended = s.tripKey != null && i.tripKey == null;
    next = { ...next, tripKey: i.tripKey, manual: false, autoEntered: false, motionSince: null,
      view: ended && i.follow && next.view === 'drive' ? 'showroom' : next.view };
  }
  const fresh = i.speed != null && i.sampleT != null && i.now - i.sampleT <= FRESH_MS;
  if (fresh) {
    if (i.speed! >= MOTION_KMH) { if (next.motionSince == null) next = { ...next, motionSince: i.sampleT }; }
    else if (i.speed! < STOP_KMH && next.motionSince != null) next = { ...next, motionSince: null };
  }
  if (i.tripKey == null && i.connected === false && (next.motionSince != null || next.autoEntered || next.manual)) {
    // no trip and the session is over: parked. An automatic Drive goes back to Showroom; the next session starts fresh.
    next = { ...next, motionSince: null, autoEntered: false, manual: false, view: i.follow && !next.manual && next.view === 'drive' ? 'showroom' : next.view };
  }
  // stale or missing samples hold motionSince as it is but can't confirm motion on their own
  const confirmed = fresh && next.motionSince != null && i.sampleT! - next.motionSince >= MOTION_HOLD_MS && i.speed! >= MOTION_KMH;
  if (confirmed && i.follow && !next.manual && !next.autoEntered) next = { ...next, view: 'drive', autoEntered: true };
  else if (confirmed && !next.autoEntered) next = { ...next, autoEntered: true }; // follow off or manual: don't jump later either
  return next;
}

/** The person tapped a view: it sticks for the rest of this trip. */
export const pickLiveView = (s: LiveViewState, view: LiveView): LiveViewState => ({ ...s, view, manual: true });

// Module-level so the choice survives tab switches and the theme remount (like App.tsx lastTab).
let shared: LiveViewState = initialLiveView();
export const liveViewState = () => shared;
export const setLiveViewState = (s: LiveViewState) => { shared = s; };
