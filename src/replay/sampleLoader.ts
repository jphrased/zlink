/**
 * Loads one trip's samples for replay with explicit states, so a failed read never leaves a spinner and a slow
 * response for a previous trip never flashes in a newly opened one. Pure (the load function is injected); the trip
 * screens use it through useTripSamples.
 */
export type LoadState<T> =
  | { status: 'loading'; tripId: number }
  | { status: 'loaded'; tripId: number; samples: T[] } // 2+ samples: replayable
  | { status: 'single'; tripId: number; samples: T[] } // exactly one sample: shown, not playable
  | { status: 'empty'; tripId: number; samples: T[] }
  | { status: 'failed'; tripId: number; error: string };

export class SampleLoader<T> {
  state: LoadState<T>;
  private req = 0;
  private ls = new Set<() => void>();
  constructor(private load: (tripId: number) => Promise<T[]>, tripId: number) { this.state = { status: 'loading', tripId }; }
  subscribe = (l: () => void) => { this.ls.add(l); return () => { this.ls.delete(l); }; };
  get = () => this.state;
  private emit(s: LoadState<T>) { this.state = s; this.ls.forEach((l) => l()); }
  /** Start (or retry) loading `tripId`. Responses for an older request are dropped. */
  async open(tripId: number): Promise<LoadState<T>> {
    const my = ++this.req;
    this.emit({ status: 'loading', tripId });
    let next: LoadState<T>;
    try {
      const s = await this.load(tripId);
      next = s.length === 0 ? { status: 'empty', tripId, samples: s } : s.length === 1 ? { status: 'single', tripId, samples: s } : { status: 'loaded', tripId, samples: s };
    } catch (e) {
      next = { status: 'failed', tripId, error: e instanceof Error ? e.message : String(e) };
    }
    if (my !== this.req) return this.state; // superseded by a newer open (another trip, or a retry)
    this.emit(next);
    return next;
  }
  retry() { return this.open(this.state.tripId); }
  dispose() { this.req++; this.ls.clear(); }
}
export const samplesOf = <T,>(s: LoadState<T>): T[] | null => ('samples' in s ? s.samples : null);
