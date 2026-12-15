import { describe, expect, test } from '@jest/globals';
/**
 * Telemetry stays truthful across phone, watch and replay: one charge-air rule (pre-turbo PID 0F is intake air,
 * never heat soak), recordings carry their own sensor location (old trips: unknown, never today's Garage setting),
 * phone and watch use the same Garage thresholds and freshness, and missing readings are gaps, not zeros.
 */
import * as fs from 'fs';
import * as path from 'path';
import { pullSession } from '../src/telemetry/simScript';
import { chargeAirTemp, iatLabel, recordedIatLocation } from '../packages/telemetry-core/src/chargeAir';
import { isHeatSoak, liveAlerts, AlertInput } from '../src/telemetry/alerts';
import { settings, setSettings } from '../src/telemetry/settings';
import { summarize, createTrip, appendSamples, finishTrip } from '../src/db/trips';
import { timeInRange } from '../src/telemetry/histogram';
import { toCoachFrame, TEMP_FRESH_MS, WatchAlerts, watchTempLimits } from '../src/wear/watchCoach';
import { laneSegments } from '../src/ui/laneSegments';
import type { Sample } from '../src/telemetry/types';

const base = pullSession({}, 2).samples;
/** a hot intake reading on PID 0F and nothing else: the pre-turbo-only trip from the acceptance check */
const preTurboOnly: Sample[] = base.map((x) => ({ ...x, v: (({ cact: _c, ...rest }) => ({ ...rest, iat: 68 }))(x.v) }));
const alertIn = (v: Record<string, number | undefined>): AlertInput => ({ v, rpm: 3000, speed: 60, warmupSec: null, cooldownSec: 0, knockRetard: 0, soak: null, opc: null, reconnecting: false, now: 0 });
const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('charge-air source rule', () => {
  test('pre-turbo PID 0F: labelled intake air, charge air unavailable, no heat-soak alert or health time', () => {
    const set = { ...settings(), iatLocation: 'preTurbo' as const, catHotC: 57.2 };
    expect(chargeAirTemp({ iat: 68 }, 'preTurbo')).toBeUndefined();
    expect(iatLabel('preTurbo')).toMatch(/^Intake air/);
    expect(isHeatSoak({ iat: 68 }, set)).toBe(false);
    expect(liveAlerts(alertIn({ iat: 68, oil: 95 }), set, 'imperial').some((a) => a.id === 'heatSoak')).toBe(false);
    const s = summarize(1, preTurboOnly, 'daily', 'preTurbo');
    expect(s.maxCat).toBeNull();
    expect(s.maxIntake).toBe(68);
    expect(s.health?.heatSoakSec).toBe(0);
    expect(s.sensors).toEqual({ iatLocation: 'preTurbo' });
    expect(timeInRange(preTurboOnly, 'cat', 'preTurbo').totalSamples).toBe(0);
    // the watch never buzzes "charge air" from it
    const w = new WatchAlerts();
    const out = preTurboOnly.slice(0, 50).map((x) => w.feed(toCoachFrame(x, null, null, 'preTurbo'), watchTempLimits(set)));
    expect(out.some((o) => o.heatReason === 'charge air')).toBe(false);
    expect(toCoachFrame(preTurboOnly[0], null, null, 'preTurbo').iatC).toBeNull();
  });
  test('post-intercooler PID 0F, or a dedicated CAT channel with a pre-turbo PID 0F, IS charge air', () => {
    const set = { ...settings(), catHotC: 57.2 };
    expect(isHeatSoak({ iat: 68 }, { ...set, iatLocation: 'postIc' })).toBe(true);
    expect(isHeatSoak({ iat: 30, cact: 68 }, { ...set, iatLocation: 'preTurbo' })).toBe(true);
    expect(summarize(1, preTurboOnly, 'daily', 'postIc').maxCat).toBe(68);
    const w = new WatchAlerts();
    expect(w.feed(toCoachFrame(preTurboOnly[0], null, null, 'postIc'), watchTempLimits(set)).heatReason).toBe('charge air');
  });
  test('recordings carry their sensor location; older trips are unknown regardless of the Garage setting', async () => {
    setSettings({ iatLocation: 'preTurbo' });
    const id = await createTrip(preTurboOnly[0].t, 'daily');
    await appendSamples(id, preTurboOnly);
    setSettings({ iatLocation: 'postIc' }); // changed after the drive: must not reinterpret it
    const s = (await finishTrip(id, preTurboOnly[preTurboOnly.length - 1].t, 'daily', 'obd'))!;
    expect(s.sensors?.iatLocation).toBe('preTurbo');
    expect(s.maxCat).toBeNull();
    // an older summary with no sensor metadata
    const old = { maxCat: 61 } as { sensors?: { iatLocation: string } };
    expect(recordedIatLocation(old)).toBe('unknown');
    expect(chargeAirTemp({ iat: 61 }, 'unknown')).toBeUndefined();
    expect(iatLabel('unknown')).toMatch(/location unknown/);
    setSettings({ iatLocation: 'postIc' });
  });
});

describe('phone and watch agree on thermal warnings', () => {
  test('after a Garage threshold change both warn at the same reading', () => {
    setSettings({ oilHotC: 110, coolantHotC: 100, catHotC: 50 });
    const set = settings();
    const lim = watchTempLimits(set);
    expect(lim).toEqual({ oilC: 110, coolC: 100, catC: 50 });
    for (const [oil, expectWarn] of [[109, false], [111, true]] as const) {
      const phone = liveAlerts(alertIn({ oil }), set, 'metric').some((a) => a.id === 'oilHot');
      const watch = new WatchAlerts().feed({ t: 0, rpm: 3000, kph: 60, throttle: 20, boostKpa: 0, gear: 3, oilC: oil, coolC: 90, iatC: null, knockDeg: null, slipPct: null }, lim).heatReason === 'oil';
      expect(phone).toBe(expectWarn);
      expect(watch).toBe(expectWarn);
    }
    setSettings({ oilHotC: 130, coolantHotC: 107.2, catHotC: 57.2 });
  });
  test('stale temperatures never drive a wrist heat cue; the watch face uses the same freshness window', () => {
    const x = { ...base[0], v: { ...base[0].v, oil: 140 } };
    expect(toCoachFrame(x, null, null, 'postIc', { oil: TEMP_FRESH_MS + 1 }).oilC).toBeNull();
    expect(toCoachFrame(x, null, null, 'postIc', { oil: 500 }).oilC).toBe(140);
    const core = read('wear/app/src/main/java/com/jay/zlink/wear/CockpitCore.kt');
    expect(core).toMatch(new RegExp(`FRESH_MS = ${TEMP_FRESH_MS.toLocaleString('en-US').replace(',', '_')}L`));
  });
  test('frame contract: charge-air limit reaches the watch, older watches ignore it, older phones get the 57.2 °C default', () => {
    expect(read('src/telemetry/engine.ts')).toMatch(/catLimC: lim\.catC/);
    const frame = read('wear/app/src/main/java/com/jay/zlink/wear/TelemetryFrame.kt');
    expect(frame).toMatch(/catLimC = o\.num\("catLimC"\)/);
    expect(read('wear/app/src/main/java/com/jay/zlink/wear/ZLinkWatchApp.kt')).toMatch(/f\.catLimC \?: 57\.2/);
  });
});

describe('missing readings are gaps, measured zero is a value', () => {
  test('a trip with no oil data draws no oil line; a gap splits the line; zero is drawn', () => {
    expect(laneSegments([null, null, null], 100, 50)).toEqual([]);
    expect(laneSegments([90, 91, null, null, 95], 100, 50)).toHaveLength(2);
    const zero = laneSegments([0, 0, 0], 100, 50, 0, 10);
    expect(zero).toHaveLength(1);
    expect(zero[0].split(' ')).toHaveLength(3);
  });
  test('TripDetail and MultiChart map a missing oil / charge-air sample to null, never 0', () => {
    const td = read('src/screens/TripDetail.tsx');
    expect(td).not.toMatch(/s\.v\.oil \?\? 0/);
    expect(td).not.toMatch(/s\.v\.cact \?\? s\.v\.iat \?\? 0/);
    expect(read('src/ui/MultiChart.tsx')).toMatch(/laneSegments/);
  });
});
