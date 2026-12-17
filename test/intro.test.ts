import { beforeEach, describe, expect, test } from '@jest/globals';
import { Storage } from 'expo-sqlite/kv-store';
import { INTRO_KEY, markIntroSeen, shouldShowIntro } from '../src/ui/introFlag';
import * as fs from 'fs';
import * as path from 'path';

describe('first-launch intro video', () => {
  beforeEach(() => { Storage.removeItemSync(INTRO_KEY); });

  test('shows on a fresh install', () => {
    expect(shouldShowIntro()).toBe(true);
  });

  test('never shows again once seen or skipped', () => {
    markIntroSeen();
    expect(shouldShowIntro()).toBe(false);
    expect(shouldShowIntro()).toBe(false);
  });

  test('bundled clip is present and small', () => {
    const size = fs.statSync(path.join(__dirname, '..', 'assets', 'intro.mp4')).size;
    expect(size).toBeGreaterThan(100_000);
    expect(size).toBeLessThan(3_000_000);
  });
});
