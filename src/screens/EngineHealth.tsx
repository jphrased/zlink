import React, { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { currentTag, editTrip, HealthView, setCurrentTag, useHealth } from '../telemetry/healthLog';
import { type Guardrail, type TripHealth } from '../../packages/telemetry-core/src/domain/health/analyze';
import { alertRegimes, becauseText, GUARD_STATE, guardrailName, heatLines, type HealthAlert, type HealthLevel, LEARN_TRIPS, learningText, LEVEL_LABEL, levelCounts, metricText, type PairEval, RULES, shownGuardrails, sigmaText, TREND_ARROW, type Verdict } from '../../packages/telemetry-core/src/domain/health/evaluate';
import { METRIC_BY_ID } from '../../packages/telemetry-core/src/domain/health/metrics';
import { REGIME_LABEL, REGIMES, type Regime } from '../../packages/telemetry-core/src/domain/health/regime';
import { CHANNEL_IDS, CHANNELS, healthText } from '../../packages/telemetry-core/src/domain/health/schema';
import { Button, Chips, SectionTitle } from '../ui/components';
import { C, F, RADIUS, themed } from '../ui/theme';
import { useUnits } from '../ui/units';

const levelColor = (l: HealthLevel | null) => (l === 'inspect' ? C.hot : l === 'watch' ? C.warn : l === 'ok' ? C.good : C.faint);
const day = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' + new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const HIT = { top: 8, bottom: 8, left: 8, right: 8 };

/** Garage home: one compact row. Everything else is behind the tap. */
export function EngineHealthCard() {
  const g = useS();
  const [open, setOpen] = useState(false);
  const h = useHealth(open);
  const tag = useTag(h);
  const v = h.state?.latest ?? null;
  const n = Math.min(LEARN_TRIPS, h.state?.tags[tag ?? '']?.trips ?? 0);
  const status = h.backfill ? `Reading earlier drives: ${h.backfill.done} of ${h.backfill.of}` : v ? levelCounts(v.alerts) : 'Starts with your next drive';
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`Engine Health. ${status}. ${learningText({ trips: n, of: LEARN_TRIPS })}`} onPress={() => setOpen(true)} style={({ pressed }) => [g.card, g.row, pressed && { opacity: 0.75 }]}>
        <View style={[g.dot, { backgroundColor: levelColor(v?.level ?? null) }]} />
        <View style={{ flex: 1 }}>
          <Text style={g.title}>Engine Health</Text>
          <Text style={g.sub}>{status}</Text>
        </View>
        <Text style={g.count}>{n >= LEARN_TRIPS ? 'Learned' : `${n}/${LEARN_TRIPS} trips`}</Text>
        <Text style={{ color: C.accent, fontSize: 22 }}>›</Text>
      </Pressable>
      {open && <Drawer h={h} tag={tag} onClose={() => setOpen(false)} />}
    </>
  );
}
function useTag(h: HealthView) {
  const [tag, setTag] = useState<string | null>(null);
  useEffect(() => { let on = true; currentTag().then((t) => { if (on) setTag(t); }).catch(() => undefined); return () => { on = false; }; }, [h.state]);
  return tag;
}

function Drawer({ h, tag, onClose }: { h: HealthView; tag: string | null; onClose: () => void }) {
  const g = useS();
  const imp = useUnits() === 'imperial';
  const [picked, setPicked] = useState<string | null>(null);
  const latest = h.state?.latest ?? null;
  const id = picked ?? (latest ? String(latest.trip_id) : null);
  const trip = h.trips.find((t) => String(t.record.trip_id) === id) ?? h.trips[0];
  const n = Math.min(LEARN_TRIPS, h.state?.tags[tag ?? '']?.trips ?? 0);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={g.backdrop}>
        <Pressable style={{ height: 48 }} onPress={onClose} accessibilityLabel="Close Engine Health" />
        <View style={g.sheet}>
          <View style={g.grip} />
          <View style={[g.row, { paddingHorizontal: 16, paddingBottom: 10 }]}>
            <View style={{ flex: 1 }}>
              <Text style={g.h1}>ENGINE HEALTH</Text>
              <Text style={g.sub}>{learningText({ trips: n, of: LEARN_TRIPS })}{tag ? ` · ${tag}` : ''}</Text>
            </View>
            <Pressable hitSlop={HIT} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close"><Text style={g.close}>✕</Text></Pressable>
          </View>
          <View style={g.track}><View style={[g.fill, { width: `${(n / LEARN_TRIPS) * 100}%` }]} /></View>
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
            {h.backfill && <Text style={g.p}>Reading earlier drives: {h.backfill.done} of {h.backfill.of}.</Text>}
            {!trip && !h.backfill && <Text style={g.p}>No drives through the adapter yet. ZLink logs every connected drive by itself and learns what is normal for your car over the first {LEARN_TRIPS}.</Text>}
            {trip?.verdict && <Debrief key={id} t={trip.record} v={trip.verdict} imp={imp} newest={trip === h.trips[0]} />}
            {trip && <TripEdit key={`e${id}`} t={trip.record} station={trip.record.conditions.fuel_station_tag} />}
            {trip?.verdict && <Drift v={trip.verdict} imp={imp} />}
            {h.trips.length > 1 && <Recent h={h} id={id} onPick={setPicked} />}
            <SetupTag tag={tag} />
            {trip && <Channels t={trip.record} />}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function Debrief({ t, v, imp, newest }: { t: TripHealth; v: Verdict; imp: boolean; newest: boolean }) {
  const g = useS();
  return (
    <>
      <SectionTitle>{newest ? 'LAST DRIVE' : 'EARLIER DRIVE'} · {day(t.at).toUpperCase()}</SectionTitle>
      <View style={[g.row, { marginBottom: 2 }]}>
        <View style={[g.dot, { backgroundColor: levelColor(v.level) }]} />
        <Text style={g.lead}>{v.alerts.length ? levelCounts(v.alerts) : v.valid ? (v.learning.trips < v.learning.of ? 'Within the fixed limits. Still learning what is normal.' : 'Nothing unusual for these conditions.') : `Not used for learning: ${v.invalid_reason}.`}</Text>
      </View>
      {v.alerts.map((a) => <AlertCard key={a.id} a={a} imp={imp} />)}
      <View style={g.box}>
        {shownGuardrails(t.guardrails).map((x) => <Guard key={x.id} x={x} imp={imp} />)}
        {heatLines(t).map((x) => <Line key={x.id} k={x.label} v={x.text} />)}
        <Line k="Trouble codes" v={t.dtc ? (t.dtc.active.length + t.dtc.pending.length ? [...t.dtc.active, ...t.dtc.pending.map((c) => `${c} (pending)`)].join(', ') : 'None') : 'Not scanned on this trip'} color={t.dtc && t.dtc.active.length + t.dtc.pending.length ? C.hot : undefined} />
      </View>
      <Text style={g.note}>{conditionsText(t, imp)}</Text>
    </>
  );
}
function Guard({ x, imp }: { x: Guardrail; imp: boolean }) {
  const val = x.value != null ? ` · ${healthText(x.value, x.id === 'coolant_cruise' ? '°F' : 'psi', imp)}` : '';
  return <Line k={guardrailName(x.id)} v={GUARD_STATE[x.state] + val} color={x.state === 'breach' ? C.hot : x.state === 'ok' ? C.good : undefined} />;
}
function Line({ k, v, color }: { k: string; v: string; color?: string }) {
  const g = useS();
  return <View style={g.line}><Text style={[g.k, { flex: 1 }]}>{k}</Text><View style={[g.row, { gap: 6, flexShrink: 1 }]}>{color && <View style={[g.dotS, { backgroundColor: color }]} />}<Text style={g.v}>{v}</Text></View></View>;
}
/** The weather and context a drive was judged in; what isn't known is left out. */
function conditionsText(t: TripHealth, imp: boolean) {
  const c = t.conditions;
  const p = [
    c.ambient_f != null && healthText(c.ambient_f, '°F', imp), c.humidity_pct != null && `${Math.round(c.humidity_pct)}% humidity`, c.precip && ({ DRY: 'dry', WET: 'wet road', HUMID: 'humid' } as const)[c.precip],
    c.baro_mbar != null && `${Math.round(c.baro_mbar)} mbar`, c.density_alt_ft != null && `density altitude ${Math.round(imp ? c.density_alt_ft : c.density_alt_ft * 0.3048).toLocaleString()} ${imp ? 'ft' : 'm'}`,
    c.road_grade_pct != null && Math.abs(c.road_grade_pct) >= 0.3 && `${c.road_grade_pct > 0 ? '+' : ''}${c.road_grade_pct.toFixed(1)}% average grade`, c.fuel_level_pct != null && `fuel ${Math.round(c.fuel_level_pct)}%`,
    c.pre_pull_idle_sec ? `${c.pre_pull_idle_sec} s standstill before a pull` : null, c.ac_on_ratio != null && `A/C on ${Math.round(c.ac_on_ratio * 100)}%`,
  ].filter(Boolean);
  return p.length ? `Compared under these conditions: ${p.join(', ')}.` : 'No weather or barometer was available for this drive.';
}

/** One alert: today against the learned baseline, where it is heading, and what usually causes it on this engine. */
function AlertCard({ a, imp }: { a: HealthAlert; imp: boolean }) {
  const g = useS();
  const col = levelColor(a.level);
  return (
    <View style={[g.box, { borderColor: col + '66' }]}>
      <View style={g.row}>
        <Text style={[g.badge, { borderColor: col }]}>{a.level === 'inspect' ? '▲' : '●'} {LEVEL_LABEL[a.level].toUpperCase()}</Text>
        {a.regime && <Text style={[g.sub, { flex: 1 }]}>{alertRegimes(a)}</Text>}
      </View>
      <Text style={[g.title, { marginTop: 8 }]}>{a.title}</Text>
      {a.value != null && (
        <View style={[g.row, { marginTop: 8, alignItems: 'flex-end' }]}>
          <View style={{ flex: 1 }}><Text style={g.cap}>TODAY</Text><Text style={g.big}>{metricText(a.metric, a.unit, a.value, imp)}{a.mean != null ? ` ${TREND_ARROW[a.trend]}` : ''}</Text></View>
          {a.mean != null && <View style={{ flex: 1.2 }}><Text style={g.cap}>LEARNED NORMAL</Text><Text style={g.mid}>{metricText(a.metric, a.unit, a.mean, imp)} ± {sigmaText(a.unit, a.sd, imp)}</Text></View>}
        </View>
      )}
      {a.z != null && <Scale z={a.z} />}
      <Text style={g.p}>{a.why}</Text>
      <Text style={g.p}><Text style={{ color: C.text }}>Likely cause: </Text>{a.cause}</Text>
      {a.note && <Text style={g.p}>{a.note}</Text>}
    </View>
  );
}
/** Where today sits: the grey band is ±2σ, the marker is this drive (clamped at 5σ). */
function Scale({ z, small }: { z: number; small?: boolean }) {
  const g = useS();
  const x = (k: number) => `${50 + Math.max(-5, Math.min(5, k)) * 10}%` as const;
  const a = Math.abs(z);
  const col = a >= RULES.inspectSigma ? C.hot : a >= RULES.watchSigma ? C.warn : C.accent;
  return (
    <View style={{ height: small ? 10 : 16, justifyContent: 'center', marginVertical: small ? 2 : 8 }} accessibilityLabel={`${z.toFixed(1)} sigma from normal`}>
      <View style={g.scale} /><View style={[g.band, { left: x(-RULES.watchSigma), width: `${RULES.watchSigma * 20}%` }]} />
      <View style={[g.mark, { left: x(z), backgroundColor: col }]} />
    </View>
  );
}

function Drift({ v, imp }: { v: Verdict; imp: boolean }) {
  const g = useS();
  const have = REGIMES.filter((r) => v.evals.some((e) => e.regime === r));
  const [reg, setReg] = useState<Regime>(have.includes('CRUISE') ? 'CRUISE' : have[0]);
  const [all, setAll] = useState(false);
  const rows = useMemo(() => v.evals.filter((e) => e.regime === reg).sort((a, b) => Math.abs(b.z ?? 0) - Math.abs(a.z ?? 0)), [v, reg]);
  if (!have.length) return null;
  const shown = all ? rows : rows.slice(0, 8);
  return (
    <>
      <SectionTitle>DRIFT BY SENSOR</SectionTitle>
      <Chips value={reg} options={have.map((r) => ({ key: r, label: REGIME_LABEL[r] }))} onChange={(r) => { setReg(r); setAll(false); }} compact />
      <View style={g.box}>{shown.map((e) => <DriftRow key={e.metric} e={e} imp={imp} />)}</View>
      {rows.length > 8 && <Button small kind="ghost" title={all ? 'SHOW LESS' : `SHOW ALL ${rows.length}`} onPress={() => setAll(!all)} style={{ marginTop: 8 }} />}
      <Text style={g.note}>Normal is the average of your drives ± how much it varies from drive to drive. The marker shows how far this drive is from what the weather and driving explain; the grey band is 2σ.</Text>
    </>
  );
}
function DriftRow({ e, imp }: { e: PairEval; imp: boolean }) {
  const g = useS();
  const m = METRIC_BY_ID.get(e.metric)!;
  return (
    <View style={g.drift}>
      <View style={g.row}><Text style={[g.k, { flex: 1 }]}>{m.label}</Text><Text style={g.v}>{metricText(m.id, m.unit, e.value, imp)}{e.z != null ? ` ${TREND_ARROW[e.trend]}` : ''}</Text></View>
      {e.z != null && <Scale z={e.z} small />}
      <Text style={g.tiny}>{e.mean != null ? `Normal ${metricText(m.id, m.unit, e.mean, imp)} ± ${sigmaText(m.unit, e.sd, imp)} over ${e.n} trips${e.because ? `, ${becauseText(e.because)}` : ''}` : `Learning: ${e.n} ${e.n === 1 ? 'trip' : 'trips'} so far`}</Text>
    </View>
  );
}

function Recent({ h, id, onPick }: { h: HealthView; id: string | null; onPick: (id: string) => void }) {
  const g = useS();
  const [n, setN] = useState(6);
  return (
    <>
      <SectionTitle>DRIVES</SectionTitle>
      <View style={g.box}>
        {h.trips.slice(0, n).map((t) => {
          const k = String(t.record.trip_id);
          return (
            <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: k === id }} onPress={() => onPick(k)} style={[g.line, k === id && { backgroundColor: C.panel2 }]}>
              <View style={[g.dot, { backgroundColor: levelColor(t.record.valid || t.verdict?.alerts.length ? t.verdict?.level ?? null : null) }]} />
              <View style={{ flex: 1 }}><Text style={g.k}>{day(t.record.at)}</Text><Text style={g.tiny}>{t.record.mod_tag}</Text></View>
              <Text style={g.v}>{t.verdict?.alerts.length ? levelCounts(t.verdict.alerts) : t.record.valid ? 'Normal' : 'Not used'}</Text>
            </Pressable>
          );
        })}
      </View>
      {h.trips.length > n && <Button small kind="ghost" title="SHOW MORE" onPress={() => setN(n + 12)} style={{ marginTop: 8 }} />}
    </>
  );
}

/** Correct one drive: which setup it ran, and optionally where the gas came from. */
function TripEdit({ t, station }: { t: TripHealth; station: string | null }) {
  const g = useS();
  const [open, setOpen] = useState(false);
  const [tag, setTag] = useState(t.mod_tag), [gas, setGas] = useState(station ?? '');
  const [busy, setBusy] = useState(false);
  if (!open) return <Pressable accessibilityRole="button" hitSlop={HIT} onPress={() => setOpen(true)} style={{ paddingVertical: 10 }}><Text style={g.link}>Setup: {t.mod_tag}{station ? ` · Gas: ${station}` : ''} · Edit</Text></Pressable>;
  const save = async () => {
    setBusy(true);
    // an untouched field is not sent, so an automatic tag stays automatic
    await editTrip(Number(t.trip_id), t.at, { ...(tag.trim() !== t.mod_tag ? { mod_tag: tag } : {}), ...(gas.trim() !== (station ?? '') ? { fuel_station_tag: gas } : {}) }).catch(() => undefined);
    setBusy(false); setOpen(false);
  };
  return (
    <View style={g.box}>
      <Text style={g.cap}>SETUP ON THIS DRIVE</Text><TextInput value={tag} onChangeText={setTag} style={g.input} placeholder="Leave empty for automatic" placeholderTextColor={C.faint} maxLength={60} />
      <Text style={g.cap}>GAS STATION (OPTIONAL)</Text><TextInput value={gas} onChangeText={setGas} style={g.input} placeholder="e.g. Shell, Main St" placeholderTextColor={C.faint} maxLength={60} />
      <View style={[g.row, { marginTop: 10 }]}><Button small title={busy ? 'SAVING…' : 'SAVE'} onPress={save} /><Button small kind="ghost" title="CANCEL" onPress={() => setOpen(false)} /></View>
    </View>
  );
}
function SetupTag({ tag }: { tag: string | null }) {
  const g = useS();
  const [text, setText] = useState('');
  return (
    <>
      <SectionTitle>CURRENT SETUP</SectionTitle>
      <View style={g.box}>
        <Text style={g.k}>{tag ?? '--'}</Text>
        <Text style={g.p}>Each setup learns its own normal, so a new part never blurs the old baseline. Logging a mod in My Vehicle starts a new setup by itself. You can also name one here; it counts from now on.</Text>
        <TextInput value={text} onChangeText={setText} style={g.input} placeholder="e.g. Stock + Intake/Catch Can" placeholderTextColor={C.faint} maxLength={60} />
        <Button small kind="ghost" title="START THIS SETUP" onPress={() => { if (text.trim()) { void setCurrentTag(text).catch(() => undefined); setText(''); } }} style={{ marginTop: 10 }} />
      </View>
    </>
  );
}
function Channels({ t }: { t: TripHealth }) {
  const g = useS();
  const [open, setOpen] = useState(false);
  const miss = CHANNEL_IDS.filter((id) => !t.measured.includes(id));
  return (
    <>
      <SectionTitle>CHANNELS</SectionTitle>
      <Text style={g.p}>The car reported {t.measured.length} of {CHANNEL_IDS.length} channels on this drive. The rest are stored as empty, never guessed.</Text>
      <Pressable accessibilityRole="button" hitSlop={HIT} onPress={() => setOpen(!open)}><Text style={g.link}>{open ? 'Hide' : 'Show'} what is missing</Text></Pressable>
      {open && <Text style={g.note}>{miss.map((id) => CHANNELS[id].label).join(', ')}. Most need a Nissan code: find one with the scanner in Data, then save it under its name.</Text>}
    </>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, padding: 14, marginTop: 10, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotS: { width: 7, height: 7, borderRadius: 4 },
  title: { color: C.text, fontSize: 16, fontFamily: F.label },
  sub: { color: C.dim, fontSize: 12, fontFamily: F.label, marginTop: 2 },
  count: { color: C.text, fontSize: 13, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  backdrop: { flex: 1, backgroundColor: 'rgba(2,6,15,0.6)' },
  sheet: { flex: 1, backgroundColor: C.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, borderWidth: 1, borderBottomWidth: 0, borderColor: C.line, overflow: 'hidden' },
  grip: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: C.line, marginVertical: 10 },
  h1: { color: C.text, fontSize: 20, fontFamily: F.head, letterSpacing: 1.5 },
  close: { color: C.dim, fontSize: 22, padding: 8 },
  track: { height: 3, backgroundColor: C.panel2 }, fill: { height: 3, backgroundColor: C.accent },
  lead: { color: C.text, fontSize: 15, fontFamily: F.label, flex: 1 },
  box: { backgroundColor: C.panel, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, marginTop: 10 },
  badge: { color: C.text, borderWidth: 1, borderRadius: 7, paddingHorizontal: 7, paddingVertical: 3, fontSize: 10, letterSpacing: 1, fontFamily: F.head },
  cap: { color: C.dim, fontSize: 9.5, letterSpacing: 1.3, fontFamily: F.label, marginBottom: 2 },
  big: { color: C.text, fontSize: 24, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  mid: { color: C.text, fontSize: 14, fontFamily: F.monoMed, paddingBottom: 5, fontVariant: ['tabular-nums'] },
  p: { color: C.dim, fontSize: 13, lineHeight: 19, marginTop: 6 },
  note: { color: C.dim, fontSize: 12, lineHeight: 17, marginTop: 10 },
  tiny: { color: C.dim, fontSize: 11, lineHeight: 15 },
  link: { color: C.accent, fontSize: 13, fontFamily: F.label },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingVertical: 6, paddingHorizontal: 2, borderRadius: 8 },
  k: { color: C.text, fontSize: 13, lineHeight: 18 },
  v: { color: C.text, fontSize: 12, fontFamily: F.monoMed, textAlign: 'right', flexShrink: 1, fontVariant: ['tabular-nums'] },
  drift: { paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  scale: { height: 2, borderRadius: 1, backgroundColor: C.line },
  band: { position: 'absolute', height: 6, borderRadius: 3, backgroundColor: 'rgba(148,163,184,0.28)' },
  mark: { position: 'absolute', width: 10, height: 10, borderRadius: 5, marginLeft: -5, borderWidth: 2, borderColor: C.bg },
  input: { color: C.text, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, marginTop: 6, marginBottom: 8, backgroundColor: C.panel2 },
}));
