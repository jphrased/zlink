import { describe, expect, it } from '@jest/globals';
/**
 * ZLink Studio "Ask about this trip": the context it sends (event windows, pulls/IAT rise, A/B, Mode 22,
 * trends) carries no GPS, its citations line up with the trace, and the Gemini request is multi-turn.
 */
import { demoTrip, pullPair } from '../packages/telemetry-core/src/fixtures';
import { geminiRequest, type ChatTurn } from '../packages/telemetry-core/src/llm';
import { clock, parseCitations } from '../packages/telemetry-core/src/askZ';
import { analyze } from '../desktop/src/analysis';
import { studioPrompt, studioSections } from '../desktop/src/aiContext';

const GPS = /"(lat|lon|lng|latitude|longitude|alt|altitude|heading)"\s*:/i;

describe('Studio Ask about this trip', () => {
  const demo = demoTrip();
  const [pa, pb] = pullPair();
  const A = analyze(demo);
  const lib = [demo, pa, pb];

  it('builds every section from the bundle without location data', () => {
    expect(demo.columns.lat?.some((x) => x != null)).toBe(true); // the fixture HAS gps
    const { system } = studioPrompt({ A, B: null, library: lib }, 'us');
    expect(system).toContain('CONTEXT');
    expect(system).toContain('Sample windows around shifts');
    expect(system).toContain('Full-throttle pulls');
    expect(system).toContain('Mode 22 findings');
    expect(system).toContain('Trend vs recent drives');
    expect(system).toContain('mph');
    expect(system).not.toMatch(GPS);
    const lat = demo.columns.lat!.find((x) => x != null)!;
    expect(system).not.toContain(String(lat));
  });

  it('cites times that map back onto the trace', () => {
    const sec = studioSections({ A, B: null, library: lib });
    const shift = demo.events.find((e) => e.kind === 'shiftLight')!;
    const label = clock((shift.t - A.t0) / 1000);
    expect(String(sec['Sample windows around shifts (2 s either side)'])).toContain(`[${label}]`);
    const parts = parseCitations(`Your worst shift was at [${label}].`);
    const cite = parts.find((p) => 'cite' in p) as { cite: number };
    expect(Math.abs(A.t0 + cite.cite * 1000 - shift.t)).toBeLessThanOrEqual(500);
  });

  it('adds the setup A/B against trip B', () => {
    const PA = analyze(pa), PB = analyze(pb);
    const sec = studioSections({ A: PA, B: PB, library: lib });
    const ab = sec['Setup A/B against trip B'] as { rows: unknown[] };
    expect(ab.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(sec)).not.toMatch(GPS);
  });

  it('sends a multi-turn Gemini request with the context as the system instruction', async () => {
    let body: any = null;
    const fetch = (async (_u: string, init: any) => {
      body = JSON.parse(init.body);
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Shift at [0:12] was late.' }] } }] }) };
    }) as any;
    const { system } = studioPrompt({ A, B: null, library: lib }, 'metric');
    const turns: ChatTurn[] = [{ role: 'user', text: 'worst shift?' }, { role: 'assistant', text: 'At [0:12].' }, { role: 'user', text: 'why?' }];
    const r = await geminiRequest('AIzaTEST', system, turns, { fetch });
    expect(r.text).toContain('[0:12]');
    expect(body.contents.map((c: any) => c.role)).toEqual(['user', 'model', 'user']);
    expect(body.systemInstruction.parts[0].text).toContain('CONTEXT');
    expect(JSON.stringify(body)).not.toMatch(GPS);
  });
});
