import { describe, expect, it } from '@jest/globals';
/**
 * Studio redesign (phase 3): the Replay inspector's Moments list and the Compare suitability checks.
 * Moments: marked moments first, rough shifts on top of the shift group, trip order otherwise, empty groups
 * dropped. Compare: a number is never presented as a result when the runs are not matched.
 */
import { momentGroups, type Marker } from '../desktop/src/workspace';
import { compareChecks } from '../desktop/src/compare';
import { compareSetups, type PullAB } from '@core/abtest';

const mk = (ms: number, kind: Marker['kind'], bad = false): Marker => ({ ms, kind, label: `${kind}@${ms}`, bad });

describe('Moments groups', () => {
  it('orders marked, shifts (rough first), pulls, link, other and drops empty groups', () => {
    const g = momentGroups([mk(9000, 'pull'), mk(5000, 'shift'), mk(7000, 'shift', true), mk(8000, 'bookmark'), mk(1000, 'issue', true), mk(3000, 'gap', true), mk(2000, 'link', true)]);
    expect(g.map((x) => x.key)).toEqual(['marked', 'shifts', 'pulls', 'link']);
    expect(g[0].items.map((m) => m.ms)).toEqual([1000, 8000]);
    expect(g[1].items.map((m) => m.ms)).toEqual([7000, 5000]);
    expect(g[3].items.map((m) => m.ms)).toEqual([2000, 3000]);
  });
  it('is empty for no markers', () => { expect(momentGroups([])).toEqual([]); });
});

const pull = (over: Partial<PullAB>): PullAB => ({
  tripId: 1, t: 0, gear: 3, ambientC: 20, slopePct: 0, w3065: 4.2, w4065: 2.1, spoolRpm: 3200, taperPct: 5, peakWhp: 330,
  catStart: 30, catRise: 8, catRecoverSec: 40, ...over,
});
const side = (id: string, pulls: PullAB[], simulated = false) => ({ id, title: id, simulated, pulls });

describe('Compare checks', () => {
  it('matched real runs give no stop', () => {
    const a = [pull({}), pull({ w3065: 4.3 })], b = [pull({ tripId: 2 }), pull({ tripId: 2, w3065: 4.1 })];
    const c = compareChecks(side('a', a), side('b', b), compareSetups(a, b, 'power'));
    expect(c.filter((x) => x.level === 'stop')).toEqual([]);
  });
  it('flags simulated vs real, same trip, too few pulls and no common gear', () => {
    const a = [pull({})], b = [pull({ gear: 5 })];
    const c = compareChecks(side('a', a), side('a', b, true), compareSetups(a, b, 'power'));
    const t = c.filter((x) => x.level === 'stop').map((x) => x.text).join(' | ');
    expect(t).toMatch(/same trip/);
    expect(t).toMatch(/simulated/);
    expect(t).toMatch(/no matched runs/);
  });
  it('warns on different charge-air start and counts left-out pulls', () => {
    const a = [pull({}), pull({}), pull({ slopePct: 5 })], b = [pull({ catStart: 45 }), pull({ catStart: 46 })];
    const c = compareChecks(side('a', a), side('b', b), compareSetups(a, b, 'power'));
    expect(c.some((x) => x.level === 'warn' && /charge-air/.test(x.text))).toBe(true);
    expect(c.some((x) => x.level === 'info' && /1 pull left out/.test(x.text))).toBe(true);
  });
  it('both sides simulated is a warning, not a stop', () => {
    const a = [pull({}), pull({})], b = [pull({}), pull({})];
    const c = compareChecks(side('a', a, true), side('b', b, true), compareSetups(a, b, 'power'));
    expect(c.find((x) => /DEMO/.test(x.text))?.level).toBe('warn');
  });
});
