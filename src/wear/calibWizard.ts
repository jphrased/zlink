/**
 * Phone Calibration Wizard (Coach → WATCH CALIBRATE), Jay's spec 2026-12-20. The watch captures and saves; the phone
 * guides (wear CalibRemote.kt). Jay 2026-12-24: the gears are picked HERE. Put the lever in a gear, hand on the knob,
 * tap that gear; the watch records the still hold. Any order, each gear twice (Reverse optional), then the review.
 *
 *  - Parked only: the phone refuses while the car moves; the watch checks again and answers "blocked".
 *  - A watch app without gear picks (before PICK_MIN_BUILD, or answering without `pick`) can't do this: "outdated".
 *  - Gear picks, Retry, Finish, Cancel and Save are sent to the watch, which does them and answers with its state.
 *  - Link Lost: no state from the watch for LINK_LOST_MS while a step is open (or no answer at all after opening).
 *  - The previous profile stays in use until the watch confirms the save ("saved" + the version) AND the profile
 *    itself arrives (/zlink/gate_profile, stored by the engine as settings().gateProfile). Nothing here writes it.
 * Pure: the screen feeds it messages and a 1 s tick. Tested in test/calibwizard.test.ts.
 */
export type WizardPhase =
  | 'idle' | 'blocked' | 'outdated' | 'opening' | 'pick' | 'ready' | 'capturing' | 'accepted' | 'failed' | 'review'
  | 'saving' | 'saved' | 'cancelled' | 'linkLost' | 'error';
export type WizardStep = { key: string; pass: number; label: string };
export type WizardState = {
  phase: WizardPhase;
  sid: string;
  step: WizardStep | null;
  index: number; total: number;
  stage: string; progress: number;
  message: string | null;
  issues: string[]; redo: string[]; canSave: boolean; optional: boolean;
  /** enough gears held to go to the review (a saved profile fills in the ones not picked) */
  canReview: boolean;
  done: string[]; // "N:1", "3:2" …
  prevVersion: number | null; savedVersion: number | null;
  /** the new profile reached the phone (gate_profile with savedVersion) */
  profileIn: boolean;
  seq: number;
  openedAt: number; lastHeard: number | null;
  /** phase before Link Lost, to come back to */
  before: WizardPhase | null;
};

/** First main build whose watch app takes gear picks (main build 276 is the last without). */
export const PICK_MIN_BUILD = 277;
export const outdatedMessage = (build: number) =>
  `Your watch ${build > 0 ? `still runs ZLink build ${build}` : 'runs an older ZLink'}. Picking gears on the phone needs a newer watch app. Send the update, then open ZLink on the watch and confirm the install.`;

export const LINK_LOST_MS = 8_000;
/** time for the watch to answer the first time (screen off: the notification has to be tapped) */
export const OPEN_WAIT_MS = 45_000;
/** the steps the phone lists, in order (Reverse included explicitly) */
export const WIZARD_STEPS = ['N', '1', '2', '3', '4', '5', '6', 'R'] as const;
export const stepName = (k: string) => (k === 'N' ? 'Neutral' : k === 'R' ? 'Reverse' : k === 'WHEEL' ? 'Wheel' : `${k}${['', 'st', 'nd', 'rd'][Number(k)] ?? 'th'}`);

export function newSid(now: number) { return `c${now.toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`; }

/** Start: refuses unless parked (speed known and ≤ 1 km/h, or no car session to say otherwise). */
export function startWizard(now: number, opts: { speedKmh: number | null; prevVersion: number | null; sid?: string; watchBuild?: number }): WizardState {
  const base: WizardState = {
    phase: 'opening', sid: opts.sid ?? newSid(now), step: null, index: 0, total: 0, stage: '', progress: 0, message: 'Opening Calibrate Shifter on your watch…',
    issues: [], redo: [], canSave: false, optional: false, canReview: false, done: [], prevVersion: opts.prevVersion, savedVersion: null, profileIn: false,
    seq: -1, openedAt: now, lastHeard: null, before: null,
  };
  if (opts.speedKmh != null && opts.speedKmh > 1) return { ...base, phase: 'blocked', message: 'Park first: calibration needs the car stopped (parking brake on).' };
  // still ask the watch: a build installed from the PC keeps the old number, and its answer settles it
  if ((opts.watchBuild ?? -1) > 0 && opts.watchBuild! < PICK_MIN_BUILD) return { ...base, phase: 'outdated', message: outdatedMessage(opts.watchBuild!) };
  return base;
}

const ACTIVE: WizardPhase[] = ['opening', 'pick', 'ready', 'capturing', 'accepted', 'failed', 'review', 'saving'];
export const wizardActive = (w: WizardState | null) => !!w && (ACTIVE.includes(w.phase) || w.phase === 'linkLost');

/** A /zlink/calib_state message from the watch. Other sessions and out-of-order messages are ignored. */
export function onWatchState(w: WizardState, raw: unknown, now: number): WizardState {
  const m = raw as Record<string, any> | null;
  if (!m || typeof m !== 'object' || m.sid !== w.sid) return w;
  const seq = typeof m.seq === 'number' ? m.seq : -1;
  if (seq <= w.seq && m.phase !== 'saved') return { ...w, lastHeard: now };
  if (w.phase === 'saved' || w.phase === 'cancelled') return w;
  if (m.pick !== true && m.phase !== 'cancelled' && m.phase !== 'saved') return { ...w, phase: 'outdated', seq, lastHeard: now, message: outdatedMessage(-1) };
  const step = m.step && typeof m.step === 'object' ? { key: String(m.step.key), pass: Number(m.step.pass ?? 1), label: String(m.step.label ?? m.step.key) } : null;
  const phaseIn = String(m.phase ?? '');
  const phase: WizardPhase =
    phaseIn === 'saved' ? 'saved'
    : phaseIn === 'cancelled' ? 'cancelled'
    : phaseIn === 'blocked' ? 'blocked'
    : (['pick', 'ready', 'capturing', 'accepted', 'failed', 'review'] as const).includes(phaseIn as any) ? (w.phase === 'saving' && phaseIn === 'review' ? 'saving' : phaseIn as WizardPhase)
    : w.phase;
  return {
    ...w, phase, step, seq: Math.max(seq, w.seq), lastHeard: now, before: null,
    index: Number(m.index ?? w.index), total: Number(m.total ?? w.total), stage: String(m.stage ?? ''), progress: Number(m.progress ?? 0),
    message: m.message == null ? (phase === 'blocked' ? 'The watch says the car is moving. Park first.' : null) : String(m.message),
    issues: Array.isArray(m.issues) ? m.issues.map(String) : [], redo: Array.isArray(m.redo) ? m.redo.map(String) : [],
    canSave: !!m.canSave, optional: !!m.optional, canReview: !!m.canReview, done: Array.isArray(m.done) ? m.done.map(String) : w.done,
    savedVersion: typeof m.savedVersion === 'number' ? m.savedVersion : w.savedVersion,
    prevVersion: w.prevVersion ?? (typeof m.prevVersion === 'number' ? m.prevVersion : null),
  };
}

/** The profile that arrived from the watch (gate_profile). Confirms the save when its version is the saved one. */
export function onProfile(w: WizardState, p: { version?: number; at: number } | null): WizardState {
  if (!p || w.profileIn) return w;
  const confirms = w.savedVersion != null ? p.version === w.savedVersion : (w.phase === 'saving' || w.phase === 'saved') && p.at >= w.openedAt - 60_000 && (p.version ?? 0) > (w.prevVersion ?? 0);
  if (!confirms) return w;
  return { ...w, profileIn: true, savedVersion: w.savedVersion ?? p.version ?? null, phase: 'saved' };
}

/** 1 s tick: Link Lost when the watch went quiet mid-calibration; a first answer that never came. */
export function tickWizard(w: WizardState, now: number): WizardState {
  if (w.phase === 'opening' && w.lastHeard == null && now - w.openedAt > OPEN_WAIT_MS) {
    return { ...w, phase: 'linkLost', before: 'opening', message: 'The watch didn\'t answer. Open ZLink on the watch (or tap its "Calibrate shifter" notification), then Reconnect.' };
  }
  if (['pick', 'ready', 'capturing', 'accepted', 'failed', 'review', 'saving'].includes(w.phase) && w.lastHeard != null && now - w.lastHeard > LINK_LOST_MS) {
    return { ...w, phase: 'linkLost', before: w.phase, message: 'Link lost: the watch stopped answering. Nothing was saved; your previous profile is still in use.' };
  }
  return w;
}

export type CalibCmd = 'pick' | 'review' | 'retry' | 'redo' | 'save' | 'cancel';
const passesOf = (w: WizardState, k: string) => w.done.filter((d) => d.split(':')[0] === k).length;
/** The gear to suggest next: everything once, then everything a second time. Null = all held twice (Reverse optional). */
export function nextGear(w: WizardState): string | null {
  const must = WIZARD_STEPS.filter((k) => k !== 'R');
  return must.find((k) => passesOf(w, k) === 0) ?? must.find((k) => passesOf(w, k) === 1) ?? null;
}
/** Gears can be tapped (a tap during a hold starts over with the new gear). */
export const canPick = (w: WizardState) => (['pick', 'capturing', 'accepted', 'failed', 'review'] as WizardPhase[]).includes(w.phase);

/** Local effect of a button before the watch answers (Save waits in "saving"; Reconnect waits for a fresh state). */
export function pressed(w: WizardState, cmd: CalibCmd | 'reconnect', now: number, key?: string): WizardState {
  if (cmd === 'pick' && key) return { ...w, phase: 'capturing', step: { key, pass: passesOf(w, key) === 1 ? 2 : 1, label: stepName(key).toUpperCase() }, stage: 'hold still', progress: 0, message: null };
  if (cmd === 'save') return { ...w, phase: 'saving', message: 'Saving on the watch…' };
  if (cmd === 'cancel') return { ...w, phase: 'cancelled', message: w.prevVersion != null ? `Cancelled. Profile v${w.prevVersion} stays in use.` : 'Cancelled. Nothing was saved.' };
  if (cmd === 'reconnect') return { ...w, phase: w.before ?? 'opening', openedAt: now, lastHeard: w.before && w.before !== 'opening' ? now : null, message: 'Reconnecting to the watch…' };
  return w;
}

/** Step list for the screen: each of N, 1–6, R with how many of its two passes are in. */
export function stepRows(w: WizardState): { key: string; name: string; passes: number; current: boolean }[] {
  return WIZARD_STEPS.map((k) => ({
    key: k, name: stepName(k),
    passes: passesOf(w, k),
    current: w.step?.key === k,
  }));
}

/** What to do now, in plain words, for the current step. */
export function instruction(w: WizardState): string {
  const s = w.step;
  const n = nextGear(w);
  switch (w.phase) {
    case 'opening': return w.message ?? 'Opening Calibrate Shifter on your watch…';
    case 'blocked': return w.message ?? 'Park first.';
    case 'outdated': return w.message ?? outdatedMessage(-1);
    case 'pick': return w.message ?? (n == null
      ? `Every gear is held twice. Tap FINISH${passesOf(w, 'R') < 2 ? ', or add Reverse first (optional)' : ''}.`
      : `${passesOf(w, n) === 1 ? 'Second round. ' : ''}Put the lever in ${stepName(n)}, rest your right hand on the knob, then tap ${n} with your left hand and hold still until the watch buzzes. Any other gear works too.`);
    case 'ready': return w.message ?? 'Tap a gear.';
    case 'capturing': return s ? `${stepName(s.key)}: right hand on the knob, hold still until the watch buzzes.` : 'Hold still…';
    case 'accepted': return w.message ?? 'Locked in.';
    case 'failed': return w.message ?? 'That one didn\'t take. Tap the gear again.';
    case 'review': return w.canSave ? (w.issues.length ? 'Some gears look alike or didn\'t repeat. Save anyway (the watch won\'t guess between those) or tap them again.' : 'Every gear repeatable and distinct. Save it on the watch.') : 'Not complete yet: tap the flagged gears again.';
    case 'saving': return 'Saving on the watch…';
    case 'saved': return w.profileIn ? `Saved on the watch as profile v${w.savedVersion ?? '?'}. Wrist shift checks use it from the next drive.` : `The watch saved profile v${w.savedVersion ?? '?'}; waiting for it to reach the phone…`;
    case 'cancelled': return w.message ?? 'Cancelled.';
    case 'linkLost': return w.message ?? 'Link lost.';
    default: return w.message ?? '';
  }
}
