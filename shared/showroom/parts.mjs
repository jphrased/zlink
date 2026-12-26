// X-Ray: which parts can be tapped, and the readings each one shows. Pure text, no drawing; tested in test/xray-parts.test.ts.
//
// Only parts the RZ34 sends a reading for are here. Charge coolers, brakes, suspension, wheels and driveshaft have none, so they
// can't be tapped. A reading that is missing right now is left out, never shown as a zero or a guess.
const finite = Number.isFinite;
const whole = (v, unit) => (finite(v) ? [Math.round(v).toLocaleString("en-US"), unit] : null);
const fahrenheit = (f, metric) => (finite(f) ? whole(metric ? (f - 32) / 1.8 : f, metric ? "°C" : "°F") : null);
const celsius = (c, metric) => (finite(c) ? fahrenheit(c * 1.8 + 32, metric) : null);

function boost(psi, metric) {
  if (!finite(psi)) return null;
  const text = metric ? (psi * 0.0689476).toFixed(2) : psi.toFixed(1);
  return [text.replace(/^-(0\.0+)$/, "$1"), metric ? "bar" : "psi"];
}
/** The oxygen sensor tops out at lambda 2 when the engine cuts fuel off the gas. That is the end of its scale, not a mixture. */
function mixture(p) {
  if (!finite(p.lambda) || !(p.rpm > 0)) return null;
  return p.lambda > 1.95 ? ["Fuel cut", ""] : [(p.lambda * 14.7).toFixed(1), "AFR"];
}

const PARTS = {
  Engine: ["Engine", (p, m) => [
    ["RPM", whole(p.rpm, "")], ["Coolant", fahrenheit(p.coolantTemp, m)], ["Oil", fahrenheit(p.oilTemp, m)],
    ["Load", whole(p.loadPct, "%")], ["Torque", whole(p.torquePct, "%")], ["Timing", finite(p.timingDeg) ? [p.timingDeg.toFixed(1), "°"] : null],
  ]],
  Turbos: ["Turbos", (p, m) => [["Boost", boost(p.boostPsi, m)], ["Turbo speed", whole(p.turboRpm, "rpm")],
    // seconds from 1.5 to 7.3 psi on the last drive with a comparable pull (Engine Health), not a live reading
    ["Last boost build", finite(p.boostBuildS) ? [p.boostBuildS.toFixed(2), "s"] : null]]],
  AirBoxes: ["Air intake", (p, m) => [["Intake air", celsius(p.intakeC, m)]]],
  Exhaust: ["Exhaust", (p, m) => [["Catalyst", celsius(p.catC, m)], ["Fuel mixture", mixture(p)]]],
  // the car has no gear sensor: no gear while it is running means neutral, clutch in, or not certain yet
  Gearbox: ["Gearbox", (p) => [["Gear, from rpm and speed", finite(p.gear) ? [String(p.gear), ""] : finite(p.rpm) ? ["–", ""] : null]]],
};

export const TAPPABLE = Object.keys(PARTS);

/** What to write for a tapped part: its name and [label, value, unit] rows. No rows = nothing is being read now. */
export function partReadings(name, packet, metric = false) {
  const [title, rows] = PARTS[name];
  return { title, rows: rows(packet ?? {}, metric).flatMap(([label, value]) => (value ? [[label, ...value]] : [])) };
}
