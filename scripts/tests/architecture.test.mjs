import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSource, checkViewer } from '../check-architecture.mjs';

const core = 'packages/telemetry-core/src/';
test('core imports cannot escape into app infrastructure, even through type imports', () => {
  const violations = checkSource(core + 'shiftLight.ts', "import type { Settings } from '../../../src/telemetry/settings';");
  assert.equal(violations.length, 1);
});
test('core avoids external dependencies and dynamic loading', () => {
  assert.equal(checkSource(core + 'test.ts', "export { Storage } from 'expo-sqlite';").length, 1);
  assert.equal(checkSource(core + 'test.ts', "const x = import('react-native');").length, 1);
  assert.equal(checkSource(core + 'test.ts', "const x = require(name);").length, 1);
});
test('shared core and configuration can be imported by domain code', () => {
  assert.deepEqual(checkSource(core + 'domain/coach.ts', "import T from '../../shared/shift-light.json'; import type { Sample } from '../types';"), []);
});
test('new domain code cannot import network clients, simulations or rendering', () => {
  for (const path of ['llm','fixtures','simScript','cockpit/rz34Mesh','viewer']) {
    assert.equal(checkSource(core + 'domain/trip.ts', "import x from '../" + path + "';").length, 1);
  }
});
test('viewer guard rejects committed changes and dirty working tree', () => {
  assert.deepEqual(checkViewer('base','base',''), []);
  assert.equal(checkViewer('base','other','').length, 1);
  assert.equal(checkViewer('base','base','?? shared/viewer/new.js').length, 1);
});
