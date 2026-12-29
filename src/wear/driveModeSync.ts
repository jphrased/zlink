import { onSettings, settings } from '../telemetry/settings';
import { setWatchDriveMode } from './watchBridge';

/** The driving mode has one home, the phone's setting; a pick on the watch changes that setting. Called once at app start. */
export function syncDriveMode() {
  const push = () => setWatchDriveMode(settings().driveMode);
  push();
  return onSettings(push);
}
