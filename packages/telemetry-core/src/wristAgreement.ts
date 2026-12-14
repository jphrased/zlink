/**
 * Wrist classifier vs OBD gear, for post-drive review. The watch's calibrated shifter classifier turns each
 * right-wrist throw into a candidate gear ('1'..'6', 'R') or Unknown (null). This compares those candidates
 * with the gear changes the car itself confirmed (ratio gear from rpm + speed, valid OBD data only) and
 * records one outcome per event:
 *
 *   agree          a confirmed gear change with a throw that named the new gear
 *   disagree       a confirmed gear change with a throw that named a different gear
 *   uncertain      a confirmed gear change with a throw the classifier called Unknown
 *   missed         a confirmed gear change with no throw at all (the wrist missed it)
 *   falsePositive  a throw with no gear change around it (steering, reaching, resting the hand)
 *   unverified     a throw while no valid OBD gear was available (phone-only, simulator, link lost)
 *
 * A throw belongs to a change when it lands between AGREE_PRE_MS before and AGREE_POST_MS after the change
 * (the throw is reported when the hand settles, the gear is confirmed after the clutch is out, so either can
 * come first). Closest throw wins. This only records: it never changes the gear shown or any shift cue.
 *
 * Mirrored line for line by wear/.../WristAgreement.kt; both run shared/wrist-agreement-vectors.json.
 */
export const AGREE_PRE_MS = 1500;
export const AGREE_POST_MS = 1000;

export type AgreementKind = 'agree' | 'disagree' | 'uncertain' | 'missed' | 'falsePositive' | 'unverified';
export type AgreementRecord = { t: number; kind: AgreementKind; from: number | null; to: number | null; cand: string | null; throwT: number | null };
export const AGREEMENT_KINDS: AgreementKind[] = ['agree', 'disagree', 'uncertain', 'missed', 'falsePositive', 'unverified'];

type PendingThrow = { t: number; cand: string | null };
type PendingChange = { t: number; from: number; to: number };

export class WristAgreement {
  private lastGear: number | null = null;
  private throws: PendingThrow[] = [];
  private changes: PendingChange[] = [];
  readonly records: AgreementRecord[] = [];
  readonly stats: Record<AgreementKind, number> = { agree: 0, disagree: 0, uncertain: 0, missed: 0, falsePositive: 0, unverified: 0 };

  /** A wrist throw: cand = classified gear or null (Unknown); valid = a valid OBD gear was available then. */
  wristThrow(t: number, cand: string | null, valid: boolean) {
    this.tick(t);
    if (!valid) { this.emit({ t, kind: 'unverified', from: null, to: null, cand, throwT: t }); return; }
    this.throws.push({ t, cand });
  }

  /** Confirmed gear from valid OBD data (null = neutral / clutch in / unknown: not a change by itself). */
  gear(t: number, g: number | null) {
    this.tick(t);
    if (g == null) return;
    if (this.lastGear != null && g !== this.lastGear) this.changes.push({ t, from: this.lastGear, to: g });
    this.lastGear = g;
  }

  /** OBD gear not valid any more (link lost, simulator, phone-only): the gap is not a gear change. */
  invalidate(t: number) { this.tick(t); this.lastGear = null; }

  tick(now: number) {
    while (this.changes.length > 0 && now - this.changes[0].t > AGREE_POST_MS) {
      const ch = this.changes.shift()!;
      let best = -1;
      let bestD = Number.POSITIVE_INFINITY;
      for (let i = 0; i < this.throws.length; i++) {
        const d = this.throws[i].t - ch.t;
        if (d >= -AGREE_PRE_MS && d <= AGREE_POST_MS && Math.abs(d) < bestD) { best = i; bestD = Math.abs(d); }
      }
      if (best < 0) { this.emit({ t: ch.t, kind: 'missed', from: ch.from, to: ch.to, cand: null, throwT: null }); continue; }
      const th = this.throws.splice(best, 1)[0];
      const kind: AgreementKind = th.cand == null ? 'uncertain' : th.cand === String(ch.to) ? 'agree' : 'disagree';
      this.emit({ t: ch.t, kind, from: ch.from, to: ch.to, cand: th.cand, throwT: th.t });
    }
    while (this.throws.length > 0 && now - this.throws[0].t > AGREE_PRE_MS + AGREE_POST_MS) {
      const th = this.throws.shift()!;
      this.emit({ t: th.t, kind: 'falsePositive', from: null, to: null, cand: th.cand, throwT: th.t });
    }
  }

  /** End of drive: settle everything still open. */
  finish(now: number) { this.tick(now + AGREE_PRE_MS + AGREE_POST_MS + 1); }

  /** One line for the black box / recap, e.g. "wrist vs OBD: 12 agree · 1 disagree · 2 unknown · 1 missed · 3 false". */
  summary(): string {
    const s = this.stats;
    return `wrist vs OBD: ${s.agree} agree · ${s.disagree} disagree · ${s.uncertain} unknown · ${s.missed} missed · ${s.falsePositive} false · ${s.unverified} unverified`;
  }

  private emit(r: AgreementRecord) { this.records.push(r); this.stats[r.kind]++; }
}
