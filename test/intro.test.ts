import { describe, expect, test } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const root = path.join(__dirname, '..');

describe('intro video', () => {
  test('plays on every fresh start: no seen-once flag gates it', () => {
    const app = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8');
    const intro = fs.readFileSync(path.join(root, 'src/screens/IntroVideo.tsx'), 'utf8');
    expect(app).toMatch(/\[intro, setIntro\] = useState\(true\)/);
    expect(app).toContain('<IntroVideo');
    expect(app + intro).not.toMatch(/introSeen|introFlag|Storage/);
  });

  test('tap to skip: the touch target sits above the video, never wraps it (Android VideoView eats touches)', () => {
    const intro = fs.readFileSync(path.join(root, 'src/screens/IntroVideo.tsx'), 'utf8');
    const body = intro.slice(intro.indexOf('  return (\n'));
    expect(body).not.toMatch(/<Pressable|<Touchable/);
    const video = body.indexOf('<VideoView');
    const skip = body.indexOf('onResponderGrant={finish}');
    expect(video).toBeGreaterThan(0);
    expect(skip).toBeGreaterThan(video); // a later sibling is hit-tested first
    expect(body.slice(video, skip)).toMatch(/\/>/); // VideoView closed before the skip layer opens
    expect(intro).toMatch(/player\.muted = true; player\.pause\(\)/); // skipping stops the sound
  });

  test('bundled clip is present and small', () => {
    const size = fs.statSync(path.join(root, 'assets', 'intro.mp4')).size;
    expect(size).toBeGreaterThan(100_000);
    expect(size).toBeLessThan(3_000_000);
  });
});
