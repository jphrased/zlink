import { describe, expect, test } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const root = path.join(__dirname, '..');

describe('intro video', () => {
  test('plays on every fresh start: no seen-once flag gates it', () => {
    const app = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8');
    const intro = fs.readFileSync(path.join(root, 'src/screens/IntroVideo.tsx'), 'utf8');
    expect(app).toMatch(/useState\(true\)/);
    expect(app).toContain('<IntroVideo');
    expect(app + intro).not.toMatch(/introSeen|introFlag|Storage/);
  });

  test('bundled clip is present and small', () => {
    const size = fs.statSync(path.join(root, 'assets', 'intro.mp4')).size;
    expect(size).toBeGreaterThan(100_000);
    expect(size).toBeLessThan(3_000_000);
  });
});
