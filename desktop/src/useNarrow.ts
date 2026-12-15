import { useEffect, useState } from 'react';

/** Below this width the Trips sidebar and the Replay inspector become labelled overlay drawers that start closed. */
export const NARROW_PX = 1100;

export function useNarrow(px = NARROW_PX): boolean {
  const q = `(max-width: ${px}px)`;
  const mm = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q) : null;
  const [narrow, setNarrow] = useState(() => !!mm?.matches);
  useEffect(() => {
    if (!mm) return;
    const on = () => setNarrow(mm.matches);
    on();
    mm.addEventListener('change', on);
    return () => mm.removeEventListener('change', on);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  return narrow;
}
