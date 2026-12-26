import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { summarizeDna, type DriverDna, type HandlingStat, type UpshiftStat } from '../../packages/telemetry-core/src/domain/driver/shifts';
import { brakingText, corneringText, gearText, gees, handlingLevel, handlingLine, headline, learnedGears, levelText, revMatchText, seconds, subline } from '../../packages/telemetry-core/src/domain/driver/text';
import { type DnaView, useDna } from '../telemetry/driverDna';
import { SectionTitle } from '../ui/components';
import { C, F, RADIUS, themed } from '../ui/theme';

const day = (t: number, withYear = false) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}) });

/** Live > Showroom, under Last Drive: one card, the rest is behind the tap. */
export function DriverDnaCard({ width }: { width: number }) {
  const v = useDna();
  const [open, setOpen] = useState(false);
  const dna = useMemo(() => summarizeDna(v.drives ?? []), [v.drives]);
  if (!v.drives) return null;
  return (
    <>
      <DnaCardFace width={width} dna={dna} backfill={v.backfill} onPress={() => setOpen(true)} />
      {open && <DnaPage v={v} dna={dna} onClose={() => setOpen(false)} />}
    </>
  );
}

function DnaCardFace({ width, dna, backfill, onPress }: { width: number; dna: DriverDna; backfill: DnaView['backfill']; onPress: () => void }) {
  const x = useS();
  const sub = backfill ? `Reading earlier drives: ${backfill.done} of ${backfill.of}` : subline(dna);
  const handling = backfill ? '' : handlingLine(dna);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Driver DNA. ${headline(dna)}. ${sub} ${handling}`} style={({ pressed }) => [x.card, { width }, pressed && { opacity: 0.75 }]}>
      <View style={x.row}>
        <Text style={[x.cardLabel, { flex: 1 }]}>DRIVER DNA</Text>
        {dna.upshifts > 0 && <Text style={x.chip}>{learnedGears(dna).length} OF {dna.gears.length} UPSHIFTS LEARNED</Text>}
      </View>
      <View style={x.row}>
        <View style={{ flex: 1 }}>
          <Text style={x.main}>{headline(dna)}</Text>
          <Text style={x.sub}>{sub}</Text>
          {!!handling && <Text style={x.sub}>{handling}</Text>}
        </View>
        <Text style={{ color: C.accent, fontFamily: F.head, fontSize: 18 }}>›</Text>
      </View>
    </Pressable>
  );
}

function DnaPage({ v, dna, onClose }: { v: DnaView; dna: DriverDna; onClose: () => void }) {
  const x = useS();
  const [list, setList] = useState(false);
  const learned = learnedGears(dna);
  const top = Math.max(1000, ...learned.map((g) => g.high! * 1.1));
  const rev = revMatchText(dna);
  const topG = Math.max(0.5, ...[dna.braking, dna.corners].map((h) => (h.high ?? 0) * 1.1));
  const sure = ([['Braking', dna.braking], ['Corners', dna.corners]] as const).filter(([, h]) => h.sure != null);
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={x.page}>
        <Pressable onPress={onClose} style={x.head} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close Driver DNA">
          <Text style={{ color: C.accent, fontFamily: F.head, fontSize: 24 }}>‹</Text>
          <Text style={x.h1}>DRIVER DNA</Text>
        </Pressable>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 48 }}>
          <Text style={x.note}>{dna.drives ? `${dna.drives} real drive${dna.drives > 1 ? 's' : ''} · ${day(dna.firstAt!)}${day(dna.firstAt!) === day(dna.lastAt!) ? '' : ` to ${day(dna.lastAt!)}`} · demo drives never count` : 'No drives through the adapter yet. Demo drives never count.'}</Text>
          {v.backfill && <Text style={x.note}>Reading earlier drives: {v.backfill.done} of {v.backfill.of}.</Text>}

          <SectionTitle>UPSHIFT GAP (ESTIMATED)</SectionTitle>
          <View style={x.box}>
            {dna.gears.map((g) => <GearRow key={g.from} g={g} top={top} />)}
            <Text style={x.p}>Time from leaving one gear to being locked in the next. The white line is your typical shift and the blue bar is the middle half of them. A tighter blue bar means you&apos;re more repeatable. Slower isn&apos;t marked down.</Text>
          </View>

          <SectionTitle>BRAKING</SectionTitle>
          <View style={x.box}>
            <HandlingRow label="Hardest part" h={dna.braking} level={handlingLevel(dna, dna.braking)} top={topG} />
            {dna.braking.typical != null && <Text style={x.main}>{brakingText(dna)}</Text>}
            <Text style={x.p}>Your Z doesn&apos;t report its brake pedal, so this is how fast it loses speed, counting only slowdowns harder than lifting off the gas gives. The speed reading is too coarse to tell if you eased off and pressed again, so ZLink doesn&apos;t guess.</Text>
          </View>

          <SectionTitle>CORNERS</SectionTitle>
          <View style={x.box}>
            <HandlingRow label="Hardest part" h={dna.corners} level={handlingLevel(dna, dna.corners)} top={topG} />
            {!!corneringText(dna) && <Text style={dna.corners.typical != null ? x.main : x.p}>{corneringText(dna)}</Text>}
          </View>

          {learned.length + sure.length > 0 && (
            <>
              <SectionTitle>HOW SURE</SectionTitle>
              <View style={x.box}>
                {learned.map((g) => (
                  <View key={g.from} style={x.line}>
                    <Text style={x.gear}>{gearText(g)}</Text>
                    <Text style={[x.p, { flex: 1, marginTop: 0 }]}>{levelText(g)}</Text>
                    <Text style={x.val}>± {seconds(g.sure!)}</Text>
                  </View>
                ))}
                {sure.map(([name, h]) => (
                  <View key={name} style={x.line}>
                    <Text style={x.gear}>{name}</Text>
                    <Text style={[x.p, { flex: 1, marginTop: 0 }]}>{handlingLevel(dna, h)}</Text>
                    <Text style={x.val}>± {gees(Math.max(0.01, h.sure!))}</Text>
                  </View>
                ))}
                <Text style={x.p}>Shifts are worked out from about 7 readings a second, so a single shift is only roughly timed. The typical value gets steadier with more shifts: Early from 20, Solid from 40. Braking and corners also need at least 3 drives.</Text>
              </View>
            </>
          )}

          <SectionTitle>REV-MATCH</SectionTitle>
          <View style={x.box}>
            <Text style={x.main}>{rev.title}</Text>
            <Text style={x.p}>{rev.body}</Text>
          </View>

          {dna.upshifts > 0 && (
            <Pressable onPress={() => setList((o) => !o)} style={x.more} accessibilityRole="button" accessibilityState={{ expanded: list }}>
              <Text style={x.moreT}>{list ? 'Hide the shifts' : 'See the shifts behind this ›'}</Text>
            </Pressable>
          )}
          {list && (v.drives ?? []).map((d) => {
            const ups = d.shifts.filter((s) => s.to === s.from + 1);
            return (
              <View key={d.tripId} style={x.box}>
                <Text style={x.gear}>{day(d.at, true)}</Text>
                <Text style={x.p}>{ups.length ? ups.map((s) => `${s.from}→${s.to} ${seconds(s.ms)}`).join('   ') : 'No clean upshifts on this drive.'}</Text>
              </View>
            );
          })}
          <Text style={x.note}>Shifts with a hole in the recording, a skipped gear or more than 3 s between gears are left out, and so are lane changes, turns under 20 km/h (12 mph) and stretches where the car&apos;s speed or the G reading dropped out. Hide this card in Garage → Driving &amp; Coach.</Text>
        </ScrollView>
      </View>
    </Modal>
  );
}

function GearRow({ g, top }: { g: UpshiftStat; top: number }) {
  const x = useS();
  const pct = (ms: number) => `${(ms / top) * 100}%` as const;
  return (
    <View style={{ marginBottom: 14 }} accessible accessibilityLabel={g.typical != null ? `${g.from} to ${g.from + 1}: typically ${seconds(g.typical)}, middle half ${seconds(g.low!)} to ${seconds(g.high!)}` : `${g.from} to ${g.from + 1}: ${levelText(g)}`}>
      <View style={[x.row, { marginBottom: 6 }]}>
        <Text style={[x.gear, { flex: 1 }]}>{gearText(g)}</Text>
        {g.typical != null ? <Text style={x.val}>{seconds(g.typical)}</Text> : <Text style={x.sub}>{levelText(g)}</Text>}
      </View>
      <View style={x.track}>
        {g.typical != null && (
          <>
            <View style={[x.bar, { left: pct(g.low!), width: pct(Math.max(12, g.high! - g.low!)) }]} />
            <View style={[x.tick, { left: pct(g.typical) }]} />
          </>
        )}
      </View>
    </View>
  );
}

function HandlingRow({ label, h, level, top }: { label: string; h: HandlingStat; level: string; top: number }) {
  const x = useS();
  const pct = (g: number) => `${(g / top) * 100}%` as const;
  return (
    <View style={{ marginBottom: 6 }} accessible accessibilityLabel={h.typical != null ? `${label}: typically ${gees(h.typical)}, middle half ${gees(h.low!)} to ${gees(h.high!)}` : level}>
      <View style={[x.row, { marginBottom: 6 }]}>
        <Text style={[x.gear, { flex: 1 }]}>{label}</Text>
        {h.typical != null ? <Text style={x.val}>{gees(h.typical)}</Text> : <Text style={x.sub}>{level}</Text>}
      </View>
      <View style={x.track}>
        {h.typical != null && (
          <>
            <View style={[x.bar, { left: pct(h.low!), width: pct(Math.max(0.005, h.high! - h.low!)) }]} />
            <View style={[x.tick, { left: pct(h.typical) }]} />
          </>
        )}
      </View>
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, padding: 12, marginTop: 10 },
  cardLabel: { color: C.dim, fontSize: 9, fontFamily: F.head, letterSpacing: 2 },
  chip: { color: C.accent, fontSize: 9, fontFamily: F.head, letterSpacing: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  main: { color: C.text, fontFamily: F.label, fontSize: 14, marginTop: 4 },
  sub: { color: C.dim, fontFamily: F.label, fontSize: 11, marginTop: 3 },
  page: { flex: 1, backgroundColor: C.bg },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 48, paddingBottom: 8 },
  h1: { color: C.text, fontSize: 20, fontFamily: F.head, letterSpacing: 1.5 },
  box: { backgroundColor: C.panel, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 14, marginTop: 8 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 32 },
  gear: { color: C.text, fontSize: 15, fontFamily: F.label },
  val: { color: C.text, fontSize: 15, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  track: { height: 12, borderRadius: 6, backgroundColor: C.panel2, overflow: 'hidden' },
  bar: { position: 'absolute', top: 0, bottom: 0, borderRadius: 6, backgroundColor: C.accent, opacity: 0.55 },
  tick: { position: 'absolute', top: 0, bottom: 0, width: 3, marginLeft: -1.5, backgroundColor: C.text },
  p: { color: C.dim, fontSize: 13, lineHeight: 19, marginTop: 6 },
  note: { color: C.dim, fontSize: 12, lineHeight: 17, marginTop: 10 },
  more: { minHeight: 48, justifyContent: 'center', marginTop: 6 },
  moreT: { color: C.accent, fontSize: 14, fontFamily: F.label },
}));
