import { beforeAll, describe, expect, test } from '@jest/globals';
/**
 * AI Coach's links to replay moments: the list comes from the recording, a time Coach made up never becomes a link, and
 * a shift is called late only when the shift light saved that with the shift point it used.
 */
import { __setFetch, setGeminiKey } from '../src/ai/gemini';
import { askAllDrives, askYourZ } from '../src/ai/raceEngineer';
import { appendSamples, createTrip, finishTrip, getSamples, listTrips, rawDb, type TripSummary } from '../src/db/trips';
import { referenceDrive } from '../src/telemetry/simScript';
import { setSettings } from '../src/telemetry/settings';
import { coachDriveMoment, sampleIndexAt } from '../src/telemetry/lastDrive';
import { parseDriveTags } from '../packages/telemetry-core/src/askAll';
import { parseCitations } from '../packages/telemetry-core/src/askZ';
import { coachMoments, labelInUnits, momentAt, momentLines, type DriveMoments, type MomentsIn } from '../packages/telemetry-core/src/moments';
import { cueKind } from '../packages/telemetry-core/src/shiftCues';
import { FS6R31A } from '../packages/telemetry-core/src/gearRatio';
import { demoTrip } from '../packages/telemetry-core/src/fixtures';
import type { Sample } from '../packages/telemetry-core/src/types';
import { analyze } from '../desktop/src/analysis';
import { driveMoments, studioFleetPrompt, driveRef, tripChatMoments } from '../desktop/src/aiContext';

const T0 = Date.UTC(2026, 11, 26, 18);
/** the car's own speed reading for this rpm and gear */
const kmhAt = (rpm: number, gear: number) => (rpm / (FS6R31A.ratios[gear - 1] * FS6R31A.final)) * 2.0907 * 0.06 - 0.955;
/** 2nd gear on the gas up to 5,000 rpm at 0:20, foot off, 3rd gear locked at 0:20.8, then cruising */
function drive(o: { flare?: boolean; pedal?: boolean } = {}): Sample[] {
  const out: Sample[] = [];
  for (let i = 0; i <= 600; i++) {
    const sec = i / 10, on = sec >= 16 && sec <= 20, shifting = sec > 20 && sec < 20.8;
    const rpm = sec < 16 ? 3000 : on ? 3000 + ((sec - 16) / 4) * 2000 : shifting ? (o.flare && sec < 20.4 ? 5600 : 4100) : 3500;
    const speed = sec <= 20 ? kmhAt(rpm, 2) : kmhAt(3500, 3), pedal = on ? 80 : 13;
    out.push({ t: T0 + i * 100, lat: null, lon: null, alt: null, heading: null, speed, rpm, throttle: pedal, boost: on ? 60 : -40, gear: sec <= 20 ? 2 : 3, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: o.pedal === false ? {} : { pedal } } as Sample);
  }
  return out;
}
const cue = { t: T0 + 19_400, kind: cueKind({ stage: 'shift', from: 2, to: 3, mode: 'daily', points: 'jay-2026-12-24', target: 4500, rpm: 4600, lead: 100 }) };
const late = { t: T0 + 20_800, kind: 'sl:late:23', ms: 1400, score: 0 };
const list = (x: Partial<MomentsIn> = {}) => coachMoments({ samples: drive(), imperial: true, ...x });
const shiftOf = (x: Partial<MomentsIn> = {}) => list(x).filter((m) => m.kind === 'shift');

describe('the list', () => {
  test('a shift sits where the foot came off, with the rpm it had there, not a flare after it', () => {
    for (const samples of [drive(), drive({ flare: true })]) {
      const [m, ...rest] = shiftOf({ samples });
      expect(rest).toEqual([]);
      expect(m.label).toMatch(/^2→3 upshift at (4,9\d\d|5,0\d\d) rpm$/);
      expect(Math.abs(m.at - (T0 + 20_000))).toBeLessThanOrEqual(200);
    }
    expect(shiftOf({ samples: drive({ pedal: false }) })).toHaveLength(1);
  });
  test('late needs the saved grade and the shift point of the cue; without either it is not graded', () => {
    expect(shiftOf({ events: [cue, late] })[0].label).toMatch(/, in the next gear 1\.4 s after Coach's shift cue: late \(Coach's point 4,500 rpm\)$/);
    expect(shiftOf({ events: [cue, { t: late.t, kind: 'shiftLight', label: '2→3 late · 1400 ms cue→lock', value: 1400 }] })[0].label).toMatch(/: late \(Coach's point 4,500 rpm\)$/);
    for (const events of [[late], [cue], [cue, { ...late, kind: 'sl:late:34' }]]) for (const m of shiftOf({ events })) expect(m.label).not.toMatch(/late|early|point/);
  });
  test('pulls, bookmarks and peaks in the owner\'s units; never one from outside the recording or across a gap', () => {
    const text = momentLines(list({ peaks: [{ kind: 'topSpeed', t: T0 + 30_000, value: 100 }, { kind: 'peakLateral', t: T0 + 30_000, value: 0.9 }], events: [{ t: T0 + 40_000, kind: 'bookmark' }, { t: T0 - 9000, kind: 'bookmark' }] }), T0, '12');
    expect(text).toMatch(/^\[#12 0:16\] Hard pull, \d+ to \d+ mph in 4\.0 s, up to 5,000 rpm and 8\.7 psi boost$/m);
    expect(text).toMatch(/^\[#12 0:30\] Top speed, 62 mph$/m); expect(text).not.toMatch(/0\.9|lateral/i);
    expect(text.match(/You bookmarked this/g)).toHaveLength(1);
    const holed = drive().filter((x) => x.t < T0 + 17_000 || x.t > T0 + 19_500);
    expect(list({ samples: holed }).filter((m) => m.kind === 'pull')).toEqual([]);
    expect(list({ samples: [] })).toEqual([]);
  });
  test('stored metric labels are converted', () => {
    expect(labelInUnits('Bend 3 (left): entry 80, apex 60, exit 90 km/h, 0.61 g', true)).toBe('Bend 3 (left): entry 50, apex 37, exit 56 mph, 0.61 g');
    expect(labelInUnits('Charge air above 57.2°C for 9 s, dipped 20 kPa', true)).toBe('Charge air above 135°F for 9 s, dipped 2.9 psi');
    expect(labelInUnits('80 km/h', false)).toBe('80 km/h');
  });
});

describe('links', () => {
  const dm = (): DriveMoments => ({ t0: T0, list: list() });
  test('only a listed time, or one inside a listed moment, links; a made-up one does not', () => {
    const k = dm();
    expect(momentAt(k.list, T0, 20)?.kind).toBe('shift');
    expect(momentAt(k.list, T0, 18)).toMatchObject({ kind: 'pull', at: T0 + 18_000 });
    expect(momentAt(k.list, T0, 45)).toBeNull(); // recorded, but nothing is listed there
    expect(momentAt(k.list, T0, 4000)).toBeNull();
    const parts = parseDriveTags('Good [#12 0:20], bad [#12 0:45].', (r) => r === '12', () => k);
    expect(parts[1]).toMatchObject({ ref: '12', sec: 20, moment: { kind: 'shift' } });
    expect(parts[3]).toEqual({ ref: '12', sec: null }); // still opens the drive, at no moment
    expect(parseDriveTags('[#12 0:20]', () => true, () => undefined)).toEqual([{ ref: '12', sec: null }]);
    expect(parseCitations('At [0:20] and [0:45].', k)).toMatchObject([{ text: 'At ' }, { cite: 20, moment: { kind: 'shift' } }, { text: ' and ' }, { text: '0:45' }, { text: '.' }]);
  });
});

describe('phone', () => {
  let trips: TripSummary[], reply = 'Fine.';
  const sent: string[] = [];
  beforeAll(async () => {
    for (const t of ['trips', 'telemetry_frames', 'driver_dna_trips']) await (await rawDb()).runAsync(`DELETE FROM ${t}`);
    const d = referenceDrive({ startT: T0, seed: 3 } as never), id = await createTrip(d.samples[0].t, 'backroad');
    await appendSamples(id, d.samples); await finishTrip(id, d.samples[d.samples.length - 1].t, 'backroad', 'obd');
    trips = await listTrips();
    setSettings({ ai: 'cloud', aiProvider: 'gemini', units: 'imperial' }); await setGeminiKey('AIzaSyTEST-ONLY-0123456789abcdefghijklmn');
    __setFetch((async (_: string, init: { body: string }) => { sent.push(JSON.parse(init.body).systemInstruction.parts[0].text); return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: reply }] }, finishReason: 'STOP' }] }) }; }) as never);
  });
  test('every tag Coach is given opens the replay on a recorded sample at that moment', async () => {
    const id = String(trips[0].id), times = (await getSamples(trips[0].id)).map((s) => s.t);
    const r = await askAllDrives([{ role: 'user', text: 'Which shift was worst?' }], { trips, mods: [], detail: [] });
    const lines = sent[0].match(new RegExp(`^\\[#${id} [\\d:]+\\] .+$`, 'gm'))!;
    expect(lines.length).toBeGreaterThan(5); expect(lines.some((l) => /upshift at/.test(l))).toBe(true);
    for (const l of lines) {
      const [tag] = parseDriveTags(l, (x) => x === id, (x) => r.moments[x]);
      if (!('ref' in tag) || !tag.moment) throw new Error(`no link: ${l}`);
      const m = coachDriveMoment(trips[0].id, tag.moment), i = sampleIndexAt(times, m.t);
      expect(i).not.toBeNull(); expect(Math.abs(times[i!] - m.t)).toBeLessThan(500);
      expect(Math.abs((m.t - times[0]) / 1000 - tag.sec!)).toBeLessThanOrEqual(1);
    }
  });
  test('the chat inside a trip gets the same list', async () => {
    reply = 'See [59:59].';
    const r = await askYourZ(trips[0], [{ role: 'user', text: 'q' }], { recent: trips, debrief: null });
    expect(sent[sent.length - 1]).toContain(momentLines(r.moments.list, r.moments.t0));
    expect(parseCitations(r.text, r.moments).some((p) => 'cite' in p)).toBe(false);
  });
});

describe('Studio', () => {
  test('the prompt lists tags that all link, and the playhead you asked from links in the trip chat', () => {
    const demo = demoTrip(), A = analyze(demo), ref = driveRef(demo), given: Record<string, DriveMoments> = {};
    const p = studioFleetPrompt([{ ...demo, trip: { ...demo.trip, source: 'obd' } }], 'us', [ref], { tags: true }, given);
    const lines = p.match(new RegExp(`^\\[#${ref} [\\d:]+\\] .+$`, 'gm'))!;
    expect(lines.length).toBeGreaterThan(3);
    for (const l of lines) expect(parseDriveTags(l, () => true, (r) => given[r])[0]).toHaveProperty('moment');
    const free = Array.from({ length: Math.floor(A.sec[A.sec.length - 1]) }, (_, i) => i).find((s) => !momentAt(tripChatMoments(A, 'us', []).list, A.t0, s))!;
    expect(momentAt(tripChatMoments(A, 'us', [[free * 1000, free * 1000]]).list, A.t0, free)?.label).toBe('Where you were when you asked');
    expect(driveMoments(A, 'us').list.length).toBeGreaterThan(0);
  });
});
