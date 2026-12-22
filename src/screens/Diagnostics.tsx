import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { DtcCase, listDtcCases, listTrips, setDtcNote, TripSummary } from '../db/trips';
import { DiagnosticsLog, diagCounts, diagTimeline } from '../../packages/telemetry-core/src/diagnostics';
import { blackBox, tripDiagnostics, tripReport } from '../telemetry/blackBox';
import { APP_VERSION } from '../sync/driveSync';
import { Chips } from '../ui/components';
import { listReadiness, noteReadiness, ReadinessRow } from '../db/garage';
import { MONITOR_LABEL, readinessChanges, readyForInspection } from '../obd/readiness';
import { engine } from '../telemetry/engine';
import { Button } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { useEngine } from './useEngine';

const STATUS_COLOR: Record<DtcCase['status'], string> = { stored: '#FF2A3C', pending: '#F5B800', permanent: '#B57BFF', cleared: '#6B7280' };

/** Trouble codes now (stored / pending / permanent) and the case history of every code ever seen. */
export function Diagnostics() {
  const a = useS();
  const st = useEngine();
  const u = useUnits();
  const live = st.status === 'live' && !st.reconnecting && engine.connectKind !== 'phone';
  const [cases, setCases] = useState<DtcCase[]>([]);
  const [busy, setBusy] = useState(false);
  const refresh = () => listDtcCases().then(setCases).catch(() => undefined);
  useEffect(() => { refresh(); }, []);
  const read = async () => { setBusy(true); await engine.readDtcs().catch(() => undefined); await refresh(); setBusy(false); };
  const line = (label: string, codes: string[] | null, empty: string) => (
    <Text style={a.now}><Text style={a.nowK}>{label}  </Text>{codes == null ? 'not read yet' : codes.length ? codes.join('  ·  ') : empty}</Text>
  );
  return (
    <View style={a.card}>
      {line('STORED', live ? st.dtcs : null, 'none')}
      {line('PENDING', !live || st.dtcs == null ? null : st.dtcPending, 'none')}
      {line('PERMANENT', !live || st.dtcs == null ? null : st.dtcPermanent, 'none')}
      {live ? <Button small kind="ghost" title={busy ? 'READING…' : 'READ CODES + FREEZE FRAME'} onPress={read} style={{ marginTop: 10, alignSelf: 'flex-start' }} /> : <Text style={a.hint}>Connect an adapter to read current codes. Saved case history remains available.</Text>}
      <Text style={a.hint}>Pending codes are faults the ECU saw once and is watching; stored codes turned the light on; permanent codes stay until the ECU re-tests the system.</Text>

      <Text style={a.section}>CASE HISTORY</Text>
      {!cases.length && <Text style={a.hint}>Every code ZLink reads is kept here with when it first and last showed up, which trips it appeared in, the freeze-frame snapshot, and your notes.</Text>}
      {cases.map((c) => (
        <View key={c.code} style={a.case}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={a.code}>{c.code}</Text>
            <Text style={[a.status, { color: STATUS_COLOR[c.status], borderColor: STATUS_COLOR[c.status] }]}>{c.status.toUpperCase()}</Text>
            {c.seenCount > 1 && <Text style={[a.status, { color: C.hot, borderColor: C.hot }]}>RECURRED ×{c.seenCount - 1}</Text>}
          </View>
          <Text style={a.meta}>First {new Date(c.firstSeen).toLocaleDateString()} · last {new Date(c.lastSeen).toLocaleDateString()}{c.clearedAt ? ` · cleared ${new Date(c.clearedAt).toLocaleDateString()}` : ''} · {c.tripIds.length} trip{c.tripIds.length === 1 ? '' : 's'}</Text>
          {c.freeze && (
            <Text style={a.meta}>
              Freeze frame: {c.freeze.rpm != null ? `${Math.round(c.freeze.rpm)} rpm` : ''}{c.freeze.speedKmh != null ? ` · ${fmt.speed(c.freeze.speedKmh, u).toFixed(0)} ${fmt.speedUnit(u)}` : ''}
              {c.freeze.coolantC != null ? ` · coolant ${fmt.temp(c.freeze.coolantC, u).toFixed(0)}${fmt.tempUnit(u)}` : ''}{c.freeze.loadPct != null ? ` · load ${c.freeze.loadPct.toFixed(0)}%` : ''}
              {c.freeze.throttlePct != null ? ` · throttle ${c.freeze.throttlePct.toFixed(0)}%` : ''}{c.freeze.stftPct != null ? ` · STFT ${c.freeze.stftPct.toFixed(1)}%` : ''}{c.freeze.ltftPct != null ? ` · LTFT ${c.freeze.ltftPct.toFixed(1)}%` : ''}
            </Text>
          )}
          <NoteBox code={c.code} initial={c.note ?? ''} />
        </View>
      ))}
    </View>
  );
}

function NoteBox({ code, initial }: { code: string; initial: string }) {
  const a = useS();
  const [v, setV] = useState(initial);
  return (
    <TextInput value={v} onChangeText={setV} onEndEditing={() => setDtcNote(code, v).catch(() => undefined)} multiline
      placeholder="What I checked / replaced…" placeholderTextColor={C.faint} style={a.note} />
  );
}

const SEV_COLOR = { info: '#6B7280', warn: '#F5B800', bad: '#FF2A3C' } as const;

/**
 * Drive black box (Data tab): for each recent trip, the diagnostic timeline (OBD failures, adapter / watch drops,
 * missed shift cues, sync retries, app errors, driver marks) and data gaps, plus one tap to copy the whole
 * report (trip header + "Diagnostics & Data Gaps", no GPS) for Claude or Gemini.
 */
export function DriveBlackBox() {
  const a = useS();
  const st = useEngine();
  const [trips, setTrips] = useState<TripSummary[]>([]);
  const [sel, setSel] = useState<string>('');
  const [d, setD] = useState<DiagnosticsLog | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { listTrips(true).then((t) => { const r = t.slice(0, 6); setTrips(r); if (r[0] && !sel) setSel(String(r[0].id)); }).catch(() => undefined); }, [st.tripId]);
  useEffect(() => { setD(null); setMsg(null); setAll(false); if (sel) tripDiagnostics(Number(sel)).then(setD).catch(() => setD(null)); }, [sel]);
  const copy = async () => {
    const md = await tripReport(Number(sel), APP_VERSION).catch(() => null);
    if (!md) { setMsg('Nothing to copy for this trip.'); return; }
    await Clipboard.setStringAsync(md);
    setMsg(`Copied (${Math.round(md.length / 1024)} KB). Paste it into Claude or Gemini. No location data is included.`);
  };
  const c = d ? diagCounts(d) : null;
  const rows = d ? diagTimeline(d) : [];
  const shown = all ? rows : rows.slice(0, 25);
  const live = st.recording ? blackBox.slice(st.tripStartedAt ?? Date.now(), null) : null;
  return (
    <View style={a.card}>
      {live && <Text style={a.now}><Text style={a.nowK}>RECORDING  </Text>{live.events.length} event{live.events.length === 1 ? '' : 's'} · {live.marks.length} mark{live.marks.length === 1 ? '' : 's'} so far this trip</Text>}
      {!trips.length ? <Text style={a.hint}>Every trip gets a silent black box: OBD command failures, adapter and watch dropouts, missed shift cues, Drive sync retries, app errors and your MARK ISSUE presses. It shows up here after your first trip.</Text> : (
        <Chips value={sel} onChange={setSel} options={trips.map((t) => ({ key: String(t.id), label: `${new Date(t.startedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${new Date(t.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` }))} />
      )}
      {c && (
        <>
          <Text style={[a.now, { marginTop: 10 }]}>
            <Text style={a.nowK}>THIS TRIP  </Text>{c.marks} mark{c.marks === 1 ? '' : 's'} · {c.cmdFails} OBD failure{c.cmdFails === 1 ? '' : 's'} · {c.drops} dropout{c.drops === 1 ? '' : 's'} · {c.gaps} gap{c.gaps === 1 ? '' : 's'} · {c.stalls} stall{c.stalls === 1 ? '' : 's'} · {c.spikes} spike{c.spikes === 1 ? '' : 's'}{c.watchDrops ? ` · ${c.watchDrops} watch drop${c.watchDrops === 1 ? '' : 's'}` : ''}{c.cueMissed ? ` · ${c.cueMissed} missed cue${c.cueMissed === 1 ? '' : 's'}` : ''}{c.exceptions ? ` · ${c.exceptions} app error${c.exceptions === 1 ? '' : 's'}` : ''}
          </Text>
          {!d!.adapter && !d!.events.length && <Text style={a.hint}>This trip was recorded before the black box existed (or without an adapter): only data gaps, stalls and spikes from the samples are shown.</Text>}
          {c.frozen.length > 0 && <Text style={[a.meta, { color: SEV_COLOR.bad }]}>Frozen all trip: {c.frozen.join(', ')}</Text>}
          <Text style={a.section}>TIMELINE</Text>
          {!rows.length && <Text style={a.hint}>Clean drive: nothing went wrong that ZLink could see.</Text>}
          {shown.map((r, i) => (
            <Text key={i} style={a.meta}><Text style={{ fontFamily: F.mono, color: C.text }}>{r.at}  </Text><Text style={{ color: SEV_COLOR[r.severity] }}>{r.kind === 'mark' ? 'MARK' : r.kind}</Text>  {r.kind === 'mark' ? r.text.replace(/^MARK \(\w+\): /, '') : r.text}</Text>
          ))}
          {rows.length > shown.length && <Button small kind="ghost" title={`SHOW ALL ${rows.length}`} onPress={() => setAll(true)} style={{ marginTop: 6, alignSelf: 'flex-start' }} />}
          {d!.channels.some((x) => x.readings > 0) && (
            <>
              <Text style={a.section}>POLLING RATE PER CHANNEL</Text>
              <Text style={a.meta}>{[...d!.channels].filter((x) => x.readings > 0).sort((p, q) => (q.hz ?? 0) - (p.hz ?? 0)).slice(0, 12).map((x) => `${x.label} ${x.hz ?? '--'} Hz${x.longestGapS ? ` (gap ${x.longestGapS} s)` : ''}`).join('  ·  ')}</Text>
            </>
          )}
          {d!.unsupported.length > 0 && <Text style={a.meta}>Unsupported / never answered: {d!.unsupported.slice(0, 12).join(', ')}{d!.unsupported.length > 12 ? ` +${d!.unsupported.length - 12}` : ''}</Text>}
          <Button small title="COPY DIAGNOSTIC REPORT" onPress={copy} style={{ marginTop: 12, alignSelf: 'flex-start' }} />
          {msg && <Text style={a.hint}>{msg}</Text>}
        </>
      )}
      <Text style={a.hint}>While driving: tap MARK ISSUE in the cockpit, or on the watch (button or triple-press Back). It saves the time, RPM, gear and boost plus the raw adapter log around that moment.</Text>
    </View>
  );
}

const M_COLOR = { complete: '#2BD99F', incomplete: '#F5B800', unsupported: '#6B7280' } as const;

/**
 * Emissions readiness timeline (Mode 01 PID 01): each monitor's Complete / Incomplete / Unsupported state
 * now, every change ZLink has seen with its time, and your notes. Read on every connect; logged only when
 * something changed. With no adapter, it reminds you to check the dash instead.
 */
export function ReadinessTimeline() {
  const a = useS();
  const st = useEngine();
  const [log, setLog] = useState<ReadinessRow[]>([]);
  const [busy, setBusy] = useState(false);
  const refresh = () => listReadiness().then(setLog).catch(() => undefined);
  useEffect(() => { refresh(); }, [st.readiness?.at]);
  const r = st.readiness;
  const changes = readinessChanges(log).filter((c) => c.from != null).reverse().slice(0, 12);
  const read = async () => { setBusy(true); await engine.readReadiness().catch(() => null); await refresh(); setBusy(false); };
  return (
    <View style={a.card}>
      {st.status !== 'live' ? (
        <Text style={a.now}><Text style={a.nowK}>CHECK ON DASH  </Text>No adapter connected. With the key on (engine off) the check-engine light should glow, then go out once the engine starts. If it stays on, connect ZLink to read the code.</Text>
      ) : r ? (
        <>
          <Text style={a.now}><Text style={a.nowK}>CHECK-ENGINE LIGHT  </Text>{r.mil ? `ON (${r.dtcCount} emission code${r.dtcCount === 1 ? '' : 's'})` : 'off'}</Text>
          <Text style={a.now}><Text style={a.nowK}>INSPECTION  </Text>{readyForInspection(r) ? 'likely ready (rule of thumb; your state may differ)' : 'not ready yet: drive more to finish the monitors'}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {r.monitors.filter((m) => m.state !== 'unsupported').map((m) => (
              <Text key={m.id} style={[a.status, { color: M_COLOR[m.state], borderColor: M_COLOR[m.state] }]}>{m.label.toUpperCase()} · {m.state === 'complete' ? 'COMPLETE' : 'INCOMPLETE'}</Text>
            ))}
          </View>
          <Text style={a.hint}>Unsupported on this car: {r.monitors.filter((m) => m.state === 'unsupported').map((m) => m.label).join(', ') || 'none'}.</Text>
        </>
      ) : <Text style={a.hint}>Monitors not read yet.</Text>}
      {st.status === 'live' && <Button small kind="ghost" title={busy ? 'READING…' : 'READ MONITORS'} onPress={read} style={{ marginTop: 10, alignSelf: 'flex-start' }} />}
      <Text style={a.section}>TIMELINE</Text>
      {!changes.length && <Text style={a.hint}>Changes show up here (for example "Catalyst: incomplete → complete" after a drive cycle, or monitors resetting after codes are cleared or the battery is disconnected).</Text>}
      {changes.map((c, i) => (
        <Text key={i} style={a.meta}>{new Date(c.at).toLocaleString()} · {MONITOR_LABEL[c.id] ?? c.id}: {c.from} → <Text style={{ color: M_COLOR[c.to] }}>{c.to}</Text></Text>
      ))}
      {log.slice(0, 5).map((row) => (
        <View key={row.id} style={a.case}>
          <Text style={a.meta}>{new Date(row.at).toLocaleString()} · light {row.mil ? 'ON' : 'off'} · {row.monitors.filter((m) => m.state === 'incomplete').length} incomplete{row.tripId ? ` · trip #${row.tripId}` : ''}</Text>
          <ReadinessNote id={row.id} initial={row.note ?? ''} />
        </View>
      ))}
    </View>
  );
}

function ReadinessNote({ id, initial }: { id: number; initial: string }) {
  const a = useS();
  const [v, setV] = useState(initial);
  return <TextInput value={v} onChangeText={setV} onEndEditing={() => noteReadiness(id, v).catch(() => undefined)} placeholder="Note (e.g. cleared codes, battery swap, smog test)" placeholderTextColor={C.faint} style={a.note} />;
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 14, marginTop: 10 },
  now: { color: C.text, fontFamily: F.mono, fontSize: 12, marginBottom: 4 },
  nowK: { color: C.dim, fontFamily: F.label, fontSize: 11, letterSpacing: 1 },
  hint: { color: C.faint, fontSize: 12, lineHeight: 17, marginTop: 8 },
  section: { color: C.accent, fontFamily: F.label, fontSize: 12, letterSpacing: 1.5, marginTop: 16 },
  case: { borderTopWidth: 1, borderColor: C.line, paddingTop: 10, marginTop: 10 },
  code: { color: C.text, fontFamily: F.mono, fontSize: 16 },
  status: { fontFamily: F.label, fontSize: 9, letterSpacing: 1, borderWidth: 1, borderRadius: 5, paddingHorizontal: 5, paddingVertical: 1 },
  meta: { color: C.dim, fontSize: 12, marginTop: 4, lineHeight: 17 },
  note: { color: C.text, fontSize: 13, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, marginTop: 8, minHeight: 40 },
}));
