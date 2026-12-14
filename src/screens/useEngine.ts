import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { engine, EngineState } from '../telemetry/engine';

/** Whole engine state: re-renders on every notify (~30 fps while live). Prefer useEngineSel in new code. */
export const useEngine = () => useSyncExternalStore(engine.subscribe, engine.getSnapshot);

const shallowEq = (a: any, b: any) => {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.is(a[k], b[k]));
};

/**
 * Subscribe to one slice of the engine. The component re-renders only when the slice changes (shallow
 * compare), and at most every `minMs` (0 = immediately). Numeric labels use ~200 ms (5 Hz) so gauges stay
 * smooth while the text doesn't thrash the JS thread; shift state uses 0 so it is never late.
 */
export function useEngineSel<T>(sel: (s: EngineState) => T, minMs = 0): T {
  const selRef = useRef(sel); selRef.current = sel;
  const [val, setVal] = useState(() => sel(engine.getSnapshot()));
  const cur = useRef(val);
  useEffect(() => {
    let last = 0, timer: ReturnType<typeof setTimeout> | null = null;
    const push = () => {
      timer = null; last = Date.now();
      const next = selRef.current(engine.getSnapshot());
      if (!shallowEq(cur.current, next)) { cur.current = next; setVal(next); }
    };
    const on = () => {
      if (!minMs) return push();
      if (timer) return;
      const wait = minMs - (Date.now() - last);
      if (wait <= 0) push(); else timer = setTimeout(push, wait);
    };
    const off = engine.subscribe(on);
    on();
    return () => { off(); if (timer) clearTimeout(timer); };
  }, [minMs]);
  return val;
}
