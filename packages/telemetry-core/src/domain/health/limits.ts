/**
 * Heat limits, one set for the phone, the watch and Studio (approved by Jay 2026-12-25). ZLink's own numbers: Nissan
 * publishes none in degrees. The two warnings are the defaults in Garage, where they can be moved.
 */
export const OIL_HOT_C = 118.3; // 245 °F: warning
export const COOLANT_WARM_C = 104.4; // 220 °F: "Hot" in the trip report, and the Engine Health cruise check
export const COOLANT_HOT_C = 108; // 226 °F: warning
export const cToF = (c: number) => c * 1.8 + 32;
