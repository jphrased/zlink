import { useSyncExternalStore } from 'react';
import { engine } from '../telemetry/engine';
export const useEngine = () => useSyncExternalStore(engine.subscribe, engine.getSnapshot);
