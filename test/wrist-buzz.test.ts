/** On a drive the wrist buzzes for shifts and danger, nothing else (Jay, 2026-12-25). */
import { expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PHONE_TO_WRIST } from '../src/wear/watchBridge';
import { wristAlert } from '../src/wear/watchCoach';

const wear = (f: string) => readFileSync(join(__dirname, '../wear/app/src/main/java/com/jay/zlink/wear', f), 'utf8');

test('phone cues: only oil pressure and low voltage reach the wrist', () => {
  expect(Object.keys(PHONE_TO_WRIST).sort()).toEqual(['lowVoltage', 'oilPressure']);
});

test('oil warm-up is silent and never hides a danger buzz', () => {
  expect(wristAlert(['warmup'])).toBeNull();
  expect(wristAlert(['warmup', 'heat'])).toBe('heat');
  expect(wristAlert(['knock'])).toBe('knock');
});

test('a hand resting on the shifter and the cool-down do not buzz', () => {
  expect(wear('WearBackgroundSessionService.kt')).not.toContain('"shifterRest")\n        LiveState');
  expect(wear('CooldownAlarm.kt')).not.toContain('HapticEngine');
  expect(wear('ZLinkWearListenerService.kt')).toMatch(/cooldown_prompt" -> \{(?:(?!HapticEngine)[\s\S])*?CooldownAlarm\.schedule/);
});

test('no "drive started" notification while ZLink is already open on the watch', () => {
  expect(wear('WakeNotice.kt')).toMatch(/fun show\(c: Context\) \{\n\s+if \(LiveState\.onScreen\.value\) return/);
});
