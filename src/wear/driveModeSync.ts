import { onSettings, settings } from '../telemetry/settings';
import { setWatchDriveMode } from './watchBridge';

/** The driving mode has one home, the phone's setting. Called once at app start: the watch follows it from then on. */
export function syncDriveMode() {
  const push = () => setWatchDriveMode(settings().driveMode);
  push();
  return onSettings(push);
}
