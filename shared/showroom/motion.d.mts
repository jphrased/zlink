/** Types for the parts of motion.mjs that ZLink Studio's Road view (desktop/src/road) uses. */
export type MotionPacket = { t: number; speedMph: number | null; rpm?: number | null; throttle?: number | null; boostPsi?: number | null; gear?: number | null; turnG?: number | null };
export type Motion = { live: boolean; mps: number; accelG: number; turnG: number; braking: boolean; brake: number };
export function createMotion(): { read(p: MotionPacket, now: number): void; step(dt: number, now: number): Motion; state: Motion };
export function damp(from: number, to: number, rate: number, dt: number): number;
