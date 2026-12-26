/**
 * Tiles and settings that depend on a reading not every car sends. They stay hidden until that reading exists, and come back
 * by themselves when the car (or a Nissan code found with the scanner) sends it. The demo drive simulates most of them.
 * Pure on purpose: the tests run these without a phone.
 */
type Values = Record<string, number | undefined>;

/** VR30DDTT HEALTH cells worth drawing. Knock guessed from ignition timing is not a reading. */
export function healthCells(v: Values, knockEstimated: boolean, taperKpa: number) {
  return {
    ic: v.cact != null || v.iat != null,
    knock: !knockEstimated && v.knock != null,
    wastegate: v.wgdc != null,
    taper: v.map != null && taperKpa > 3,
  };
}

/** Garage settings that only act on a reading the car may not send. One you've switched on always stays, so you can undo it. */
export function vehicleSettings(i: { pids: string[]; slots: string[]; opcDelete: boolean; upgradedHx: boolean; dtcs: string[] }) {
  const iat = i.pids.includes('iat'), charge = iat || i.pids.includes('cact') || i.slots.includes('cact');
  return {
    iatLocation: iat,
    chargeLimit: charge,
    upgradedHx: charge || i.upgradedHx,
    opcDelete: i.opcDelete || i.slots.includes('oilPress') || i.dtcs.includes('P06DA'),
  };
}
