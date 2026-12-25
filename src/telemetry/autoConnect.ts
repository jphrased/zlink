/**
 * Auto-connect to the saved OBD adapter (the OBDLink MX+), Jay's spec 2026-12-20.
 *
 * Open ZLink before the adapter has power, switch the car on, and the app connects by itself through the same
 * transport and connect path as Garage → CONNECT (engine.connect with settings().lastAdapter).
 *  - one attempt at a time: a new kick while an attempt runs (or while the engine is connecting / live) does nothing
 *  - bounded retries with backoff: 0, 3, 5, 10, 20, 30 s, then every 30 s, at most ATTEMPTS_PER_WINDOW tries; then
 *    it stops and Live stays offline ("--") with Reconnect in Garage. A new window opens when ZLink comes back to the
 *    screen, the car's Bluetooth connects, the session drops, or you tap Reconnect.
 *  - after a key-off with ZLink still on screen it keeps looking slowly: 30 s later, then once a minute, at most
 *    KEY_OFF_TRIES times (Dec 24: the first 10 minutes of a drive were missed because nothing looked again)
 *  - a manual Disconnect is honoured: nothing reconnects until you connect again yourself (or restart the app)
 *  - only while ZLink is on screen (the car-Bluetooth path covers the pocket case)
 * Pure scheduling logic with injected effects, so the tests drive it with a fake clock.
 */
export const BACKOFF_S = [0, 3, 5, 10, 20, 30] as const;
export const ATTEMPTS_PER_WINDOW = 16; // ≈ 6 minutes of trying
export const KEY_OFF_TRIES = 30, KEY_OFF_FIRST_MS = 30_000, KEY_OFF_EVERY_MS = 60_000;
export type AutoConnectPhase = 'off' | 'waiting' | 'trying' | 'connected' | 'gaveUp' | 'held';
export type AutoConnectState = { phase: AutoConnectPhase; attempt: number; nextAt: number | null; lastError: string | null };

export type AutoConnectDeps<K> = {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (h: unknown) => void;
  /** the saved adapter, or null (never connected: nothing to do) */
  saved: () => K | null;
  /** auto-connect allowed by settings (link mode auto) */
  enabled: () => boolean;
  /** ZLink on screen */
  foreground: () => boolean;
  /** engine status right now */
  engineStatus: () => 'idle' | 'connecting' | 'live' | 'error' | string;
  /** a phone-only session is running (an adapter would upgrade it in place) */
  phoneOnly: () => boolean;
  /** one connect attempt through the engine; resolves true when live */
  connect: (k: K, attempt: number) => Promise<boolean>;
  onState: (s: AutoConnectState) => void;
};

export const backoffMs = (attempt: number) => BACKOFF_S[Math.min(attempt, BACKOFF_S.length - 1)] * 1000;

export class AutoConnector<K> {
  private st: AutoConnectState = { phase: 'off', attempt: 0, nextAt: null, lastError: null };
  private timer: unknown = null;
  private inFlight = false;
  private held = false;
  /** this window was started by Reconnect: it runs even with link mode Manual */
  private forced = false;
  /** this window follows a key-off: slow tries */
  private slow = false;
  constructor(private d: AutoConnectDeps<K>) {}

  get state() { return this.st; }
  get busy() { return this.inFlight; }

  /** Start a fresh window of attempts (app on screen, car Bluetooth, session dropped, Reconnect). */
  kick(why: 'start' | 'foreground' | 'carBt' | 'dropped' | 'manual' | 'keyOff') {
    if (why === 'manual') this.held = false;
    if (this.held) { this.emit({ phase: 'held', nextAt: null }); return; }
    if (this.inFlight) return; // one attempt at a time; it will reschedule itself
    this.forced = why === 'manual';
    this.slow = why === 'keyOff';
    if (!this.allowed() || this.d.saved() == null) { this.stop('off'); return; }
    if (this.liveOrConnecting()) { this.stop('connected'); return; }
    this.clear();
    this.emit({ phase: 'waiting', attempt: 0, lastError: null });
    this.schedule(0);
  }

  /** You pressed Disconnect: no auto-connect until you connect again yourself. */
  hold() { this.held = true; this.clear(); this.emit({ phase: 'held', nextAt: null }); }
  /** You connected by hand (Garage): that clears a Disconnect hold and stops pending tries. */
  manualConnect() { this.held = false; this.clear(); this.emit({ phase: 'off', nextAt: null }); }
  /** App left the screen: pending tries stop (an attempt already running finishes). */
  background() { if (this.st.phase === 'waiting') { this.clear(); this.emit({ phase: 'off', nextAt: null }); } }

  private allowed() { return this.forced || this.d.enabled(); }

  private liveOrConnecting() {
    const s = this.d.engineStatus();
    return (s === 'live' && !this.d.phoneOnly()) || s === 'connecting';
  }

  private schedule(attempt: number) {
    if (attempt >= (this.slow ? KEY_OFF_TRIES : ATTEMPTS_PER_WINDOW)) { this.stop('gaveUp'); return; }
    const ms = !this.slow ? backoffMs(attempt) : attempt === 0 ? KEY_OFF_FIRST_MS : KEY_OFF_EVERY_MS;
    this.emit({ phase: 'waiting', attempt, nextAt: this.d.now() + ms });
    this.timer = this.d.setTimer(() => { this.timer = null; this.attempt(attempt).catch(() => undefined); }, ms);
  }

  private async attempt(n: number) {
    if (this.held || this.inFlight) return;
    const k = this.d.saved();
    if (k == null || !this.allowed()) { this.stop('off'); return; }
    if (!this.d.foreground() && !this.forced) { this.stop('off'); return; }
    if (this.liveOrConnecting()) { this.stop('connected'); return; }
    this.inFlight = true;
    this.emit({ phase: 'trying', attempt: n + 1, nextAt: null });
    let ok = false, err: string | null = null;
    try { ok = await this.d.connect(k, n + 1); } catch (e: any) { err = e?.message ?? String(e); }
    this.inFlight = false;
    if (this.held) { this.emit({ phase: 'held', nextAt: null }); return; }
    if (ok) { this.stop('connected'); return; }
    this.st = { ...this.st, lastError: err ?? this.st.lastError };
    this.schedule(n + 1);
  }

  /** the attempt's error text (engine message) for the offline card */
  noteError(msg: string | null) { this.st = { ...this.st, lastError: msg }; }

  private stop(phase: AutoConnectPhase) { this.clear(); this.emit({ phase, nextAt: null }); }
  private clear() { if (this.timer != null) this.d.clearTimer(this.timer); this.timer = null; }
  private emit(p: Partial<AutoConnectState>) { this.st = { ...this.st, ...p }; this.d.onState(this.st); }
}

/** One line for the offline card: what auto-connect is doing right now (null = nothing to say). */
export function autoConnectText(a: AutoConnectState, adapter: string | null, now: number): string | null {
  const name = adapter ?? 'your adapter';
  switch (a.phase) {
    case 'trying': return `Connecting to ${name}… (try ${a.attempt})`;
    case 'waiting': {
      const s = a.nextAt == null ? 0 : Math.max(0, Math.ceil((a.nextAt - now) / 1000));
      return s === 0 ? `Looking for ${name}…` : `Waiting for ${name} to power up · next try in ${s} s`;
    }
    case 'gaveUp': return `${name} didn't answer. Switch the car on, then tap Reconnect.`;
    case 'held': return 'Disconnected. Auto-connect is paused until you connect again.';
    default: return null;
  }
}
