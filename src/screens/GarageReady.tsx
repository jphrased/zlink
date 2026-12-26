/**
 * Garage (v0.8): staggered tire setup, Android readiness + 30-second health check, Nissan OBD caution
 * and parked adapter check, and the Factory Service Planner.
 */
import React, { useEffect, useState } from 'react';
import { AppState, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Button, Chips, SectionTitle } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { setSettings, useSettings } from '../telemetry/settings';
import { axleCircM, isStaggered, samePreset, sizeLabel, TIRE_PRESETS, tirePatch, TireSetup, TireSize } from '../telemetry/tires';
import { backgroundRestricted, batteryUnrestricted, canAutoOpen, openAppSettings, openAutoOpenSettings, requestUnrestrictedBattery } from '../telemetry/phoneNative';
import { HealthItem, runHealthCheck } from '../telemetry/healthCheck';
import { pingWatch } from '../wear/watchBridge';
import { engine } from '../telemetry/engine';
import { ADAPTER_SLEEP_TIP, NISSAN_OBD_CAUTION } from '../telemetry/parked';
import { DueInfo, dueList, estimateOdo, FLUIDS, OEM_OIL, Schedule, ServiceEntry, SERVICE_ITEMS } from '../telemetry/service';
import { addService, deleteService, listService } from '../db/garage';
import { listTrips } from '../db/trips';
import { useEngine } from './useEngine';

// ---------------------------------------------------------------- tires
export function TireSection() {
  const set = useSettings();
  const g = useS();
  const t = set.tires;
  const apply = (s: TireSetup) => setSettings(tirePatch(s));
  const preset = TIRE_PRESETS.find((p) => samePreset(p.setup, t));
  // a size edit makes it a custom tire: the maker's rolling figure no longer applies (pressure edits keep it)
  const step = (axle: 'front' | 'rear', k: keyof TireSize, d: number) => {
    const sz = { ...t[axle], [k]: t[axle][k] + d };
    const { model: _m, rollingCircM: _r, ...rest } = t;
    apply({ ...rest, [axle]: sz });
  };
  const ws = set.wheelSetup;
  const Axle = ({ axle }: { axle: 'front' | 'rear' }) => (
    <View style={{ marginTop: 10 }}>
      <Text style={g.label}>{axle === 'front' ? 'FRONT' : 'REAR (DRIVEN)'} · {sizeLabel(t[axle])} · {axleCircM(t, axle).toFixed(3)} m{t.rollingCircM ? ' rolling' : ''}</Text>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        {(['w', 'a', 'r'] as const).map((k) => (
          <View key={k} style={g.stepBox}>
            <Text style={g.stepLbl}>{k === 'w' ? 'WIDTH' : k === 'a' ? 'ASPECT' : 'RIM'}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Button small kind="ghost" title="−" onPress={() => step(axle, k, k === 'w' ? -10 : k === 'a' ? -5 : -1)} />
              <Text style={g.stepVal}>{t[axle][k]}</Text>
              <Button small kind="ghost" title="+" onPress={() => step(axle, k, k === 'w' ? 10 : k === 'a' ? 5 : 1)} />
            </View>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
        <Text style={[g.row, { flex: 1 }]}>Cold target pressure · {axle === 'front' ? t.frontPsi : t.rearPsi} psi</Text>
        <Button small kind="ghost" title="−" onPress={() => apply({ ...t, [axle === 'front' ? 'frontPsi' : 'rearPsi']: (axle === 'front' ? t.frontPsi : t.rearPsi) - 1 })} />
        <Button small kind="ghost" title="+" onPress={() => apply({ ...t, [axle === 'front' ? 'frontPsi' : 'rearPsi']: (axle === 'front' ? t.frontPsi : t.rearPsi) + 1 })} />
      </View>
    </View>
  );
  return (
    <>
      <SectionTitle>TIRE SIZE · YOU SET THIS</SectionTitle>
      <View style={g.card}>
        <Text style={g.hint}>Not a live reading: ZLink gets no tire pressure from this car. The rear size is used to work out your gear and shift timing. The psi numbers are only a note of your cold pressures.</Text>
        <View style={{ gap: 6 }}>
          {TIRE_PRESETS.map((p) => (
            <Button key={p.id} small kind={preset?.id === p.id ? 'primary' : 'ghost'} onPress={() => apply(p.setup)}
              title={`${p.label}: ${sizeLabel(p.setup.front)} @ ${p.setup.frontPsi} / ${sizeLabel(p.setup.rear)} @ ${p.setup.rearPsi} psi`} />
          ))}
        </View>
        {t.model && <Text style={[g.label, { marginTop: 10 }]}>{t.model.toUpperCase()}</Text>}
        <Axle axle="front" />
        <Axle axle="rear" />
        <Text style={[g.label, { marginTop: 12 }]}>WHEEL SPACERS · ALL ROUND</Text>
        <Chips value={String(ws ? (ws.spacerFrontMm === ws.spacerRearMm ? ws.spacerFrontMm : 'mixed') : 0)}
          options={[0, 10, 15, 20, 25].map((mm) => ({ key: String(mm), label: mm ? `${mm} mm` : 'None' }))}
          onChange={(x) => setSettings({ wheelSetup: { spacerFrontMm: Number(x), spacerRearMm: Number(x) } })} />
        <Text style={g.hint}>Spacers are kept as setup notes for your trips. They widen the track; they don't change the tire's rolling circumference or the gear math.</Text>
        <Text style={g.hint}>Gear detection, rpm-from-speed and the virtual dyno use the rear (driven) rolling circumference: {set.tireCircM.toFixed(3)} m{set.tireCircSource === 'learned' ? ' (measured from your steady cruising in 4th-6th; it stays until you pick another tire)' : t.rollingCircM ? ` (${t.model ?? 'maker'} figure)` : ''}. {isStaggered(t) ? 'Staggered setup: front and rear sizes differ, so tires can\'t be rotated front to back and ZLink shows no rotation reminder.' : 'Same size all round: the service planner adds a rotation reminder.'}</Text>
        <Text style={g.hint}>Factory figures (Performance: 255/40R19 @ 32 psi front, 275/35R19 @ 29 psi rear) are from published tire-pressure listings. Your door-jamb placard is the authority.</Text>
      </View>
    </>
  );
}

// ---------------------------------------------------------------- reliability
export function ReliabilitySection() {
  const set = useSettings();
  const st = useEngine();
  const g = useS();
  const [bat, setBat] = useState(batteryUnrestricted());
  const [restr, setRestr] = useState(backgroundRestricted());
  const [overlay, setOverlay] = useState(canAutoOpen());
  const recheck = () => { setBat(batteryUnrestricted()); setRestr(backgroundRestricted()); setOverlay(canAutoOpen()); };
  useEffect(() => { const sub = AppState.addEventListener('change', (s) => s === 'active' && recheck()); return () => sub.remove(); }, []);
  const [health, setHealth] = useState<HealthItem[] | null>(null);
  const [prog, setProg] = useState<number | null>(null);
  const run = async () => {
    setHealth(null); setProg(0);
    const elm = engine.elm;
    const items = await runHealthCheck({
      adapterPing: elm && st.status === 'live' ? async () => { const t0 = Date.now(); const v = await elm.readVoltage(); return v == null ? null : Date.now() - t0; } : null,
      hz: () => engine.state.hz, imuLearned: () => (engine.state.status === 'live' ? engine.state.imuLearned : null),
      watchPing: set.watch ? () => pingWatch() : null,
    }, setProg);
    setHealth(items); setProg(null);
  };
  const dot = (ok: boolean | null) => <Text style={{ color: ok == null ? C.faint : ok ? C.good : C.warn, fontSize: 16 }}>●</Text>;
  const gc = (x: HealthItem['grade']) => (x === 'pass' ? C.good : x === 'warn' ? C.warn : x === 'fail' ? C.hot : C.faint);
  const batOk = bat == null ? null : bat && !restr;
  return (
    <>
      <SectionTitle>RELIABILITY · ANDROID & ADAPTER</SectionTitle>
      <View style={g.card}>
        <View style={g.statusRow}>
          {dot(batOk)}
          <View style={{ flex: 1 }}>
            <Text style={g.row}>Battery: {bat == null ? 'unknown on this build' : restr ? 'Restricted' : bat ? 'Unrestricted' : 'Optimized'}</Text>
            <Text style={g.hint}>{batOk ? 'Android and One UI won\'t pause trip recording in the background.' : 'One UI can pause ZLink in the background and cut trips short. Set it to Unrestricted.'}</Text>
          </View>
          {!batOk && <Button small title="FIX" onPress={() => (restr ? openAppSettings() : requestUnrestrictedBattery())} />}
        </View>
        <View style={g.statusRow}>
          {dot(overlay)}
          <View style={{ flex: 1 }}>
            <Text style={g.row}>Display over other apps: {overlay ? 'Allowed' : 'Off'}</Text>
            <Text style={g.hint}>{overlay ? 'ZLink can open itself when the car\'s Bluetooth connects.' : 'Without it, the car connecting shows a notification to tap instead of opening ZLink.'}</Text>
          </View>
          {!overlay && <Button small title="FIX" onPress={openAutoOpenSettings} />}
        </View>
        <Text style={g.hint}>Samsung also has "Sleeping apps" lists that Android can't report to ZLink: in Settings → Battery → Background usage limits, make sure ZLink isn't in "Sleeping" or "Deep sleeping".</Text>
        <Button small kind="ghost" title="APP SETTINGS (BATTERY, PERMISSIONS)" onPress={openAppSettings} style={{ marginTop: 8 }} />
      </View>

      <View style={g.card}>
        <Text style={g.label}>30-SECOND HEALTH CHECK</Text>
        <Text style={g.hint}>Measures adapter reply time, the fast-channel rate, how well the phone has locked onto the car's axes, and the watch round trip. Best with the engine running, parked.</Text>
        <Button small title={prog != null ? `RUNNING… ${Math.round(prog * 30)}s / 30s` : 'RUN HEALTH CHECK'} onPress={prog != null ? () => undefined : run} style={{ marginTop: 8 }} />
        {health?.map((h) => (
          <View key={h.id} style={g.statusRow}>
            <Text style={[g.grade, { color: gc(h.grade), borderColor: gc(h.grade) }]}>{h.grade.toUpperCase()}</Text>
            <View style={{ flex: 1 }}>
              <Text style={g.row}>{h.label} · <Text style={{ fontFamily: F.mono }}>{h.value}</Text></Text>
              <Text style={g.hint}>{h.hint}</Text>
            </View>
          </View>
        ))}
      </View>

      <View style={g.card}>
        <Text style={g.label}>OBD-II ADAPTER CAUTION</Text>
        <Text style={g.hint}>{NISSAN_OBD_CAUTION}</Text>
        <Text style={g.hint}>{ADAPTER_SLEEP_TIP}</Text>
        <View style={g.statusRow}>
          <Text style={[g.row, { flex: 1 }]}>Parked adapter check before live data (battery voltage with the engine off)</Text>
          <Switch value={set.parkedCheck} onValueChange={(x) => setSettings({ parkedCheck: x })} trackColor={{ true: C.accent }} />
        </View>
        {st.parked && (
          <Text style={[g.hint, { color: st.parked.verdict === 'low' ? C.hot : st.parked.verdict === 'ok' ? C.good : C.faint }]}>
            Last check {new Date(st.parked.at).toLocaleTimeString()}: {st.parked.text}
          </Text>
        )}
        <Text style={g.hint}>ZLink can only read the battery while connected, so the check runs each time you connect. With the engine off it cautions below 12.1 V (a ZLink line, not a Nissan figure).</Text>
      </View>
    </>
  );
}

/** One-time Nissan OBD caution, shown above the connect buttons until acknowledged. */
export function ObdCautionCard() {
  const set = useSettings();
  const g = useS();
  if (set.obdCautionSeen) return null;
  return (
    <View style={[g.card, { borderColor: C.warn }]}>
      <Text style={[g.label, { color: C.warn }]}>BEFORE YOU PLUG IN</Text>
      <Text style={g.hint}>{NISSAN_OBD_CAUTION}</Text>
      <Text style={g.hint}>{ADAPTER_SLEEP_TIP}</Text>
      <Text style={g.hint}>Each connect starts with a parked adapter check (battery voltage) before live polling. You can turn it off under Reliability.</Text>
      <Button small title="UNDERSTOOD" onPress={() => setSettings({ obdCautionSeen: true })} style={{ marginTop: 8 }} />
    </View>
  );
}

// ---------------------------------------------------------------- service planner
const ACTIONS: { key: string; label: string }[] = [{ key: 'replace', label: 'Replaced' }, { key: 'inspect', label: 'Inspected' }];

export function ServicePlanner() {
  const set = useSettings();
  const g = useS();
  const [entries, setEntries] = useState<ServiceEntry[]>([]);
  const [trips, setTrips] = useState<{ startedAt: number; distanceKm: number; source?: string }[]>([]);
  const [odoDraft, setOdoDraft] = useState('');
  const [ocsDraft, setOcsDraft] = useState('');
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [act, setAct] = useState('replace');
  const [oilUsed, setOilUsed] = useState(OEM_OIL);
  const [note, setNote] = useState('');
  const [topoff, setTopoff] = useState('');
  const refresh = () => { listService().then(setEntries).catch(() => undefined); listTrips(false).then(setTrips).catch(() => undefined); };
  useEffect(refresh, []);
  const odo = estimateOdo(entries, trips);
  const list = dueList(entries, set.serviceSchedule, odo?.mi ?? null, Date.now(), { staggered: isStaggered(set.tires) });
  const ocs = entries.find((e) => e.action === 'ocs');
  const dips = entries.filter((e) => e.item === 'oil' && (e.action === 'dipstick' || e.action === 'topoff')).slice(0, 5);
  const num = (s: string) => { const n = parseFloat(s.replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? n : null; };
  const log = async (e: Omit<ServiceEntry, 'at' | 'odoMi'> & { odoMi?: number | null }) => { await addService({ at: Date.now(), odoMi: e.odoMi ?? odo?.mi ?? null, ...e }); refresh(); };
  const sc = (d: DueInfo) => (d.status === 'due' ? C.hot : d.status === 'soon' ? C.warn : d.status === 'norecord' ? C.faint : C.good);
  const due = (d: DueInfo) => {
    if (d.status === 'norecord') return 'no record yet: log the last time it was done';
    const parts = [d.miLeft != null ? (d.miLeft <= 0 ? `${Math.abs(d.miLeft).toLocaleString()} mi overdue` : `${d.miLeft.toLocaleString()} mi left`) : null,
      d.daysLeft != null ? (d.daysLeft <= 0 ? `${Math.abs(d.daysLeft)} days overdue` : `${d.daysLeft} days left`) : null].filter(Boolean);
    return parts.join(' · ') || 'logged';
  };
  return (
    <>
      <SectionTitle>FACTORY SERVICE PLANNER</SectionTitle>
      <View style={g.card}>
        <Chips value={set.serviceSchedule} options={[{ key: 'normal', label: 'Nissan normal' }, { key: 'severe', label: 'Nissan severe' }, { key: 'track', label: 'Track / tuned' }]} onChange={(x: Schedule) => setSettings({ serviceSchedule: x })} />
        <Text style={g.hint}>{set.serviceSchedule === 'track' ? 'Track / tuned is a ZLink advisory, tighter than Nissan\'s numbers. It is not a Nissan schedule.' : 'Intervals from Nissan\'s 2025 Z maintenance schedule (nissanusa.com). Whichever comes first, miles or months.'}</Text>

        <View style={g.statusRow}>
          <Text style={[g.row, { flex: 1 }]}>Odometer {odo ? `≈ ${odo.mi.toLocaleString()} mi` : 'not set'}{odo ? ` (typed ${new Date(odo.at).toLocaleDateString()} + logged trips)` : ''}</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput value={odoDraft} onChangeText={setOdoDraft} placeholder="Odometer now (mi)" keyboardType="numeric" placeholderTextColor={C.faint} style={g.input} />
          <Button small title="SET" onPress={async () => { const n = num(odoDraft); if (n != null) { await log({ item: 'odo', action: 'odo', odoMi: n }); setOdoDraft(''); } }} />
        </View>

        {list.map((d) => (
          <View key={d.item.id} style={g.svc}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ color: sc(d), fontSize: 14 }}>●</Text>
              <View style={{ flex: 1 }}>
                <Text style={g.row}>{d.item.label} <Text style={g.tag}>{d.interval.action === 'inspect' ? 'INSPECT' : 'REPLACE'}</Text>{!d.item.verified && <Text style={[g.tag, { color: C.warn }]}> CONFIRM WITH DEALER</Text>}</Text>
                <Text style={g.small}>Every {[d.interval.mi ? `${d.interval.mi.toLocaleString()} mi` : null, d.interval.mo ? `${d.interval.mo} months` : null].filter(Boolean).join(' / ')} · {due(d)}</Text>
              </View>
              <Button small kind="ghost" title={openItem === d.item.id ? 'CLOSE' : 'LOG'} onPress={() => { setOpenItem(openItem === d.item.id ? null : d.item.id); setAct(d.interval.action); setNote(''); }} />
            </View>
            {openItem === d.item.id && (
              <View style={{ marginTop: 8 }}>
                {d.item.note && <Text style={g.hint}>{d.item.note}</Text>}
                <Chips value={act} options={ACTIONS} onChange={setAct} />
                {d.item.id === 'oil' && (
                  <>
                    <Text style={[g.small, { marginTop: 6 }]}>OEM spec: {OEM_OIL}</Text>
                    <TextInput value={oilUsed} onChangeText={setOilUsed} placeholder="Oil actually used (brand, grade)" placeholderTextColor={C.faint} style={[g.input, { marginTop: 6 }]} />
                  </>
                )}
                <TextInput value={note} onChangeText={setNote} placeholder="Notes (shop, part number…)" placeholderTextColor={C.faint} style={[g.input, { marginTop: 6 }]} />
                <Button small title={`SAVE AT ${odo ? `${odo.mi.toLocaleString()} MI` : 'TODAY'}`} style={{ marginTop: 6 }}
                  onPress={async () => { await log({ item: d.item.id, action: act, oilSpec: d.item.id === 'oil' ? OEM_OIL : null, oilUsed: d.item.id === 'oil' ? oilUsed : null, notes: note || null }); setOpenItem(null); }} />
              </View>
            )}
          </View>
        ))}
      </View>

      <View style={g.card}>
        <Text style={g.label}>DASH OIL CONTROL SYSTEM</Text>
        <Text style={g.hint}>Nissan's built-in oil-life monitor on the cluster. Type the % it shows to keep ZLink in step (ZLink can't read it over OBD-II).</Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
          <TextInput value={ocsDraft} onChangeText={setOcsDraft} placeholder="Oil life % on the dash" keyboardType="numeric" placeholderTextColor={C.faint} style={g.input} />
          <Button small title="SYNC" onPress={async () => { const n = num(ocsDraft); if (n != null && n >= 0 && n <= 100) { await log({ item: 'oil', action: 'ocs', value: n }); setOcsDraft(''); } }} />
        </View>
        {ocs && <Text style={g.small}>Last sync: {ocs.value}% on {new Date(ocs.at).toLocaleDateString()}{ocs.odoMi != null ? ` at ${Math.round(ocs.odoMi).toLocaleString()} mi` : ''}</Text>}

        <Text style={[g.label, { marginTop: 12 }]}>DIPSTICK CHECK & TOP-OFF LOG</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button small kind="ghost" title="LEVEL OK" onPress={() => log({ item: 'oil', action: 'dipstick', notes: 'level OK' })} />
          <Button small kind="ghost" title="LOW" onPress={() => log({ item: 'oil', action: 'dipstick', notes: 'low' })} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
          <TextInput value={topoff} onChangeText={setTopoff} placeholder="Topped off (qt)" keyboardType="numeric" placeholderTextColor={C.faint} style={g.input} />
          <Button small title="LOG" onPress={async () => { const n = num(topoff); if (n != null) { await log({ item: 'oil', action: 'topoff', value: n }); setTopoff(''); } }} />
        </View>
        {dips.map((e) => (
          <View key={e.id} style={g.logRow}>
            <Text style={g.small}>{new Date(e.at).toLocaleDateString()}{e.odoMi != null ? ` · ${Math.round(e.odoMi).toLocaleString()} mi` : ''} · {e.action === 'topoff' ? `added ${e.value} qt` : `dipstick ${e.notes}`}</Text>
            <Text style={g.del} onPress={async () => { if (e.id) { await deleteService(e.id); refresh(); } }}>✕</Text>
          </View>
        ))}
      </View>

      <View style={g.card}>
        <Text style={g.label}>FLUIDS</Text>
        {FLUIDS.map((f) => (
          <Text key={f.id} style={g.small}><Text style={{ color: C.text }}>{f.label}:</Text> {f.spec}{f.cap ? ` · ${f.cap}` : ''}</Text>
        ))}
        <Text style={g.hint}>From published fluid lookups, not read from your manual by ZLink. The 6MT oil and the rear differential oil are different fluids; check the owner's manual before buying.</Text>
      </View>
    </>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.line, marginTop: 10 },
  label: { color: C.text, fontFamily: F.label, fontSize: 13, letterSpacing: 0.5, marginBottom: 6 },
  hint: { color: C.faint, fontSize: 12, lineHeight: 17, marginTop: 6 },
  small: { color: C.dim, fontSize: 12, lineHeight: 17, marginTop: 2 },
  row: { color: C.text, fontSize: 14 },
  tag: { color: C.dim, fontFamily: F.label, fontSize: 10, letterSpacing: 0.6 },
  input: { flex: 1, color: C.text, fontFamily: F.mono, fontSize: 13, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  grade: { fontFamily: F.label, fontSize: 10, borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, minWidth: 42, textAlign: 'center' },
  svc: { borderTopWidth: 1, borderTopColor: C.line, paddingVertical: 9, marginTop: 6 },
  logRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: C.line, paddingVertical: 6, marginTop: 4 },
  del: { color: C.faint, fontSize: 14, paddingHorizontal: 6 },
  stepBox: { borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 6, alignItems: 'center' },
  stepLbl: { color: C.faint, fontFamily: F.label, fontSize: 9, letterSpacing: 0.6 },
  stepVal: { color: C.text, fontFamily: F.mono, minWidth: 34, textAlign: 'center' },
}));
