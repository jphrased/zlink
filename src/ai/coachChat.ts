/**
 * The AI Coach conversation about all drives. One conversation for the whole app: the card on Live and the full
 * screen (Trips → Ask AI Coach) show the same turns, and it survives switching tabs. Not saved: it ends with the app.
 */
import { useSyncExternalStore } from 'react';
import type { ChatTurn } from '../../packages/telemetry-core/src/llm';
import type { DriveMoments } from '../../packages/telemetry-core/src/moments';
import { listMods, listTrips } from '../db/trips';
import { askAllDrives } from './raceEngineer';

export type CoachTurn = ChatTurn & { model?: string };
type State = { turns: CoachTurn[]; /** the moments Coach was given, by drive: only these times become links */ moments: Record<string, DriveMoments>; busy: boolean; err: string | null; /** a question that failed, to put back in the box */ failed: string | null };
const EMPTY: State = { turns: [], moments: {}, busy: false, err: null, failed: null };
let state = EMPTY, detail: string[] = [], run = 0;
const subs = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };

export const useCoachChat = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
export function clearCoachChat() { run++; detail = []; set(EMPTY); }

/** `now`: one line about the car right now. It goes with this question only; the chat shows what was typed. */
export async function askCoach(question: string, now: string | null = null): Promise<void> {
  const text = question.trim();
  if (!text || state.busy) return;
  const before = state.turns, turns: CoachTurn[] = [...before, { role: 'user', text }], id = ++run;
  set({ turns, busy: true, err: null, failed: null });
  try {
    const [trips, mods] = await Promise.all([listTrips(), listMods()]);
    const sent = turns.map(({ role, text: t }, i) => ({ role, text: now && i === turns.length - 1 ? `${t}\n\n(${now})` : t }));
    const r = await askAllDrives(sent, { trips, mods, detail });
    if (id !== run) return; // cleared meanwhile
    detail = r.detail;
    set({ turns: [...turns, { role: 'assistant', text: r.text, model: r.model }], moments: { ...state.moments, ...r.moments }, busy: false });
  } catch (e) {
    if (id === run) set({ turns: before, busy: false, err: e instanceof Error ? e.message : String(e), failed: text });
  }
}
