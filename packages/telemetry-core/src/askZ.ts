/**
 * "Ask Your Z" chat helpers shared by the phone and ZLink Studio: the system prompt, the [m:ss] citation
 * format (Studio turns them into links that move the trace cursor), a GPS scrubber for any context object,
 * and the plain-text prompt for pasting into ChatGPT / Gemini / Claude apps.
 */

import { revMatchRule } from './domain/driver/revMatch';
import type { RevMatchBy } from './domain/driver/shifts';
import { FLEET_RULES } from './askAll';
import { MOMENT_RULES, momentAt, type CoachMoment, type DriveMoments } from './moments';

export function askSystem(units: string, surface: 'phone' | 'studio', revMatchBy?: RevMatchBy): string {
  const rule = revMatchRule(revMatchBy);
  return `You are the race engineer for the owner's 2025 Nissan Z Performance (RZ34, 6-speed manual, VR30DDTT 3.0 twin-turbo V6). The owner asks follow-up questions about a recorded drive. Everything you know about it is in CONTEXT below: the trip's telemetry summary, the post-drive debrief, time-stamped moments${surface === 'studio' ? ', short sample windows around shifts and pulls, setup A/B and dyno results, Mode 22 findings' : ''}, trends against earlier drives, and a table of all the owner's drives. Questions about other drives, or comparing several, are welcome: answer them from that table and name each drive by its date.
Rules:
- Answer from CONTEXT only. Never invent numbers; if CONTEXT can't answer, say what data is missing and how to get it (for example a full-throttle 3rd-gear pull, or turning on a sensor).
- Lead with a direct answer in one or two sentences, then up to four short supporting points. Plain text, no tables.
- When you refer to a moment in the drive, cite its time from the start of the trip in square brackets exactly like [12:34] (minutes:seconds).
${MOMENT_RULES}
- Treat knock and heat soak as safety items and mention them first when relevant.
- Stored data is metric. Answer in the owner's units: ${units}.
${rule ? `- ${rule}\n` : ''}${FLEET_RULES}
- There is no GPS or location data and you must not ask for it.`;
}

/** "12:34" / "1:02:03" from seconds since the trip started. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

export type AnswerPart = { text: string } | { cite: number; label: string; moment?: CoachMoment };

/**
 * Split a reply into text and [m:ss] / [h:mm:ss] citations (seconds since trip start). With the drive's moments, only a
 * time that is one of them becomes a citation; any other stays plain text.
 */
export function parseCitations(text: string, known?: DriveMoments): AnswerPart[] {
  const out: AnswerPart[] = [];
  const re = /\[(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?:\.\d+)?\]/g;
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    const sec = (m[1] ? +m[1] * 3600 : 0) + +m[2] * 60 + +m[3];
    const label = m[0].slice(1, -1), moment = known ? momentAt(known.list, known.t0, sec) : undefined;
    out.push(moment === null ? { text: label } : { cite: sec, label, ...(moment ? { moment } : {}) });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

const GPS_KEYS = new Set(['lat', 'lon', 'lng', 'latitude', 'longitude', 'alt', 'altitude', 'heading', 'shape', 'route', 'coords', 'coordinates', 'location', 'place', 'polyline']);

/** Deep copy without any location-looking keys (defence in depth: contexts are built without GPS anyway). */
export function stripGps<T>(x: T): T {
  if (Array.isArray(x)) return x.map(stripGps) as T;
  if (x && typeof x === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x as Record<string, unknown>)) if (!GPS_KEYS.has(k.toLowerCase())) o[k] = stripGps(v);
    return o as T;
  }
  return x;
}

/** Context block appended to the system prompt. Compact JSON per section so it stays small. */
export function contextBlock(sections: Record<string, unknown>): string {
  return 'CONTEXT\n' + Object.entries(sections).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `## ${k}\n${typeof v === 'string' ? v : JSON.stringify(stripGps(v))}`).join('\n');
}

/**
 * One self-contained message for the owner's own ChatGPT / Gemini / Claude app: instructions, the context,
 * then a request to debrief and wait for questions. Plain text, no markdown tables, so the share sheet and
 * chat apps keep it intact.
 */
export function promptForChatApp(system: string, context: string, question?: string): string {
  return `${system}\n\n${context}\n\n${question?.trim() ? `My question: ${question.trim()}` : 'Start with a short debrief of this drive (what went well, what to fix first, one drill for next time), then ask me what I want to dig into.'}`;
}
