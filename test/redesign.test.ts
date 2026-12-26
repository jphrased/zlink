import { describe, expect, test } from '@jest/globals';
/**
 * 2026-12-21 phone redesign (Phase 1): Live view follow-motion rules, the truthful watch label, Trips → Last Drive
 * moments and seeking, Data grouping / health lines, and settings compatibility.
 */
import { initialLiveView, LiveViewState, MOTION_HOLD_MS, pickLiveView, stepLiveView } from '../src/ui/liveView';
import { watchLink, WATCH_HEARD_MS } from '../src/wear/watchLink';
import { captureLabels, lastDriveMoments, pickLastDrive, partitionTripHistory, sampleIndexAt, TripEventRow } from '../src/telemetry/lastDrive';
import { groupReadings, healthSummary, readingAge, readingGroup } from '../src/telemetry/dataGroups';
import { migrateSaved } from '../src/telemetry/settings';
import { referenceDrive } from '../src/telemetry/simScript';
import { summarize, TripSummary } from '../src/db/trips';
import { PIDS } from '../src/obd/pids';

const T0 = 1_766_300_000_000;
type Tick = { t: number; speed: number | null; sampleT?: number | null; trip?: number | null; follow?: boolean };
function run(ticks: Tick[], s: LiveViewState = initialLiveView()) {
  const views: string[] = [];
  for (const k of ticks) {
    s = stepLiveView(s, { now: k.t, follow: k.follow ?? true, tripKey: k.trip === undefined ? T0 : k.trip, speed: k.speed, sampleT: k.sampleT === undefined ? k.t : k.sampleT });
    views.push(s.view);
  }
  return { s, views };
}
const every = (from: number, to: number, speed: number | null, extra: Partial<Tick> = {}): Tick[] => {
  const out: Tick[] = [];
  for (let t = from; t <= to; t += 500) out.push({ t: T0 + t, speed, ...extra });
  return out;
};

describe('Live view follows motion (presentation only)', () => {
  test('an open trip alone never enters Drive; confirmed fresh motion does, once', () => {
    const parked = run(every(0, 20_000, 0));
    expect(parked.s.view).toBe('showroom');
    const r = run([...every(0, 2000, 0), ...every(2500, 2500 + MOTION_HOLD_MS + 500, 30)]);
    expect(r.s.view).toBe('drive');
    expect(r.s.autoEntered).toBe(true);
    // motion must last MOTION_HOLD_MS: a 2 s roll doesn't switch
    expect(run(every(0, 2000, 30)).s.view).toBe('showroom');
  });
  test('holds Drive through a red light, stale samples and a reconnect gap', () => {
    let { s } = run(every(0, 5000, 40));
    expect(s.view).toBe('drive');
    s = run(every(5500, 65_000, 0), s).s; // a minute at a light
    expect(s.view).toBe('drive');
    s = run(every(65_500, 80_000, null, { sampleT: null }), s).s; // adapter gone: no sample
    expect(s.view).toBe('drive');
    s = run(every(80_500, 90_000, 50, { sampleT: T0 + 65_000 }), s).s; // stale samples can't re-trigger anything
    expect(s.view).toBe('drive');
  });
  test('stale fast samples do not confirm motion', () => {
    expect(run(every(0, 10_000, 60, { sampleT: T0 - 10_000 })).s.view).toBe('showroom');
  });
  test('a manual pick wins for the rest of the trip; trip end returns to Showroom and clears it', () => {
    let { s } = run(every(0, 5000, 40));
    s = pickLiveView(s, 'telemetry');
    s = run([...every(5500, 20_000, 0), ...every(20_500, 30_000, 60)], s).s;
    expect(s.view).toBe('telemetry');
    s = pickLiveView(s, 'drive');
    s = run(every(30_500, 31_000, 0, { trip: null }), s).s; // trip ended
    expect(s.view).toBe('showroom');
    expect(s.manual).toBe(false);
    // next trip: enters Drive again once moving
    s = run([...every(40_000, 41_000, 0, { trip: T0 + 40_000 }), ...every(41_500, 46_000, 30, { trip: T0 + 40_000 })], s).s;
    expect(s.view).toBe('drive');
  });
  test('follow motion off: no automatic switch, and a later toggle does not jump mid-trip', () => {
    let { s } = run(every(0, 6000, 40, { follow: false }));
    expect(s.view).toBe('showroom');
    s = run(every(6500, 12_000, 40), s).s;
    expect(s.view).toBe('showroom');
  });
  test('trip end keeps a manual Telemetry view (only Drive returns to the parked view)', () => {
    let s = pickLiveView(initialLiveView(), 'telemetry');
    s = run([...every(0, 500, 0), ...every(1000, 1500, 0, { trip: null })], s).s;
    expect(s.view).toBe('telemetry');
  });
  test('the reference drive with stops goes Showroom → Drive and stays there until the trip ends', () => {
    const S = referenceDrive().samples;
    let s = initialLiveView();
    const seen = new Set<string>();
    for (const x of S) { s = stepLiveView(s, { now: x.t, follow: true, tripKey: S[0].t, speed: x.speed, sampleT: x.t }); seen.add(s.view); }
    expect(s.view).toBe('drive');
    s = stepLiveView(s, { now: S[S.length - 1].t + 1000, follow: true, tripKey: null, speed: 0, sampleT: S[S.length - 1].t + 1000 });
    expect(s.view).toBe('showroom');
  });
});

describe('watch label says only what the phone knows', () => {
  const now = T0;
  test('never READY: CONNECTED needs the watch app talking, LOST needs it to have talked before', () => {
    const base = { enabled: true, native: true, paired: true, now };
    expect(watchLink({ ...base, lastHeard: now - 3000 }).label).toBe('WATCH CONNECTED');
    expect(watchLink({ ...base, lastHeard: now - WATCH_HEARD_MS - 1 }).kind).toBe('lost');
    expect(watchLink({ ...base, lastHeard: null }).kind).toBe('appClosed');
    expect(watchLink({ ...base, paired: false, lastHeard: null }).kind).toBe('unpaired');
    expect(watchLink({ ...base, native: false, lastHeard: null }).kind).toBe('unsupported');
    expect(watchLink({ ...base, enabled: false, lastHeard: now }).kind).toBe('off');
    for (const k of [now, null, now - 60_000]) expect(watchLink({ ...base, lastHeard: k }).label).not.toMatch(/READY/);
  });
});

function trip(over: Partial<TripSummary> = {}): TripSummary {
  const S = referenceDrive().samples;
  const t = summarize(7, S, 'daily');
  return { ...t, startedAt: S[0].t, endedAt: S[S.length - 1].t, source: 'obd', ...over };
}

describe('Trips → Last Drive', () => {
  test('picks the newest finished real trip; demo drives and the open trip are skipped', () => {
    const a = trip({ id: 1, startedAt: T0, endedAt: T0 + 60_000 });
    const b = trip({ id: 2, startedAt: T0 + 100_000, endedAt: T0 + 200_000, source: 'sim' });
    const c = trip({ id: 3, startedAt: T0 + 300_000, endedAt: null });
    expect(pickLastDrive([a, b, c])?.id).toBe(1);
    expect(pickLastDrive([b, c])).toBeNull();
  });
  test('capture labels come from evidence: no route → GPS unavailable, OBD drops counted, phone-only named', () => {
    const t = trip();
    expect(captureLabels({ ...t, shape: [] }, [])).toContain('GPS unavailable');
    const ev: TripEventRow[] = [{ id: 1, t: t.startedAt + 1000, kind: 'obdDrop', ms: null, score: null }, { id: 2, t: t.startedAt + 3000, kind: 'obdBack', ms: 2000, score: null }];
    expect(captureLabels(t, ev)).toContain('OBD gaps · 1');
    expect(captureLabels({ ...t, source: 'phone' }, [])[0]).toMatch(/Phone only/);
  });
  test('moments: bookmarks first, then Mark Issue, shifts, gaps; max 3; identity and time preserved', () => {
    const t = trip();
    const bm = [t.startedAt + 40_000, t.startedAt + 20_000];
    const ev: TripEventRow[] = [
      { id: 9, t: t.startedAt + 30_000, kind: 'diagMark', ms: null, score: null },
      { id: 11, t: t.startedAt + 50_000, kind: 'obdDrop', ms: null, score: null },
    ];
    const m = lastDriveMoments(t, bm, ev);
    expect(m.length).toBe(3);
    expect(m.map((x) => x.kind)).toEqual(['bookmark', 'bookmark', 'issue']);
    expect(m[0]).toMatchObject({ id: 'bm-1', t: t.startedAt + 20_000 });
    expect(m[1]).toMatchObject({ id: 'bm-2', t: t.startedAt + 40_000 });
    expect(m[2]).toMatchObject({ id: 'issue-9', t: t.startedAt + 30_000 });
    // with no marks, shifts and gaps fill in; an empty trip gives none
    const only = lastDriveMoments(t, [], [ev[1]]);
    expect(only.length).toBeLessThanOrEqual(3);
    expect(only.every((x) => x.t >= t.startedAt && x.t <= t.endedAt!)).toBe(true);
    expect(lastDriveMoments({ ...t, moments: [] }, [], [])).toEqual([]);
    // a bookmark from another day is not a moment of this drive
    expect(lastDriveMoments(t, [t.startedAt - 86_400_000], []).some((x) => x.kind === 'bookmark')).toBe(false);
  });
  test('seeking never invents a sample: out of range → null, inside → the sample at or after t', () => {
    const times = [1000, 1100, 1200, 1300];
    expect(sampleIndexAt(times, 1150)).toBe(2);
    expect(sampleIndexAt(times, 1000)).toBe(0);
    expect(sampleIndexAt(times, 1300 + 5000)).toBeNull();
    expect(sampleIndexAt(times, 1000 - 5000)).toBeNull();
    expect(sampleIndexAt([], 1000)).toBeNull();
  });
});

describe('Data tab', () => {
  test('groups readings into Thermals, Intake & Boost, Electrical and Other', () => {
    expect(readingGroup('oil')).toBe('Thermals');
    expect(readingGroup('coolant')).toBe('Thermals');
    expect(readingGroup('iat')).toBe('Intake & Boost');
    expect(readingGroup('cact')).toBe('Intake & Boost');
    expect(readingGroup('voltage')).toBe('Electrical');
    expect(readingGroup('fuel')).toBe('Other');
    const g = groupReadings(PIDS);
    expect(g.map((x) => x.group)).toEqual(['Thermals', 'Intake & Boost', 'Electrical', 'Other']);
    expect(g.reduce((a, x) => a + x.items.length, 0)).toBe(PIDS.length);
  });
  test('health lines keep no adapter, not read, read-no-fault and fault apart; faults lead', () => {
    const base = { status: 'live', phoneOnly: false, sim: false, mil: null, dtcs: null, pending: [], permanent: [] };
    expect(healthSummary({ ...base, status: 'idle' })[0].level).toBe('unknown');
    expect(healthSummary({ ...base, phoneOnly: true })[0].text).toMatch(/no OBD adapter/);
    const notRead = healthSummary(base);
    expect(notRead.every((l) => l.level === 'unknown')).toBe(true);
    const clean = healthSummary({ ...base, mil: false, dtcs: [] });
    expect(clean.map((l) => l.level)).toEqual(['ok', 'ok']);
    expect(clean[1].text).toMatch(/no stored codes/);
    const fault = healthSummary({ ...base, mil: false, dtcs: ['P0300'], pending: ['P0171'] });
    expect(fault[0].level).toBe('fault');
    expect(fault.find((l) => l.key === 'pending')?.text).toContain('P0171');
    expect(healthSummary({ ...base, sim: true, mil: false, dtcs: [] })[0].text).toMatch(/^DEMO/);
  });
  test('reading age: fresh, stale and never seen', () => {
    expect(readingAge(null).text).toBe('no reading yet');
    expect(readingAge(400).stale).toBe(false);
    expect(readingAge(12_000)).toEqual({ text: 'stale · 12 s old', stale: true });
  });
});

describe('settings compatibility', () => {
  test('old saved settings gain liveFollowMotion=true and keep the tire setup and learned circumference', () => {
    const saved: any = { tires: { front: '265/40ZR19', rear: '285/35ZR19' }, tireCircM: 2.071, tireCircSource: 'learned', tiresV: 99 };
    const s = migrateSaved(saved);
    expect(s.liveFollowMotion).toBe(true);
    expect(s.tireCircM).toBe(2.071);
    expect(s.tireCircSource).toBe('learned');
    expect(migrateSaved({ ...saved, liveFollowMotion: false }).liveFollowMotion).toBe(false);
  });
  test('the two speech switches became one: nothing that spoke before goes quiet', () => {
    const cues = (x: object) => migrateSaved(x as any).spokenCues;
    expect(migrateSaved(null).spokenCues).toBe('noWatch');
    expect(cues({ voiceCues: false, voiceCallouts: 'noWatch' })).toBe('noWatch');
    expect(cues({ voiceCues: false, voiceCallouts: 'off' })).toBe('off');
    expect(cues({ voiceCues: true, voiceCallouts: 'noWatch' })).toBe('always');
    expect(cues({ voiceCues: false, voiceCallouts: 'always' })).toBe('always');
    expect(cues({ spokenCues: 'off' })).toBe('off'); // a choice made since stays
  });
  test('this car is always the 6-speed manual, whatever an older build saved', () => {
    expect(migrateSaved({ transmission: 'AT' } as any).transmission).toBe('MT');
  });
});

describe('Live view: session end without a trip', () => {
  test('an automatic Drive returns to Showroom once the session ends with no trip; a reconnect holds it', () => {
    let { s } = run(every(0, 5000, 40, { trip: null }));
    expect(s.view).toBe('drive');
    s = stepLiveView(s, { now: T0 + 6000, follow: true, tripKey: null, speed: null, sampleT: null, connected: true }); // reconnecting
    expect(s.view).toBe('drive');
    s = stepLiveView(s, { now: T0 + 7000, follow: true, tripKey: null, speed: null, sampleT: null, connected: false });
    expect(s.view).toBe('showroom');
    // with a trip still open, a lost connection never flips the view (the trip lifecycle decides)
    let r = run(every(0, 5000, 40)).s;
    r = stepLiveView(r, { now: T0 + 6000, follow: true, tripKey: T0, speed: null, sampleT: null, connected: false });
    expect(r.view).toBe('drive');
  });
});

describe('Trip history recap consolidation', () => {
  test('recap replaces exactly one visible history row, without bypassing filters', () => {
    const a = trip({ id: 1, startedAt: T0, endedAt: T0 + 60_000 });
    const b = trip({ id: 2, startedAt: T0 + 100_000, endedAt: T0 + 200_000 });
    const demo = trip({ id: 3, source: 'sim', startedAt: T0 + 300_000, endedAt: T0 + 400_000 });
    const all = [demo, b, a];
    expect(partitionTripHistory(all, all)).toEqual({ recap: b, history: [demo, a] });
    expect(partitionTripHistory([a], all)).toEqual({ recap: null, history: [a] });
    expect(partitionTripHistory([demo], all)).toEqual({ recap: null, history: [demo] });
    expect(partitionTripHistory([], all)).toEqual({ recap: null, history: [] });
  });
});
