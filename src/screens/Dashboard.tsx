import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Button, Chips, GCircle, GearBadge, Icon, IconName, SectionTitle } from '../ui/components';
import { BoostGauge, Tach } from '../ui/gauges';
import { cycleSmodeOverride, ShiftHud, Stealth } from './LiveWidgets';
import { C, F, RADIUS, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { customChannels } from '../telemetry/custom';
import { fmtAge } from '../telemetry/tripFilter';
import { DriveMode, setSettings, settings, useSettings } from '../telemetry/settings';
import { REDLINE } from '../telemetry/simModel';
import { useEngineSel } from './useEngine';
import { isHeatSoak, KIND_LABEL, liveAlerts } from '../telemetry/alerts';
import { ChannelSheet } from './ChannelSheet';
import { dragPreflight, factoryLaunchControl } from '../telemetry/dragPreflight';
import type { RunResult } from '../telemetry/runs';
import { listMods, ModEntry } from '../db/trips';

const MODES: { key: DriveMode; label: string }[] = [
  { key: 'daily', label: 'DAILY' }, { key: 'backroad', label: 'BACKROAD' }, { key: 'circuit', label: 'CIRCUIT' }, { key: 'drag', label: 'DRAG' },
];

/** Short connection label shared by portrait Live and the landscape cockpit. */
export function connLabel(st: { status: string; source: string; reconnecting: boolean }, kind: typeof engine.connectKind): { text: string; tone: 'good' | 'warn' | 'off' | 'bad' | 'sim' } {
  if (st.reconnecting) return { text: 'RECONNECTING', tone: 'warn' };
  if (st.status === 'connecting') return { text: 'CONNECTING', tone: 'warn' };
  if (st.status === 'error') return { text: 'NOT CONNECTED', tone: 'bad' };
  if (st.status !== 'live') return { text: 'OFFLINE', tone: 'off' };
  if (kind === 'sim') return { text: 'DEMO · SIMULATED', tone: 'sim' };
  if (kind === 'phone') return { text: 'PHONE SENSORS', tone: 'warn' };
  // the actual source, e.g. "OBDLINK LX" (bracketed transport details dropped)
  const name = (st.source || 'OBD').replace(/\s*\(.*\)$/, '').trim() || 'OBD';
  return { text: name.slice(0, 14).toUpperCase(), tone: 'good' };
}

export function StatusPill() {
  const st = useEngineSel((e) => ({ status: e.status, source: e.source, reconnecting: e.reconnecting, hr: e.hr }));
  const d = useS();
  const l = connLabel(st, engine.connectKind);
  const color = l.tone === 'good' ? C.good : l.tone === 'warn' ? C.accent : l.tone === 'bad' ? C.hot : l.tone === 'sim' ? C.violet : C.faint;
  const label = l.tone === 'sim' ? 'DEMO' : l.text;
  return (
    <View style={[d.pill, { borderColor: l.tone === 'off' ? C.line : color + '88' }]} accessibilityLabel={`Connection: ${l.text}${st.hr != null ? ', watch linked' : ''}`}>
      <View style={[d.dot, { backgroundColor: color }]} />
      <Text style={[d.pillText, { color: l.tone === 'off' ? C.dim : color }]} numberOfLines={1}>{label}</Text>
      {st.hr != null && <Text style={[d.pillText, { color: C.accent2 }]}>· ⌚</Text>}
    </View>
  );
}

function RecButton() {
  const st = useEngineSel((e) => ({ status: e.status, recording: e.recording, tripStartedAt: e.tripStartedAt }));
  const d = useS();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  if (st.status !== 'live') return null;
  const secs = st.tripStartedAt ? Math.floor((Date.now() - st.tripStartedAt) / 1000) : 0;
  const mmss = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  return (
    <Pressable onPress={() => (st.recording ? engine.stopTrip(true) : engine.startTrip())} hitSlop={8} style={d.rec} accessibilityLabel={st.recording ? `Recording ${mmss}, tap to stop` : 'Not recording, tap to record'}>
      <View style={[d.recDot, st.recording ? { backgroundColor: C.hot } : { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: C.dim }]} />
      <Text style={[d.recText, st.recording && { color: C.text }]}>{st.recording ? mmss : 'REC'}</Text>
    </Pressable>
  );
}

/** Live tach: the only part of Live that redraws at the full engine rate (~30 fps). Everything else
 *  on the screen (labels, tiles, alerts) is throttled to 5 Hz in Dashboard. */
function LiveTach({ size, children }: { size: number; children: React.ReactNode }) {
  const set = useSettings();
  // the same configured shift target the landscape cockpit uses (shift-light engine, else the dash setting)
  const t = useEngineSel((e) => ({ rpm: e.status === 'live' && e.sample && engine.connectKind !== 'phone' ? e.sample.rpm : null, peak: e.status === 'live' ? e.peaks.rpm : undefined, rm: e.shiftHud.revMatch, target: e.shiftLight.target }));
  return <Tach size={size} rpm={t.rpm} peak={t.peak} redline={REDLINE} shiftAt={t.target ?? set.dashShiftRpm} band={t.rm ? { lo: t.rm.lo, hi: t.rm.hi, ok: t.rm.inWindow } : null}>{children}</Tach>;
}

/** "Connect to your Z": reconnect the last adapter straight away, or pick one in Garage the first time. */
export function connectToZ(goGarage: () => void) {
  const last = settings().lastAdapter;
  if (last) engine.connect(last).catch(() => undefined); else goGarage();
}

/** One compact panel while no adapter is connected: primary Connect, secondary phone sensors. */
function ConnectPanel({ width, goGarage }: { width: number; goGarage: () => void }) {
  const st = useEngineSel((e) => ({ status: e.status, message: e.message }), 300);
  const set = useSettings();
  const d = useS();
  const busy = st.status === 'connecting';
  const title = busy ? 'Connecting to your Z…' : st.status === 'error' ? 'Adapter didn’t answer' : set.lastAdapter ? 'Adapter disconnected' : 'No adapter paired yet';
  // one short instruction for the current pairing / reconnect state
  const sub = busy ? 'Keep the ignition on.' : st.status === 'error' ? 'Check the ignition is on, then try again.' : set.lastAdapter ? 'Turn the ignition on, then reconnect.' : 'Plug in the adapter, ignition on, then pair it.';
  return (
    <View style={[d.conn, { width }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={d.connIcon}><Icon name="plug" size={18} color={C.dim} /></View>
        <View style={{ flex: 1 }}>
          <Text style={d.connTitle}>{title}</Text>
          {!!sub && <Text style={d.connSub} numberOfLines={2}>{sub}</Text>}
        </View>
      </View>
      {!busy && (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
          <Pressable onPress={() => connectToZ(goGarage)} style={({ pressed }) => [d.connBtn, { opacity: pressed ? 0.75 : 1 }]} accessibilityRole="button">
            <Text style={d.connBtnT}>CONNECT TO YOUR Z</Text>
          </Pressable>
          <Pressable onPress={() => engine.connect('phone')} style={({ pressed }) => [d.connBtn2, { opacity: pressed ? 0.75 : 1 }]} accessibilityRole="button">
            <Text style={d.connBtn2T}>Use phone sensors</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

type Vital = { key: string; icon: IconName; label: string; value: string | null; unit?: string; color?: string; sub?: string; subColor?: string; sheet?: string };

/** Six vitals in one 3 × 2 panel with hairline dividers. Unavailable readings show an em dash. */
function Vitals({ items, width, onOpen }: { items: Vital[]; width: number; onOpen: (k: string) => void }) {
  const d = useS();
  const rows = [items.slice(0, 3), items.slice(3, 6)];
  return (
    <View style={[d.vitals, { width }]}>
      {rows.map((r, ri) => (
        <View key={ri} style={[{ flexDirection: 'row' }, ri > 0 && { borderTopWidth: 1, borderTopColor: C.line }]}>
          {r.map((it, ci) => (
            <Pressable key={it.key} onPress={() => it.sheet && onOpen(it.sheet)} style={[d.vCell, ci > 0 && { borderLeftWidth: 1, borderLeftColor: C.line }]} accessibilityLabel={`${it.label} ${it.value ?? 'unavailable'} ${it.unit ?? ''}`}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Icon name={it.icon} size={12} color={C.accent} />
                <Text style={d.vLabel} numberOfLines={1}>{it.label}</Text>
              </View>
              <Text style={[d.vValue, it.value == null && { color: C.faint }, it.color && it.value != null ? { color: it.color } : null]} numberOfLines={1} adjustsFontSizeToFit>
                {it.value ?? '—'}{it.value != null && it.unit ? <Text style={d.vUnit}> {it.unit}</Text> : null}
              </Text>
              {it.sub ? <Text style={[d.vSub, it.subColor ? { color: it.subColor } : null]} numberOfLines={1}>{it.sub}</Text> : null}
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

export function Dashboard({ goGarage, openCockpit }: { goGarage: () => void; openCockpit?: () => void }) {
  const st = useEngineSel((e) => e, 200); // numbers and tiles at ~5 Hz; tach + shift lights subscribe on their own
  const u = useUnits();
  const set = useSettings();
  const d = useS();
  const { width } = useWindowDimensions();
  const live = st.status === 'live';
  const s = live ? st.sample : null;
  const v = s?.v ?? {};
  const pk = st.peaks;
  const W = Math.min(width, 520);
  const IW = W - 28;
  const [sheet, setSheet] = useState<string | null>(null);
  const [alertIdx, setAlertIdx] = useState(0);
  const [peek, setPeek] = useState(false);
  const phoneOnly = engine.connectKind === 'phone';
  const noRpm = phoneOnly || !s;
  const hasMap = !!s && !phoneOnly && v.map != null;
  const boost = hasMap ? fmt.boost(s!.boost, u) : null;
  const trail = st.history.slice(-30).map((h) => ({ gLat: h.gLat, gLon: h.gLon }));
  const t = (key: string, conv: (x: number) => number, dp = 0) => (s && v[key] != null ? conv(v[key]).toFixed(dp) : null);

  // Thermal guardrails and other alerts (rules in telemetry/alerts.ts, shared with the tests)
  const oil = v.oil, cool = v.coolant;
  const oilState = oil == null ? null : oil < set.oilWarmC ? 'cold' : oil > set.oilHotC ? 'hot' : 'ok';
  const catHot = isHeatSoak(v, set);
  const LEVEL_COLOR = { crit: C.hot, knock: C.violet, warn: C.accent, info: C.accent2 } as const;
  const alerts = liveAlerts({ v, rpm: s?.rpm ?? null, speed: s?.speed ?? null, warmupSec: st.warmupSec, cooldownSec: st.cooldownSec, knockRetard: st.knock.retard, soak: st.soak, opc: st.opc, reconnecting: st.reconnecting, now: Date.now(), mil: st.mil, dtcCount: st.dtcs?.length ?? 0, verified: engine.connectKind === 'sim' ? undefined : set.verifiedSensors }, set, u)
    .map((a) => ({ text: a.text, color: LEVEL_COLOR[a.level], kind: a.kind }));
  if (set.stealth) return <Stealth alerts={alerts} />;
  // one banner: the most serious alert (red > violet > amber > cyan); tap to see the next
  const ranked = alerts; // already sorted most serious first
  const top = ranked.length ? ranked[alertIdx % ranked.length] : null;
  const mode = (m: DriveMode) => { setSettings({ driveMode: m }); engine.setSimDrag(m === 'drag'); };
  const half = (IW - 10) / 2;

  const vital = (k: string): Vital => {
    switch (k) {
      case 'oil': return { key: k, icon: 'oil', label: 'OIL', sheet: 'oil', value: t('oil', (x) => fmt.temp(x, u)), unit: fmt.tempUnit(u), color: oilState === 'hot' ? C.hot : oilState === 'cold' ? C.cold : undefined, sub: oilState === 'cold' ? 'WARMING UP' : undefined, subColor: C.accent };
      case 'coolant': return { key: k, icon: 'coolant', label: 'COOLANT', sheet: 'coolant', value: t('coolant', (x) => fmt.temp(x, u)), unit: fmt.tempUnit(u), color: (cool ?? 0) > set.coolantHotC ? C.hot : undefined };
      case 'cat': return { key: k, icon: 'air', label: 'INTAKE', sheet: 'iat', value: t('iat', (x) => fmt.temp(x, u)), unit: fmt.tempUnit(u), color: catHot ? C.hot : undefined, sub: catHot ? 'HEAT SOAK' : undefined, subColor: C.hot };
      case 'timing': return { key: k, icon: 'spark', label: 'TIMING', sheet: 'timing', value: t('timing', (x) => x, 1), unit: '°' };
      case 'battery': return { key: k, icon: 'battery', label: 'BATTERY', sheet: 'voltage', value: t('voltage', (x) => x, 1), unit: 'V', color: v.voltage != null && v.voltage < 12 ? C.hot : undefined };
      case 'push': return { key: k, icon: 'trophy', label: 'PUSH', sheet: 'intensity', value: s ? Math.round(s.intensity * 100).toString() : null, unit: '%' };
      default: {
        // a channel promoted from the Data tab: value, or the last good value and its age when it goes quiet
        const ch = customChannels().find((c) => c.key === k);
        const lg = live ? engine.lastGood(k) : null;
        const stale = lg != null && lg.ageMs > 3000;
        return { key: k, icon: 'boost', label: (ch?.name ?? k).toUpperCase(), value: lg ? lg.v.toFixed(Math.abs(lg.v) < 100 ? 1 : 0) : null, unit: ch?.unit, color: stale ? C.dim : undefined,
          sub: !ch ? 'NO CODE YET' : stale ? `LAST GOOD ${fmtAge(lg!.ageMs).toUpperCase()}` : undefined };
      }
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 14, paddingTop: 8, paddingBottom: 32, alignItems: 'center' }}>
      <View style={{ width: IW }}>
        <View style={[d.header]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Svg width={13} height={17} viewBox="0 0 16 20"><Path d="M10 1L2 11h5l-2 8 9-11H9z" fill={C.accent} /></Svg>
            <Text style={d.brand}>ZLink</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexShrink: 1 }}>
            <RecButton />
            {openCockpit && (
              <Pressable onPress={openCockpit} hitSlop={8} style={d.iconBtn} accessibilityLabel="Landscape cockpit">
                <Svg width={16} height={14} viewBox="0 0 24 20"><Path d="M2 4h20v12H2zM6 8h4M14 8h4M6 12h12" stroke={C.dim} strokeWidth={2} fill="none" strokeLinejoin="round" /></Svg>
              </Pressable>
            )}
            <Pressable onPress={() => setSettings({ stealth: true })} hitSlop={8} style={d.iconBtn} accessibilityLabel="Stealth mode">
              <Svg width={14} height={14} viewBox="0 0 24 24"><Path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" stroke={C.dim} strokeWidth={2} fill="none" strokeLinejoin="round" /></Svg>
            </Pressable>
            <StatusPill />
          </View>
        </View>
        {!live && <ConnectPanel width={IW} goGarage={goGarage} />}
        <Chips value={set.driveMode} options={MODES} onChange={mode} />
      </View>

      <ChannelSheet channel={sheet} onClose={() => setSheet(null)} />
      <Pressable onPress={() => setSheet(phoneOnly ? 'speed' : 'rpm')} onLongPress={() => engine.resetPeaks()} style={{ marginTop: 4 }} accessibilityLabel="Tachometer, tap for details">
        <LiveTach size={Math.round(IW * (live ? 0.9 : 0.62))}>
          <Text style={[d.speed, !s && d.dash, !live && { fontSize: 40, lineHeight: 48 }]}>{s ? Math.round(fmt.speed(s.speed, u)) : '—'}</Text>
          <Text style={d.speedUnit}>{fmt.speedUnit(u).toUpperCase()}</Text>
          <View style={[d.gearRpm, !live && { marginTop: 4, gap: 8 }]}>
            <Pressable onPress={() => setSheet('gear')} onLongPress={cycleSmodeOverride} delayLongPress={450}><GearBadge gear={s?.gear} size={live ? 44 : 32} unknown={noRpm} /></Pressable>
            <View style={{ minWidth: 86 }}>
              <Text style={[d.rpm, noRpm && { color: C.faint }, !noRpm && (s?.rpm ?? 0) > REDLINE - 300 && { color: C.hot }]}>{noRpm ? '—' : Math.round(s!.rpm).toLocaleString()}</Text>
              <Text style={d.rpmL}>RPM</Text>
            </View>
          </View>
        </LiveTach>
      </Pressable>
      {live && <ShiftHud width={IW} quiet />}
      {top && (
        <Pressable onPress={() => setAlertIdx((i) => i + 1)} style={[d.alert, { width: IW, borderColor: top.color + 'AA', backgroundColor: top.color + '14' }]}>
          <Svg width={16} height={16} viewBox="0 0 24 24"><Path d="M12 3L2 21h20zM12 10v5M12 18h.01" stroke={top.color} strokeWidth={2.2} fill="none" strokeLinecap="round" strokeLinejoin="round" /></Svg>
          <View style={{ flex: 1 }}>
            <Text style={[d.kindTag, { color: top.color }]}>{KIND_LABEL[top.kind]}</Text>
            <Text style={{ color: C.text, fontFamily: F.label, fontSize: 12.5 }}>{top.text}</Text>
          </View>
          {ranked.length > 1 && (
            <Pressable onPress={() => setPeek((p) => !p)} hitSlop={10} style={[d.peekBtn, { borderColor: top.color }]}>
              <Text style={{ color: top.color, fontFamily: F.mono, fontSize: 11 }}>{peek ? '▲' : `+${ranked.length - 1}`}</Text>
            </Pressable>
          )}
        </Pressable>
      )}
      {top && peek && ranked.length > 1 && (
        <View style={[d.drawer, { width: IW }]}>
          {ranked.filter((a) => a !== top).map((a, i) => (
            <View key={i} style={d.drawerRow}>
              <View style={[d.drawerDot, { backgroundColor: a.color }]} />
              <View style={{ flex: 1 }}>
                <Text style={[d.kindTag, { color: a.color }]}>{KIND_LABEL[a.kind]}</Text>
                <Text style={{ color: C.text, fontSize: 12 }}>{a.text}</Text>
              </View>
            </View>
          ))}
        </View>
      )}

      {st.phone && live && <PhonePanel width={IW} />}
      {set.driveMode === 'drag' && live ? <DragPanel width={IW} /> : (
        <>
          {live && <View style={[d.row, { width: IW }]}>
            <Pressable style={[d.card, { width: half }]} onPress={() => setSheet('boost')} accessibilityLabel="Boost, tap for details">
              <Text style={d.cardLabel}>BOOST</Text>
              <BoostGauge size={half - 34} value={boost} min={u === 'imperial' ? -15 : -1} max={u === 'imperial' ? 20 : 1.4} unit={fmt.boostUnit(u)} digits={u === 'imperial' ? 1 : 2} peak={hasMap && pk.boost != null ? fmt.boost(pk.boost, u) : undefined} />
            </Pressable>
            <Pressable style={[d.card, { width: half }]} onPress={() => setSheet('gLat')} accessibilityLabel="G-force, tap for details">
              <Text style={d.cardLabel}>G-FORCE</Text>
              <GCircle size={half - 66} gLat={s?.gLat ?? 0} gLon={s?.gLon ?? 0} trail={trail} peak={s ? pk.gTot : undefined} none={!s} />
              <Text style={[d.gText, !s && { color: C.faint }]}>{s ? s.gTot.toFixed(2) : '—'}<Text style={d.gUnit}>{s ? ' g' : ''}</Text></Text>
            </Pressable>
          </View>}
          <Vitals width={IW} items={set.liveTiles.slice(0, 6).map(vital)} onOpen={setSheet} />
        </>
      )}
      {live && st.imuLearned < 0.5 && <Text style={d.note}>G-sensor is learning which way the phone faces. Drive normally for a minute.</Text>}
    </ScrollView>
  );
}

/** Phone-only session (no OBD-II): estimated gear, shifts from the phone's own G, timers, grade, cabin sound. */
function PhonePanel({ width }: { width: number }) {
  const st = useEngineSel((e) => e, 200);
  const u = useUnits();
  const d = useS();
  const p = st.phone!;
  const s = st.sample;
  const imp = u === 'imperial';
  return (
    <View style={[d.card, { width, flex: 0, marginTop: 10 }]}>
      <Text style={d.cardLabel}>PHONE ONLY · NO OBD-II</Text>
      <View style={{ flexDirection: 'row', justifyContent: 'space-around', marginTop: 8 }}>
        <View style={{ alignItems: 'center' }}><Text style={d.gText}>{s ? fmt.speed(s.speed, u).toFixed(0) : '--'}</Text><Text style={d.cardLabel}>{imp ? 'MPH (GPS)' : 'KM/H (GPS)'}</Text></View>
        <View style={{ alignItems: 'center' }}><Text style={[d.gText, { color: C.faint }]}>--</Text><Text style={d.cardLabel}>GEAR · NEEDS RPM</Text></View>
        <View style={{ alignItems: 'center' }}><Text style={d.gText}>{p.best060 != null ? p.best060.toFixed(1) : '--'}</Text><Text style={d.cardLabel}>BEST 0-60 S</Text></View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-around', marginTop: 10 }}>
        <Text style={d.note}>Shifts {p.shifts}{p.avgShiftMs != null ? ` · avg ${p.avgShiftMs} ms` : ''}</Text>
        <Text style={d.note}>Grade {p.gradePct != null ? `${p.gradePct > 0 ? '+' : ''}${p.gradePct.toFixed(1)}%` : '--'}</Text>
        <Text style={d.note}>Cabin {p.db != null ? `${p.db} dB` : 'off'}{p.dbPeak ? ` (pk ${p.dbPeak})` : ''}</Text>
      </View>
      {p.best600 != null && <Text style={d.note}>Best 60-0: {imp ? `${Math.round(p.best600 * 3.281)} ft` : `${Math.round(p.best600)} m`}</Text>}
      <Text style={d.note}>Speed is measured by GPS; shifts are estimated from the phone's G-sensor. Gear needs engine rpm, so it shows -- until an adapter connects. Connect one any time and this session upgrades without ending the trip.</Text>
    </View>
  );
}

function DragPanel({ width }: { width: number }) {
  const st = useEngineSel((e) => e, 100); // drag timer at 10 Hz
  const u = useUnits();
  const set = useSettings();
  const d = useS();
  const [saving, setSaving] = useState<RunResult | null>(null);
  const [label, setLabel] = useState('');
  const [mods, setMods] = useState<ModEntry[]>([]);
  useEffect(() => { listMods().then((m) => setMods(m.filter((x) => x.kind === 'mod'))).catch(() => undefined); }, []);
  const color = st.drag.status === 'armed' ? C.good : st.drag.status === 'running' ? C.accent : C.faint;
  const label0 = st.drag.status === 'armed' ? 'ARMED · LAUNCH WHEN READY' : st.drag.status === 'running' ? 'RUNNING' : 'COME TO A FULL STOP TO ARM';
  const recent = [...st.runs].reverse().slice(0, 12);
  const v = st.sample?.v ?? {};
  const pf = dragPreflight({ oilC: v.oil ?? null, steerDeg: v.steer ?? null, slopePct: engine.gradePct }, (c) => `${fmt.temp(c, u).toFixed(0)}${fmt.tempUnit(u)}`);
  const lc = factoryLaunchControl(set.transmission, v.launchCtl);
  const pc = (x: string) => (x === 'ok' ? C.good : x === 'fail' ? C.hot : C.faint);
  const latestMod = mods[0];
  const startSave = (r: RunResult) => { setSaving(r); setLabel(latestMod ? `After ${latestMod.title}` : 'Baseline'); };
  return (
    <View style={{ width }}>
      <View style={[d.preflight, { borderColor: pf.ready ? C.good : C.line }]}>
        <Text style={[d.dragStatus, { color: pf.ready ? C.good : C.dim, marginBottom: 4 }]}>PRE-FLIGHT {pf.ready ? '· READY' : ''}</Text>
        {pf.checks.map((c) => (
          <Text key={c.id} style={d.gSub}><Text style={{ color: pc(c.state) }}>{c.state === 'ok' ? '✓' : c.state === 'fail' ? '✕' : '?'}</Text> {c.label}: {c.detail}</Text>
        ))}
      </View>
      <View style={[d.dragCard, { borderColor: color }]}>
        <Text style={d.timerName}>ZLINK LAUNCH TIMER</Text>
        <Text style={[d.dragStatus, { color }]}>{label0}</Text>
        <Text style={d.dragTime}>{st.drag.status === 'running' ? st.drag.elapsed.toFixed(2) : '0.00'}<Text style={d.dragS}> s</Text></Text>
        <Text style={d.gSub}>{fmt.dist(st.drag.distM / 1000, u) < 1 && u === 'imperial' ? `${(st.drag.distM * 3.28084).toFixed(0)} ft` : `${st.drag.distM.toFixed(0)} m`}</Text>
        <View style={{ flexDirection: 'row', gap: 18, marginTop: 10 }}>
          <Text style={d.gSub}>RPM <Text style={{ color: C.accent }}>{Math.round(st.sample?.rpm ?? 0).toLocaleString()}</Text></Text>
          <Text style={d.gSub}>WHEEL SLIP <Text style={{ color: (st.sample?.v.slip ?? 0) > 15 ? C.hot : C.good }}>{st.sample?.v.slip != null ? `${st.sample.v.slip.toFixed(0)}%` : '--'}</Text></Text>
        </View>
        <Text style={[d.gSub, { marginTop: 8 }]}>Factory 6MT Launch Control: <Text style={{ color: lc === 'active' ? C.good : C.dim }}>{lc === 'active' ? 'ACTIVE' : lc === 'off' ? 'OFF' : lc === 'n/a' ? 'not on 9AT setup' : 'unknown (code not mapped)'}</Text></Text>
      </View>
      <SectionTitle>RESULTS THIS SESSION</SectionTitle>
      {!recent.length && <Text style={d.note}>Times for 0-30, 0-60, 0-100 mph, 60 ft, 1/8 and 1/4 mile (with trap speed and launch RPM), plus rolling 30-70 and 40-80, appear here automatically. Only time runs where it's legal and safe.</Text>}
      {recent.map((r, i) => {
        const steep = r.slopePct != null && Math.abs(r.slopePct) > 1;
        return (
          <View key={`${r.t}-${r.kind}`} style={d.runRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={d.runKind}>{r.kind}</Text>
              <Text style={d.runSlope}>{r.slopePct == null ? 'slope ?' : `${r.slopePct > 0 ? '+' : ''}${r.slopePct.toFixed(1)}%${steep ? ' ⚠' : ''}`}</Text>
              <View style={{ alignItems: 'flex-end', flex: 1 }}>
                <Text style={d.runTime}>{r.seconds.toFixed(2)}s{r.trapKmh ? `  @ ${fmt.speed(r.trapKmh, u).toFixed(0)}` : ''}</Text>
                {r.launchRpm != null && <Text style={d.gSub}>launch {r.launchRpm.toLocaleString()} rpm{r.slipPct != null ? ` · slip ${r.slipPct.toFixed(0)}%` : ''}</Text>}
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
              <Button small kind="ghost" title="DISCARD RUN" onPress={() => engine.discardRun(r)} />
              {st.recording && <Button small kind="ghost" title="SAVE AS LABELED PULL" onPress={() => startSave(r)} />}
            </View>
            {saving === r && (
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                <TextInput value={label} onChangeText={setLabel} placeholder="Label (e.g. Baseline, After intake)" placeholderTextColor={C.faint} style={d.input} />
                <Button small title="SAVE" onPress={async () => { if (label.trim()) { await engine.saveRunAsPull(r, label.trim(), latestMod?.id ?? null); setSaving(null); } }} />
              </View>
            )}
          </View>
        );
      })}
      {recent.length > 0 && <Text style={d.note}>Labeled pulls join Setup A/B (Garage → Mods) with their label when the trip is saved. Discarded runs are left out of the trip.</Text>}
      {recent.length > 0 && <Button small kind="ghost" title="CLEAR RESULTS" onPress={() => engine.clearRuns()} style={{ marginTop: 10, alignSelf: 'flex-start' }} />}
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, marginBottom: 8 },
  brand: { color: C.accent, fontSize: 22, fontFamily: F.headItalic, letterSpacing: 0.5 },
  pill: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, height: 28, gap: 6, flexShrink: 1, backgroundColor: C.panel },
  dot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { fontSize: 10.5, fontFamily: F.head, letterSpacing: 1.1, flexShrink: 1 },
  rec: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 28, paddingHorizontal: 9, borderRadius: 999, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel },
  iconBtn: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel, alignItems: 'center', justifyContent: 'center' },
  recDot: { width: 8, height: 8, borderRadius: 4 },
  recText: { color: C.dim, fontFamily: F.mono, fontSize: 11, letterSpacing: 0.5, fontVariant: ['tabular-nums'] },
  speed: { color: C.text, fontSize: 88, fontFamily: F.head, fontVariant: ['tabular-nums'], lineHeight: 94, letterSpacing: -1 },
  dash: { color: C.faint, fontFamily: F.mono, fontSize: 56, lineHeight: 94 },
  speedUnit: { color: C.dim, fontSize: 11, fontFamily: F.head, letterSpacing: 4, marginTop: -4 },
  gearRpm: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 },
  rpm: { color: C.text, fontSize: 24, fontFamily: F.mono, fontVariant: ['tabular-nums'], lineHeight: 28 },
  rpmL: { color: C.dim, fontSize: 10, fontFamily: F.label, letterSpacing: 1.4 },
  gUnit: { color: C.dim, fontSize: 12, fontFamily: F.monoMed },
  conn: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, padding: 14, marginTop: 2, marginBottom: 10 },
  // Boost / G cards: tighter padding, larger brighter labels
  connIcon: { width: 36, height: 36, borderRadius: 10, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  connTitle: { color: C.text, fontFamily: F.label, fontSize: 14 },
  connSub: { color: C.dim, fontFamily: F.label, fontSize: 11.5, marginTop: 1 },
  connBtn: { flex: 1.35, minHeight: 46, borderRadius: 10, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  connBtnT: { color: '#0A0B0C', fontFamily: F.head, fontSize: 13, letterSpacing: 1 },
  connBtn2: { flex: 1, minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  connBtn2T: { color: C.text, fontFamily: F.label, fontSize: 13 },
  alert: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 10 },
  kindTag: { fontFamily: F.label, fontSize: 9, letterSpacing: 1, opacity: 0.9, marginBottom: 1 },
  preflight: { backgroundColor: C.panel, borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 10 },
  timerName: { color: C.faint, fontFamily: F.label, fontSize: 9, letterSpacing: 1.4, marginBottom: 2 },
  input: { flex: 1, color: C.text, fontFamily: F.mono, fontSize: 13, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  peekBtn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 },
  drawer: { backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 10, marginTop: -4, marginBottom: 10, gap: 8 },
  drawerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  drawerDot: { width: 8, height: 8, borderRadius: 4, marginTop: 4 },
  row: { flexDirection: 'row', gap: 10 },
  card: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 6, alignItems: 'center', justifyContent: 'space-between' },
  cardLabel: { color: C.text, opacity: 0.78, fontSize: 11, fontFamily: F.head, letterSpacing: 1.4, alignSelf: 'flex-start', marginBottom: 0 },
  gText: { color: C.text, fontFamily: F.mono, fontSize: 18, marginTop: 2, fontVariant: ['tabular-nums'] },
  gSub: { color: C.dim, fontSize: 10, fontFamily: F.monoMed, marginTop: 2, fontVariant: ['tabular-nums'] },
  vitals: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, marginTop: 10, overflow: 'hidden' },
  vCell: { flex: 1, paddingHorizontal: 12, paddingVertical: 9, minWidth: 0, minHeight: 60 },
  vLabel: { color: C.text, opacity: 0.72, fontSize: 10, fontFamily: F.label, letterSpacing: 1.2, flexShrink: 1 },
  vValue: { color: C.text, fontSize: 19, fontFamily: F.mono, fontVariant: ['tabular-nums'], marginTop: 4 },
  vUnit: { color: C.dim, fontSize: 11, fontFamily: F.monoMed },
  vSub: { color: C.dim, fontSize: 8.5, fontFamily: F.label, letterSpacing: 1, marginTop: 1 },
  note: { color: C.faint, fontSize: 11, fontFamily: F.label, marginTop: 12, textAlign: 'center' },
  dragCard: { borderWidth: 1.5, borderRadius: RADIUS + 4, padding: 18, alignItems: 'center', backgroundColor: C.panel, marginTop: 4 },
  dragStatus: { fontFamily: F.head, letterSpacing: 1.8, fontSize: 12 },
  dragTime: { color: C.text, fontSize: 64, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  dragS: { fontSize: 20, color: C.dim },
  runRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  runKind: { color: C.text, fontFamily: F.label, flex: 1 },
  runSlope: { color: C.dim, fontSize: 11, fontFamily: F.monoMed, width: 84 },
  runTime: { color: C.accent, fontFamily: F.mono, fontSize: 16, fontVariant: ['tabular-nums'] },
}));
